import { describe, it, expect } from "vitest";
import { validateContent, type ValidateContentResult } from "./validate.js";
import { bookSchema, domainSchema, BOOK_ICONS } from "./entities.js";

type LinkLike = { type: string; entryId: string };
type ComponentLike = {
  text?: string;
  /** The schema-version-1 spelling of `text` (plan 0023 §7) — still what
   * every published document carries until the republish runs. */
  script?: string;
  gloss: string;
  entryId?: string;
};
type ConceptItemLike = {
  id: string;
  kind: "concept";
  payload: {
    term: string;
    definition: string;
    audioRef?: string;
    imageRef?: string;
    links?: LinkLike[];
    components?: ComponentLike[];
  };
  sourceRef: string;
};
type LexemeItemLike = {
  id: string;
  kind: "lexeme";
  payload: {
    script: string;
    transliteration: string;
    gloss: string;
    example?: { text: string; translation: string };
    usageNote?: string;
    audioRef?: string;
    imageRef?: string;
    links?: LinkLike[];
    components?: ComponentLike[];
    bound?: string;
    variants?: string[];
  };
  sourceRef: string;
};
type SentenceItemLike = {
  id: string;
  kind: "sentence";
  payload: { text: string; translation: string; audioRef?: string };
  sourceRef: string;
};
type PairItemLike = {
  id: string;
  kind: "pair";
  payload: {
    a: { script: string; audioRef: string };
    b: { script: string; audioRef: string };
    contrast: string;
  };
  sourceRef: string;
};
type QuestionItemLike = {
  id: string;
  kind: "question";
  payload: {
    stem: string;
    options?: { text: string; correct: boolean; why?: string }[];
    labels?: [string, string];
    diagram?: string;
    marks?: string[];
    ask?: "sort" | "connect" | "order";
    explanation?: string;
    generated?: boolean;
    explanationGenerated?: boolean;
  };
  sourceRef: string;
};
type ItemLike =
  | ConceptItemLike
  | LexemeItemLike
  | SentenceItemLike
  | PairItemLike
  | QuestionItemLike;
type ExamLike = {
  id: string;
  topicId: string;
  title: string;
  description: string;
  questions: { taskId: string; points: number; lessonId?: string }[];
  ruleset: {
    passPercent: number;
    timeLimitMinutes: number;
    partialCredit: boolean;
    negativeMarking: boolean;
  };
};
type DomainLike = {
  id: string;
  code: string;
  kind: "language" | "general";
  title: string;
  glossLanguage: string;
  readAloudLang?: string;
};
type FamilyLike = { id: string; name: string; entryIds: string[] };
/** A task's `type` covers plan 0001's `recognize`/`recall` plus plan 0002's new types. */
type TaskLike = {
  id: string;
  type: string;
  itemIds: string[];
};

/**
 * Builds a fresh, fully valid fixture: book "kyrgyz" (code "ky"), one unit
 * with 4 concept items with distinct definitions, one recognize task over
 * all 4, one recall task over 2 of them, one note stem, one resource. Every
 * item's sourceRef points at the resource. Returns both the raw input for
 * `validateContent` and handles to the individual entities so tests can seed
 * a single violation by mutating them.
 */
function makeFixture() {
  const resource = {
    id: "ky-resource-manual",
    title: "Kyrgyz Language Manual",
    path: "https://example.com/manual",
  };

  const itemA: ConceptItemLike = {
    id: "ky-item-a",
    kind: "concept",
    payload: { term: "А", definition: "Sound of A" },
    sourceRef: resource.id,
  };
  const itemB: ConceptItemLike = {
    id: "ky-item-b",
    kind: "concept",
    payload: { term: "Б", definition: "Sound of B" },
    sourceRef: resource.id,
  };
  const itemC: ConceptItemLike = {
    id: "ky-item-c",
    kind: "concept",
    payload: { term: "В", definition: "Sound of V" },
    sourceRef: resource.id,
  };
  const itemD: ConceptItemLike = {
    id: "ky-item-d",
    kind: "concept",
    payload: { term: "Г", definition: "Sound of G" },
    sourceRef: resource.id,
  };
  const items: ItemLike[] = [itemA, itemB, itemC, itemD];

  const domain: DomainLike = {
    id: "ky",
    code: "ky",
    kind: "language",
    title: "Kyrgyz",
    glossLanguage: "en",
  };
  // A lexicon entry, unreferenced by any unit (entries carry no ownership
  // requirement, plan 0006) — gives domain-side tests something to mutate.
  const entry1: LexemeItemLike = {
    id: "ky-entry-hello",
    kind: "lexeme",
    payload: { script: "Салам", transliteration: "salam", gloss: "hi" },
    sourceRef: resource.id,
  };
  const entries: ItemLike[] = [entry1];
  const family1: FamilyLike = {
    id: "ky-family-greetings",
    name: "Greetings",
    entryIds: [entry1.id],
  };
  const families: FamilyLike[] = [family1];

  const taskRecognize: TaskLike = {
    id: "ky-task-recognize-1",
    type: "recognize",
    itemIds: [itemA.id, itemB.id, itemC.id, itemD.id],
  };
  const taskRecall: TaskLike = {
    id: "ky-task-recall-1",
    type: "recall",
    itemIds: [itemA.id, itemB.id],
  };

  const unit: {
    id: string;
    lessonId: string;
    title: string;
    goal: string;
    itemIds: string[];
    taskIds: string[];
    noteIds: string[];
    unlocksAfterUnitId?: string;
    recallUnitIds?: string[];
    itemTargets?: Record<string, number>;
  } = {
    id: "ky-unit-1",
    lessonId: "ky-lesson-1",
    title: "Script and sound survival",
    goal: "recognize the Kyrgyz alphabet",
    itemIds: [itemA.id, itemB.id, itemC.id, itemD.id],
    taskIds: [taskRecognize.id, taskRecall.id],
    noteIds: ["ky-note-intro"],
  };

  const lesson: {
    id: string;
    topicId: string;
    title: string;
    goal: string;
    unitIds: string[];
    unlocksAfterLessonId?: string;
  } = {
    id: "ky-lesson-1",
    topicId: "kyrgyz",
    title: "Script survival",
    goal: "recognize the Kyrgyz alphabet",
    unitIds: [unit.id],
  };

  const book: {
    id: string;
    code: string;
    title: string;
    description: string;
    lessonIds: string[];
    domainId: string;
    examIds?: string[];
  } = {
    id: "kyrgyz",
    code: "ky",
    title: "Kyrgyz",
    description: "Kyrgyz language book",
    lessonIds: [lesson.id],
    domainId: domain.id,
  };

  const input: {
    topic: typeof book;
    lessons: unknown[];
    units: unknown[];
    items: ItemLike[];
    tasks: TaskLike[];
    exams?: ExamLike[];
    resources: unknown[];
    noteStems: string[];
    audioStems: string[];
    imageStems: string[];
    noteImageRefs: { noteStem: string; stem: string }[];
    noteDiagrams: { noteStem: string; source: string }[];
    domain: DomainLike;
    entries: ItemLike[];
    families: FamilyLike[];
    lexiconAudioStems: string[];
    lexiconImageStems: string[];
  } = {
    topic: book,
    lessons: [lesson],
    units: [unit],
    items,
    tasks: [taskRecognize, taskRecall],
    resources: [resource],
    noteStems: ["intro"],
    audioStems: [] as string[],
    imageStems: [] as string[],
    noteImageRefs: [] as { noteStem: string; stem: string }[],
    noteDiagrams: [] as { noteStem: string; source: string }[],
    domain,
    entries,
    families,
    lexiconAudioStems: [] as string[],
    lexiconImageStems: [] as string[],
  };

  return {
    input,
    book,
    lesson,
    unit,
    itemA,
    itemB,
    itemC,
    itemD,
    taskRecognize,
    taskRecall,
    resource,
    domain,
    entries,
    entry1,
    families,
    family1,
  };
}

/** Replaces the first occurrence of `oldId` with `newId` in-place. */
function renameId(ids: string[], oldId: string, newId: string): void {
  const index = ids.indexOf(oldId);
  if (index !== -1) {
    ids[index] = newId;
  }
}

function expectErrors(result: ValidateContentResult): string[] {
  if ("content" in result) {
    throw new Error("expected validation errors, got valid content");
  }
  return result.errors;
}

describe("validateContent", () => {
  it("accepts a valid fixture and derives notes from noteStems", () => {
    const { input } = makeFixture();

    const result = validateContent(input);

    if ("errors" in result) {
      throw new Error(
        `expected valid content, got errors: ${result.errors.join("; ")}`,
      );
    }
    expect(result.content.notes).toEqual([
      { id: "ky-note-intro", stem: "intro" },
    ]);
    expect(result.content.topic.id).toBe("kyrgyz");
    expect(result.content.units).toHaveLength(1);
    expect(result.content.items).toHaveLength(4);
    expect(result.content.tasks).toHaveLength(2);
    expect(result.content.resources).toHaveLength(1);
  });

  it("(a) reports a dangling sourceRef", () => {
    const { input, itemA } = makeFixture();
    itemA.sourceRef = "ky-resource-missing";

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-item-a"))).toBe(true);
  });

  it("(a) reports a dangling taskIds entry", () => {
    const { input, unit } = makeFixture();
    unit.taskIds.push("ky-task-missing");

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-task-missing"))).toBe(true);
  });

  it("(b) reports a bad slug", () => {
    const { input, itemA } = makeFixture();
    itemA.id = "Ky_Item_A";

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("Ky_Item_A"))).toBe(true);
  });

  it("(c) reports a missing <code>- prefix", () => {
    const { input, itemA, unit, taskRecognize, taskRecall } = makeFixture();
    const oldId = itemA.id;
    itemA.id = "other-item-a";
    renameId(unit.itemIds, oldId, itemA.id);
    renameId(taskRecognize.itemIds, oldId, itemA.id);
    renameId(taskRecall.itemIds, oldId, itemA.id);

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("other-item-a"))).toBe(true);
  });

  it("(d) reports an orphaned item", () => {
    const { input } = makeFixture();
    input.items.push({
      id: "ky-item-orphan",
      kind: "concept",
      payload: { term: "Д", definition: "Sound of D (extra)" },
      sourceRef: "ky-resource-manual",
    });

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-item-orphan"))).toBe(true);
  });

  it("(d) reports a doubly-owned item", () => {
    const { input, unit, itemA } = makeFixture();
    unit.itemIds.push(itemA.id);

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-item-a"))).toBe(true);
  });

  it("(e) reports mixed-kind task items", () => {
    const { input, unit, itemA } = makeFixture();
    const lexemeItem: LexemeItemLike = {
      id: "ky-item-lex",
      kind: "lexeme",
      payload: { script: "аа", transliteration: "aa", gloss: "double a" },
      sourceRef: "ky-resource-manual",
    };
    input.items.push(lexemeItem);
    unit.itemIds.push(lexemeItem.id);
    const mixedTask = {
      id: "ky-task-mixed",
      type: "recall",
      itemIds: [itemA.id, lexemeItem.id],
    };
    input.tasks.push(mixedTask);
    unit.taskIds.push(mixedTask.id);

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-task-mixed"))).toBe(true);
  });

  it("(f) reports a task item not owned by the task's unit", () => {
    const { input, taskRecall } = makeFixture();
    input.items.push({
      id: "ky-item-outsider",
      kind: "concept",
      payload: { term: "Е", definition: "Sound of E (outsider)" },
      sourceRef: "ky-resource-manual",
    });
    taskRecall.itemIds.push("ky-item-outsider");

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-item-outsider"))).toBe(true);
  });

  it("(g) reports a recognize task whose owning unit has fewer than 4 items of its kind", () => {
    const { input, unit, taskRecognize, itemD } = makeFixture();
    input.items = input.items.filter((item) => item.id !== itemD.id);
    unit.itemIds = unit.itemIds.filter((id) => id !== itemD.id);
    taskRecognize.itemIds = taskRecognize.itemIds.filter(
      (id) => id !== itemD.id,
    );

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-task-recognize-1"))).toBe(true);
  });

  it("(h) reports a duplicate definition within a unit", () => {
    const { input, itemA, itemB } = makeFixture();
    itemB.payload.definition = itemA.payload.definition;

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-item-b"))).toBe(true);
  });

  it("(i) reports a unit with zero tasks", () => {
    const { input, unit } = makeFixture();
    unit.taskIds = [];

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-unit-1"))).toBe(true);
  });

  it("(j) reports a duplicate item id with distinct payloads", () => {
    const { input } = makeFixture();
    input.items.push({
      id: "ky-item-a",
      kind: "concept",
      payload: { term: "Ə", definition: "A completely different sound" },
      sourceRef: "ky-resource-manual",
    });

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-item-a"))).toBe(true);
  });

  it("(j) reports a duplicate task id", () => {
    const { input } = makeFixture();
    input.tasks.push({
      id: "ky-task-recall-1",
      type: "recall",
      itemIds: ["ky-item-c"],
    });

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-task-recall-1"))).toBe(true);
  });

  it("(j) reports a duplicate noteStems entry", () => {
    const { input } = makeFixture();
    input.noteStems.push("intro");

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-note-intro"))).toBe(true);
  });

  it("(k) reports a duplicate entry in a task's itemIds", () => {
    const { input, taskRecall, itemA } = makeFixture();
    taskRecall.itemIds.push(itemA.id);

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-task-recall-1"))).toBe(true);
  });

  it("(k) reports a duplicate entry in topic.lessonIds", () => {
    const { input, book, lesson } = makeFixture();
    book.lessonIds.push(lesson.id);

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("topic.lessonIds"))).toBe(true);
  });

  it("(l) reports a unit whose unlocksAfterUnitId is itself", () => {
    const { input, unit } = makeFixture();
    unit.unlocksAfterUnitId = unit.id;

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-unit-1"))).toBe(true);
  });

  it("(l) reports a unit whose recallUnitIds contains its own id", () => {
    const { input, unit } = makeFixture();
    unit.recallUnitIds = [unit.id];

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-unit-1"))).toBe(true);
  });

  it("(l) reports a unit whose recallUnitIds contains a dangling reference", () => {
    const { input, unit } = makeFixture();
    unit.recallUnitIds = ["ky-unit-missing"];

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-unit-missing"))).toBe(true);
  });

  it("(l) reports a 2-unit unlocksAfterUnitId cycle", () => {
    const { input, lesson, unit } = makeFixture();
    const itemE: ConceptItemLike = {
      id: "ky-item-e",
      kind: "concept",
      payload: { term: "Д", definition: "Sound of D" },
      sourceRef: "ky-resource-manual",
    };
    const task2 = {
      id: "ky-task-recall-2",
      type: "recall",
      itemIds: [itemE.id],
    };
    const unit2 = {
      id: "ky-unit-2",
      lessonId: lesson.id,
      title: "Second unit",
      goal: "second goal",
      itemIds: [itemE.id],
      taskIds: [task2.id],
      noteIds: [] as string[],
      unlocksAfterUnitId: unit.id as string | undefined,
    };
    input.items.push(itemE);
    input.tasks.push(task2);
    input.units.push(unit2);
    lesson.unitIds.push(unit2.id);
    unit.unlocksAfterUnitId = unit2.id;

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-unit-1"))).toBe(true);
    expect(errors.some((e) => e.includes("ky-unit-2"))).toBe(true);
  });

  it("(a) reports a dangling lesson reference in topic.lessonIds", () => {
    const { input, book } = makeFixture();
    book.lessonIds.push("ky-lesson-missing");

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) => e.includes("topic.lessonIds") && e.includes("ky-lesson-missing"),
      ),
    ).toBe(true);
  });

  it("(a) reports a unit whose lessonId doesn't match its owning lesson", () => {
    const { input, unit } = makeFixture();
    unit.lessonId = "ky-lesson-other";

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) =>
          e.includes("ky-unit-1") && e.includes("does not match owning lesson"),
      ),
    ).toBe(true);
  });

  it("(d) reports a unit owned by no lesson", () => {
    const { input, lesson } = makeFixture();
    lesson.unitIds = [];

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) => e.includes("ky-unit-1") && e.includes("owned by no lesson"),
      ),
    ).toBe(true);
  });

  it("(l) reports an unlocksAfterLessonId cycle", () => {
    const { input, lesson } = makeFixture();
    const itemE: ConceptItemLike = {
      id: "ky-item-e",
      kind: "concept",
      payload: { term: "Д", definition: "Sound of D" },
      sourceRef: "ky-resource-manual",
    };
    const task2 = {
      id: "ky-task-recall-2",
      type: "recall",
      itemIds: [itemE.id],
    };
    const unit2 = {
      id: "ky-unit-2",
      lessonId: "ky-lesson-2",
      title: "Second unit",
      goal: "second goal",
      itemIds: [itemE.id],
      taskIds: [task2.id],
      noteIds: [] as string[],
    };
    const lesson2 = {
      id: "ky-lesson-2",
      topicId: "kyrgyz",
      title: "Second lesson",
      goal: "second goal",
      unitIds: [unit2.id],
      unlocksAfterLessonId: lesson.id as string | undefined,
    };
    input.items.push(itemE);
    input.tasks.push(task2);
    input.units.push(unit2);
    input.lessons.push(lesson2);
    input.topic.lessonIds.push(lesson2.id);
    lesson.unlocksAfterLessonId = lesson2.id;

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-lesson-1"))).toBe(true);
    expect(errors.some((e) => e.includes("ky-lesson-2"))).toBe(true);
  });

  it("(m) reports invalid cloze markup (Anki's ::hint suffix is unsupported)", () => {
    const { input, unit, resource } = makeFixture();
    const badSentence: SentenceItemLike = {
      id: "ky-item-sentence-bad",
      kind: "sentence",
      payload: {
        text: "Hello {{c1::world::hint}}.",
        translation: "Hello world.",
      },
      sourceRef: resource.id,
    };
    input.items.push(badSentence);
    unit.itemIds.push(badSentence.id);

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-item-sentence-bad"))).toBe(true);
  });

  it("(m) reports unclosed cloze markup, even on an item of a non-cloze task", () => {
    const { input, unit, resource } = makeFixture();
    const badSentence: SentenceItemLike = {
      id: "ky-item-sentence-unclosed",
      kind: "sentence",
      payload: {
        text: "say {{c1::hi}",
        translation: "say hi",
      },
      sourceRef: resource.id,
    };
    input.items.push(badSentence);
    unit.itemIds.push(badSentence.id);

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) =>
          e.includes("ky-item-sentence-unclosed") &&
          e.includes("invalid cloze markup"),
      ),
    ).toBe(true);
  });

  it("(m) reports an empty cloze blank (an empty typed answer would auto-grade correct)", () => {
    const { input, unit, resource } = makeFixture();
    const badSentence: SentenceItemLike = {
      id: "ky-item-sentence-empty-blank",
      kind: "sentence",
      payload: {
        text: "The {{c1::}} sat.",
        translation: "the cat sat",
      },
      sourceRef: resource.id,
    };
    input.items.push(badSentence);
    unit.itemIds.push(badSentence.id);

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) =>
          e.includes("ky-item-sentence-empty-blank") &&
          e.includes("invalid cloze markup"),
      ),
    ).toBe(true);
  });

  it("(n) reports a dangling audioRef", () => {
    const { input, itemA } = makeFixture();
    itemA.payload.audioRef = "missing-audio";

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-item-a"))).toBe(true);
  });

  it("reports a dangling note figure imageRef, naming its note (spec 0021-2 §2d)", () => {
    const { input } = makeFixture();
    input.noteImageRefs.push({ noteStem: "intro", stem: "missing-img" });

    const errors = expectErrors(validateContent(input));

    expect(errors).toContain('ky-note-intro: dangling imageRef "missing-img"');
  });

  it("does not report a note figure imageRef that resolves", () => {
    const { input } = makeFixture();
    input.imageStems.push("photo-1");
    input.noteImageRefs.push({ noteStem: "intro", stem: "photo-1" });

    const result = validateContent(input);

    if ("errors" in result) {
      throw new Error(
        `expected valid content, got errors: ${result.errors.join("; ")}`,
      );
    }
  });

  it("(o) reports a task/kind mismatch (a non-minimal-pair task over a pair item)", () => {
    const { input, unit, resource } = makeFixture();
    const pairItem: PairItemLike = {
      id: "ky-item-pair-1",
      kind: "pair",
      payload: {
        a: { script: "шым", audioRef: "shym" },
        b: { script: "чым", audioRef: "chym" },
        contrast: "ш vs ч",
      },
      sourceRef: resource.id,
    };
    input.items.push(pairItem);
    unit.itemIds.push(pairItem.id);
    input.audioStems.push("shym", "chym");
    const badTask: TaskLike = {
      id: "ky-task-recall-pair",
      type: "recall",
      itemIds: [pairItem.id],
    };
    input.tasks.push(badTask);
    unit.taskIds.push(badTask.id);

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-task-recall-pair"))).toBe(true);
  });

  it("(p) reports a matching task with fewer than 2 items", () => {
    const { input, unit, itemA } = makeFixture();
    const matchingTask: TaskLike = {
      id: "ky-task-matching-1",
      type: "matching",
      itemIds: [itemA.id],
    };
    input.tasks.push(matchingTask);
    unit.taskIds.push(matchingTask.id);

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-task-matching-1"))).toBe(true);
  });

  it("(q) reports a scramble item whose stripped text has fewer than 3 tokens", () => {
    const { input, unit, resource } = makeFixture();
    const shortSentence: SentenceItemLike = {
      id: "ky-item-sentence-short",
      kind: "sentence",
      payload: { text: "Hi there", translation: "Hi there" },
      sourceRef: resource.id,
    };
    input.items.push(shortSentence);
    unit.itemIds.push(shortSentence.id);
    const scrambleTask: TaskLike = {
      id: "ky-task-scramble-1",
      type: "scramble",
      itemIds: [shortSentence.id],
    };
    input.tasks.push(scrambleTask);
    unit.taskIds.push(scrambleTask.id);

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-task-scramble-1"))).toBe(true);
  });

  it("(q) reports a build item whose stripped text has fewer than 3 tokens", () => {
    const { input, unit, resource } = makeFixture();
    const shortSentence: SentenceItemLike = {
      id: "ky-item-sentence-short",
      kind: "sentence",
      payload: { text: "Hi there", translation: "Hi there" },
      sourceRef: resource.id,
    };
    input.items.push(shortSentence);
    unit.itemIds.push(shortSentence.id);
    const buildTask: TaskLike = {
      id: "ky-task-build-1",
      type: "build",
      itemIds: [shortSentence.id],
    };
    input.tasks.push(buildTask);
    unit.taskIds.push(buildTask.id);

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-task-build-1"))).toBe(true);
  });

  it("(r) reports a listen task whose owning unit has fewer than 4 same-kind items", () => {
    const { input, unit, resource } = makeFixture();
    const sentenceItem: SentenceItemLike = {
      id: "ky-item-sentence-1",
      kind: "sentence",
      payload: {
        text: "One two three",
        translation: "One two three",
        audioRef: "s1",
      },
      sourceRef: resource.id,
    };
    input.items.push(sentenceItem);
    unit.itemIds.push(sentenceItem.id);
    input.audioStems.push("s1");
    const listenTask: TaskLike = {
      id: "ky-task-listen-1",
      type: "listen",
      itemIds: [sentenceItem.id],
    };
    input.tasks.push(listenTask);
    unit.taskIds.push(listenTask.id);

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("ky-task-listen-1"))).toBe(true);
  });

  it("(j) reports a duplicate id shared between a book item and a domain entry", () => {
    const { input, entry1 } = makeFixture();
    input.items.push({
      id: entry1.id,
      kind: "concept",
      payload: { term: "dup", definition: "collides with the entry id" },
      sourceRef: "ky-resource-manual",
    });

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes(entry1.id))).toBe(true);
  });

  it("(t) reports a topic.domainId that doesn't match the given domain", () => {
    const { input, book } = makeFixture();
    book.domainId = "other-domain";

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("topic.domainId"))).toBe(true);
  });

  it("(u) reports an entry kind that doesn't match the domain kind", () => {
    const { input, entry1 } = makeFixture();
    input.domain.kind = "general";

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some((e) => e.includes(entry1.id) && e.includes("domain kind")),
    ).toBe(true);
  });

  it("(v) reports an entry id not prefixed by the domain code", () => {
    const { input, resource } = makeFixture();
    const entry: LexemeItemLike = {
      id: "other-entry-x",
      kind: "lexeme",
      payload: { script: "х", transliteration: "x", gloss: "x" },
      sourceRef: resource.id,
    };
    input.entries.push(entry);

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) => e.includes("other-entry-x") && e.includes("must start with"),
      ),
    ).toBe(true);
  });

  it("(w) reports a dangling family entryIds reference", () => {
    const { input, family1 } = makeFixture();
    family1.entryIds.push("ky-entry-missing");

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) => e.includes(family1.id) && e.includes("ky-entry-missing"),
      ),
    ).toBe(true);
  });

  it("(x) rejects links on a book-owned item", () => {
    const { input, itemA } = makeFixture();
    itemA.payload.links = [{ type: "related", entryId: "ky-entry-hello" }];

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some((e) => e.includes(itemA.id) && e.includes("links")),
    ).toBe(true);
  });

  it('(y) reports a shipped id using the reserved "user-" prefix', () => {
    const { input, family1 } = makeFixture();
    family1.id = "user-greetings";

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) => e.includes("user-greetings") && e.includes("reserved"),
      ),
    ).toBe(true);
  });

  it("(z) reports a dangling link target", () => {
    const { input, entry1 } = makeFixture();
    entry1.payload.links = [{ type: "synonym", entryId: "ky-entry-missing" }];

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) => e.includes(entry1.id) && e.includes("dangling link target"),
      ),
    ).toBe(true);
  });

  it("(z) reports a self-link", () => {
    const { input, entry1 } = makeFixture();
    entry1.payload.links = [{ type: "synonym", entryId: entry1.id }];

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some((e) => e.includes(entry1.id) && e.includes("itself")),
    ).toBe(true);
  });

  it("(z) reports a link type illegal for the domain kind", () => {
    const { input, entry1, resource } = makeFixture();
    const entry2: LexemeItemLike = {
      id: "ky-entry-second",
      kind: "lexeme",
      payload: {
        script: "экинчи",
        transliteration: "ekinchi",
        gloss: "second",
      },
      sourceRef: resource.id,
    };
    input.entries.push(entry2);
    entry1.payload.links = [{ type: "related", entryId: entry2.id }];

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some((e) => e.includes(entry1.id) && e.includes("not legal")),
    ).toBe(true);
  });

  it("(z) reports a double-authored symmetric link", () => {
    const { input, entry1, resource } = makeFixture();
    const entry2: LexemeItemLike = {
      id: "ky-entry-second",
      kind: "lexeme",
      payload: {
        script: "экинчи",
        transliteration: "ekinchi",
        gloss: "second",
      },
      sourceRef: resource.id,
    };
    input.entries.push(entry2);
    entry1.payload.links = [{ type: "synonym", entryId: entry2.id }];
    entry2.payload.links = [{ type: "synonym", entryId: entry1.id }];

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("double-authored"))).toBe(true);
  });

  it("accepts a lexeme entry with a components breakdown", () => {
    const { input, entry1, resource } = makeFixture();
    const entry2: LexemeItemLike = {
      id: "ky-entry-ene",
      kind: "lexeme",
      payload: { script: "эне", transliteration: "ene", gloss: "mother" },
      sourceRef: resource.id,
    };
    input.entries.push(entry2);
    entry1.payload.components = [
      { text: "кайн", gloss: "in-law" },
      { text: "эне", gloss: "mother", entryId: entry2.id },
    ];

    const result = validateContent(input);

    if ("errors" in result) {
      throw new Error(
        `expected valid content, got errors: ${result.errors.join("; ")}`,
      );
    }
  });

  /**
   * A build advertising `CONTENT_SCHEMA_VERSION` 2 promises to read version
   * 1 documents, and every published document is still version 1 until the
   * bump procedure's republish runs. Rejecting the old spelling made adding
   * the live Kyrgyz Book fail with `payload.components.0.text: Invalid
   * input`.
   */
  it("reads a version-1 breakdown, whose parts spell `text` as `script`", () => {
    const { input, entry1, resource } = makeFixture();
    const entry2: LexemeItemLike = {
      id: "ky-entry-ene",
      kind: "lexeme",
      payload: { script: "эне", transliteration: "ene", gloss: "mother" },
      sourceRef: resource.id,
    };
    input.entries.push(entry2);
    entry1.payload.components = [
      { script: "кайн", gloss: "in-law" },
      { script: "эне", gloss: "mother", entryId: entry2.id },
    ];

    const result = validateContent(input);

    if ("errors" in result) {
      throw new Error(
        `expected valid content, got errors: ${result.errors.join("; ")}`,
      );
    }
    // Normalized on the way in, so nothing downstream sees two spellings.
    const parsed = result.entries.find((e) => e.id === entry1.id);
    expect(
      parsed?.kind === "lexeme" ? parsed.payload.components : undefined,
    ).toEqual([
      { text: "кайн", gloss: "in-law" },
      { text: "эне", gloss: "mother", entryId: entry2.id },
    ]);
  });

  it("still reports a dangling entryId on a version-1 breakdown", () => {
    const { input, entry1 } = makeFixture();
    entry1.payload.components = [
      { script: "кайн", gloss: "in-law", entryId: "ky-entry-missing" },
    ];

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) => e.includes(entry1.id) && e.includes("dangling component entry"),
      ),
    ).toBe(true);
  });

  it("still rejects a part carrying neither spelling", () => {
    const { input, entry1 } = makeFixture();
    entry1.payload.components = [{ gloss: "in-law" }];

    const errors = expectErrors(validateContent(input));

    expect(errors.some((e) => e.includes("payload.components.0.text"))).toBe(
      true,
    );
  });

  it("(aa) reports a dangling component entry reference on a lexeme", () => {
    const { input, entry1 } = makeFixture();
    entry1.payload.components = [
      { text: "кайн", gloss: "in-law", entryId: "ky-entry-missing" },
    ];

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) => e.includes(entry1.id) && e.includes("dangling component entry"),
      ),
    ).toBe(true);
  });

  it("(aa) reports a dangling component entry reference on a concept", () => {
    const { input, family1, resource } = makeFixture();
    input.domain.kind = "general";
    const entry: ConceptItemLike = {
      id: "ky-entry-cardiomyopathy",
      kind: "concept",
      payload: {
        term: "cardiomyopathy",
        definition: "disease of the heart muscle",
        components: [
          { text: "cardio", gloss: "heart", entryId: "ky-entry-missing" },
        ],
      },
      sourceRef: resource.id,
    };
    input.entries.splice(0, input.entries.length, entry);
    family1.entryIds = [entry.id];

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) => e.includes(entry.id) && e.includes("dangling component entry"),
      ),
    ).toBe(true);
  });

  it("(aa) accepts a component that names its own entry as its root", () => {
    const { input, entry1 } = makeFixture();
    entry1.payload.components = [
      { text: "Салам", gloss: "hi", entryId: entry1.id },
    ];

    const result = validateContent(input);

    if ("errors" in result) {
      throw new Error(
        `expected valid content, got errors: ${result.errors.join("; ")}`,
      );
    }
  });

  it('(ab) reports "variants" on an entry with no "bound"', () => {
    const { input, entry1 } = makeFixture();
    entry1.payload.variants = ["-луу", "-лүү"];

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) => e.includes(entry1.id) && e.includes('"variants" requires'),
      ),
    ).toBe(true);
  });

  it("(ad) accepts every item kind the app has today", () => {
    // Deliberately unfireable, and that is the point (plan 0026 §7):
    // `recall` accepts every kind but `pair`, and `minimal-pair` is what a
    // `pair` is, so construction reaches all four. The check is what keeps
    // the condition unrepresentable as kinds are added.
    const { input, unit, taskRecognize, taskRecall } = makeFixture();
    unit.taskIds = [taskRecognize.id, taskRecall.id];

    const result = validateContent(input);

    if ("errors" in result) {
      expect(
        result.errors.filter((e) => e.includes("reached by no exercise")),
      ).toEqual([]);
    }
  });

  it("(ad) does not fire for an item no task names, once anything can build it", () => {
    // An item in no task is exactly the rot the plan's Purpose describes —
    // but it is now *constructible*, so it is reached, and the check is
    // silent rather than wrong.
    const { input, unit, taskRecognize, taskRecall, itemD } = makeFixture();
    taskRecognize.itemIds = taskRecognize.itemIds.filter(
      (id) => id !== itemD.id,
    );
    taskRecall.itemIds = taskRecall.itemIds.filter((id) => id !== itemD.id);
    expect(unit.itemIds).toContain(itemD.id);

    const result = validateContent(input);

    if ("errors" in result) {
      expect(
        result.errors.filter((e) => e.includes("reached by no exercise")),
      ).toEqual([]);
    }
  });

  it("(ac) reports an itemTargets key the unit does not own", () => {
    const { input, unit } = makeFixture();
    unit.itemTargets = { "ky-item-nope": 2 };

    const errors = expectErrors(validateContent(input));

    expect(
      errors.some(
        (e) => e.includes(unit.id) && e.includes("itemTargets references item"),
      ),
    ).toBe(true);
  });

  it("(ac) accepts a target on an item the unit owns", () => {
    const { input, unit, itemA } = makeFixture();
    unit.itemTargets = { [itemA.id]: 2 };

    const result = validateContent(input);

    if ("errors" in result) {
      expect(result.errors).toEqual([]);
    }
  });

  it("(ac) rejects a target off the ladder", () => {
    const { input, unit, itemA } = makeFixture();
    unit.itemTargets = { [itemA.id]: 0 };

    expect("errors" in validateContent(input)).toBe(true);
  });

  it("(ab) accepts variants alongside bound", () => {
    const { input, entry1 } = makeFixture();
    entry1.payload.bound = "suffix";
    entry1.payload.variants = ["-луу", "-лүү"];

    const result = validateContent(input);

    if ("errors" in result) {
      throw new Error(
        `expected valid content, got errors: ${result.errors.join("; ")}`,
      );
    }
  });

  it("accepts a bound suffix entry with variants and no components (the slice D shape)", () => {
    const { input, resource } = makeFixture();
    input.entries.push({
      id: "ky-entry-sfx-luu",
      kind: "lexeme",
      payload: {
        script: "-луу",
        transliteration: "-luu",
        gloss: "having, provided with (N→Adj)",
        bound: "suffix",
        variants: ["-луу", "-лүү", "-дуу", "-дүү"],
      },
      sourceRef: resource.id,
    });

    const result = validateContent(input);

    if ("errors" in result) {
      throw new Error(
        `expected valid content, got errors: ${result.errors.join("; ")}`,
      );
    }
  });

  it("accepts entries referenced by a unit into content.items (pinned Content.items semantics)", () => {
    const { input, unit, entry1 } = makeFixture();
    unit.itemIds.push(entry1.id);
    unit.taskIds.push("ky-task-recall-entry");
    input.tasks.push({
      id: "ky-task-recall-entry",
      type: "recall",
      itemIds: [entry1.id],
    });

    const result = validateContent(input);

    if ("errors" in result) {
      throw new Error(
        `expected valid content, got errors: ${result.errors.join("; ")}`,
      );
    }
    expect(result.content.items.map((i) => i.id)).toContain(entry1.id);
    expect(result.domain.id).toBe("ky");
    expect(result.entries.map((e) => e.id)).toContain(entry1.id);
    expect(result.families.map((f) => f.id)).toContain("ky-family-greetings");
  });
});

describe("bookSchema icon (plan 0015 decision 6)", () => {
  const baseBook = {
    id: "kyrgyz",
    code: "ky",
    title: "Kyrgyz",
    description: "Kyrgyz language book",
    lessonIds: [] as string[],
    domainId: "ky",
  };

  it("parses with a valid icon", () => {
    const result = bookSchema.safeParse({ ...baseBook, icon: BOOK_ICONS[0] });
    expect(result.success).toBe(true);
  });

  it("rejects an unknown emoji", () => {
    const result = bookSchema.safeParse({ ...baseBook, icon: "🐙" });
    expect(result.success).toBe(false);
  });

  it("parses with icon absent", () => {
    const result = bookSchema.safeParse(baseBook);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.icon).toBeUndefined();
    }
  });
});

describe("bookSchema hasCoverArt (UI polish batch, 2026-07-25)", () => {
  const baseBook = {
    id: "kyrgyz",
    code: "ky",
    title: "Kyrgyz",
    description: "Kyrgyz language book",
    lessonIds: [] as string[],
    domainId: "ky",
  };

  it("parses with hasCoverArt true", () => {
    const result = bookSchema.safeParse({ ...baseBook, hasCoverArt: true });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.hasCoverArt).toBe(true);
    }
  });

  it("parses with hasCoverArt false", () => {
    const result = bookSchema.safeParse({ ...baseBook, hasCoverArt: false });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.hasCoverArt).toBe(false);
    }
  });

  it("parses with hasCoverArt absent", () => {
    const result = bookSchema.safeParse(baseBook);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.hasCoverArt).toBeUndefined();
    }
  });
});

describe("bookSchema practiceDepth (plan 0027 §11)", () => {
  const baseBook = {
    id: "kyrgyz",
    code: "ky",
    title: "Kyrgyz",
    description: "Kyrgyz language book",
    lessonIds: [] as string[],
    domainId: "ky",
  };

  it("parses with a valid preset", () => {
    const result = bookSchema.safeParse({ ...baseBook, practiceDepth: "fast" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.practiceDepth).toBe("fast");
    }
  });

  it("rejects an unknown preset", () => {
    const result = bookSchema.safeParse({
      ...baseBook,
      practiceDepth: "turbo",
    });
    expect(result.success).toBe(false);
  });

  it("parses with practiceDepth absent", () => {
    const result = bookSchema.safeParse(baseBook);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.practiceDepth).toBeUndefined();
    }
  });
});

describe("domainSchema exercises (plan 0027 §10)", () => {
  const baseDomain = {
    id: "ky",
    code: "ky",
    kind: "language" as const,
    title: "Kyrgyz",
    glossLanguage: "en",
  };

  it("parses with a valid allow-list", () => {
    const result = domainSchema.safeParse({
      ...baseDomain,
      exercises: ["matching"],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.exercises).toEqual(["matching"]);
    }
  });

  it("rejects an empty allow-list", () => {
    const result = domainSchema.safeParse({ ...baseDomain, exercises: [] });
    expect(result.success).toBe(false);
  });

  it("rejects an unknown exercise name", () => {
    const result = domainSchema.safeParse({
      ...baseDomain,
      exercises: ["bogus"],
    });
    expect(result.success).toBe(false);
  });

  it("parses with exercises absent", () => {
    const result = domainSchema.safeParse(baseDomain);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.exercises).toBeUndefined();
    }
  });
});

/**
 * Plan 0027: authored-option questions and exams — classes (ae) the payload,
 * (af) the task/payload pairing, (ag) the exam.
 *
 * Every case seeds exactly one violation into the shared fixture, the way
 * the classes above it do.
 */
describe("authored questions and exams (plan 0027)", () => {
  /** Adds a `question` item, a task over it, and an exam listing that task —
   * the smallest fully valid arrangement of the whole feature. Callers
   * mutate one piece of it to seed a violation. */
  function withExam() {
    const fixture = makeFixture();
    const question: QuestionItemLike = {
      id: "ky-item-q1",
      kind: "question",
      payload: {
        stem: "Which of these are layers?",
        options: [
          { text: "Presentation", correct: true },
          { text: "Domain", correct: true },
          { text: "Tuesday", correct: false },
        ],
      },
      sourceRef: fixture.resource.id,
    };
    const rowQuestion: QuestionItemLike = {
      id: "ky-item-q2",
      kind: "question",
      payload: {
        stem: "Assign each statement",
        options: [
          { text: "A blackbox hides its internals", correct: true },
          { text: "A whitebox hides its internals", correct: false },
        ],
        labels: ["Richtig", "Falsch"],
      },
      sourceRef: fixture.resource.id,
    };
    const choiceTask: TaskLike = {
      id: "ky-task-choice-1",
      type: "choice",
      itemIds: [question.id],
    };
    const assignTask: TaskLike = {
      id: "ky-task-assign-1",
      type: "assign",
      itemIds: [rowQuestion.id],
    };
    const exam: ExamLike = {
      id: "ky-exam-1",
      topicId: fixture.book.id,
      title: "Mock exam",
      description: "iSAQB CPSA-F, © iSAQB e.V.",
      questions: [
        { taskId: choiceTask.id, points: 2 },
        { taskId: assignTask.id, points: 3 },
      ],
      ruleset: {
        passPercent: 60,
        timeLimitMinutes: 75,
        partialCredit: true,
        negativeMarking: true,
      },
    };
    fixture.input.items.push(question, rowQuestion);
    fixture.input.tasks.push(choiceTask, assignTask);
    fixture.input.exams = [exam];
    fixture.unit.itemIds.push(question.id, rowQuestion.id);
    fixture.unit.taskIds.push(choiceTask.id, assignTask.id);
    fixture.book.examIds = [exam.id];
    return { ...fixture, question, rowQuestion, choiceTask, assignTask, exam };
  }

  it("accepts a book with question items and an exam", () => {
    const { input } = withExam();
    const result = validateContent(input);
    expect("content" in result).toBe(true);
    if ("content" in result) {
      expect(result.content.exams).toHaveLength(1);
      expect(result.content.exams[0]?.ruleset.passPercent).toBe(60);
    }
  });

  it("accepts a book with no exams at all — examIds is optional", () => {
    const result = validateContent(makeFixture().input);
    expect("content" in result).toBe(true);
    if ("content" in result) {
      expect(result.content.exams).toEqual([]);
      expect(result.content.topic.examIds).toBeUndefined();
    }
  });

  // --- class (af): the pairing ---

  it("rejects a choice task whose item carries labels", () => {
    const { input, question } = withExam();
    question.payload.labels = ["Richtig", "Falsch"];
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      'choice task item "ky-item-q1" is a question of type "assign"',
    );
  });

  it("rejects an assign task whose item carries no labels", () => {
    const { input, rowQuestion } = withExam();
    delete rowQuestion.payload.labels;
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      'assign task item "ky-item-q2" is a question of type "choice"',
    );
  });

  // --- class (ae): the payload ---

  it("rejects a choice question with every option correct", () => {
    const { input, question } = withExam();
    for (const option of question.payload.options!) {
      option.correct = true;
    }
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      "has no incorrect option",
    );
  });

  it("rejects a choice question with no correct option", () => {
    const { input, question } = withExam();
    for (const option of question.payload.options!) {
      option.correct = false;
    }
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      "has no correct option",
    );
  });

  it("rejects a blank assign label", () => {
    const { input, rowQuestion } = withExam();
    rowQuestion.payload.labels = ["Richtig", "   "];
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      "assign question label 2 is blank",
    );
  });

  it("rejects a question with one option", () => {
    const { input, question } = withExam();
    question.payload.options = [{ text: "Only", correct: true }];
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      "ky-item-q1: question has 1 option(s) (needs >= 2)",
    );
  });

  // --- class (ag): the exam ---

  it("rejects an exam referencing a task that is not choice/assign", () => {
    const { input, exam, taskRecall } = withExam();
    exam.questions[0] = { taskId: taskRecall.id, points: 1 };
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      'is of type "recall"',
    );
  });

  it("rejects an exam referencing a dangling task id", () => {
    const { input, exam } = withExam();
    exam.questions[0] = { taskId: "ky-task-nope", points: 1 };
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      'dangling task reference "ky-task-nope"',
    );
  });

  it("rejects an exam referencing a two-item task", () => {
    const { input, choiceTask, question, rowQuestion } = withExam();
    // Both questions in one task: legal for unit practice, ambiguous for an
    // exam entry, which carries one question's points.
    delete rowQuestion.payload.labels;
    choiceTask.itemIds = [question.id, rowQuestion.id];
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      "holds 2 items (an exam question is exactly one)",
    );
  });

  it("rejects a duplicate task id within one exam", () => {
    const { input, exam, choiceTask } = withExam();
    exam.questions[1] = { taskId: choiceTask.id, points: 1 };
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      'duplicate task reference "ky-task-choice-1"',
    );
  });

  it("rejects an exam present in the document but absent from examIds", () => {
    const { input, book } = withExam();
    book.examIds = [];
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      "exam is not referenced in topic.examIds",
    );
  });

  it("rejects an examIds entry with no exam behind it", () => {
    const { input, book } = withExam();
    book.examIds = [...(book.examIds ?? []), "ky-exam-ghost"];
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      'dangling exam reference "ky-exam-ghost"',
    );
  });

  it("rejects an exam whose topicId is another book", () => {
    const { input, exam } = withExam();
    exam.topicId = "german";
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      'topicId "german" does not match topic id "kyrgyz"',
    );
  });

  it("rejects an exam id without the book's code prefix", () => {
    const { input, exam, book } = withExam();
    exam.id = "exam-1";
    book.examIds = ["exam-1"];
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      'exam id must start with "ky-"',
    );
  });

  it("keeps question items out of the duplicate-display-text check", () => {
    // Class (h) calls `itemDisplayText`, which throws for a question exactly
    // as it does for a pair. Two questions sharing a stem must validate
    // rather than blow up the validator.
    const { input, rowQuestion, question } = withExam();
    rowQuestion.payload.stem = question.payload.stem;
    expect("content" in validateContent(input)).toBe(true);
  });

  // --- class (ae), amended 2026-09-11: explanation and per-option why ---

  it("accepts a question with why and explanation", () => {
    const { input, question } = withExam();
    question.payload.explanation = "Presentation and Domain are layers.";
    question.payload.options![0]!.why = "It is a layer.";
    expect("content" in validateContent(input)).toBe(true);
  });

  it("rejects a blank explanation", () => {
    const { input, question } = withExam();
    question.payload.explanation = "   ";
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      "question explanation is blank",
    );
  });

  it("rejects a blank option why", () => {
    const { input, question } = withExam();
    question.payload.options![0]!.why = "   ";
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      'question option 1 "why" is blank',
    );
  });

  // --- plan 0029: diagrams (the payload rules are in question.test.ts) ---

  it("accepts a diagram question in a unit and in an exam", () => {
    const { input, rowQuestion, assignTask } = withExam();
    rowQuestion.payload = {
      stem: "Connect the boxes",
      diagram: "flowchart TD\n a[A] --> b[B]",
      ask: "connect",
    };
    assignTask.type = "connect";
    expect("content" in validateContent(input)).toBe(true);
  });

  it("names the item, the option and the line of a broken diagram", () => {
    const { input, question } = withExam();
    question.payload.diagram = "flowchart TD\n a ==> b";
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      'ky-item-q1: diagram: line 2: cannot read "==> b"',
    );
  });

  it("names the note of a broken diagram", () => {
    const { input } = withExam();
    input.noteDiagrams.push({ noteStem: "intro", source: "flowchart TD" });
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      "ky-note-intro: diagram: line 1: the diagram has no boxes",
    );
  });

  // --- class (ag), amended 2026-09-11: questions[].lessonId ---

  it("accepts an exam question with a resolving lessonId", () => {
    const { input, exam, lesson } = withExam();
    exam.questions[0]!.lessonId = lesson.id;
    expect("content" in validateContent(input)).toBe(true);
  });

  it("rejects a dangling lessonId, naming the exam", () => {
    const { input, exam } = withExam();
    exam.questions[0]!.lessonId = "ky-lesson-ghost";
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      `${exam.id}: dangling lessonId reference "ky-lesson-ghost" in questions`,
    );
  });

  // --- class (ah): exam-only ownership (plan 0027 §3a) ---

  /** A `choice` task and its item that belong to no unit — only the exam
   * references either of them. */
  function withExamOnlyTask() {
    const fixture = makeFixture();
    const question: QuestionItemLike = {
      id: "ky-item-q1",
      kind: "question",
      payload: {
        stem: "Which of these are layers?",
        options: [
          { text: "Presentation", correct: true },
          { text: "Domain", correct: true },
          { text: "Tuesday", correct: false },
        ],
      },
      sourceRef: fixture.resource.id,
    };
    const choiceTask: TaskLike = {
      id: "ky-task-choice-1",
      type: "choice",
      itemIds: [question.id],
    };
    const exam: ExamLike = {
      id: "ky-exam-1",
      topicId: fixture.book.id,
      title: "Mock exam",
      description: "iSAQB CPSA-F, © iSAQB e.V.",
      questions: [{ taskId: choiceTask.id, points: 2 }],
      ruleset: {
        passPercent: 60,
        timeLimitMinutes: 75,
        partialCredit: true,
        negativeMarking: true,
      },
    };
    fixture.input.items.push(question);
    fixture.input.tasks.push(choiceTask);
    fixture.input.exams = [exam];
    fixture.book.examIds = [exam.id];
    // Deliberately not added to fixture.unit.itemIds/taskIds: this task and
    // its item belong to no unit, only to the exam.
    return { ...fixture, question, choiceTask, exam };
  }

  it("passes: an exam-only task and its item, owned by no unit", () => {
    const { input } = withExamOnlyTask();
    expect("content" in validateContent(input)).toBe(true);
  });

  it("fails as orphaned when the same task is referenced by no exam", () => {
    const { input, choiceTask } = withExamOnlyTask();
    input.exams = [];
    input.topic.examIds = [];
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      `${choiceTask.id}: task is orphaned (owned by no unit)`,
    );
  });

  it("fails when an exam-only task's item also sits in a unit's itemIds", () => {
    const { input, question, unit } = withExamOnlyTask();
    unit.itemIds.push(question.id);
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      `exam-only task's item "${question.id}" is owned by a unit`,
    );
  });

  it("(af) runs even for an exam-only task with no owning unit", () => {
    // Before the move, (af) sat after the owning-unit guard and never saw
    // an exam-only task — this exact case silently passed.
    const { input, question } = withExamOnlyTask();
    question.payload.labels = ["Richtig", "Falsch"];
    expect(expectErrors(validateContent(input)).join("\n")).toContain(
      'choice task item "ky-item-q1" is a question of type "assign"',
    );
  });
});
