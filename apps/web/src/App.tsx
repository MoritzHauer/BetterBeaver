import { Icon } from "./components/icons";
import { exerciseName } from "./exerciseNames";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, ReactElement } from "react";
import type {
  BookDocument,
  Content,
  DomainDocument,
  Exam,
  Task,
  Unit,
} from "@betterbeaver/schema";
import { contentIdOf, documentId } from "@betterbeaver/schema";
import type { FeedbackTarget } from "./backend/feedback";
import type {
  ContentSource,
  DomainContent,
  DomainSummary,
  ProgressStore,
  BookSummary,
} from "@betterbeaver/engine";
import {
  buildFixedSession,
  buildRecallSession,
  buildReviewSession,
  buildTaskSession,
  advanceDrill,
  buildVisitQuestion,
  checkTaskIds,
  drillItemIds,
  isAuthoredQuestion,
  nextVisit,
  shuffle,
  startDrill,
  collectUnitProgress,
  itemLevelUnitIds,
  itemLevels,
  dueDomainUnits,
  dueUnits,
  isLessonComplete,
  itemIdFromUnitId,
  applyChanges,
  nextUnit,
  noteUnitId,
  recordGrade,
  skipItem,
  symmetricLinks,
} from "@betterbeaver/engine";
import type {
  DrillState,
  PlannedVisit,
  Question,
  UnitProgress,
} from "@betterbeaver/engine";
import type { Quality, SrsState } from "@betterbeaver/srs";
import { recallQuality, wordLevel } from "@betterbeaver/srs";
import type { TapLookup } from "./components/TappableText";
import { UndoToast } from "./components/UndoToast";
import { NewBookSheet } from "./components/Sheet";
import type { ContentInit, ContentUpdate } from "./content/source";
import { readCachedDocuments } from "./content/cache";
import { readPrivateBooks } from "./content/private-store";
import { readArchived } from "./content/myBooks";
import { getNoteMarkdown } from "./content/source";
import { newEntityId } from "./content/entity-ids";
import { newPrivateId } from "./content/private-ids";
import {
  createLocalStorageProgressStore,
  readLegacyAttemptedTaskIds,
} from "./progress/local-storage";
import { createLocalStorageVocabListStore } from "./progress/vocab-lists";
import { createLocalStorageUserEntryStore } from "./progress/user-entries";
import { getPinnedUnitIds, togglePinnedUnits } from "./progress/pinned-tasks";
import { AUTO_UPDATE_KEY, RECHECK_INTERVAL_MS } from "./autoUpdate";
import { repetitionsPerWord, schedulingConfig } from "./learning";
import { isOffline } from "./offline";
import { useStorageUnwritable } from "./storage-health";
import { MyBooksScreen } from "./screens/MyBooksScreen";
import type { BookStudy } from "./screens/today";
import {
  hasStarted,
  readLastBook,
  rememberLastBook,
  rememberStarted,
} from "./progress/resume";
import { LibraryScreen } from "./screens/LibraryScreen";
import { BookScreen } from "./screens/BookScreen";
import { LessonScreen } from "./screens/LessonScreen";
import { UnitScreen } from "./screens/UnitScreen";
import { SessionScreen } from "./screens/SessionScreen";
import { ExamScreen } from "./screens/ExamScreen";
import { ChatScreen } from "./screens/ChatScreen";
import { OnlineAiScreen } from "./screens/OnlineAiScreen";
import type { SessionOutcome } from "./screens/session/useSessionQueue";
import { ErrorScreen } from "./screens/ErrorScreen";
import { StartScreen } from "./screens/StartScreen";
import { AuthorScreen } from "./screens/AuthorScreen";
import type { EditTarget } from "./screens/edit/types";
import { SessionEditSheet } from "./screens/edit/SessionEditSheet";
import { PrivacyScreen } from "./screens/PrivacyScreen";
import { ImpressumScreen } from "./screens/ImpressumScreen";
import { AboutScreen } from "./screens/AboutScreen";
import { installHistoryNav, viewFromUrl, type HistoryNav } from "./history-nav";
import type { Screen, View } from "./route";
import { recordNav } from "./nav-diary";
import { SettingsScreen } from "./screens/SettingsScreen";
import { SourcesScreen } from "./screens/SourcesScreen";
import { StatsScreen } from "./screens/StatsScreen";
import { LessonSummaryScreen } from "./screens/LessonSummaryScreen";
import {
  createBookDocuments,
  currentUser,
  getSupabase,
  listMyDocuments,
  loadCatalogEntry,
} from "./backend/supabase";
import {
  type AnyDoc,
  draftKey,
  hasUnpublishedChanges,
  proposalKey,
  type StoredProposal,
} from "./screens/edit/types";
import { EditSession, useEditSessionState } from "./screens/edit/EditSession";
import type {
  EditMode,
  EditSessionValue,
} from "./screens/edit/EditSessionContext";
import {
  bookScopeChanged,
  lessonScopeChanged,
  unitScopeChanged,
} from "./screens/edit/diffView";
import { t } from "./i18n";

type ContentSourceResult = { source: ContentSource } | { errors: string[] };

const progressStore = createLocalStorageProgressStore();

/**
 * Completions this device earned under the pre-0025 attempted-task rule
 * (plan 0026 §4), read once at module scope because nothing writes the key
 * any more — so it cannot change while the app is running.
 */
const legacyAttempted = readLegacyAttemptedTaskIds();

/** Preview plays the draft's exercises for real and **records nothing**
 * (spec 0021-9 §1) — inspecting your own draft must not schedule half of it
 * into your review queue. Reads are empty rather than delegating: a state
 * read from the real store would show a card as "seen" in a preview of
 * content nobody has published yet. */
const PREVIEW_STORE: ProgressStore = {
  getItemState: async () => null,
  setItemState: async () => {},
  getStreak: async () => null,
  setStreak: async () => {},
  incrementReps: async () => {},
};
const vocabListStore = createLocalStorageVocabListStore();
const userEntryStore = createLocalStorageUserEntryStore();

/** Set just before creating a Book adds it to this device (spec 0021-10 §1:
 * "then routes to `{ screen: "book", bookId, editing: true }`"). Adding is a
 * membership change, and every membership change ends in a full
 * `window.location.reload()` — that reload is what makes the new Book
 * resolvable at all, and it throws away any `setScreen` that follows it. So
 * the destination crosses the reload in sessionStorage. */
const OPEN_EDITING_KEY = "bb.openEditing";

/** The two documents of a Book that one edit can change together. */
type Documents = Pick<EditSessionValue, "book" | "domain">;

/** Leaves a document alone that is the same one already: writing it would
 * mark it as changed. */
function replaceDocuments(session: EditSessionValue, next: Documents): void {
  if (next.book !== session.book) {
    session.changeBook(next.book);
  }
  if (next.domain !== session.domain) {
    session.changeDomain(next.domain);
  }
}

/** `getNoteMarkdown` for one Book, the same function for the same Book: the
 * chat builds its passages from it and must not redo that on every render. */
const noteReaders = new Map<string, (stem: string) => string | undefined>();
function noteMarkdownOf(bookId: string): (stem: string) => string | undefined {
  const reader =
    noteReaders.get(bookId) ??
    ((stem: string) => getNoteMarkdown(bookId, stem));
  noteReaders.set(bookId, reader);
  return reader;
}

/** Resolves the author Edit button's scoped-sheet target for one
 * non-matching question's scheduling unit, shared by `TaskSession`,
 * `UnitSession`, and `ReviewSession`: a lexeme/concept item routes to the
 * domain's entry view; any other kind (sentence/pair) routes to its book's
 * item view via `bookIdForItem` — a fixed book id in `TaskSession`/
 * `UnitSession`, a per-item lookup in `ReviewSession` (which pools items
 * across every book of the domain). Returns `undefined` when no target can
 * be resolved (the item's book isn't known — shouldn't happen in practice);
 * callers then simply don't navigate. */
function itemEditTarget(
  itemId: string,
  itemKind: string | undefined,
  domainId: string,
  bookIdForItem: (itemId: string) => string | undefined,
): { docId: string; target: EditTarget } | undefined {
  if (itemKind === "lexeme" || itemKind === "concept") {
    return {
      docId: documentId("domain", domainId),
      target: { entryId: itemId },
    };
  }
  const bookId = bookIdForItem(itemId);
  if (bookId === undefined) {
    return undefined;
  }
  return { docId: documentId("topic", bookId), target: { itemId } };
}

/** The header 👍/👎's target for one question (plan 0014), so the authoring
 * loop can tell which card was bad: the card's item, in the document that
 * owns it (`itemEditTarget`). A matching board is one question over several
 * items, so it votes on its task instead, when that is known. */
function questionFeedback(
  question: Question | undefined,
  taskId: string | undefined,
  bookId: string,
  domainId: string,
  kindOf: (itemId: string) => string | undefined,
  bookIdForItem: (itemId: string) => string | undefined,
): FeedbackTarget | undefined {
  if (question === undefined || question.kind === "note") {
    return undefined;
  }
  if (question.kind === "matching") {
    return taskId === undefined
      ? undefined
      : {
          docId: documentId("topic", bookId),
          contentKind: "task",
          contentId: taskId,
        };
  }
  const itemId = itemIdFromUnitId(question.unitId);
  const resolved = itemEditTarget(
    itemId,
    kindOf(itemId),
    domainId,
    bookIdForItem,
  );
  return resolved === undefined
    ? undefined
    : { docId: resolved.docId, contentKind: "item", contentId: itemId };
}

/** `questionFeedback` for a session over one Book's `content`. */
function bookFeedback(
  questions: Question[],
  content: Content,
  taskIdAt: (index: number) => string | undefined,
): (index: number) => FeedbackTarget | undefined {
  return (index) =>
    questionFeedback(
      questions[index],
      taskIdAt(index),
      content.topic.id,
      content.topic.domainId,
      (id) => content.items.find((item) => item.id === id)?.kind,
      () => content.topic.id,
    );
}

/**
 * A deterministic `rng` for the session builders, seeded from the session's
 * own id. This is what lets the three `useMemo`s below depend on `content`
 * at all.
 *
 * They used to key on the id alone, deliberately — `Math.random` meant any
 * rebuild reshuffled the questions mid-session, so the only safe guard was
 * never to rebuild. The cost was the bug this replaces: edit a word through
 * the question screen's `✎` sheet and the question underneath went on
 * showing the old text, publish or no publish, because its questions were
 * frozen at mount. Seeding removes the reason for the freeze — the same id
 * always yields the same order, so a rebuild is positionally identical and
 * only the *content* of each question moves.
 *
 * mulberry32 over a string hash: not cryptographic, and it does not need to
 * be — it shuffles flashcards.
 */
function rngFor(seed: string): () => number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  }
  return () => {
    hash = (hash + 0x6d2b79f5) >>> 0;
    let t = hash;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The once-per-question gate (plan 0027 §12, amendment §6): the scheduling
 * unit ids among `unitIds` that are at level 0 right now — never yet
 * answered correctly. Read once, when a session opens, and shared by the
 * unit Check and the exam report's "practise what you missed": below level 4
 * the scheduler advances every correct answer whether it is due or not
 * (`applyGrade`, `progress.ts`), so without this gate a same-sitting retake
 * would walk a question up levels it never should have earned.
 */
async function freezeLevelZero(
  unitIds: readonly string[],
  store: ProgressStore,
): Promise<ReadonlySet<string>> {
  const pace = schedulingConfig().pace;
  const frozen = new Set<string>();
  await Promise.all(
    unitIds.map(async (id) => {
      const state = await store.getItemState(id);
      if (wordLevel(state, pace) === 0) {
        frozen.add(id);
      }
    }),
  );
  return frozen;
}

/** Wires the engine's task-session building and grading to `SessionScreen`.
 * Questions are built once per mount (keyed by `task.id` via `useMemo`), so
 * they don't reshuffle across re-renders. An attempt is recorded only once
 * every question has been answered, matching the plan's completion rule. */
function TaskSession({
  store = progressStore,
  content,
  lookup,
  task,
  canEdit,
  onOpenEdit,
  onDone,
}: {
  /** Preview passes a no-op store so the draft's exercises play for
   * real and record nothing (spec 0021-9 §1). */
  store?: ProgressStore;
  content: Content;
  /** Tap-to-lookup dependencies (plan 0006 step 4), for post-answer reveal
   * surfaces (SessionScreen's pinned rules). */
  lookup: TapLookup;
  task: Task;
  /** Whether this content is editable from here (plan 0012 for a signed-in
   * author, plan 0017 §3 for a private Book, which has no account behind it
   * at all); gates the session screen's Edit button. */
  canEdit: boolean;
  /** Opens the scoped edit sheet on the given target (decision 13). */
  onOpenEdit: (docId: string, target: EditTarget) => void;
  onDone: () => void;
}) {
  const domainId = content.topic.domainId;
  const questions = useMemo(
    () => buildTaskSession(task, content, rngFor(task.id)),
    // `content` is reloaded (new reference) on every screen change and
    // changes for real when the `✎` sheet edits the draft — both rebuild,
    // and neither reshuffles, because `rngFor` is seeded by the task id.
    [task.id, content],
  );
  async function handleGrade(unitId: string, quality: Quality) {
    await recordGrade(
      store,
      unitId,
      quality,
      new Date(),
      domainId,
      schedulingConfig(),
    );
  }

  const onEdit = canEdit
    ? (index: number) => {
        const question = questions[index];
        if (question === undefined) {
          return;
        }
        if (question.kind === "matching") {
          onOpenEdit(documentId("topic", content.topic.id), {
            taskId: task.id,
          });
          return;
        }
        const itemId = itemIdFromUnitId(question.unitId);
        const kind = content.items.find((item) => item.id === itemId)?.kind;
        const resolved = itemEditTarget(
          itemId,
          kind,
          domainId,
          () => content.topic.id,
        );
        if (resolved !== undefined) {
          onOpenEdit(resolved.docId, resolved.target);
        }
      }
    : undefined;

  return (
    <SessionScreen
      title={task.instructions ?? exerciseName(task.type)}
      questions={questions}
      bookId={content.topic.id}
      feedbackFor={bookFeedback(questions, content, () => task.id)}
      lookup={lookup}
      onEdit={onEdit}
      onGrade={handleGrade}
      onFinished={onDone}
      onExit={onDone}
      loadStreak={() => store.getStreak(domainId)}
    />
  );
}

/**
 * The exam report's "practise what you missed" (plan 0027 §6): an ordinary
 * practice session over the tasks whose questions were not fully right.
 *
 * Deliberately the ordinary path and not a variant of one — the same
 * `buildTaskSession`, the same `recordGrade`, the same `SessionScreen`. The
 * exam run writes no SRS state at all, so this is where a missed question
 * finally becomes a repetition, and it should behave exactly as practising it
 * from its unit would.
 */
function ExamPracticeSession({
  content,
  lookup,
  taskIds,
  onDone,
}: {
  content: Content;
  lookup: TapLookup;
  taskIds: string[];
  onDone: () => void;
}) {
  const domainId = content.topic.domainId;
  // Keyed by the joined ids, as `TaskSession` is keyed by its one id: the
  // questions rebuild when the set changes and never reshuffle otherwise
  // (the array itself is a fresh reference on every render).
  const taskKey = taskIds.join(",");
  const questions = useMemo(
    () =>
      taskKey.split(",").flatMap((taskId) => {
        const task = content.tasks.find((t) => t.id === taskId);
        return task === undefined
          ? []
          : buildTaskSession(task, content, rngFor(task.id));
      }),
    [taskKey, content],
  );
  // The once-per-question gate (plan 0027 §6 amendment, §12): read once when
  // this session opens. The report's button stays available forever
  // (`lastResult` never changes), so without this a repeated "practise what
  // you missed" would climb a question a level on every click — each click
  // mounts a fresh instance of this component, so a fresh read here is
  // enough; there is no in-session retry to reuse it across.
  const [frozen, setFrozen] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => {
    let live = true;
    const unitIds = questions.flatMap((q) =>
      isAuthoredQuestion(q) ? [q.unitId] : [],
    );
    void freezeLevelZero(unitIds, progressStore).then((ids) => {
      if (live) {
        setFrozen(ids);
      }
    });
    return () => {
      live = false;
    };
    // Keyed on `taskKey` alone, deliberately: `questions` is derived from it
    // and a mid-session content edit must not re-freeze.
  }, [taskKey]);

  async function handleGrade(unitId: string, quality: Quality) {
    const store = frozen?.has(unitId) ? progressStore : PREVIEW_STORE;
    await recordGrade(
      store,
      unitId,
      quality,
      new Date(),
      domainId,
      schedulingConfig(),
    );
  }

  if (frozen === null) {
    return (
      <main>
        <p>{t("Loading…")}</p>
      </main>
    );
  }

  return (
    <SessionScreen
      title={t("Practice the missed questions")}
      questions={questions}
      bookId={content.topic.id}
      feedbackFor={bookFeedback(questions, content, () => undefined)}
      lookup={lookup}
      onGrade={handleGrade}
      onFinished={onDone}
      onExit={onDone}
      loadStreak={() => progressStore.getStreak(domainId)}
    />
  );
}

/**
 * Review mode (plan 0027 §6 amendment): the exam's questions, untimed, exam
 * order, immediate feedback — through `buildFixedSession`, in the
 * `RecallSession` mould. Writes nothing: no SM-2 state, no attempt, no
 * `lastResult`, no streak day. This is the same mechanism Preview already
 * uses (spec 0021-9 §1) — a session run against the no-op `PREVIEW_STORE` —
 * reused rather than duplicated, so review mode needs no store logic of its
 * own beyond passing that store through.
 */
export function ExamReviewSession({
  content,
  exam,
  lookup,
  onDone,
}: {
  content: Content;
  exam: Exam;
  lookup: TapLookup;
  onDone: () => void;
}) {
  const domainId = content.topic.domainId;
  const taskIds = useMemo(
    () => exam.questions.map((entry) => entry.taskId),
    [exam],
  );
  const questions = useMemo(
    () =>
      buildFixedSession(taskIds, content, rngFor(exam.id)).map(
        (pair) => pair.question,
      ),
    [taskIds, content, exam.id],
  );
  async function handleGrade(unitId: string, quality: Quality) {
    await recordGrade(
      PREVIEW_STORE,
      unitId,
      quality,
      new Date(),
      domainId,
      schedulingConfig(),
    );
  }
  return (
    <SessionScreen
      title={t("Review: {title}", { title: exam.title })}
      questions={questions}
      bookId={content.topic.id}
      feedbackFor={bookFeedback(questions, content, () => undefined)}
      lookup={lookup}
      onGrade={handleGrade}
      onFinished={onDone}
      onExit={onDone}
      loadStreak={() => PREVIEW_STORE.getStreak(domainId)}
    />
  );
}

/** Wires the engine's pooled unit-practice session building to
 * `SessionScreen` (plan 0010): one shuffled session across every task in the
 * unit, tagged per-question so `SessionScreen` can render a pin control and
 * report `onTaskAnswered` granularly (rather than only at session-end, the
 * way `TaskSession`'s single-task `onAllAnswered` does). */
function UnitSession({
  store = progressStore,
  content,
  unit,
  lookup,
  pinnedUnitIds,
  onTogglePin,
  canEdit,
  onOpenEdit,
  onDone,
  onSwipeBack,
  nextAction,
  onTakeCheck,
}: {
  /** Preview passes a no-op store so the draft's exercises play for
   * real and record nothing (spec 0021-9 §1). */
  store?: ProgressStore;
  content: Content;
  unit: Unit;
  /** Tap-to-lookup dependencies (plan 0006 step 4), for post-answer reveal
   * surfaces (SessionScreen's pinned rules). */
  lookup: TapLookup;
  pinnedUnitIds: ReadonlySet<string>;
  onTogglePin: (unitIds: string[]) => void;
  /** Whether this content is editable from here (plan 0012 for a signed-in
   * author, plan 0017 §3 for a private Book, which has no account behind it
   * at all); gates the session screen's Edit button. */
  canEdit: boolean;
  /** Opens the scoped edit sheet on the given target (decision 13). */
  onOpenEdit: (docId: string, target: EditTarget) => void;
  onDone: () => void;
  /** Exit back to the unit's last content page (owner request); forwarded to
   * `SessionScreen`'s back-swipe. */
  onSwipeBack: () => void;
  /** Plan 0020 §4: forwarded straight through to `SessionScreen` — only the
   * caller (the `unit-session` branch) knows whether this unit finishes its
   * lesson. The ordinary exit, offered when the unit has no Check owed
   * (plan 0027 §12) — see `onTakeCheck`. */
  nextAction?: { label: string; onClick: () => void };
  /** Opens the unit Check (plan 0027 §12). Offered instead of `nextAction`
   * when any of this unit's check questions is below level 1 — decided from
   * `levels` below, the same read the drill already needs, so this adds no
   * store read of its own. */
  onTakeCheck: () => void;
}) {
  const domainId = content.topic.domainId;

  /**
   * Every word's level, read once (plan 0025 §4). The session is planned
   * from these, so it cannot be built until they arrive — a session planned
   * against level 0 would open every word at `matching` regardless of how
   * well the learner already knows it.
   *
   * `null` while loading, which the render below turns into the same
   * "Loading…" the rest of the app uses. An unreadable store degrades to
   * level 0 per word rather than blocking the session (spec 0019 decision 2:
   * failed reads degrade to absent).
   */
  const [levels, setLevels] = useState<Map<string, number> | null>(null);
  useEffect(() => {
    let live = true;
    const read = async () => {
      // Read every scheduling unit these items own, not the item ids alone:
      // a sentence with an authored cloze task carries its level per blank
      // and none under its own id, so `itemLevels` folds the blanks back
      // onto the word the draw asks about.
      const ids = itemLevelUnitIds(unit, content);
      const entries = await Promise.all(
        ids.map(async (id): Promise<[string, SrsState | null]> => [
          id,
          (await store?.getItemState(id)) ?? null,
        ]),
      );
      const states = new Map<string, SrsState>();
      for (const [id, state] of entries) {
        if (state !== null) {
          states.set(id, state);
        }
      }
      if (live) {
        setLevels(itemLevels(unit, content, states, schedulingConfig().pace));
      }
    };
    void read().catch(() => {
      if (live) {
        setLevels(new Map());
      }
    });
    return () => {
      live = false;
    };
  }, [unit.id, store]);

  /**
   * The drill (plan 0025 §6), and the visits it has handed out so far.
   *
   * **Visits, not questions.** What the drill decides is *which word, at
   * which slot, how far down* — the card itself is a pure function of that
   * plus the content, so it is derived below rather than stored. Storing
   * built cards would freeze the session on the pre-edit text the moment the
   * scoped `✎` sheet re-derives `content`, which is that sheet's whole
   * point.
   *
   * Refs alongside the state because `extend` runs inside the session's
   * `advance()` — an event handler, where reading state would see the value
   * from the render that installed the callback.
   */
  const drillRef = useRef<DrillState | null>(null);
  const answeredRef = useRef(0);
  const [visits, setVisits] = useState<PlannedVisit[]>([]);
  const [remaining, setRemaining] = useState(0);
  const [answered, setAnswered] = useState(0);

  /**
   * The cards for those visits, rebuilt from current content.
   *
   * Seeded from the unit id and replayed from the start each time, so a
   * rebuild produces the cards it produced before — the same seeded-rebuild
   * rule `TaskSession` uses. Board coverage accumulates across the replay: a
   * word a matching board already answered for draws its next exercise up
   * rather than summoning an identical board.
   */
  const cards = useMemo(() => {
    if (levels === null) {
      return [];
    }
    const rng = rngFor(unit.id);
    const covered = new Set<string>();
    const built: { question: Question; taskId: string }[] = [];
    for (const visit of visits) {
      const card = buildVisitQuestion(
        visit,
        unit,
        content,
        (id) => levels.get(id) ?? 0,
        rng,
        covered,
        lookup.domainContent.domain.exercises,
      );
      if (card === null) {
        continue;
      }
      if (card.question.kind === "matching") {
        for (const prompt of card.question.prompts) {
          covered.add(prompt.unitId);
        }
      }
      built.push(card);
    }
    return built;
  }, [visits, unit, content, levels, lookup]);

  // Opens the session once the levels are in: the whole plan is known — its
  // length included — but only the first visit is handed out.
  useEffect(() => {
    if (levels === null) {
      return;
    }
    const state = startDrill(
      shuffle(
        drillItemIds(unit, content, lookup.domainContent.domain.exercises),
        rngFor(unit.id),
      ),
      repetitionsPerWord(content.topic.practiceDepth),
    );
    drillRef.current = state;
    answeredRef.current = 0;
    const first = nextVisit(state);
    setVisits(first === null ? [] : [first]);
    setRemaining(state.remaining);
    setAnswered(0);
    // `content` is deliberately absent: only the unit and the learner's
    // levels reopen a session, or every mid-session edit would restart it.
  }, [unit.id, levels]);

  const questions = useMemo(() => cards.map((c) => c.question), [cards]);
  const taskIds = useMemo(() => cards.map((c) => c.taskId), [cards]);

  /** Tells the drill how the card went and hands out the next visit (§6). */
  const extend = (outcomes: SessionOutcome[]): boolean => {
    const state = drillRef.current;
    if (state === null) {
      return false;
    }
    // Two id spaces meet here. An outcome names the **scheduling unit** the
    // answer graded, because that is what `onGrade` schedules; the drill's
    // queue is planned over `unit.itemIds`, because that is what a unit owns.
    // They differ for exactly one thing — a cloze blank, `<itemId>::c1` —
    // and without this the drill would look up a word it never planned:
    // the visit is consumed, the owed count is not, and the session ends
    // still showing answers to go. Found 2026-09-10; plan 0026 §2 removed
    // the constructed half of it by minting no scheduling unit, and this is
    // the authored half.
    const next = advanceDrill(
      state,
      outcomes.map((outcome) => ({
        ...outcome,
        unitId: itemIdFromUnitId(outcome.unitId),
      })),
    );
    drillRef.current = next;
    answeredRef.current += state.remaining - next.remaining;
    setRemaining(next.remaining);
    setAnswered(answeredRef.current);
    const visit = nextVisit(next);
    if (visit === null) {
      return false;
    }
    setVisits((current) => [...current, visit]);
    return true;
  };

  async function handleGrade(unitId: string, quality: Quality) {
    await recordGrade(
      store,
      unitId,
      quality,
      new Date(),
      domainId,
      schedulingConfig(),
    );
  }

  const onEdit = canEdit
    ? (index: number) => {
        const question = questions[index];
        if (question === undefined) {
          return;
        }
        if (question.kind === "matching") {
          const taskId = taskIds[index];
          if (taskId === undefined) {
            return;
          }
          onOpenEdit(documentId("topic", content.topic.id), { taskId });
          return;
        }
        const itemId = itemIdFromUnitId(question.unitId);
        const kind = content.items.find((item) => item.id === itemId)?.kind;
        const resolved = itemEditTarget(
          itemId,
          kind,
          domainId,
          () => content.topic.id,
        );
        if (resolved !== undefined) {
          onOpenEdit(resolved.docId, resolved.target);
        }
      }
    : undefined;

  // The plan is read from the learner's levels, so there is nothing to show
  // until they arrive. Rendering the session early would open every word at
  // `matching` and then swap the questions underneath the learner.
  if (levels === null) {
    return (
      <main>
        <h1>{unit.title}</h1>
        <p>{t("Loading…")}</p>
      </main>
    );
  }

  // After Practice: "Take the check" when any check question is below level
  // 1, else the ordinary action (plan 0027 §12) — decided from `levels`
  // above, read once when the session opened, with no store read added here.
  const itemById = new Map(content.items.map((item) => [item.id, item]));
  const checkItemIds = unit.itemIds.filter(
    (id) => itemById.get(id)?.kind === "question",
  );
  const effectiveNextAction =
    checkItemIds.length > 0 &&
    checkItemIds.some((id) => (levels.get(id) ?? 0) < 1)
      ? { label: t("Take the check"), onClick: onTakeCheck }
      : nextAction;

  return (
    <SessionScreen
      title={unit.title}
      questions={questions}
      bookId={content.topic.id}
      feedbackFor={bookFeedback(questions, content, (index) => taskIds[index])}
      lookup={lookup}
      taskIds={taskIds}
      pinnedUnitIds={pinnedUnitIds}
      onTogglePin={onTogglePin}
      onEdit={onEdit}
      onGrade={handleGrade}
      onFinished={onDone}
      nextAction={effectiveNextAction}
      onExit={onDone}
      onSwipeBack={onSwipeBack}
      drill={{ extend, remaining, answered }}
      loadStreak={() => store.getStreak(domainId)}
    />
  );
}

/** Wires the engine's practice-only cross-unit recall session (plan 0016) to
 * `SessionScreen`: a random sample of up to 5 of the LINKED unit's tasks.
 * Grading routes through the same `recordGrade` (due-gated, so a completed
 * unit isn't rescheduled); no `markTaskAttempted` — the linking unit's
 * completion must stay derived from its own taskIds, not this session. */
function RecallSession({
  store = progressStore,
  content,
  linkedUnit,
  lookup,
  onDone,
}: {
  /** Preview passes a no-op store so the draft's exercises play for
   * real and record nothing (spec 0021-9 §1). */
  store?: ProgressStore;
  content: Content;
  linkedUnit: Unit;
  lookup: TapLookup;
  onDone: () => void;
}) {
  const domainId = content.topic.domainId;
  const pairs = useMemo(
    () => buildRecallSession(linkedUnit, content, rngFor(linkedUnit.id)),
    // Same seeded-rebuild rule as UnitSession.
    [linkedUnit.id, content],
  );
  const questions = useMemo(() => pairs.map((pair) => pair.question), [pairs]);

  async function handleGrade(unitId: string, quality: Quality) {
    await recordGrade(
      store,
      unitId,
      quality,
      new Date(),
      domainId,
      schedulingConfig(),
    );
  }

  return (
    <SessionScreen
      title={t("Remember: {title}", { title: linkedUnit.title })}
      questions={questions}
      bookId={content.topic.id}
      feedbackFor={bookFeedback(questions, content, () => undefined)}
      lookup={lookup}
      onGrade={handleGrade}
      onFinished={onDone}
      onExit={onDone}
      loadStreak={() => store.getStreak(domainId)}
    />
  );
}

/**
 * The unit Check (plan 0027 §12): a fixed, ordered session over the unit's
 * `choice`/`assign` questions, in the `RecallSession` mould — each question
 * asked once, in `unit.taskIds` order, with immediate feedback. There is no
 * drill queue and no reinsertion, which is why this does not share
 * `UnitSession`'s machinery.
 *
 * **Once per question, ever.** The frozen set — this unit's check items at
 * level 0 when the Check first opens — is read once via `freezeLevelZero`
 * and reused by every "Retry the missed ones" run within this sitting, never
 * recomputed: a question graded once here (right or wrong) must not become
 * eligible for the real store again in the same sitting, even if its level
 * hasn't moved. Everything outside the frozen set grades into
 * `PREVIEW_STORE` — feedback, no state.
 *
 * A retry remounts `SessionScreen` via `key`: `useSessionQueue`'s own
 * `done`/`index` state has no reset path otherwise, so simply narrowing
 * `questions` would leave the summary panel showing.
 */
export function CheckSession({
  content,
  unit,
  lookup,
  onDone,
  onPractice,
  nextAction,
}: {
  content: Content;
  unit: Unit;
  lookup: TapLookup;
  onDone: () => void;
  /** Opens the unit's practice session (plan 0027 §12). Offered instead of
   * `nextAction` when any of this unit's drill items is below level 1 —
   * decided from a read alongside the frozen-set one below, so it costs no
   * extra round trip. */
  onPractice: () => void;
  /** The ordinary exit, offered once a run has no miss and no drill item is
   * owed (plan 0027 §12). */
  nextAction?: { label: string; onClick: () => void };
}) {
  const domainId = content.topic.domainId;
  const allTaskIds = useMemo(
    () => checkTaskIds(unit, content),
    [unit.id, content],
  );
  const checkItemIds = useMemo(() => {
    const itemById = new Map(content.items.map((item) => [item.id, item]));
    return unit.itemIds.filter((id) => itemById.get(id)?.kind === "question");
  }, [unit.id, content]);

  const [frozen, setFrozen] = useState<ReadonlySet<string> | null>(null);
  // Whether Practice is owed after this Check (plan 0027 §12): any drill
  // item below level 1, read once alongside the frozen set — never
  // recomputed by a retry, same as `frozen` itself.
  const [drillOwed, setDrillOwed] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const drillIds = drillItemIds(
      unit,
      content,
      lookup.domainContent.domain.exercises,
    );
    void Promise.all([
      freezeLevelZero(checkItemIds, progressStore),
      freezeLevelZero(drillIds, progressStore),
    ]).then(([checkFrozen, drillZero]) => {
      if (live) {
        setFrozen(checkFrozen);
        setDrillOwed(drillZero.size > 0);
      }
    });
    return () => {
      live = false;
    };
    // Deliberately keyed on the unit alone: a retry must reuse this same
    // set, never recompute it from checkItemIds (stable anyway).
  }, [unit.id]);

  const [run, setRun] = useState(0);
  const [activeTaskIds, setActiveTaskIds] = useState(allTaskIds);
  const [missed, setMissed] = useState<ReadonlySet<string>>(new Set());

  const questions = useMemo(
    () =>
      buildFixedSession(activeTaskIds, content, rngFor(`${unit.id}:${run}`)),
    [activeTaskIds, content, unit.id, run],
  );
  // Which task a graded question came from, for tallying "missed" by task —
  // the same granularity `checkTaskIds` and the retry both work in.
  const taskIdByUnitId = useMemo(() => {
    const map = new Map<string, string>();
    for (const { question, taskId } of questions) {
      if (isAuthoredQuestion(question)) {
        map.set(question.unitId, taskId);
      }
    }
    return map;
  }, [questions]);

  async function handleGrade(unitId: string, quality: Quality) {
    if (quality === 2) {
      const taskId = taskIdByUnitId.get(unitId);
      if (taskId !== undefined) {
        setMissed((current) => new Set(current).add(taskId));
      }
    }
    const eligible = frozen?.has(unitId) ?? false;
    // A correct grade consumes eligibility (plan 0027 §12, "once per
    // question, ever"): a task with two items can put a missed one and an
    // already-right one in the same "Retry the missed ones" run (task
    // granularity), and without this the right one would be re-credited —
    // exactly the level-farming this rule exists to stop. A wrong grade
    // does not consume it: "wrong then right" within one sitting is the
    // ordinary new-card path, graded both times.
    if (eligible && quality !== 2) {
      setFrozen((current) => {
        if (current === null) {
          return current;
        }
        const next = new Set(current);
        next.delete(unitId);
        return next;
      });
    }
    const store = eligible ? progressStore : PREVIEW_STORE;
    await recordGrade(
      store,
      unitId,
      quality,
      new Date(),
      domainId,
      schedulingConfig(),
    );
  }

  function retryMissed() {
    setActiveTaskIds(allTaskIds.filter((id) => missed.has(id)));
    setMissed(new Set());
    setRun((r) => r + 1);
  }

  if (frozen === null) {
    return (
      <main>
        <h1>{t("Check")}</h1>
        <p>{t("Loading…")}</p>
      </main>
    );
  }

  return (
    <SessionScreen
      key={run}
      title={t("Check")}
      questions={questions.map((q) => q.question)}
      bookId={content.topic.id}
      feedbackFor={bookFeedback(
        questions.map((q) => q.question),
        content,
        () => undefined,
      )}
      lookup={lookup}
      onGrade={handleGrade}
      onFinished={onDone}
      nextAction={
        missed.size > 0
          ? { label: t("Retry the missed ones"), onClick: retryMissed }
          : drillOwed === true
            ? { label: t("Practice"), onClick: onPractice }
            : nextAction
      }
      onExit={onDone}
      loadStreak={() => progressStore.getStreak(domainId)}
    />
  );
}

/**
 * Reads `itemLevels` for `UnitScreen`'s first page and its Check page (plan
 * 0027 §12) and hands them down as a resolved prop, the same "screen is a pure display, the reader
 * lives beside it" split `isNotePinned` already uses. `store` is
 * `PREVIEW_STORE` for a Preview, so the Check page's "answered correctly"
 * count never touches real progress while inspecting a draft.
 */
function UnitScreenWithCheck({
  store,
  onCheck,
  ...props
}: Omit<ComponentProps<typeof UnitScreen>, "itemLevels" | "onCheck"> & {
  store: ProgressStore;
  onCheck: () => void;
}) {
  const { content, unitId } = props;
  const unit = content.units.find((u) => u.id === unitId);
  const [itemLevels, setItemLevels] = useState<Map<string, number> | null>(
    null,
  );
  useEffect(() => {
    if (unit === undefined) {
      setItemLevels(null);
      return;
    }
    let live = true;
    setItemLevels(null);
    void Promise.all(
      unit.itemIds.map(async (id): Promise<[string, number]> => [
        id,
        wordLevel(await store.getItemState(id), schedulingConfig().pace),
      ]),
    ).then((entries) => {
      if (live) {
        setItemLevels(new Map(entries));
      }
    });
    return () => {
      live = false;
    };
  }, [unit?.id, content, store]);

  return <UnitScreen {...props} onCheck={onCheck} itemLevels={itemLevels} />;
}

/** Wires the engine's per-domain due-item queue and review-session building
 * to `SessionScreen` (plan 0006: re-scoped from per-book — the queue is the
 * union of every domain book's scheduling units plus unreferenced lexicon
 * entries). Grading goes through the same `recordGrade` as tasks; no attempt
 * is recorded (review isn't task completion). */
function ReviewSession({
  domainContent,
  booksContent,
  store,
  lookup,
  canEdit,
  onOpenEdit,
  onDone,
}: {
  domainContent: DomainContent;
  /** Every book belonging to the domain. */
  booksContent: Content[];
  store: ProgressStore;
  /** Tap-to-lookup dependencies (plan 0006 step 4), for post-answer reveal surfaces. */
  lookup: TapLookup;
  /** Whether this content is editable from here (plan 0012 for a signed-in
   * author, plan 0017 §3 for a private Book, which has no account behind it
   * at all); gates the session screen's Edit button. */
  canEdit: boolean;
  /** Opens the scoped edit sheet on the given target (decision 13). */
  onOpenEdit: (docId: string, target: EditTarget) => void;
  onDone: () => void;
}) {
  const domainId = domainContent.domain.id;
  const [questions, setQuestions] = useState<ReturnType<
    typeof buildReviewSession
  > | null>(null);

  // Non-lexeme/concept item id -> the book it belongs to (Edit-button
  // routing): ReviewSession pools items across every book of the domain, so
  // (unlike TaskSession/UnitSession) a topic-owned item's book isn't known
  // without this lookup. Lexeme/concept items are skipped — they always
  // route to the domain doc, not a specific book, regardless of which book
  // referenced them (see `itemEditTarget`).
  const itemBookId = useMemo(() => {
    const map = new Map<string, string>();
    for (const bookContent of booksContent) {
      for (const item of bookContent.items) {
        if (item.kind !== "lexeme" && item.kind !== "concept") {
          map.set(item.id, bookContent.topic.id);
        }
      }
    }
    return map;
  }, [booksContent]);

  useEffect(() => {
    let cancelled = false;
    // Cannot reject: `dueDomainUnits` only ever awaits `readJson`-backed
    // reads, which degrade to absent rather than throwing (spec 0019 §1).
    void dueDomainUnits(
      booksContent,
      domainContent.entries,
      store,
      new Date(),
      getPinnedUnitIds(domainId),
    ).then((due) => {
      if (cancelled) {
        return;
      }
      // `content` used to be unused by the engine — every field the builder
      // needed lived on the units themselves, so any book of the domain
      // satisfied the type. Plan 0022 §6 changed that: a due sentence looks
      // up its own build/scramble/dictation task, and Daily Review pools
      // items across every book of the domain. Handing it one book would
      // silently drop back to the flip-card for every *other* book's
      // sentences. Item ids are unique across Books, so the union is
      // unambiguous.
      const anyBookContent = booksContent[0];
      if (anyBookContent === undefined) {
        setQuestions([]);
        return;
      }
      const pooled = {
        ...anyBookContent,
        units: booksContent.flatMap((book) => book.units),
        items: booksContent.flatMap((book) => book.items),
        tasks: booksContent.flatMap((book) => book.tasks),
      };
      setQuestions(buildReviewSession(due, pooled, Math.random));
    });
    return () => {
      cancelled = true;
    };
  }, [domainContent, booksContent, store]);

  function handleGrade(unitId: string, quality: Quality) {
    return recordGrade(
      store,
      unitId,
      quality,
      new Date(),
      domainId,
      schedulingConfig(),
    ).then(() => undefined);
  }

  /** Skip (plan 0022 §5): push each of the question's scheduling units out by
   * `days`. Plural because a matching board covers several — review never
   * builds one today, but the prop contract is the same as Pin's. */
  async function handleSkip(unitIds: string[], days: number) {
    const now = new Date();
    for (const unitId of unitIds) {
      await skipItem(store, unitId, days, now);
    }
  }

  if (questions === null) {
    return <p>{t("Loading…")}</p>;
  }

  if (questions.length === 0) {
    return (
      <main>
        <header className="screen-header">
          <button className="plain" onClick={onDone}>
            <Icon name="back" /> {t("Back")}
          </button>
        </header>
        <p className="empty-state">
          <img
            className="empty-state-icon"
            src={`${import.meta.env.BASE_URL}art/icons/beaver_sleeping_floating.png`}
            alt=""
          />
          {t("Nothing due right now.")}
        </p>
      </main>
    );
  }

  // Representative book for asset resolution (`SessionScreen`'s single
  // `bookId` prop): every bundled domain ships exactly one book today, so
  // this always resolves correctly. A future multi-book domain would need
  // per-question book resolution instead — out of scope for this step.
  const bookId = booksContent[0]?.topic.id ?? domainId;

  const onEdit = canEdit
    ? (index: number) => {
        const question: Question | undefined = questions[index];
        // Matching never occurs in ReviewSession (review questions are
        // single-unit only), so that branch doesn't apply here.
        if (question === undefined || question.kind === "matching") {
          return;
        }
        const itemId = itemIdFromUnitId(question.unitId);
        const kind = domainContent.entries.find(
          (entry) => entry.id === itemId,
        )?.kind;
        const resolved = itemEditTarget(itemId, kind, domainId, (id) =>
          itemBookId.get(id),
        );
        if (resolved !== undefined) {
          onOpenEdit(resolved.docId, resolved.target);
        }
      }
    : undefined;

  return (
    <SessionScreen
      title={t("Daily Review")}
      questions={questions}
      bookId={bookId}
      feedbackFor={(index) =>
        questionFeedback(
          questions[index],
          undefined,
          bookId,
          domainId,
          (id) => domainContent.entries.find((entry) => entry.id === id)?.kind,
          (id) => itemBookId.get(id),
        )
      }
      lookup={lookup}
      onEdit={onEdit}
      onGrade={handleGrade}
      onSkip={handleSkip}
      onFinished={onDone}
      onExit={onDone}
      loadStreak={() => store.getStreak(domainId)}
    />
  );
}

export function App({ contentInit }: { contentInit: ContentInit }) {
  const contentSourceResult: ContentSourceResult = contentInit.result;

  // Opt-in content updates (plan 0012 §6): check in the background, show a
  // notice, change nothing until the user accepts. acceptUpdate reloads the
  // app on success, so `updating` never needs resetting on that path.
  const [update, setUpdate] = useState<ContentUpdate | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  // True from the first `localStorage` write that actually fails (spec 0019
  // §2) — not a boot-time probe. Read from a module-level flag rather than
  // held as state here, because `myBooks.ts` reports failures during
  // `initContentSource()`, before this component ever mounts.
  const storageWarning = useStorageUnwritable();
  async function acceptUpdateNow(target: ContentUpdate) {
    setUpdating(true);
    setUpdateError(null);
    try {
      await contentInit.acceptUpdate(target);
    } catch (error) {
      setUpdateError(error instanceof Error ? error.message : String(error));
      setUpdating(false);
    }
  }
  /**
   * `mayApply` is false wherever a reload would cost the learner something:
   * `acceptUpdate` reloads the app, which is invisible on My Books and
   * unforgivable three questions into a session.
   */
  function handleFoundUpdate(
    result: ContentUpdate | null,
    mayApply: boolean,
  ): void {
    // Auto-update only covers an actual content download — an
    // app-shell-only reload still needs the user's say-so.
    if (
      result !== null &&
      result.changed.length > 0 &&
      mayApply &&
      localStorage.getItem(AUTO_UPDATE_KEY) === "on"
    ) {
      void acceptUpdateNow(result);
      return;
    }
    setUpdate(result);
  }
  useEffect(() => {
    void contentInit.checkForUpdate().then((result) => {
      handleFoundUpdate(result, true);
    });
  }, [contentInit]);
  async function handleAcceptUpdate() {
    if (update === null) {
      return;
    }
    await acceptUpdateNow(update);
  }

  // The URL wins when it names a route (`route.ts`): a reload, a shared deep
  // link and a back press all arrive that way, and the app has to come up
  // showing what the address says rather than starting over at home.
  const [screen, setScreen] = useState<Screen>(() => {
    const fromUrl = viewFromUrl();
    if (fromUrl !== null && fromUrl.started) {
      return fromUrl.screen;
    }
    try {
      const bookId = sessionStorage.getItem(OPEN_EDITING_KEY);
      if (bookId !== null) {
        return { screen: "book", bookId, editing: true };
      }
    } catch {
      // Same private-mode-webview throw the cover flag below guards against.
    }
    return { screen: "books" };
  });
  // The ✎ Edit button *inside* a practice session opens the editor over the
  // running session instead of navigating to `screen: "edit"`: the session
  // subtree stays mounted (hidden — see `withSessionEdit`), so closing the
  // editor drops the author back on the very question they were on, with
  // the session's shuffle and answers intact. Navigating away and back
  // would rebuild it from question one, which is the opposite of "fix the
  // typo and carry on". `null` = no editor open over the session.
  const [sessionEdit, setSessionEdit] = useState<{
    docId: string;
    target: EditTarget;
    mode?: "maintain" | "propose" | "private";
  } | null>(null);
  // The unit page the AI chat was opened from (plan 0030). Kept here instead
  // of in the URL: with it in there, coming back would be a new address, and
  // hardware back would then walk into the chat again.
  const [askedFrom, setAskedFrom] = useState<{
    unitId: string;
    page: string | undefined;
  } | null>(null);
  useEffect(() => {
    if (!["chat", "unit", "online-ai", "sources"].includes(screen.screen)) {
      setAskedFrom(null);
    }
  }, [screen]);
  // The tab picked in the AI chat; until then it is the one that fits where
  // the chat was opened from. Not in the URL either: "Ask" and "Change" are
  // one place, and hardware back should leave it.
  const [chatTab, setChatTab] = useState<"ask" | "change" | null>(null);
  // Changes from the AI that can still be taken back as a whole.
  const [added, setAdded] = useState<{
    before: Documents;
    after: Documents;
    count: number;
    restoreChat: () => void;
  } | null>(null);
  useEffect(() => {
    if (screen.screen !== "chat" && screen.screen !== "sources") {
      setChatTab(null);
    }
  }, [screen]);
  useEffect(() => {
    // Longer than for a deleted row: this one takes reading first.
    const timer = setTimeout(() => setAdded(null), 30_000);
    return () => clearTimeout(timer);
  }, [added]);
  // Any screen change ends the session the editor was layered over (the
  // book-load failure path below can force one on its own), so the overlay
  // must not survive it.
  useEffect(() => setSessionEdit(null), [screen]);

  // Content updates used to be looked for exactly once, at boot. On an
  // installed PWA that is close to never: the app is resumed from the
  // background for weeks at a time and only really boots when the OS
  // reclaims it, so "auto-update on startup" could sit on months of
  // published content without ever asking — which is what it looks like
  // from the outside when the setting is on and nothing ever updates.
  //
  // So look again when the app comes back to the foreground, at most once
  // per RECHECK_INTERVAL_MS. Applying it is gated on being on My Books:
  // accepting reloads the app, and the one place that costs nothing is the
  // screen the reload lands on anyway. Anywhere else the banner waits on
  // My Books, exactly as a boot-time find does.
  const lastUpdateCheckRef = useRef(Date.now());
  const onMyBooksRef = useRef(screen.screen === "books");
  useEffect(() => {
    onMyBooksRef.current = screen.screen === "books";
  }, [screen]);
  useEffect(() => {
    function recheck(): void {
      if (document.visibilityState !== "visible" || isOffline()) {
        return;
      }
      if (Date.now() - lastUpdateCheckRef.current < RECHECK_INTERVAL_MS) {
        return;
      }
      lastUpdateCheckRef.current = Date.now();
      // The app shell is the other half of "it never updates": the service
      // worker only looks for a new build when a page load registers it,
      // which for a resumed PWA is the same never. Asking it to look is the
      // same commitment as accepting a content update — `registerType:
      // "autoUpdate"` reloads the page the moment the new worker activates
      // — so it is gated on the same screen, and skipped in offline mode by
      // the guard above (which otherwise deliberately doesn't cover the
      // service worker at all).
      if (onMyBooksRef.current) {
        void navigator.serviceWorker?.getRegistration().then(
          (registration) => registration?.update(),
          () => undefined, // no service worker (dev, unsupported browser)
        );
      }
      void contentInit.checkForUpdate().then((result) => {
        handleFoundUpdate(result, onMyBooksRef.current);
      });
    }
    document.addEventListener("visibilitychange", recheck);
    return () => document.removeEventListener("visibilitychange", recheck);
  }, [contentInit]);
  // Holds whatever handler the currently rendered screen would run on its
  // own back button (null at the root, where back should exit normally).
  // Signed-in users get ✎ Edit buttons on the book/lesson/unit screens
  // (plan 0012). Which documents they actually maintain decides where those
  // buttons land: their own open in maintain mode, everything else in
  // propose mode (plan 0012 §5). RLS is still the real enforcement — this
  // only picks the editor the user sees instead of showing them a load
  // error. `null` means "not known yet, or the lookup failed", which falls
  // back to maintain mode, the behaviour before the proposal flow.
  const [isAuthor, setIsAuthor] = useState(false);
  const [maintainedDocIds, setMaintainedDocIds] = useState<Set<string> | null>(
    null,
  );
  useEffect(() => {
    if (getSupabase() === null) {
      return;
    }
    void currentUser().then((user) => {
      if (user === null) {
        return;
      }
      // `isAuthor` flips only once the lookup settles: it gates the ✎
      // buttons, and showing them while `maintainedDocIds` is still null
      // would route a non-maintainer to maintain mode for that window.
      void listMyDocuments()
        .then((docs) => setMaintainedDocIds(new Set(docs.map((doc) => doc.id))))
        .catch(() => setMaintainedDocIds(null))
        .finally(() => setIsAuthor(true));
    });
  }, []);
  // A private Book has no account behind it at all (plan 0017 §3), so its
  // ✎ Edit buttons must render regardless of `isAuthor`, routed to the
  // private editor rather than the maintain/propose fallback.
  function isPrivateBook(bookId: string): boolean {
    return contentInit.privateBookIds.has(bookId);
  }
  /** Who may enter edit mode (plan 0021 §8) — one predicate behind every ✎.
   * `isAuthor` means *signed in at all*, not *maintainer*: it flips once
   * `listMyDocuments()` settles, deliberately, because propose mode exists
   * for everyone else. The name misleads; do not narrow it. */
  function canEdit(bookId: string): boolean {
    return isAuthor || isPrivateBook(bookId);
  }
  /** The Book's own mode. Its lexicon's is resolved separately inside the
   * session (spec 0021-5 §1b): a user can maintain the Book and not it. */
  function bookEditMode(bookId: string): EditMode {
    return isPrivateBook(bookId)
      ? "private"
      : editModeFor(documentId("topic", bookId));
  }
  // The welcome cover is for the first launch on a device (owner decision
  // 2026-12-23); after that the app opens on Today. `#/` is the cover's URL,
  // and any other route implies it has been dismissed.
  const [started, setStarted] = useState(
    () => (viewFromUrl()?.started ?? false) || hasStarted(),
  );
  useEffect(() => {
    try {
      sessionStorage.removeItem(OPEN_EDITING_KEY);
    } catch {
      // Nothing was stored either, so nothing to clear.
    }
  }, []);
  const [books, setBooks] = useState<BookSummary[]>([]);
  const [domains, setDomains] = useState<DomainSummary[]>([]);
  const [content, setContent] = useState<Content | null>(null);
  // The active domain's content and every one of its books (plan 0006):
  // loaded for the review/vocab/adhoc screens, which are domain-scoped and
  // may have no single book in hand (reachable directly from the home
  // screen).
  const [domainContent, setDomainContent] = useState<DomainContent | null>(
    null,
  );
  const [domainBooksContent, setDomainBooksContent] = useState<Content[]>([]);
  // Every book's full content, keyed by book id (plan 0010): loaded
  // unconditionally once `books` is populated, so `MyBooksScreen` can show
  // per-book lesson-completion progress without extending the lightweight
  // `BookSummary`. Bundled content is already fully in memory, so loading
  // every book up front costs nothing (`bundled.ts`'s `loadBook` just wraps
  // an in-memory `Map`).
  const [booksContentMap, setBooksContentMap] = useState<Map<string, Content>>(
    new Map(),
  );
  // Raw (pre-validation) title/description/icon per cached Book, read
  // straight off IndexedDB (plan 0015): covers the two things `books`
  // (validated, added-only) can't — the Archive section's cards, and a
  // broken card's title when the doc is present but failed validation.
  // A book id absent here (e.g. cache lost) falls back to showing its id.
  const [cachedBookSummaries, setCachedBookSummaries] = useState<
    Map<string, { title: string; description: string; icon?: string }>
  >(new Map());
  useEffect(() => {
    if (!("source" in contentSourceResult)) {
      return;
    }
    let cancelled = false;
    // Cannot reject: `cache.ts`'s `readCachedDocuments` is try/catch -> `[]`,
    // documented "never to a crash" (spec 0019 §1).
    void readCachedDocuments().then((cached) => {
      if (cancelled) {
        return;
      }
      const map = new Map<
        string,
        { title: string; description: string; icon?: string }
      >();
      for (const record of cached) {
        if (record.kind !== "topic") {
          continue;
        }
        const bookId = contentIdOf(record.id);
        const topic = (record.doc as BookDocument).topic as {
          title?: unknown;
          description?: unknown;
          icon?: unknown;
        };
        map.set(bookId, {
          title: typeof topic.title === "string" ? topic.title : bookId,
          description:
            typeof topic.description === "string" ? topic.description : "",
          icon: typeof topic.icon === "string" ? topic.icon : undefined,
        });
      }
      // Private Books live in their own object store (plan 0017 §2), so
      // `readCachedDocuments` never sees them — without this an archived
      // private Book would vanish from the Archive section entirely, with
      // no way to Restore it even though its id is still in
      // `bb.mybooks.archived`.
      void readPrivateBooks().then((records) => {
        if (cancelled) {
          return;
        }
        for (const record of records) {
          const topic = record.book.topic as {
            title?: unknown;
            description?: unknown;
            icon?: unknown;
          };
          map.set(record.id, {
            title: typeof topic.title === "string" ? topic.title : record.id,
            description:
              typeof topic.description === "string" ? topic.description : "",
            icon: typeof topic.icon === "string" ? topic.icon : undefined,
          });
        }
        setCachedBookSummaries(new Map(map));
      });
      setCachedBookSummaries(map);
    });
    return () => {
      cancelled = true;
    };
  }, [contentSourceResult]);
  // Archived Books (plan 0015): excluded from the built source, so their
  // display info comes from the raw cache map above, keyed by the archived
  // id list — a book whose doc went missing from cache simply doesn't
  // appear (same "harmless" degrade as the rest of this file's cache reads).
  const archivedBooks = useMemo(
    () =>
      readArchived().flatMap((id) => {
        const summary = cachedBookSummaries.get(id);
        return summary !== undefined ? [{ id, ...summary }] : [];
      }),
    [cachedBookSummaries],
  );
  // Every Book id currently in My Books, added or archived — including
  // broken added Books, which `books` (listBooks(), validated) excludes.
  // Drives the Library screen's Add/Added state.
  const memberBookIds = useMemo(
    () =>
      new Set([
        ...books.map((book) => book.id),
        ...contentInit.broken.map((b) => b.bookId),
        ...archivedBooks.map((book) => book.id),
      ]),
    [books, archivedBooks],
  );
  // Book ids that failed to load *after* boot (spec 0019 §3a) — a stale
  // `books`/`domainBookIds` snapshot outliving the source instance it came
  // from (Add/Remove/accept-update swaps the source a commit before the
  // snapshot catches up). Distinct from `contentInit.broken`, which is the
  // boot-time set; merged into `brokenBooks` below so both render the same
  // "This Book can't be loaded" card.
  const [runtimeBrokenBookIds, setRuntimeBrokenBookIds] = useState<string[]>(
    [],
  );
  // Broken cards' titles, resolved from the same raw cache map (falls back
  // to the bare id when the doc is missing entirely — the common case, since
  // that's exactly what makes a Book broken via the "missing cached content"
  // path).
  const brokenBooks = useMemo(
    () => [
      ...contentInit.broken.map((b) => ({
        ...b,
        title: cachedBookSummaries.get(b.bookId)?.title ?? b.bookId,
      })),
      ...runtimeBrokenBookIds
        .filter((id) => !contentInit.broken.some((b) => b.bookId === id))
        .map((id) => ({
          bookId: id,
          errors: [t("This Book could not be loaded.")],
          title: cachedBookSummaries.get(id)?.title ?? id,
        })),
    ],
    [cachedBookSummaries, runtimeBrokenBookIds],
  );
  // Every unit's progress (plan 0025 §8), which is what completion, the
  // unlock gates and Play's "next unit" all read now that the persisted
  // attempted-task set is gone. Recomputed from SRS state, so a unit is
  // complete when every one of its words has been answered *correctly* at
  // least once — not when its tasks have been touched.
  const [unitProgress, setUnitProgress] = useState<Map<string, UnitProgress>>(
    new Map(),
  );
  // Bumped whenever something may have changed a word's level: the effect
  // below re-reads. Replaces the old fire-and-forget reload, which could be
  // called before any Book content had loaded.
  const [progressEpoch, setProgressEpoch] = useState(0);
  // Bumped on every navigation to the book screen, so it recomputes its
  // due-review count (which task/review sessions elsewhere may have changed).
  const [bookEpoch, setBookEpoch] = useState(0);
  // Bumped whenever the Vocabulary screen adds/deletes a learner-created
  // word (plan 0006), so the domain-content effect below re-merges the
  // user entry store's current contents without requiring a navigation.
  const [domainEpoch, setDomainEpoch] = useState(0);
  // Bumped whenever a task's pinned state is toggled (plan 0008), so
  // UnitSession re-reads the pin store without requiring a navigation.
  const [pinEpoch, setPinEpoch] = useState(0);
  // Whether the new-Book title sheet is open. Lives here, not in
  // MyBooksScreen, because `createPrivateBook` does — the screen only ever
  // asked for the title and handed it straight back.
  const [namingBook, setNamingBook] = useState(false);
  // The current book's domain's pinned scheduling-unit ids, re-read whenever
  // pinEpoch bumps (plan 0008); only ever consumed by UnitSession (plan
  // 0010: pin moved from UnitScreen's task list into the pooled practice
  // session), but computed here (not inside the screen-specific branch
  // below) since it's a hook.
  const pinnedUnitIds = useMemo(
    () =>
      content !== null
        ? getPinnedUnitIds(content.topic.domainId)
        : new Set<string>(),
    [content, pinEpoch],
  );

  function reloadUnitProgress() {
    setProgressEpoch((epoch) => epoch + 1);
  }

  function goToBook(bookId: string, editing?: boolean) {
    setBookEpoch((epoch) => epoch + 1);
    setScreen({ screen: "book", bookId, editing });
  }

  /** Which editor a document opens in when the route doesn't pin one (plan
   * 0012 §5): a document the signed-in user maintains is edited directly,
   * anything else goes in through a proposal. Resolved here rather than at
   * each call site so every route into the editor agrees. */
  function editModeFor(docId: string): "maintain" | "propose" {
    return maintainedDocIds?.has(docId) === false ? "propose" : "maintain";
  }

  /**
   * The Book a document is edited on, now that editing happens on the Book's
   * own screens (spec 0021-5 §2c): a Book document is its own Book, and a
   * **domain** document belongs to whichever Book uses it — those words are
   * never named as a document in the UI. `undefined` when neither resolves
   * to something loadable on this device.
   */
  function editableBookFor(docId: string): string | undefined {
    const id = contentIdOf(docId);
    if (docId.startsWith("domain:")) {
      return books.find((book) => book.domainId === id)?.id;
    }
    // `isPrivateBook` as well as `books` (spec 0021-11 §2): a private Book
    // whose documents don't validate is absent from `books` — that absence
    // *is* what makes its card the broken one — and it is still editable,
    // because the session reads the private store directly and
    // `draftContent` cannot fail. This is the route behind the broken card's
    // Edit, which is the only way back into such a Book.
    return books.some((book) => book.id === id) || isPrivateBook(id)
      ? id
      : undefined;
  }

  /**
   * Why a document cannot be edited here, or `undefined` when it can (spec
   * 0021-11 §3). Every route into the old form editor now ends in one of
   * these two sentences instead: with the form tree gone there is no
   * fallback that can open a document out of context, and slice 10 §2's rule
   * is to **say so** rather than dead-end.
   */
  function noEditorReason(docId: string): string | undefined {
    if (editableBookFor(docId) !== undefined) {
      return undefined;
    }
    return docId.startsWith("domain:")
      ? t("add the Book that uses these words to edit them")
      : t(
          "add this Book to your books first — editing happens on the Book itself",
        );
  }

  /** Where a document id opens: its Book, in edit mode, or the Library —
   * which is where adding the missing Book actually happens. */
  function editorRouteFor(docId: string): Screen {
    const bookId = editableBookFor(docId);
    return bookId !== undefined
      ? { screen: "book", bookId, editing: true }
      : { screen: "library" };
  }

  /**
   * Settings → "Import book/domain…": stores each imported document under
   * the key the editor it will open actually reads, then opens the first.
   *
   * The import used to write `bb.author.draft.*` and pin maintain mode for
   * everyone, so a non-maintainer landed in the maintainer's editor, whose
   * `loadDocument` is a `.single()` over a table RLS shows them no rows of
   * — surfacing as a bare "Cannot coerce the result to a single JSON
   * object". Routing through `editModeFor` is what makes "import a file and
   * submit it as a proposal" reachable at all.
   *
   * A proposal's working copy carries the published version it is based on
   * (`StoredProposal`), which the file cannot know — hence the catalog read
   * per proposed document. An unpublished or unlisted document has no base
   * to propose against; that throws back to the Settings error line.
   */
  async function importDocuments(
    entries: { id: string; doc: unknown }[],
  ): Promise<void> {
    for (const { id, doc } of entries) {
      if (editModeFor(id) === "maintain") {
        localStorage.setItem(draftKey(id), JSON.stringify(doc));
        continue;
      }
      const published = await loadCatalogEntry(id);
      if (published === null) {
        throw new Error(
          t(
            "{id} is not published yet — there is nothing to propose an edit against",
            { id },
          ),
        );
      }
      localStorage.setItem(
        proposalKey(id),
        JSON.stringify({
          baseVersion: published.published_version,
          // Unvalidated, exactly as the draft key above has always been:
          // the file got a shape check only, and `validateForPublish` runs
          // in the editor before anything leaves the device.
          doc: doc as AnyDoc,
        } satisfies StoredProposal),
      );
    }
    const first = entries[0];
    if (first !== undefined) {
      // The storage half above is unchanged; only the destination moved
      // (spec 0021-11 §3). An imported document with no Book to open it on
      // — a lexicon whose Book is not here, a Book not in My Books — is
      // reported rather than dropping the author on an unrelated screen.
      // The draft/proposal key is already written either way, so adding the
      // Book afterwards picks the import straight up.
      const reason = noEditorReason(first.id);
      if (reason !== undefined) {
        throw new Error(
          t("{id} was imported, but {reason}", { id: first.id, reason }),
        );
      }
      setScreen(editorRouteFor(first.id));
    }
  }

  /** The added private Book that owns `docId` — either its own Book document
   * or the Domain it exclusively owns (plan 0017 decision 2) — if any.
   * Neither document exists on the server, so both have to be routed to the
   * private editor, which holds the pair. */
  function privateBookForDoc(docId: string): string | undefined {
    const id = contentIdOf(docId);
    if (isPrivateBook(id)) {
      return id;
    }
    const owner = books.find((book) => book.domainId === id);
    return owner !== undefined && isPrivateBook(owner.id)
      ? owner.id
      : undefined;
  }

  /** Opens the session ✎'s editor over the running session. The three
   * session wrappers resolve their own targets (a book item, a domain
   * entry, a whole task) but not which editor holds them — unlike the
   * book/lesson/unit ✎ buttons, they have no private-Book branch of their
   * own, so a private Book's target is re-pointed at its Book document
   * here. */
  function openSessionEdit(docId: string, target: EditTarget) {
    const privateBookId = privateBookForDoc(docId);
    setSessionEdit(
      privateBookId !== undefined
        ? { docId: documentId("topic", privateBookId), target, mode: "private" }
        : { docId, target },
    );
  }

  // `recheckForUpdate` lived here, re-running the update check when the form
  // editor reported a publish. Its last two callers were the `forms` route
  // and the session ✎'s full editor, both gone — and `EditSession` has had
  // no publish callback since slice 5, so this had already stopped covering
  // the in-place path. Publishing still leaves the author's own learner view
  // on the cached copy until the next reload; that is the same open gap
  // STATUS records for an unlisted Book, where a recheck would not have
  // helped either (`planUpdate` only considers catalog rows).

  /** Renders a session with the scoped ✎ sheet over it while one is open
   * (plan decision 13). The session stays mounted and, since spec 0021-11
   * §3, stays *visible* too: the sheet is a modal `<dialog>`, so it makes
   * its own backdrop and inerts what is behind it — the `hidden` this
   * wrapper used to need was for a full-screen editor, and hiding the
   * question you are fixing a typo in was never the intent. */
  function withSessionEdit(session: ReactElement): ReactElement {
    const close = () => setSessionEdit(null);
    if (sessionEdit !== null) {
      // Hardware back closes the sheet and leaves the session running,
      // rather than exiting the session underneath it.
    }
    // The wrapper is unconditional, and so is the session's position inside
    // it: returning the bare session while no sheet is open would put a
    // different element type at this position, and React would unmount and
    // rebuild the session on every open and close — the exact thing this
    // whole arrangement exists to avoid.
    return (
      <>
        <div>{session}</div>
        {sessionEdit !== null && editSession.value !== null && (
          <SessionEditSheet
            session={editSession.value}
            target={sessionEdit.target}
            onClose={close}
          />
        )}
      </>
    );
  }

  // Play (plan 0020 §2): due > 0 → Daily Review, else the next incomplete
  // unit, else nothing to do (the Book is finished — land on BookScreen,
  // which renders the trophy state). No stored "first tap today" flag: due
  // dates are day-granular UTC, so finishing today's review empties the
  // queue and every later tap lands on a unit.
  async function playBook(bookId: string): Promise<void> {
    // Here too, not only on the unit: a review is domain-wide and names no Book.
    rememberLastBook(bookId);
    const bookContent = booksContentMap.get(bookId);
    if (bookContent === undefined) {
      goToBook(bookId);
      return;
    }
    // Book-scoped, matching BookScreen's own badge call (which likewise
    // omits the pinned set) — keep the two identical.
    const due = await dueUnits(bookContent, progressStore, new Date());
    if (due.length > 0) {
      setScreen({ screen: "review", domainId: bookContent.topic.domainId });
      return;
    }
    const next = nextUnit(bookContent, unitProgress);
    if (next !== null) {
      setScreen({
        screen: "unit",
        bookId,
        lessonId: next.lessonId,
        unitId: next.unitId,
      });
    } else {
      goToBook(bookId);
    }
  }

  // The Book Today goes on with. Opening a Book or a lesson is browsing; a
  // unit is where studying starts.
  const studying =
    "unitId" in screen && !("editing" in screen && screen.editing === true)
      ? screen.bookId
      : null;
  useEffect(() => {
    if (studying !== null) {
      rememberLastBook(studying);
    }
  }, [studying]);

  // Hardware back / edge-swipe (`history-nav.ts`): the session history
  // mirrors this view, so back is an ordinary traversal rather than
  // something the app intercepts. `view` is everything a screen restore
  // needs — the route, whether the cover has been dismissed, and the edit
  // sheet that layers over a running session, which has its own back step.
  //
  // `sync` runs after **every** commit, and that timing is the fix: it lands
  // inside the user-activation window of the tap that navigated, so Chrome
  // treats the entry as real. An entry pushed without activation is marked
  // skippable and a hardware back press skips it without firing `popstate`
  // at all, which is the most likely reading of four builds' worth of device
  // evidence (see `docs/STATUS.md`, 2026-08-21).
  const view: View = { started, screen, sheet: sessionEdit !== null };
  const navRef = useRef<HistoryNav | null>(null);
  useEffect(() => {
    const nav = installHistoryNav(view, (restored) => {
      setStarted(restored.started);
      setScreen(restored.screen);
      // Only ever closing: going forward into the sheet is a tap, and all a
      // back press has to do is dismiss whatever is open.
      if (!restored.sheet) {
        setSessionEdit(null);
      }
    });
    navRef.current = nav;
    return () => {
      nav.dispose();
      navRef.current = null;
    };
    // Mount only, and `view` is deliberately the first render's: it is the
    // entry the history starts on. Every later view arrives through `sync`.
  }, []);
  useEffect(() => {
    navRef.current?.sync(view);
  });

  // The last link in the boot chain the diary records (boot → content-ready →
  // app-mounted): between them they say how far a launch got before it went
  // dark, which a screenshot of a black screen cannot.
  useEffect(() => {
    recordNav("app-mounted");
  }, []);

  useEffect(() => {
    if (!("source" in contentSourceResult)) {
      return;
    }
    // Cannot reject: both are `Promise.resolve` over an in-memory Map.
    void contentSourceResult.source.listBooks().then(setBooks);
    void contentSourceResult.source.listDomains().then(setDomains);
    reloadUnitProgress();
  }, [contentSourceResult]);

  // `loadBook` rejects for an id the source doesn't know — reachable when a
  // `books`/`domainBookIds` snapshot outlives the source instance it came
  // from (Add/Remove/accept-update swaps the source a commit before the
  // snapshot catches up, spec 0019 §3a). One stale id must not take the
  // whole `Promise.all` down, so each load resolves to `undefined` and the
  // id joins the broken-card list instead.
  function loadBookOrBroken(
    source: ContentSource,
    id: string,
  ): Promise<Content | undefined> {
    return source.loadBook(id).catch(() => {
      setRuntimeBrokenBookIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
      return undefined;
    });
  }

  // Loads every book's full content once `books` is populated (plan 0010),
  // for MyBooksScreen's per-book progress bars — unconditional, not gated
  // on the active screen.
  useEffect(() => {
    if (!("source" in contentSourceResult) || books.length === 0) {
      return;
    }
    let cancelled = false;
    // `void`: each load catches per book (`loadBookOrBroken`), so this
    // `Promise.all` cannot reject.
    void Promise.all(
      books.map((book) =>
        loadBookOrBroken(contentSourceResult.source, book.id),
      ),
    ).then((loaded) => {
      if (cancelled) {
        return;
      }
      setBooksContentMap(
        new Map(
          loaded
            .filter(
              (bookContent): bookContent is Content =>
                bookContent !== undefined,
            )
            .map((bookContent) => [bookContent.topic.id, bookContent]),
        ),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [contentSourceResult, books]);

  // Every unit's progress, re-read whenever a Book loads or something may
  // have moved a word's level (plan 0025 §8). One store pass across every
  // loaded Book: unit ids are unique across Books, and a domain's Books
  // share scheduling units, so reading them together is both fewer reads
  // and one consistent snapshot.
  useEffect(() => {
    let cancelled = false;
    // Cannot reject: `collectUnitProgress` only awaits `readJson`-backed
    // reads, which degrade to absent rather than throwing (spec 0019 §1).
    void collectUnitProgress(
      [...booksContentMap.values()],
      progressStore,
      schedulingConfig().pace,
      legacyAttempted,
    ).then((progress) => {
      if (!cancelled) {
        setUnitProgress(progress);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [booksContentMap, progressEpoch]);

  // Today reads that progress whichever way the learner got back to it: a
  // hardware back leaves a session without its `onDone`.
  const atHome = screen.screen === "books";
  useEffect(() => {
    if (atHome) {
      reloadUnitProgress();
    }
  }, [atHome]);

  // What Today shows per Book, derived from the same unit progress and
  // `isLessonComplete` BookScreen uses. Empty until that progress covers
  // every unit: before it does, each Book would read as not begun.
  const study = useMemo(() => {
    const result = new Map<string, BookStudy>();
    const covered = [...booksContentMap.values()].every(({ units }) =>
      units.every((unit) => unitProgress.has(unit.id)),
    );
    if (!covered) {
      return result;
    }
    for (const [bookId, bookContent] of booksContentMap) {
      const progress = bookContent.units.flatMap(
        (unit) => unitProgress.get(unit.id) ?? [],
      );
      const next = nextUnit(bookContent, unitProgress);
      const titleIn = (
        list: readonly { id: string; title: string }[],
        id: string,
      ) => list.find((entity) => entity.id === id)?.title ?? "";
      result.set(bookId, {
        percent:
          progress.reduce((sum, { percent }) => sum + percent, 0) /
          Math.max(1, progress.length),
        started: progress.some(({ seenPercent }) => seenPercent > 0),
        finished: bookContent.lessons.every((lesson) =>
          isLessonComplete(lesson, bookContent.units, unitProgress),
        ),
        next:
          next === null
            ? null
            : {
                unit: titleIn(bookContent.units, next.unitId),
                lesson: titleIn(bookContent.lessons, next.lessonId),
              },
      });
    }
    return result;
  }, [booksContentMap, unitProgress]);

  async function loadDue(): Promise<ReadonlyMap<string, number>> {
    const now = new Date();
    return new Map(
      await Promise.all(
        [...booksContentMap].map(
          async ([bookId, bookContent]) =>
            [
              bookId,
              (await dueUnits(bookContent, progressStore, now)).length,
            ] as const,
        ),
      ),
    );
  }

  // Loads the active screen's book content and its domain content together
  // (plan 0013 goal 1): both resolve via one `Promise.all(...).then(...)`
  // callback so `setContent`, `setDomainContent`, and `setDomainBooksContent`
  // land in the same React commit instead of two separate ones.
  useEffect(() => {
    if (!("source" in contentSourceResult)) {
      return;
    }
    const isBookFamilyScreen =
      screen.screen === "book" ||
      screen.screen === "lesson" ||
      screen.screen === "unit" ||
      screen.screen === "task" ||
      screen.screen === "unit-session" ||
      screen.screen === "unit-check" ||
      screen.screen === "recall-session" ||
      screen.screen === "lesson-summary" ||
      screen.screen === "chat" ||
      screen.screen === "sources" ||
      // An exam is a lesson-level sibling under the Book (plan 0027 §3), so
      // it loads its Book's content exactly as a lesson does.
      screen.screen === "exam";
    const contentPromise = isBookFamilyScreen
      ? loadBookOrBroken(contentSourceResult.source, screen.bookId)
      : undefined;

    // Domain-scoped screens carry their domainId directly; book/unit/task
    // screens derive it from the already-loaded book summaries (plan
    // 0006's tap-to-lookup, step 4: those screens need the domain's merged
    // entry pool too, for notes and post-answer session reveals).
    const domainId =
      screen.screen === "review"
        ? screen.domainId
        : isBookFamilyScreen
          ? books.find((book) => book.id === screen.bookId)?.domainId
          : undefined;
    const domainBookIds =
      domainId === undefined
        ? []
        : books
            .filter((book) => book.domainId === domainId)
            .map((book) => book.id);
    const domainPromise =
      domainId === undefined
        ? undefined
        : Promise.all([
            contentSourceResult.source.loadDomain(domainId),
            Promise.all(
              domainBookIds.map((id) =>
                loadBookOrBroken(contentSourceResult.source, id),
              ),
            ),
            userEntryStore.getEntries(domainId),
          ]);

    if (contentPromise === undefined && domainPromise === undefined) {
      return;
    }
    let cancelled = false;
    // `void`: each load catches per book (`loadBookOrBroken`), so this
    // `Promise.all` cannot reject.
    void Promise.all([contentPromise, domainPromise]).then(
      ([loadedContent, loadedDomain]) => {
        if (cancelled) {
          return;
        }
        if (loadedContent !== undefined) {
          setContent(loadedContent);
        } else if (
          isBookFamilyScreen &&
          !("editing" in screen && screen.editing === true)
        ) {
          // The active book failed to load (stale snapshot, spec 0019 §3a):
          // `content` would otherwise stay whatever it was (or `null`, which
          // renders a permanent "Loading…" on book-family screens) — send
          // the learner back to the books list, where the broken card for
          // this id now shows via `runtimeBrokenBookIds`.
          //
          // Never in edit mode (spec 0021-11 §2): a Book that does not
          // validate is exactly the one you came here to repair, and the
          // session renders it from the draft. Bailing would bounce you off
          // the screen the moment you arrived.
          setScreen({ screen: "books" });
        }
        if (loadedDomain !== undefined) {
          const [loadedDomainContent, loadedBooksContent, userEntries] =
            loadedDomain;
          // Merge the domain's user-created entries into the shipped pool
          // (plan 0006): every downstream consumer (Vocabulary screen,
          // ad-hoc session builder, list pruning, review queue, TTS
          // fallback) only ever sees this merged `DomainContent`, so they
          // all pick up user words for free. Links are re-derived over the
          // merged set too, so a link authored from a user entry to a
          // shipped one resolves correctly.
          const entries = [...loadedDomainContent.entries, ...userEntries];
          setDomainContent({
            ...loadedDomainContent,
            entries,
            linksByEntryId: symmetricLinks(entries),
          });
          setDomainBooksContent(
            loadedBooksContent.filter(
              (bookContent): bookContent is Content =>
                bookContent !== undefined,
            ),
          );
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [contentSourceResult, screen, books, domainEpoch]);

  // Edit mode (plan 0021 §8). The session is owned here, not inside the
  // book/lesson/unit branch, because spec 0021-5 §2d resolves what those
  // screens render from the *draft* — and that resolution point is above
  // the branch. Every effect inside returns early while `enabled` is false,
  // so a learner pays nothing for the hook being mounted.
  const changingInChat =
    screen.screen === "chat" &&
    canEdit(screen.bookId) &&
    (chatTab === "change" ||
      screen.review !== undefined ||
      (chatTab === null && screen.editing === true));
  const editingBookId =
    changingInChat ||
    ((screen.screen === "book" ||
      screen.screen === "lesson" ||
      screen.screen === "unit" ||
      // Preview's Practice launches a real session over the draft (spec
      // 0021-9 §1), so the session has to stay mounted across those routes
      // or the task ids it just offered resolve against published content.
      screen.screen === "task" ||
      screen.screen === "unit-session" ||
      screen.screen === "unit-check" ||
      screen.screen === "recall-session" ||
      screen.screen === "chat") &&
      screen.editing === true)
      ? screen.bookId
      : null;
  // The scoped session sheet (plan decision 13) needs the same documents,
  // reached from a *learner* route — a question screen carries no `editing`
  // flag. It reuses this one hook rather than mounting a second session
  // underneath the first: two sessions over one Book would each autosave
  // their own copy of it.
  //
  // The Book is the one whose units actually reference the tapped entity,
  // not simply the first that uses its lexicon. `itemEditTarget` points a
  // word at `domain:<id>`, and `ReviewSession` pools items across **every**
  // Book of a domain — so resolving the document alone would open a session
  // over Book A for a word tapped in Book B, and the sheet, walking Book A's
  // units, would report content that plainly exists as gone.
  const sheetTarget =
    sessionEdit === null
      ? undefined
      : (sessionEdit.target.taskId ??
        sessionEdit.target.itemId ??
        sessionEdit.target.entryId);
  const sheetBookId =
    sessionEdit === null
      ? null
      : ([...booksContentMap].find(([, bookContent]) =>
          bookContent.units.some(
            (unit) =>
              unit.itemIds.includes(sheetTarget ?? "") ||
              unit.taskIds.includes(sheetTarget ?? ""),
          ),
        )?.[0] ??
        editableBookFor(sessionEdit.docId) ??
        null);
  /**
   * The Book whose draft a running session renders from, once that session's
   * `✎` has been used — and **after the sheet closes**, which is the part
   * that makes the fix worth anything. `sessionEdit` is the sheet, and it is
   * cleared the moment you tap "Back to the question"; hanging the draft off
   * it meant the edit was visible only while the sheet covered the question,
   * and the question reverted to published content underneath. Sticky until
   * the screen changes: the effect below clears it on exactly the navigation
   * that already ends `sessionEdit`, so leaving the session tears the draft
   * session down with it.
   */
  const [sessionDraftBookId, setSessionDraftBookId] = useState<string | null>(
    null,
  );
  useEffect(() => {
    if (sheetBookId !== null) {
      setSessionDraftBookId(sheetBookId);
    }
  }, [sheetBookId]);
  useEffect(() => setSessionDraftBookId(null), [screen]);
  const sessionBookId = editingBookId ?? sheetBookId ?? sessionDraftBookId;
  const editSession = useEditSessionState({
    bookId: sessionBookId ?? "",
    mode: sessionBookId === null ? "maintain" : bookEditMode(sessionBookId),
    enabled: sessionBookId !== null,
    resolveMode: editModeFor,
  });
  /** The session **as a route flag** — what the learner screens render from,
   * and what carries Edit/Preview/Diff (spec 0021-5 §2d). Stays null while
   * only the sheet has one open: those three modes belong to a screen you
   * navigated into edit mode on, not to a question you tapped `✎` in. */
  const routeSession = editingBookId === null ? null : editSession.value;
  /**
   * The draft the *content* of a screen resolves against, which the scoped
   * sheet (decision 13) also has to feed. Editing a word through a
   * question's `✎` used to leave the question underneath showing the old
   * text until the author published and took a content update — the session
   * rendered published content and never re-derived.
   *
   * This was previously ruled out as "not swap to the draft mid-answer", and
   * that objection was about *reshuffling*, not about the text: the builders
   * now seed their rng from the session's own id, so re-deriving keeps every
   * question in place and changes only what each one says.
   */
  const sheetContentSession =
    routeSession !== null || sessionDraftBookId === null
      ? null
      : sessionDraftBookId === ("bookId" in screen ? screen.bookId : undefined)
        ? // Only once the lexicon has settled. The Book document loads
          // first, so until the second fetch lands the draft's units
          // reference words it does not yet hold — questions built from it
          // would drop every lexicon-backed one and then get them back a
          // moment later. (Harmless now rather than fatal: `buildTaskSession`
          // no longer asserts those references resolve.) A lexicon that
          // *fails* to load never settles, and this correctly leaves that
          // session showing published content instead of a Book with no words.
          editSession.value?.lexiconLoaded === true
          ? editSession.value
          : null
        : null;

  // Spec 0021-5 §3: leaving edit mode with an unsynced draft used to leave
  // it invisible — the learner screens render published content and nothing
  // said a draft existed. Read from the storage keys at render, not from
  // session state and not once at mount: the whole point is that it shows
  // when no session is open, including the one that just closed.
  const unpublishedBookIds = new Set(
    books
      .map((book) => book.id)
      .filter((id) => hasUnpublishedChanges(documentId("topic", id))),
  );

  if ("errors" in contentSourceResult) {
    return <ErrorScreen errors={contentSourceResult.errors} />;
  }

  // Above the cover check on purpose: the legal links live on the cover too,
  // and `started` stays false while they are open — so Back lands the visitor
  // right back on the cover, and a started user back on home.
  if (screen.screen === "impressum") {
    const onBack = () => setScreen({ screen: "books" });
    return <ImpressumScreen onBack={onBack} />;
  }
  if (screen.screen === "about") {
    const back = screen.back ?? { screen: "books" as const };
    const onBack = () => setScreen(back);
    return <AboutScreen onBack={onBack} />;
  }
  if (screen.screen === "privacy") {
    const back = screen.back ?? { screen: "books" as const };
    const onBack = () => setScreen(back);
    return <PrivacyScreen onBack={onBack} />;
  }

  if (!started) {
    return (
      <StartScreen
        onStart={() => {
          rememberStarted();
          setStarted(true);
        }}
        onAbout={() => setScreen({ screen: "about" })}
        onImpressum={() => setScreen({ screen: "impressum" })}
        onPrivacy={() => setScreen({ screen: "privacy" })}
      />
    );
  }

  if (screen.screen === "author") {
    const onBack = () => setScreen({ screen: "books" });
    return (
      <AuthorScreen
        // The naming sheet lives on the home screen (it is where the new
        // Book then appears), so this hops back there and opens it.
        onCreateBook={() => {
          setScreen({ screen: "books" });
          setNamingBook(true);
        }}
        onCreateHostedBook={async (title) => {
          // Ids first, codes derived from them (spec 0021-10 §1b):
          // `validateContentSet` enforces globally unique *domain* codes but
          // never Book codes, so a code derived from a user-chosen title can
          // collide where a duplicate Book code would not — and the
          // collision would surface in somebody else's Book at listing time.
          const bookId = newPrivateId();
          const domainId = newPrivateId();
          const code = bookId.slice(0, 8);
          const book: BookDocument = {
            topic: {
              id: bookId,
              code,
              title,
              domainId,
              lessonIds: [],
              description: "",
            },
            lessons: [],
            units: [],
            items: [],
            tasks: [],
            // §1d, same seed the private path gets: without it the first
            // word an author adds is invalid.
            resources: [{ id: newEntityId(code), title, path: "" }],
            notes: [],
          };
          const domain: DomainDocument = {
            domain: {
              id: domainId,
              code,
              kind: "general",
              title,
              glossLanguage: "en",
            },
            entries: [],
            families: [],
          };
          await createBookDocuments(
            documentId("topic", bookId),
            book,
            documentId("domain", domainId),
            domain,
          );
          // Where to land after the reload `addCreatedBook` ends in. Written
          // first: that reload is synchronous with the call.
          try {
            sessionStorage.setItem(OPEN_EDITING_KEY, bookId);
          } catch {
            // Storage denied — the Book is still created and still added;
            // the author just arrives on My Books and taps it.
          }
          // Adds it to this device so the Book route can resolve it. Not the
          // Library's Add: that reads the catalog, which a Book created a
          // second ago (unlisted, unpublished) is not in.
          await contentInit.addCreatedBook(bookId, book, domainId, domain);
        }}
        // No `mode`: the route carries only the Book, and the session
        // resolves maintain/propose/private from the document itself
        // (`bookEditMode`) — the same answer `editModeFor` gave here.
        onOpenDocument={(docId) => setScreen(editorRouteFor(docId))}
        noEditorReason={noEditorReason}
        // Pinned back: the note is read from the sign-in form, and losing a
        // half-typed email to a Back tap would be its own little betrayal.
        onPrivacy={() =>
          setScreen({ screen: "privacy", back: { screen: "author" } })
        }
        onBack={onBack}
      />
    );
  }
  if (screen.screen === "online-ai") {
    const back = screen.back ?? { screen: "settings" as const };
    const onBack = () => setScreen(back);
    return (
      <OnlineAiScreen
        onDone={onBack}
        onSignIn={() => setScreen({ screen: "author" })}
        onPrivacy={() => setScreen({ screen: "privacy", back: screen })}
        onBack={onBack}
      />
    );
  }
  if (screen.screen === "settings") {
    const onBack = () => setScreen({ screen: "books" });
    return (
      <SettingsScreen
        onBack={onBack}
        onAbout={() =>
          // Pinned back: About is a detour from Settings, so Back has to
          // return here rather than to home (the footer-row entry points
          // keep the default).
          setScreen({ screen: "about", back: { screen: "settings" } })
        }
        onSignIn={() => setScreen({ screen: "author" })}
        onOnlineAi={() => setScreen({ screen: "online-ai" })}
        onImportBook={importDocuments}
        importPrivateBook={contentInit.importPrivateBook}
        refreshContent={contentInit.refreshContent}
        extraChars={domainContent?.domain.extraChars}
      />
    );
  }

  if (screen.screen === "stats") {
    const onBack = () => setScreen({ screen: "books" });
    return <StatsScreen onBack={onBack} domains={domains} />;
  }

  if (screen.screen === "books") {
    const hasDownload = update !== null && update.changed.length > 0;
    return (
      <>
        {/* Spec 0019 §2: appears the first time a progress write actually
            fails, reusing the update banner's slot/class/role rather than a
            new component — stays up for the rest of the session. */}
        {storageWarning && (
          <div className="update-banner" role="status">
            <span>
              {t(
                "Your progress can't be saved — this browser's storage is full or unavailable. You can keep studying, but results won't be remembered.",
              )}
            </span>
          </div>
        )}
        {/* `isOffline()` re-checked at render, not just when the update was
            found: turning offline mode on afterwards must retract the banner,
            since accepting it would only fail at the first fetch. */}
        {update !== null && !isOffline() && (
          <div className="update-banner" role="status">
            <span>
              {hasDownload
                ? t("A content update is available.")
                : t(
                    "Update the app (reload the page) to receive the newest content.",
                  )}
              {updateError !== null && (
                <>
                  {" "}
                  <strong>{updateError}</strong>
                </>
              )}
            </span>
            {hasDownload && (
              <button
                className="primary"
                disabled={updating}
                onClick={() => void handleAcceptUpdate()}
              >
                {updating ? t("Updating…") : t("Update now")}
              </button>
            )}
            <button className="plain" onClick={() => setUpdate(null)}>
              {t("Later")}
            </button>
          </div>
        )}
        <MyBooksScreen
          books={books}
          study={study}
          loadDue={loadDue}
          lastBookId={readLastBook()}
          broken={brokenBooks}
          archivedBooks={archivedBooks}
          privateBookIds={contentInit.privateBookIds}
          onSelectBook={(bookId) => goToBook(bookId)}
          // Cannot reject: `playBook` only awaits `dueUnits`, whose reads are
          // `readJson`-backed and degrade to absent (spec 0019 §1).
          onPlay={(bookId) => void playBook(bookId)}
          onArchive={contentInit.archiveBook}
          onRestore={contentInit.restoreBook}
          onRemove={contentInit.removeBook}
          // The only ✎ on a Book that does not load — a broken card is
          // exactly where there is no Book screen to reach ✎ from. It is
          // offered on private Books alone, whose documents live nowhere
          // else, and it now opens the Book screen in edit mode like every
          // other ✎: the session reads the private store directly, so it
          // does not need the Book to validate (spec 0021-11 §2).
          onEdit={(bookId) =>
            setScreen(editorRouteFor(documentId("topic", bookId)))
          }
          unpublishedChanges={unpublishedBookIds}
          onLibrary={
            getSupabase() !== null
              ? () => setScreen({ screen: "library" })
              : undefined
          }
          onAuthor={() => setScreen({ screen: "author" })}
          onOpenStats={() => setScreen({ screen: "stats" })}
          onOpenSettings={() => setScreen({ screen: "settings" })}
          onAbout={() => setScreen({ screen: "about" })}
          onImpressum={() => setScreen({ screen: "impressum" })}
          onPrivacy={() => setScreen({ screen: "privacy" })}
        />
        {namingBook && (
          <NewBookSheet
            onCancel={() => setNamingBook(false)}
            onCreate={(title) => {
              setNamingBook(false);
              // Already trimmed and non-blank: the sheet's Create button is
              // disabled until it is.
              void contentInit.createPrivateBook(title);
            }}
          />
        )}
      </>
    );
  }

  if (screen.screen === "library") {
    const onBack = () => setScreen({ screen: "books" });
    return (
      <LibraryScreen
        addBook={contentInit.addBook}
        memberBookIds={memberBookIds}
        onBack={onBack}
      />
    );
  }

  if (
    screen.screen === "book" ||
    screen.screen === "lesson" ||
    screen.screen === "unit" ||
    screen.screen === "task" ||
    screen.screen === "unit-session" ||
    screen.screen === "unit-check" ||
    screen.screen === "recall-session" ||
    screen.screen === "lesson-summary" ||
    screen.screen === "chat" ||
    screen.screen === "sources" ||
    screen.screen === "exam"
  ) {
    // domainContent is gated here too (not just content): unit notes and
    // task-session post-answer reveals need the domain's merged entry pool
    // for tap-to-lookup (plan 0006 step 4).
    //
    // Both fall back to the session's own copies (spec 0021-11 §2), and that
    // fallback is the whole editing route for a Book whose published copy
    // does not validate. `content` comes from the validated content source,
    // so a Book with, say, a unit that has no tasks yet — the state `+ unit`
    // leaves behind, per plan §1 — loads as nothing at all, and until now
    // its only way in was the form editor. The draft has no such gate:
    // `draftContent` cannot fail by construction.
    //
    // Spec 0021-5 §2d: in edit mode the screens render the draft through
    // `draftContent` instead of the validated published content. One
    // conditional, here at the resolution point; the screens are unchanged.
    // Resolved *above* the gate now, so the gate can be about what will
    // actually render rather than about what the content source managed.
    // The chat always reads the draft itself.
    const editView =
      screen.screen === "chat" ? "edit" : (routeSession?.view ?? "edit");
    const preview =
      editView === "preview" ? (routeSession?.preview ?? null) : null;
    const shown =
      preview !== null
        ? preview.content
        : editView === "diff" && routeSession?.diff != null
          ? // The **union** — base ∪ draft (spec 0021-9 §2) — so an entity
            // the draft removed still has a row to tint red.
            routeSession.diff.content
          : (routeSession?.content ?? sheetContentSession?.content ?? content);
    const shownLookup = domainContent ?? routeSession?.domainContent;
    if (shown === null || shownLookup === undefined || shownLookup === null) {
      return <p>{t("Loading…")}</p>;
    }
    const lookup: TapLookup = {
      domainContent: shownLookup,
      listStore: vocabListStore,
      userEntryStore,
      onWordsChanged: () => setDomainEpoch((epoch) => epoch + 1),
    };
    // Preview opens everything (§1b): inspecting unit 12 must not cost
    // eleven skip-ahead confirms, and a bad unlock chain is caught
    // structurally anyway. A prop swap, deliberately, not a store change.
    const shownProgress =
      preview !== null
        ? new Map(
            shown.units.map((unit) => [
              unit.id,
              {
                percent: 100,
                seenPercent: 100,
                started: 0,
                total: 0,
                complete: true,
              } as const,
            ]),
          )
        : unitProgress;
    const shownStore = preview !== null ? PREVIEW_STORE : progressStore;
    // In Diff the draft has no copy of a note it deleted, and `UnitScreen`
    // drops any note whose markdown is undefined — so without this fallback
    // the one entity a diff most needs to show never reaches the screen.
    const diffBefore = routeSession?.diff?.before;
    const shownNoteMarkdown =
      preview !== null
        ? preview.noteMarkdown
        : editView === "diff" && diffBefore !== undefined
          ? (stem: string) => {
              const draft = routeSession?.noteMarkdown(stem);
              if (draft !== undefined) {
                return draft;
              }
              const base = (diffBefore.get(stem) as { markdown?: unknown })
                ?.markdown;
              return typeof base === "string" ? base : undefined;
            }
          : routeSession?.noteMarkdown;
    /**
     * The ordinary "Next unit"/"Lesson complete" exit a finished unit
     * session offers (plan 0020 §4) — shared by the unit-session and
     * unit-check branches (plan 0027 §12) so the Check's "ordinary" exit
     * (when Practice isn't owed) is this same construction, not a copy of
     * it. Reads fresh progress rather than trusting `unitProgress` (state),
     * which is stale by exactly this session's own grades.
     */
    const ordinaryNextAction = (target: {
      bookId: string;
      lessonId: string;
      unitId: string;
    }): { label: string; onClick: () => void } => {
      const lesson = shown.lessons.find((l) => l.id === target.lessonId);
      // Optimistic label (assumes `target.unitId` complete), corrected by
      // `onNext`'s fresh read below if a word was missed.
      const finishesLesson =
        lesson !== undefined &&
        isLessonComplete(
          lesson,
          shown.units,
          new Map([
            ...unitProgress,
            [
              target.unitId,
              {
                percent: 100,
                seenPercent: 100,
                started: 0,
                total: 0,
                complete: true,
              },
            ] as const,
          ]),
        );
      const onNext = async () => {
        const fresh = await collectUnitProgress(
          [shown],
          progressStore,
          schedulingConfig().pace,
          legacyAttempted,
        );
        setUnitProgress((current) => new Map([...current, ...fresh]));
        if (
          lesson !== undefined &&
          isLessonComplete(lesson, shown.units, fresh)
        ) {
          setScreen({
            screen: "lesson-summary",
            bookId: target.bookId,
            lessonId: target.lessonId,
          });
          return;
        }
        // Two branches, and they're total (plan 0020 §4): an incomplete
        // lesson always contains an incomplete unit, so `next` is null here
        // only defensively.
        const next = nextUnit(shown, fresh);
        // Never send the learner back into the unit they just finished.
        if (next === null || next.unitId === target.unitId) {
          setScreen({
            screen: "lesson",
            bookId: target.bookId,
            lessonId: target.lessonId,
          });
          return;
        }
        setScreen({
          screen: "unit",
          bookId: target.bookId,
          lessonId: next.lessonId,
          unitId: next.unitId,
        });
      };
      return {
        label: finishesLesson ? t("Lesson complete") : t("Next unit"),
        onClick: () => void onNext(),
      };
    };
    /** Wraps a learner screen in the session while `editing` is set. Exiting
     * clears the flag and leaves you exactly where you were. */
    const inSession = (
      node: ReactElement,
      exitTo: Screen,
      // Whether *this* screen has anything to diff (spec 0021-9 §3a) — only
      // App knows which screen is under the session.
      diffHere = false,
    ): ReactElement =>
      editingBookId === null ? (
        node
      ) : (
        <EditSession
          session={editSession}
          onExit={() => setScreen(exitTo)}
          diffHere={diffHere}
          onNavigate={(target) => {
            if (target.unitId !== undefined && target.lessonId !== undefined) {
              setScreen({
                screen: "unit",
                bookId: editingBookId,
                lessonId: target.lessonId,
                unitId: target.unitId,
                atPage: target.page,
                editing: true,
              });
            } else if (target.lessonId !== undefined) {
              setScreen({
                screen: "lesson",
                bookId: editingBookId,
                lessonId: target.lessonId,
                editing: true,
              });
            } else {
              setScreen({
                screen: "book",
                bookId: editingBookId,
                editing: true,
                ...(target.bookSettings === true ? { atSettings: true } : {}),
              });
            }
          }}
        >
          {/* Only while the draft is still what the changes made of it:
              later edits must not go with them. */}
          {added !== null &&
            routeSession?.book === added.after.book &&
            routeSession.domain === added.after.domain && (
              <div className="changes-undo">
                <UndoToast
                  message={
                    added.count === 1
                      ? t("1 change added")
                      : t("{n} changes added", { n: added.count })
                  }
                  onUndo={() => {
                    replaceDocuments(routeSession, added.before);
                    added.restoreChat();
                    setAdded(null);
                  }}
                />
              </div>
            )}
          {node}
        </EditSession>
      );

    if (screen.screen === "book") {
      const onBack = () => setScreen({ screen: "books" });
      return inSession(
        <BookScreen
          content={shown}
          atSettings={screen.atSettings === true}
          unpublishedChanges={unpublishedBookIds.has(screen.bookId)}
          unitProgress={shownProgress}
          store={shownStore}
          epoch={bookEpoch}
          onSelectLesson={(lessonId) =>
            setScreen({
              screen: "lesson",
              bookId: screen.bookId,
              lessonId,
              editing: screen.editing,
            })
          }
          onSelectExam={(examId) =>
            setScreen({ screen: "exam", bookId: screen.bookId, examId })
          }
          // Cannot reject — see the My Books call site.
          onPlay={() => void playBook(screen.bookId)}
          onAsk={() =>
            setScreen({
              screen: "chat",
              bookId: screen.bookId,
              editing: screen.editing,
            })
          }
          onSources={() =>
            setScreen({
              screen: "sources",
              bookId: screen.bookId,
              back: { ...screen, atSettings: true },
            })
          }
          onEdit={
            canEdit(screen.bookId) && screen.editing !== true
              ? () => setScreen({ ...screen, editing: true })
              : undefined
          }
          onBack={onBack}
        />,
        { screen: "book", bookId: screen.bookId },
        routeSession !== null && bookScopeChanged(routeSession),
      );
    }

    if (screen.screen === "lesson") {
      const onBack = () => goToBook(screen.bookId, screen.editing);
      return inSession(
        <LessonScreen
          content={shown}
          lessonId={screen.lessonId}
          unitProgress={shownProgress}
          store={shownStore}
          onSelectUnit={(unitId) =>
            setScreen({
              screen: "unit",
              bookId: screen.bookId,
              lessonId: screen.lessonId,
              unitId,
              editing: screen.editing,
            })
          }
          onPracticeTask={(target) =>
            setScreen({
              screen: "task",
              bookId: screen.bookId,
              ...target,
              // Carried so Preview's Practice plays the draft (§1).
              editing: screen.editing,
            })
          }
          onAsk={() =>
            setScreen({
              screen: "chat",
              bookId: screen.bookId,
              lessonId: screen.lessonId,
              editing: screen.editing,
            })
          }
          onEdit={
            canEdit(screen.bookId) && screen.editing !== true
              ? () => setScreen({ ...screen, editing: true })
              : undefined
          }
          onBack={onBack}
        />,
        {
          screen: "lesson",
          bookId: screen.bookId,
          lessonId: screen.lessonId,
        },
        routeSession !== null &&
          lessonScopeChanged(routeSession, screen.lessonId),
      );
    }

    if (screen.screen === "unit") {
      const onBack = () =>
        setScreen({
          screen: "lesson",
          bookId: screen.bookId,
          lessonId: screen.lessonId,
          editing: screen.editing,
        });
      return inSession(
        <UnitScreenWithCheck
          store={shownStore}
          content={shown}
          unitId={screen.unitId}
          lookup={lookup}
          // Draft note text in edit mode; the module-global `getNoteMarkdown`
          // only knows what has been published (spec 0021-5 §2d).
          noteMarkdown={shownNoteMarkdown}
          onPractice={() =>
            setScreen({
              screen: "unit-session",
              bookId: screen.bookId,
              lessonId: screen.lessonId,
              unitId: screen.unitId,
              editing: screen.editing,
            })
          }
          onCheck={() =>
            setScreen({
              screen: "unit-check",
              bookId: screen.bookId,
              lessonId: screen.lessonId,
              unitId: screen.unitId,
              editing: screen.editing,
            })
          }
          onRecall={(recallUnitId) =>
            setScreen({
              screen: "recall-session",
              bookId: screen.bookId,
              lessonId: screen.lessonId,
              unitId: screen.unitId,
              recallUnitId,
              editing: screen.editing,
            })
          }
          onPinNote={(noteId) => {
            // Pinning = the note's first grade ("again" → due right away),
            // which is what enters it into the review queue.
            void recordGrade(
              progressStore,
              noteUnitId(noteId),
              recallQuality("again"),
              new Date(),
              shown.topic.domainId,
              schedulingConfig(),
            );
          }}
          isNotePinned={(noteId) =>
            progressStore
              .getItemState(noteUnitId(noteId))
              .then((state) => state !== null)
          }
          onEdit={
            canEdit(screen.bookId) && screen.editing !== true
              ? () => setScreen({ ...screen, editing: true })
              : undefined
          }
          onBack={onBack}
          onAsk={(page) => {
            setAskedFrom({ unitId: screen.unitId, page });
            setScreen({
              screen: "chat",
              bookId: screen.bookId,
              lessonId: screen.lessonId,
              unitId: screen.unitId,
              editing: screen.editing,
            });
          }}
          startAtEnd={screen.atEnd}
          startAtPage={
            screen.atPage ??
            (askedFrom?.unitId === screen.unitId ? askedFrom.page : undefined)
          }
        />,
        {
          screen: "unit",
          bookId: screen.bookId,
          lessonId: screen.lessonId,
          unitId: screen.unitId,
        },
        routeSession !== null && unitScopeChanged(routeSession, screen.unitId),
      );
    }

    if (screen.screen === "chat") {
      const { bookId, lessonId, unitId, editing } = screen;
      const from = {
        ...(lessonId === undefined
          ? { screen: "book" as const, bookId }
          : unitId === undefined
            ? { screen: "lesson" as const, bookId, lessonId }
            : { screen: "unit" as const, bookId, lessonId, unitId }),
        editing,
      };
      // Not before the lexicon is there: the draft is only half without it.
      const draft =
        routeSession?.lexiconLoaded === true && !routeSession.readOnly
          ? routeSession
          : null;
      return (
        <ChatScreen
          content={shown}
          lookup={lookup}
          scope={{ lessonId, unitId }}
          noteMarkdown={routeSession?.noteMarkdown ?? noteMarkdownOf(bookId)}
          isPrivate={isPrivateBook(bookId)}
          editing={
            canEdit(bookId)
              ? {
                  on: changingInChat,
                  onTab: (on) => setChatTab(on ? "change" : "ask"),
                  draft,
                  problem:
                    editSession.localChoice.s !== "none"
                      ? t(
                          "You have a saved suggestion for this Book. Decide in edit mode what happens to it.",
                        )
                      : routeSession?.readOnly === true
                        ? t("read-only: this document needs a newer app")
                        : (editSession.loadError ??
                          editSession.domainSlot.loadError),
                  onEdit: () => setScreen({ ...from, editing: true }),
                  review: screen.review,
                  onReview: (review) => setScreen({ ...screen, review }),
                  onAdd: (kept, credits, restoreChat) => {
                    const [first] = kept;
                    if (draft === null || first === undefined) {
                      return;
                    }
                    const before = { book: draft.book, domain: draft.domain };
                    const after = applyChanges(before, kept, credits);
                    replaceDocuments(draft, after);
                    setAdded({
                      before,
                      after,
                      count: kept.length,
                      restoreChat,
                    });
                    draft.setView(draft.canDiff ? "diff" : "edit");
                    // The review was scrolled to its last change.
                    window.scrollTo(0, 0);
                    setScreen({
                      screen: "unit",
                      bookId,
                      lessonId: first.lessonId,
                      unitId: first.unitId,
                      atPage: first.page,
                      editing: true,
                    });
                  },
                }
              : undefined
          }
          onOpen={(passage) =>
            setScreen({
              screen: "unit",
              bookId,
              lessonId: passage.lessonId,
              unitId: passage.unitId,
              atPage: passage.page,
              editing,
            })
          }
          onSources={() =>
            setScreen({ screen: "sources", bookId, back: screen })
          }
          onSettings={() => setScreen({ screen: "settings" })}
          onOnlineAi={() => setScreen({ screen: "online-ai", back: screen })}
          onPrivacy={() => setScreen({ screen: "privacy", back: screen })}
          onBack={() => setScreen(from)}
        />
      );
    }

    if (screen.screen === "sources") {
      const { bookId } = screen;
      const back = screen.back ?? { screen: "book" as const, bookId };
      return (
        <SourcesScreen
          bookId={bookId}
          bookTitle={shown.topic.title}
          isPrivate={isPrivateBook(bookId)}
          named={
            canEdit(bookId) ? shown.resources.map(({ title }) => title) : []
          }
          onBack={() => setScreen(back)}
        />
      );
    }

    if (screen.screen === "unit-session") {
      const unit = shown.units.find((u) => u.id === screen.unitId);
      if (unit === undefined) {
        return (
          <main>
            <p>{t("Unknown unit: {unitId}", { unitId: screen.unitId })}</p>
          </main>
        );
      }
      // A checkOnly unit's drill is empty (plan 0027 §12): land on the
      // unit's Check page instead of opening a session with nothing to
      // show. Gated on `hasCheck && drillItemIds empty`, not on "the drill
      // is empty" alone — a notes-only unit has an empty drill too, and its
      // only way forward is this very session's summary.
      if (
        checkTaskIds(unit, shown).length > 0 &&
        drillItemIds(unit, shown, lookup.domainContent.domain.exercises)
          .length === 0
      ) {
        setScreen({
          screen: "unit",
          bookId: screen.bookId,
          lessonId: screen.lessonId,
          unitId: screen.unitId,
          atPage: "check",
          editing: screen.editing,
        });
        return <p>{t("Loading…")}</p>;
      }
      const onDone = () => {
        reloadUnitProgress();
        setScreen({
          screen: "unit",
          bookId: screen.bookId,
          lessonId: screen.lessonId,
          unitId: screen.unitId,
        });
      };
      // Same exit as `onDone`, but lands on the trail's last content page —
      // the one the learner swiped forward from (owner request).
      const onSwipeBack = () => {
        reloadUnitProgress();
        setScreen({
          screen: "unit",
          bookId: screen.bookId,
          lessonId: screen.lessonId,
          unitId: screen.unitId,
          atEnd: true,
        });
      };
      return withSessionEdit(
        <UnitSession
          store={shownStore}
          content={shown}
          unit={unit}
          lookup={lookup}
          pinnedUnitIds={pinnedUnitIds}
          onTogglePin={(unitIds) => {
            togglePinnedUnits(shown.topic.domainId, unitIds);
            setPinEpoch((epoch) => epoch + 1);
          }}
          canEdit={canEdit(screen.bookId)}
          onOpenEdit={openSessionEdit}
          onDone={onDone}
          onSwipeBack={onSwipeBack}
          nextAction={ordinaryNextAction(screen)}
          onTakeCheck={() =>
            setScreen({
              screen: "unit-check",
              bookId: screen.bookId,
              lessonId: screen.lessonId,
              unitId: screen.unitId,
              editing: screen.editing,
            })
          }
        />,
      );
    }

    if (screen.screen === "unit-check") {
      const unit = shown.units.find((u) => u.id === screen.unitId);
      if (unit === undefined) {
        return (
          <main>
            <p>{t("Unknown unit: {unitId}", { unitId: screen.unitId })}</p>
          </main>
        );
      }
      const onDone = () => {
        reloadUnitProgress();
        setScreen({
          screen: "unit",
          bookId: screen.bookId,
          lessonId: screen.lessonId,
          unitId: screen.unitId,
        });
      };
      return withSessionEdit(
        <CheckSession
          content={shown}
          unit={unit}
          lookup={lookup}
          onDone={onDone}
          onPractice={() =>
            setScreen({
              screen: "unit-session",
              bookId: screen.bookId,
              lessonId: screen.lessonId,
              unitId: screen.unitId,
              editing: screen.editing,
            })
          }
          nextAction={ordinaryNextAction(screen)}
        />,
      );
    }

    if (screen.screen === "lesson-summary") {
      const onBack = () => goToBook(screen.bookId);
      return (
        <LessonSummaryScreen
          content={shown}
          lessonId={screen.lessonId}
          unitProgress={unitProgress}
          store={progressStore}
          onNext={(target) =>
            setScreen({
              screen: "unit",
              bookId: screen.bookId,
              lessonId: target.lessonId,
              unitId: target.unitId,
            })
          }
          onBack={onBack}
        />
      );
    }

    if (screen.screen === "exam") {
      const exam = shown.exams.find((e) => e.id === screen.examId);
      if (exam === undefined) {
        return (
          <main>
            <p>{t("Unknown exam: {examId}", { examId: screen.examId })}</p>
          </main>
        );
      }
      const onBack = () => goToBook(screen.bookId);
      const onOpenIntro = () =>
        setScreen({
          screen: "exam",
          bookId: screen.bookId,
          examId: screen.examId,
        });
      // Review mode (plan 0027 §6 amendment): the exam's questions, untimed,
      // immediate feedback, writing nothing — same mechanism as Preview
      // (spec 0021-9 §1), a session run against the no-op store.
      if (screen.review === true) {
        return (
          <ExamReviewSession
            content={shown}
            exam={exam}
            lookup={lookup}
            onDone={onOpenIntro}
          />
        );
      }
      // The report's "practise what you missed" (plan 0027 §6): an ordinary
      // practice session over exactly those tasks, grading into SRS
      // normally. This is the ONLY path by which anything an exam touched
      // reaches the scheduler — the exam run itself writes no SM-2 state, no
      // `bb.attempted` entry and no streak day.
      if (screen.practiceTaskIds !== undefined) {
        const known = screen.practiceTaskIds.filter((taskId) =>
          shown.tasks.some((task) => task.id === taskId),
        );
        if (known.length === 0) {
          return (
            <main>
              <p>{t("Those questions are no longer in this Book.")}</p>
            </main>
          );
        }
        return (
          <ExamPracticeSession
            content={shown}
            lookup={lookup}
            taskIds={known}
            onDone={() => {
              reloadUnitProgress();
              setScreen({ ...screen, practiceTaskIds: undefined });
            }}
          />
        );
      }
      return (
        <ExamScreen
          content={shown}
          exam={exam}
          questionIndex={screen.questionIndex}
          atEnd={screen.atEnd}
          onOpenQuestion={(index) =>
            setScreen({ ...screen, questionIndex: index, atEnd: undefined })
          }
          onOpenIntro={onOpenIntro}
          onOpenReport={() =>
            setScreen({ ...screen, questionIndex: undefined, atEnd: true })
          }
          onPracticeMissed={(taskIds) =>
            setScreen({ ...screen, practiceTaskIds: taskIds })
          }
          onReview={() => setScreen({ ...screen, review: true })}
          onBack={onBack}
        />
      );
    }

    if (screen.screen === "recall-session") {
      const linkedUnit = shown.units.find((u) => u.id === screen.recallUnitId);
      if (linkedUnit === undefined) {
        return (
          <main>
            <p>
              {t("Unknown unit: {recallUnitId}", {
                recallUnitId: screen.recallUnitId,
              })}
            </p>
          </main>
        );
      }
      const onDone = () =>
        setScreen({
          screen: "unit",
          bookId: screen.bookId,
          lessonId: screen.lessonId,
          unitId: screen.unitId,
        });
      return (
        <RecallSession
          store={shownStore}
          content={shown}
          linkedUnit={linkedUnit}
          lookup={lookup}
          onDone={onDone}
        />
      );
    }

    // screen.screen === "task"
    const task = shown.tasks.find((t) => t.id === screen.taskId);
    if (task === undefined) {
      return (
        <main>
          <p>{t("Unknown task: {taskId}", { taskId: screen.taskId })}</p>
        </main>
      );
    }
    const onTaskDone = () => {
      reloadUnitProgress();
      setScreen({
        screen: "unit",
        bookId: screen.bookId,
        lessonId: screen.lessonId,
        unitId: screen.unitId,
      });
    };
    return withSessionEdit(
      <TaskSession
        store={shownStore}
        content={shown}
        lookup={lookup}
        task={task}
        canEdit={canEdit(screen.bookId)}
        onOpenEdit={openSessionEdit}
        onDone={onTaskDone}
      />,
    );
  }

  // screen.screen is "review" — the only domain-scoped screen left.
  if (domainContent === null || domainBooksContent.length === 0) {
    return <p>{t("Loading…")}</p>;
  }
  const lookup: TapLookup = {
    domainContent,
    listStore: vocabListStore,
    userEntryStore,
    onWordsChanged: () => setDomainEpoch((epoch) => epoch + 1),
  };

  const onReviewDone = () => setScreen({ screen: "books" });
  return withSessionEdit(
    <ReviewSession
      domainContent={domainContent}
      booksContent={domainBooksContent}
      store={progressStore}
      lookup={lookup}
      // A private Book owns its Domain exclusively (plan 0017 decision 2),
      // so a review over that Domain pools only that Book's items — the ✎
      // is ungated for it exactly as it is on the Book/Lesson/Unit screens.
      canEdit={
        isAuthor ||
        domainBooksContent.some((bookContent) =>
          isPrivateBook(bookContent.topic.id),
        )
      }
      onOpenEdit={openSessionEdit}
      onDone={onReviewDone}
    />,
  );
}
