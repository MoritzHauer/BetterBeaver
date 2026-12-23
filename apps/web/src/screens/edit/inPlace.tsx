import type { Item, ItemKind, TaskType } from "@betterbeaver/schema";
import { DOMAIN_ENTRY_KIND, domainSchema } from "@betterbeaver/schema";
import type { Problem } from "@betterbeaver/engine";
import {
  moveId,
  removeEntity,
  removeFamily,
  removeNote,
  setNote,
  upsertDomainEntry,
  upsertEntity,
  upsertFamily,
} from "@betterbeaver/engine";
import { type PickerOption, optionsFrom } from "../entityPicker";
import { newEntityId } from "../../content/entity-ids";
import { newPrivateId } from "../../content/private-ids";
import type { LexiconAccess, NoteAsset } from "../../components/NoteEditor";
import type { AssetView } from "./AssetsManager";
import type { EditSessionValue } from "./EditSessionContext";
import { type Entity, firstResourceId } from "./types";
import { t } from "../../i18n";

/** Shared support for editing the learner screens in place (plan 0021 �§3).
 * The mutations live here, not in the screens: every one of them has to pick
 * the right document and go through `documentEdit`'s ops, and none of that
 * is presentation. Slice 7 extends this for Book and Lesson. */

const obj = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};

const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/**
 * A quiet marker, never an error dialog (spec 0021-6 �§3). No `aria-invalid`:
 * a field the author is still filling in is not invalid, it is unfinished,
 * and announcing it as an error on every keystroke would be worse than
 * saying nothing.
 */
export function ProblemMarker({ problems }: { problems: Problem[] }) {
  if (problems.length === 0) {
    return null;
  }
  return (
    <span className="problem-marker">
      <span aria-hidden="true">⚠</span>{" "}
      {problems.map((problem) => problem.message).join(" · ")}
    </span>
  );
}

/** The two marker lookups every in-place screen needs (�§3): field-level
 * problems carry a dotted `path`, entity-level ones carry none. */
interface ProblemViews {
  fieldProblems: (id: string, path: string) => Problem[];
  entityProblems: (id: string) => Problem[];
}

function problemViews(session: EditSessionValue): ProblemViews {
  const of = (id: string) => session.problemsByEntity.get(id) ?? [];
  return {
    fieldProblems: (id, path) => of(id).filter((p) => p.path === path),
    entityProblems: (id) => of(id).filter((p) => p.path === undefined),
  };
}

export interface UnitEditOps extends ProblemViews {
  /** The unit as it is stored, not as `draftContent` coerced it — every
   * write starts from this so nothing the adapter dropped is lost. */
  rawUnit: Entity;
  /** Whether this id is a Book-owned item (vs a lexicon entry the unit
   * merely references, vs neither). */
  isBookItem: (id: string) => boolean;
  isLexiconEntry: (id: string) => boolean;
  /** Editable at all: a lexicon row is read-only when the Book points at a
   * lexicon this user does not maintain (slice 5 §4), and an id in neither
   * document has nothing to write to. */
  canEditRow: (id: string) => boolean;
  raw: (id: string) => Entity | undefined;
  /** A stored payload field, read off the raw entity rather than the
   * coerced one, so an input shows exactly what will be written back. */
  payloadValue: (id: string, ...path: string[]) => string;
  problemsFor: (id: string) => Problem[];
  patchUnit: (next: Entity) => void;
  /** Writes one item/entry back to whichever document owns it. */
  patchEntity: (next: Entity) => void;
  /** Delete (Book-owned) or unlink (lexicon entry) — never the other way
   * round, or taking a word out of one unit deletes it from every Book that
   * shares the lexicon. */
  removeRow: (id: string) => void;
  removeLabel: (id: string) => string;
  moveRow: (id: string, delta: -1 | 1) => void;
  /** Creates an empty **Book-owned** item of `kind` and appends it to
   * `unit.itemIds`. Empty on purpose (§2e): the new row carries problem
   * markers straight away, which is the design, not a bug to pre-empt. */
  addItem: (kind: ItemKind) => void;
  /** Creates an empty **lexicon entry**, of whichever kind this domain
   * holds, and references it from the unit. Two controls rather than one
   * smart one (§2e): Concepts and Examples always create Book items, and a
   * new word always belongs to the lexicon. */
  addEntry: () => void;
  addNote: () => void;
  setNoteMarkdown: (stem: string, markdown: string) => void;
  removeNoteByStem: (stem: string) => void;
  /** The `Аү` sheet's dependencies (spec 0021-3), or undefined when this
   * Book's lexicon could not be parsed. */
  lexicon: LexiconAccess | undefined;
  /** Which kind a new lexicon entry has to be — `validate.ts` enforces that
   * it matches the domain's own kind (lexeme for a language domain, concept
   * for a general one). `undefined` when the lexicon could not be parsed, so
   * no page offers `+ word` at all. */
  entryKind: ItemKind | undefined;
  /** False when the Book points at a lexicon this user does not maintain
   * (slice 5 §4): its rows render read-only and no add control is offered. */
  canEditLexicon: boolean;
  /** For a note's `+ image` picker; images only, since a figure's stem
   * validates against `imageStemSet` (spec 0021-2 §2d). */
  imageAssets: NoteAsset[];
  uploadAsset: ((file: File) => Promise<void>) | undefined;
  /** The Book's `resources`, raw — the pool behind every row's Source
   * control, and behind a lexicon entry's too (`validate.ts:785` resolves an
   * entry's `sourceRef` against the *Book's* resources, spec 0021-8 §2b). */
  resources: Entity[];
  /** The asset pool this row's refs validate against (§2c): the Book's for a
   * book item, the lexicon's for a lexicon entry. Offering the wrong one
   * authors a ref that passes the picker and fails publish. */
  assetsFor: (id: string, kind: "audio" | "image") => AssetView[];
  /** Uploads land in the **Book's** prefix, so a lexicon entry's row gets no
   * uploader — only the lexicon's already-uploaded assets. */
  uploadAssetFor: (id: string) => ((file: File) => Promise<void>) | undefined;
  /** Read raw, not off `draftContent`'s unit: a task the adapter dropped for
   * being unparseable still has to be reachable on the page that exists to
   * fix or delete it. */
  taskIds: string[];
  rawTask: (id: string) => Entity | undefined;
  patchTask: (next: Entity) => void;
  /** Creates the exercise and appends it to `unit.taskIds` in one change
   * (§1a) — two `changeBook`s would drop the first. */
  addTask: (type: TaskType, itemIds: string[]) => void;
  /** `removeEntity` strips it from `unit.taskIds` too (§1b). */
  removeTask: (id: string) => void;
}

/**
 * Everything the Unit screen needs to edit itself, or `null` in learner
 * mode. Not a hook: it runs during render off the session value and holds
 * no state of its own.
 */
export function unitEditOps(
  session: EditSessionValue | null,
  unitId: string,
): UnitEditOps | null {
  // Preview and Diff render the learner screens read-only (spec 0021-9
  // §1, §3): returning null here is what makes every editable surface fall
  // back to its learner branch, without a third branch in any screen.
  if (session === null || session.view !== "edit") {
    return null;
  }
  const book = session.book;
  const domain = session.domain;
  const rawUnit = (book.units as Entity[]).find((u) => u.id === unitId) ?? {
    id: unitId,
  };
  const bookItems = book.items as Entity[];
  const entries = domain.entries as Entity[];
  const bookItemIds = new Set(bookItems.map((i) => i.id));
  const entryIds = new Set(entries.map((e) => e.id));
  const bookCode =
    typeof (book.topic as Entity).code === "string"
      ? ((book.topic as Entity).code as string)
      : "";
  const parsedDomain = domainSchema.safeParse(domain.domain);
  const domainEntity = parsedDomain.success ? parsedDomain.data : undefined;

  const isBookItem = (id: string) => bookItemIds.has(id);
  const isLexiconEntry = (id: string) => entryIds.has(id);

  const patchUnit = (next: Entity) =>
    session.changeBook(upsertEntity(book, "units", next));

  const setItemIds = (ids: string[]) => patchUnit({ ...rawUnit, itemIds: ids });

  return {
    rawUnit,
    isBookItem,
    isLexiconEntry,
    canEditRow: (id) =>
      isBookItem(id) || (isLexiconEntry(id) && session.canEditLexicon),
    raw: (id) =>
      bookItems.find((i) => i.id === id) ?? entries.find((e) => e.id === id),
    payloadValue: (id, ...path) => {
      const entity =
        bookItems.find((i) => i.id === id) ?? entries.find((e) => e.id === id);
      let current: unknown = obj(entity?.payload);
      for (const key of path) {
        current = obj(current)[key];
      }
      return typeof current === "string" ? current : "";
    },
    problemsFor: (id) => session.problemsByEntity.get(id) ?? [],
    ...problemViews(session),
    patchUnit,
    patchEntity: (next) => {
      // An id in neither document is a dangling `itemIds` reference, which
      // is routine mid-edit. Writing it anywhere would silently *create* the
      // entity in whichever document guessed first, so do nothing — the row
      // renders read-only and the reference checker already names it.
      if (isBookItem(next.id)) {
        session.changeBook(upsertEntity(book, "items", next));
      } else if (isLexiconEntry(next.id) && session.canEditLexicon) {
        session.changeDomain(upsertDomainEntry(domain, next));
      }
    },
    removeRow: (id) => {
      if (isBookItem(id)) {
        // `removeEntity` strips every reference across the document too —
        // removing it from `itemIds` by hand would orphan the entity.
        session.changeBook(removeEntity(book, "items", id));
        return;
      }
      setItemIds(list(rawUnit.itemIds).filter((x) => x !== id));
    },
    removeLabel: (id) => (isBookItem(id) ? t("Delete") : t("Unlink")),
    moveRow: (id, delta) =>
      setItemIds(moveId(list(rawUnit.itemIds), id, delta)),
    addItem: (kind) => {
      // One `changeBook`, not two: the second would start from the stale
      // `book` this closure captured and drop the item the first just added.
      const id = newEntityId(bookCode);
      const withItem = upsertEntity(book, "items", {
        id,
        kind,
        sourceRef: firstResourceId(book),
        payload: {},
      });
      session.changeBook(
        upsertEntity(withItem, "units", {
          ...rawUnit,
          itemIds: [...list(rawUnit.itemIds), id],
        }),
      );
    },
    addEntry: () => {
      if (domainEntity === undefined || !session.canEditLexicon) {
        return;
      }
      // `validate.ts` requires every entry to match
      // `DOMAIN_ENTRY_KIND[domain.kind]`, so there is no kind to offer.
      const id = newEntityId(domainEntity.code);
      session.changeDomain(
        upsertDomainEntry(domain, {
          id,
          kind: DOMAIN_ENTRY_KIND[domainEntity.kind],
          sourceRef: firstResourceId(book),
          payload: {},
        }),
      );
      // A different document, so this second write is independent — unlike
      // `addItem`, where both halves land in the Book.
      setItemIds([...list(rawUnit.itemIds), id]);
    },
    addNote: () => {
      const stem = newPrivateId();
      // Seed the heading a note is titled by. Without it a brand-new note
      // has no `# ` line, so every list labels it by its stem — a UUID since
      // spec 0018 generated ids.
      const withNote = setNote(book, stem, `# ${t("New note")}\n\n`);
      session.changeBook(
        upsertEntity(withNote, "units", {
          ...rawUnit,
          noteIds: [...list(rawUnit.noteIds), `${bookCode}-note-${stem}`],
        }),
      );
    },
    setNoteMarkdown: (stem, markdown) =>
      session.changeBook(setNote(book, stem, markdown)),
    // `removeNote` deletes the note *and* strips its derived id from every
    // unit's `noteIds`.
    removeNoteByStem: (stem) => session.changeBook(removeNote(book, stem)),
    lexicon:
      domainEntity !== undefined
        ? {
            entries,
            domain: domainEntity,
            domainCode: domainEntity.code,
            sourceRef: firstResourceId(book),
            ...(session.canEditLexicon
              ? {
                  onAddEntry: (entry: Item) =>
                    session.changeDomain(upsertDomainEntry(domain, entry)),
                }
              : {}),
          }
        : undefined,
    entryKind:
      domainEntity !== undefined
        ? DOMAIN_ENTRY_KIND[domainEntity.kind]
        : undefined,
    canEditLexicon: session.canEditLexicon,
    imageAssets: session.assets.filter((asset) => asset.kind === "image"),
    uploadAsset: session.uploadAsset,
    resources: (book.resources as Entity[] | undefined) ?? [],
    assetsFor: (id, kind) =>
      (isLexiconEntry(id) ? session.lexiconAssets : session.assets).filter(
        (asset) => asset.kind === kind,
      ),
    uploadAssetFor: (id) =>
      isLexiconEntry(id) ? undefined : session.uploadAsset,
    taskIds: list(rawUnit.taskIds),
    rawTask: (id) => (book.tasks as Entity[]).find((t) => t.id === id),
    patchTask: (next) => session.changeBook(upsertEntity(book, "tasks", next)),
    addTask: (type, itemIds) => {
      const id = newEntityId(bookCode);
      const withTask = upsertEntity(book, "tasks", { id, type, itemIds });
      session.changeBook(
        upsertEntity(withTask, "units", {
          ...rawUnit,
          taskIds: [...list(rawUnit.taskIds), id],
        }),
      );
    },
    removeTask: (id) => session.changeBook(removeEntity(book, "tasks", id)),
  };
}

export interface BookEditOps extends ProblemViews {
  /** The Book's own entity (`topic`), as stored. */
  rawBook: Entity;
  /** A private Book can never reach the app's public assets, so it is never
   * offered the cover-art toggle (§1a). */
  isPrivate: boolean;
  patchBook: (next: Entity) => void;
  rawLesson: (id: string) => Entity | undefined;
  patchLesson: (next: Entity) => void;
  moveLesson: (id: string, delta: -1 | 1) => void;
  removeLesson: (id: string) => void;
  addLesson: () => void;
  /** Spec 0021-8 §2a. `resources` is a field of the Book, shared across
   * every unit, which is why Sources lives here and not on the Unit trail. */
  resources: Entity[];
  patchResource: (next: Entity) => void;
  addResource: () => void;
  removeResource: (id: string) => void;
  /** How many items and lexicon entries point at this resource — the count
   * the delete confirm warns with (§2a). Entries count too: an entry's
   * `sourceRef` resolves against the *Book's* resources
   * (`validate.ts:785`), a genuine cross-document coupling. */
  sourceRefCount: (id: string) => number;
  // ---- The lexicon's own Book-level settings (spec 0021-11 §1). ----
  // `DomainEditor` was the only surface for these three, and each has a
  // learner rendering, so deleting it without them strands shipped
  // behaviour. They live on the Book screen for the reason Sources does:
  // they belong to the whole Book, not to one unit.
  /** False when the Book points at a lexicon this user does not maintain
   * (slice 5 §4) — every control below is then hidden, not disabled. */
  canEditLexicon: boolean;
  /** Writes the Book's title **and its lexicon's** (decision 11: the two are
   * one thing, and the lexicon is never named in the UI). The domain's own
   * `title` is what `VocabularyScreen`'s heading shows, so leaving it behind
   * would strand a rename halfway. */
  setTitle: (title: string) => void;
  /** BCP-47 tag; drives read-aloud (TTS) for every word in this lexicon
   * (`UnitScreen:710`, `VocabularyScreen:242`). Absent on a Book created
   * in-app, so without this control no new Book can ever speak. */
  readAloudLang: string;
  setReadAloudLang: (lang: string) => void;
  /** Word families — `VocabularyScreen`'s "Word families" section, whose
   * only authoring surface was `DomainEditor`'s family view. */
  families: Entity[];
  /** The lexicon's entries as picker options, for a family's member list. */
  entryOptions: PickerOption[];
  patchFamily: (next: Entity) => void;
  addFamily: () => void;
  dropFamily: (id: string) => void;
}

/** The Book screen's half of �§1, or `null` in learner mode. */
export function bookEditOps(
  session: EditSessionValue | null,
): BookEditOps | null {
  // Preview and Diff render the learner screens read-only (spec 0021-9
  // §1, §3): returning null here is what makes every editable surface fall
  // back to its learner branch, without a third branch in any screen.
  if (session === null || session.view !== "edit") {
    return null;
  }
  const book = session.book;
  const topic = obj(book.topic) as Entity;
  const bookCode = typeof topic.code === "string" ? topic.code : "";
  const lessons = book.lessons as Entity[];
  const patchBook = (next: Entity) =>
    session.changeBook({ ...book, topic: next });

  const domain = session.domain;
  const domainEntity = obj(domain.domain) as Entity;
  const domainCode =
    typeof domainEntity.code === "string" ? domainEntity.code : "";
  const patchDomain = (next: Entity) =>
    session.changeDomain({ ...domain, domain: next });

  return {
    rawBook: topic,
    isPrivate: session.mode === "private",
    ...problemViews(session),
    patchBook,
    rawLesson: (id) => lessons.find((l) => l.id === id),
    patchLesson: (next) =>
      session.changeBook(upsertEntity(book, "lessons", next)),
    moveLesson: (id, delta) =>
      patchBook({
        ...topic,
        lessonIds: moveId(list(topic.lessonIds), id, delta),
      }),
    // `removeEntity` strips the id from `topic.lessonIds` and every other
    // reference; doing it by hand would orphan the lesson.
    removeLesson: (id) => session.changeBook(removeEntity(book, "lessons", id)),
    addLesson: () => {
      // One `changeBook`: the entity and the reference land together, or the
      // second write starts from this closure's stale `book`.
      const id = newEntityId(bookCode);
      const withLesson = upsertEntity(book, "lessons", {
        id,
        // A `topicId` that doesn't match its Book is validator class (a).
        topicId: typeof topic.id === "string" ? topic.id : "",
        title: "",
        goal: "",
        unitIds: [],
      });
      session.changeBook({
        ...withLesson,
        topic: { ...topic, lessonIds: [...list(topic.lessonIds), id] },
      });
    },
    resources: (book.resources as Entity[] | undefined) ?? [],
    patchResource: (next) =>
      session.changeBook(upsertEntity(book, "resources", next)),
    addResource: () =>
      session.changeBook(
        upsertEntity(book, "resources", {
          id: newEntityId(bookCode),
          title: "",
          path: "",
        }),
      ),
    // Not cascaded on purpose (§2a): `removeEntity` strips id *arrays*, and
    // a `sourceRef` is a scalar, so the items pointing here keep pointing
    // here and fail at publish. Silently repointing them would be worse.
    removeResource: (id) =>
      session.changeBook(removeEntity(book, "resources", id)),
    sourceRefCount: (id) =>
      [
        ...((book.items as Entity[] | undefined) ?? []),
        ...((session.domain.entries as Entity[] | undefined) ?? []),
      ].filter((entity) => entity.sourceRef === id).length,
    canEditLexicon: session.canEditLexicon,
    setTitle: (title) => {
      patchBook({ ...topic, title });
      // Two documents, two slots, so both writes land — unlike the
      // same-document pairs above, which have to go in one `changeBook`.
      if (session.canEditLexicon) {
        patchDomain({ ...domainEntity, title });
      }
    },
    readAloudLang:
      typeof domainEntity.readAloudLang === "string"
        ? domainEntity.readAloudLang
        : "",
    // `.min(1).optional()`: cleared has to mean the key is *gone*, not `""`,
    // which is exactly what `withOptionalKey` is for.
    setReadAloudLang: (lang) =>
      patchDomain(withOptionalKey(domainEntity, "readAloudLang", lang)),
    families: (domain.families as Entity[] | undefined) ?? [],
    entryOptions: optionsFrom((domain.entries as Entity[] | undefined) ?? []),
    patchFamily: (next) => session.changeDomain(upsertFamily(domain, next)),
    addFamily: () =>
      session.changeDomain(
        upsertFamily(domain, {
          id: newEntityId(domainCode),
          name: "",
          entryIds: [],
        }),
      ),
    // Named `dropFamily`, not `removeFamily`: the engine op of that name is
    // imported here, and shadowing it inside the returned object literal
    // reads as a recursive call at every future edit.
    dropFamily: (id) => session.changeDomain(removeFamily(domain, id)),
  };
}

export interface LessonEditOps extends ProblemViews {
  rawLesson: Entity;
  patchLesson: (next: Entity) => void;
  rawUnit: (id: string) => Entity | undefined;
  patchUnit: (next: Entity) => void;
  moveUnit: (id: string, delta: -1 | 1) => void;
  removeUnit: (id: string) => void;
  addUnit: () => void;
}

/** The Lesson screen's half of §2, or `null` in learner mode. */
export function lessonEditOps(
  session: EditSessionValue | null,
  lessonId: string,
): LessonEditOps | null {
  // Preview and Diff render the learner screens read-only (spec 0021-9
  // §1, §3): returning null here is what makes every editable surface fall
  // back to its learner branch, without a third branch in any screen.
  if (session === null || session.view !== "edit") {
    return null;
  }
  const book = session.book;
  const topic = obj(book.topic) as Entity;
  const bookCode = typeof topic.code === "string" ? topic.code : "";
  const rawLesson = (book.lessons as Entity[]).find(
    (l) => l.id === lessonId,
  ) ?? { id: lessonId };
  const patchLesson = (next: Entity) =>
    session.changeBook(upsertEntity(book, "lessons", next));

  return {
    rawLesson,
    ...problemViews(session),
    patchLesson,
    rawUnit: (id) => (book.units as Entity[]).find((u) => u.id === id),
    patchUnit: (next) => session.changeBook(upsertEntity(book, "units", next)),
    moveUnit: (id, delta) =>
      patchLesson({
        ...rawLesson,
        unitIds: moveId(list(rawLesson.unitIds), id, delta),
      }),
    removeUnit: (id) => session.changeBook(removeEntity(book, "units", id)),
    addUnit: () => {
      const id = newEntityId(bookCode);
      const withUnit = upsertEntity(book, "units", {
        id,
        // Must match the owning lesson: a mismatch is validator class (a),
        // and a unit no lesson lists is class (d).
        lessonId,
        title: "",
        goal: "",
        itemIds: [],
        taskIds: [],
        noteIds: [],
      });
      session.changeBook(
        upsertEntity(withUnit, "lessons", {
          ...rawLesson,
          unitIds: [...list(rawLesson.unitIds), id],
        }),
      );
    },
  };
}

/** Immutable set of one `payload` field. An empty value **deletes** the
 * key, the same rule `fields.tsx`'s `setPath` follows, and it is load-bearing
 * twice over: zod's `optional()` expects an absent key rather than `""` (so
 * slice 8's optional refs stay absent), and every payload string is a bare
 * `z.string()` — which accepts `""` — so keeping the key would mean clearing
 * a required field showed *no* problem marker at all. The input stays
 * mounted either way; `payloadValue` reads a missing key as `""`. */
export function withPayload(
  entity: Entity,
  path: [string] | [string, string],
  value: string,
): Entity {
  const payload = obj(entity.payload);
  const set = (into: Record<string, unknown>, key: string) => {
    const next = { ...into };
    if (value === "") {
      delete next[key];
    } else {
      next[key] = value;
    }
    return next;
  };
  if (path.length === 1) {
    return { ...entity, payload: set(payload, path[0]) };
  }
  // Emptying every field of a nested object deletes the object too, for the
  // same reason its keys go: `lexeme.example` is
  // `z.object({text, translation}).optional()`, so `{}` is *invalid* where
  // absent is fine — clearing both halves would otherwise leave a problem
  // marker the author has no way to clear.
  const nested = set(obj(payload[path[0]]), path[1]);
  const next = { ...payload, [path[0]]: nested };
  if (Object.keys(nested).length === 0) {
    delete next[path[0]];
  }
  return { ...entity, payload: next };
}

/** Reads a payload array key off the raw entity — `[]` when absent or not an
 * array. The elements stay `unknown`: this is the working document, where a
 * `components` entry may be half-typed or not an object at all, and only the
 * caller knows which key it is about to read out of one. */
export function payloadList(entity: Entity, key: string): unknown[] {
  const value = obj(entity.payload)[key];
  return Array.isArray(value) ? value : [];
}

/** Writes a payload array key, **deleting** it when the array is empty — the
 * same absent-not-empty rule `withPayload` follows, for the same `optional()`
 * reason, and load-bearing for `variants` in particular: validator class (ab)
 * errors on `variants` present without `bound`, so a leftover `[]` after the
 * author removes the last allomorph is a problem marker with no control left
 * to clear it. */
export function withPayloadList(
  entity: Entity,
  key: string,
  values: unknown[],
): Entity {
  const payload = { ...obj(entity.payload) };
  if (values.length === 0) {
    delete payload[key];
  } else {
    payload[key] = values;
  }
  return { ...entity, payload };
}

/** Sets an optional top-level key, or **deletes** it when the value is
 * empty (`undefined`, `""` or `false`). Deleting is the whole point: zod's
 * `optional()` expects the key absent, and an `undefined` value survives in
 * memory while vanishing across the JSON round-trip to localStorage / the
 * private store, leaving the live document and its persisted copy
 * disagreeing. The form editor recorded the same trap for
 * `unlocksAfterUnitId`; `icon` and `hasCoverArt` need it too. */
export function withOptionalKey(
  entity: Entity,
  key: string,
  value: string | boolean | undefined,
): Entity {
  const next = { ...entity };
  if (value === undefined || value === "" || value === false) {
    delete next[key];
  } else {
    next[key] = value;
  }
  return next;
}
