import {
  type Item,
  type ItemKind,
  RECOGNIZE_DISTRACTOR_COUNT,
  TASK_ALLOWED_ITEM_KINDS,
  TASK_NEEDS_DISTRACTORS,
  TASK_REQUIRED_ASSET,
  TASK_TYPES,
  type TaskType,
  parseClozeMarkup,
  hasGenericPresentation,
  isQuestionTaskType,
  type QuestionTaskType,
  questionTaskType,
  recognizePrompt,
  sentenceTokens,
  stripClozeMarkup,
} from "@betterbeaver/schema";
import { exerciseName } from "../../exerciseNames";
import { t } from "../../i18n";

/**
 * Which exercises a unit can actually support, and why the rest cannot
 * (spec 0021-8 §1a). A fold over the catalogue tables in `entities.ts`, run
 * against one unit's items.
 *
 * **The point of this module is that no publish error can originate here.**
 * Every rule `checkReferences` applies to a task lives in `exerciseProblem`
 * below, once — if a fold produces a task the validator then rejects, the
 * fold is wrong. `UnitScreen.exercises.test.tsx` pins that as its contract
 * test: creating any offered exercise must not grow `checkReferences`'
 * error set.
 *
 * Beyond the seven checks §1a enumerates, three more are enforced, because
 * §1a's own contract requires them and the spec's list simply missed them
 * (recorded back into the spec's "A refinement to the plan" section):
 * class (q)'s >= 3 tokens for scramble/build, class (m)'s at-least-one-blank
 * for cloze, and class (p)'s prompt-uniqueness/upper bound applied to the
 * *pre-fill* rather than only to the offer — a unit of six words would
 * otherwise create an invalid `matching` task on the first tap.
 */

/** Class (p): a matching task's upper bound (`validate.ts:508`). */
const MATCHING_MAX = 5;
const MATCHING_MIN = 2;

/** How each item kind is named to an author. "Task" is never one of them
 * (§1c) and neither is "lexeme". */
const KIND_PLURAL: Record<ItemKind, string> = {
  lexeme: t("words"),
  concept: t("concepts"),
  sentence: t("sentences"),
  pair: t("pairs"),
  question: t("questions"),
};
const KIND_SINGULAR: Record<ItemKind, string> = {
  lexeme: t("word"),
  concept: t("concept"),
  sentence: t("sentence"),
  pair: t("pair"),
  question: t("question"),
};

/** An exercise the author could add, or a greyed row saying why not. */
export interface ExerciseOffer {
  type: TaskType;
  /** The single kind this row builds over, or `null` when the unit holds
   * none of the kinds this type accepts at all. */
  kind: ItemKind | null;
  /** What creating it would pre-fill; empty whenever `reason` is set. */
  itemIds: string[];
  /** `null` when it can be built; otherwise the reason, in the author's
   * words, shown next to the greyed row. */
  reason: string | null;
}

/**
 * One item, named for an author (§1b: display text, never an id).
 *
 * Not `itemDisplayText`/`recognizePrompt`: both **throw permanently** on a
 * `pair` and on a `question`, and a `minimal-pair` exercise's item pool is
 * exactly pairs (a question type's exactly questions) — calling either
 * here would white-screen the page.
 */
export function itemLabel(item: Item): string {
  switch (item.kind) {
    case "lexeme":
      return `${item.payload.script} · ${item.payload.gloss}`;
    case "concept":
      return item.payload.term;
    case "sentence":
      return stripClozeMarkup(item.payload.text);
    case "pair":
      return `${item.payload.a.script} / ${item.payload.b.script}`;
    case "question":
      return item.payload.stem;
  }
}

/** A one-line label for a whole exercise — "Recognize · 5 words" — for the
 * list rows and the delete confirm (§1b: never by id). */
export function exerciseLabel(type: TaskType, items: Item[]): string {
  const kind = items[0]?.kind;
  const noun =
    kind === undefined
      ? t("items")
      : items.length === 1
        ? KIND_SINGULAR[kind]
        : KIND_PLURAL[kind];
  return `${exerciseName(type)} · ${items.length} ${noun}`;
}

/** Class (n), audio half. `pair` and `question` are exempt exactly as the
 * validator's own class (n) task loop is: a pair's audio lives on its two
 * sides, a question carries none at all, and neither kind's task types
 * require an asset. */
function hasAudio(item: Item): boolean {
  return !hasGenericPresentation(item) || item.payload.audioRef !== undefined;
}

/** Class (n), image half — `sentence` is exempt too. */
function hasImage(item: Item): boolean {
  return (
    !hasGenericPresentation(item) ||
    item.kind === "sentence" ||
    item.payload.imageRef !== undefined
  );
}

/** Class (m): a cloze task's item needs well-formed markup with >= 1 blank. */
function hasBlank(item: Item): boolean {
  if (item.kind !== "sentence") {
    return false;
  }
  const parsed = parseClozeMarkup(item.payload.text);
  return parsed.valid && parsed.blanks.length > 0;
}

/** Class (af): the payload decides which one task type plays a question
 * (plan 0027 §7, plan 0029 §3). */
function matchesQuestionType(item: Item, type: QuestionTaskType): boolean {
  return item.kind === "question" && questionTaskType(item.payload) === type;
}

const QUESTION_NEED: Record<QuestionTaskType, string> = {
  choice: t("needs questions without labels"),
  assign: t("needs questions with labels or groups to sort into"),
  order: t("needs questions that rebuild a sequence diagram"),
  connect: t("needs questions that draw arrows"),
};

/** Class (q): scramble/build need >= 3 tokens to have anything to reorder. */
function reorderable(item: Item): boolean {
  return (
    item.kind === "sentence" && sentenceTokens(item.payload.text).length >= 3
  );
}

/**
 * Every rule the validator applies to one task, as a single predicate:
 * `null` when a task of `type` over exactly `items` would publish clean,
 * otherwise the author-facing reason it would not.
 *
 * Both callers go through here — the offer fold below and the type `<select>`
 * on an existing exercise (§1b, "listing only the types still valid for the
 * task's current items"). Two copies of these rules would drift, and drift
 * here means publish errors, which is precisely what §1a forbids.
 *
 * `unitItems` is separate from `items` on purpose: classes (g)/(r) count the
 * *unit's* same-kind items, not the task's (`validate.ts:494`), so a
 * `listen` task over the two words that happen to have audio still needs
 * four words in the unit.
 */
export function exerciseProblem(
  type: TaskType,
  items: Item[],
  unitItems: Item[],
): string | null {
  // `taskSchema.itemIds` is `.min(1)`.
  const first = items[0];
  if (first === undefined) {
    return t("needs at least one item");
  }
  // Class (e): candidates are one kind only, never a blend.
  const kinds = new Set(items.map((item) => item.kind));
  if (kinds.size > 1) {
    return t("mixes kinds");
  }
  const kind = first.kind;
  // Class (o): the type's catalogue row.
  if (!TASK_ALLOWED_ITEM_KINDS[type].includes(kind)) {
    return t("no {kind} in this unit", { kind: KIND_PLURAL[kind] });
  }
  // Classes (g)/(r), counted over the unit, not the task.
  if (TASK_NEEDS_DISTRACTORS[type]) {
    const required = RECOGNIZE_DISTRACTOR_COUNT + 1;
    const sameKind = unitItems.filter((item) => item.kind === kind).length;
    if (sameKind < required) {
      return t("needs {required} {kind}, this unit has {count}", {
        required,
        kind: KIND_PLURAL[kind],
        count: sameKind,
      });
    }
  }
  const asset = TASK_REQUIRED_ASSET[type];
  if (asset === "audio" && !items.every(hasAudio)) {
    return t("needs audio");
  }
  if (asset === "image" && !items.every(hasImage)) {
    return t("needs images");
  }
  if (type === "cloze" && !items.every(hasBlank)) {
    return t("needs a sentence with a {blank}", { blank: "{{c1::blank}}" });
  }
  if ((type === "scramble" || type === "build") && !items.every(reorderable)) {
    return t("needs a sentence of 3 words or more");
  }
  // Class (af): the payload decides which question type plays it.
  if (
    isQuestionTaskType(type) &&
    !items.every((item) => matchesQuestionType(item, type))
  ) {
    return QUESTION_NEED[type];
  }
  // Class (p): 2..5 items, no two sharing a prompt-side text.
  if (type === "matching") {
    const prompts = new Set(items.map(recognizePrompt));
    if (
      items.length < MATCHING_MIN ||
      items.length > MATCHING_MAX ||
      prompts.size !== items.length
    ) {
      return t("needs {min} to {max} {kind} with different prompts", {
        min: MATCHING_MIN,
        max: MATCHING_MAX,
        kind: KIND_PLURAL[kind],
      });
    }
  }
  return null;
}

/** The types an existing exercise could be switched to (§1b): changing type
 * to something its items cannot support is never offered. */
export function validTypesFor(items: Item[], unitItems: Item[]): TaskType[] {
  return TASK_TYPES.filter(
    (type) => exerciseProblem(type, items, unitItems) === null,
  );
}

/** "words, concepts or sentences" — the kinds a type accepts, listed. */
function listKinds(kinds: readonly ItemKind[]): string {
  const names = kinds.map((kind) => KIND_PLURAL[kind]);
  const last = names[names.length - 1] ?? t("items");
  return names.length < 2
    ? last
    : t("{list} or {last}", { list: names.slice(0, -1).join(", "), last });
}

/** One row for one (type, kind) pair the unit has items for. */
function offerFor(
  type: TaskType,
  kind: ItemKind,
  siblings: Item[],
): ExerciseOffer {
  let candidates = siblings;
  const asset = TASK_REQUIRED_ASSET[type];
  if (asset === "audio") {
    candidates = candidates.filter(hasAudio);
  } else if (asset === "image") {
    candidates = candidates.filter(hasImage);
  }
  if (type === "cloze") {
    candidates = candidates.filter(hasBlank);
  }
  if (type === "scramble" || type === "build") {
    candidates = candidates.filter(reorderable);
  }
  if (isQuestionTaskType(type)) {
    candidates = candidates.filter((item) => matchesQuestionType(item, type));
  }
  if (type === "matching") {
    // Deduping and capping the *pre-fill*, not just gating the offer: class
    // (p) rejects a sixth item and a repeated prompt, so a unit of six words
    // would otherwise create an invalid task on the first tap.
    const seen = new Set<string>();
    candidates = candidates
      .filter((item) => {
        const prompt = recognizePrompt(item);
        if (seen.has(prompt)) {
          return false;
        }
        seen.add(prompt);
        return true;
      })
      .slice(0, MATCHING_MAX);
  }

  // An emptied candidate set carries no kind for `exerciseProblem` to report
  // on, and the rule that emptied it is the one worth naming — so ask about
  // the full sibling set instead, which is non-empty by construction and
  // fails on that very rule.
  const problem = exerciseProblem(
    type,
    candidates.length === 0 ? siblings : candidates,
    siblings,
  );
  return problem === null
    ? { type, kind, itemIds: candidates.map((item) => item.id), reason: null }
    : { type, kind, itemIds: [], reason: problem };
}

/**
 * The `+ add an exercise` list for one unit: every task type, offered once
 * per item kind the unit actually holds for it (so a unit with words and
 * sentences offers Recognize twice, each pre-filled with only that kind),
 * and once — greyed, naming the kinds — for a type the unit holds nothing
 * for at all.
 *
 * `unitItemIds` is the unit's own `itemIds` (class (f)); `itemById` must be
 * the merged pool, book items *and* the lexicon entries this unit
 * references, exactly as `checkReferences` resolves them.
 */
export function exerciseOffers(
  unitItemIds: string[],
  itemById: Map<string, Item>,
): ExerciseOffer[] {
  const unitItems = unitItemIds.flatMap((id) => {
    const item = itemById.get(id);
    return item !== undefined ? [item] : [];
  });
  const offers: ExerciseOffer[] = [];
  for (const type of TASK_TYPES) {
    const allowed = TASK_ALLOWED_ITEM_KINDS[type];
    const present = allowed.filter((kind) =>
      unitItems.some((item) => item.kind === kind),
    );
    if (present.length === 0) {
      offers.push({
        type,
        kind: null,
        itemIds: [],
        reason: t("no {kind} in this unit", { kind: listKinds(allowed) }),
      });
      continue;
    }
    for (const kind of present) {
      offers.push(
        offerFor(
          type,
          kind,
          unitItems.filter((item) => item.kind === kind),
        ),
      );
    }
  }
  return offers;
}
