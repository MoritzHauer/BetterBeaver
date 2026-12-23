import { describe, expect, it } from "vitest";
import type { BookDocument, DomainDocument } from "@betterbeaver/schema";
import type { Change, ChangeDraft } from "./changeList.js";
import {
  applyChanges,
  buildChangeRequest,
  changeTargets,
  checkChanges,
  readChanges,
} from "./changeList.js";
import { diffContent } from "./diffContent.js";
import { documentProblems } from "./documentProblems.js";
import { draftContent } from "./draftContent.js";
import { sourcePassages } from "./sourcePassages.js";
import type { SourceFile, SourceLicence } from "./sourceRules.js";
import { bookWords } from "./tutorContext.js";

/** Suggested changes (spec 0030-3): what a model can and can't do to a draft. */

const NOTE = `# Building

A dam starts with *one* log.

## Water

It gets deep.

[img:b-pond] The pond

- Fish come later.
`;

const card = (id: string, term: string, example?: string) => ({
  id,
  kind: "concept",
  sourceRef: "b-source",
  payload: {
    term,
    definition: `What a ${term} is.`,
    ...(example === undefined ? {} : { example }),
  },
});

const book: BookDocument = {
  topic: {
    id: "b",
    code: "b",
    title: "Beavers",
    description: "",
    lessonIds: ["b-lesson"],
    domainId: "d",
    examIds: ["b-exam"],
  },
  lessons: [
    {
      id: "b-lesson",
      topicId: "b",
      title: "Lesson",
      goal: "g",
      unitIds: ["b-unit"],
    },
  ],
  units: [
    {
      id: "b-unit",
      lessonId: "b-lesson",
      title: "Dams",
      goal: "Say what a dam is.",
      itemIds: ["d-dam", "b-lodge"],
      taskIds: ["b-recall"],
      noteIds: ["b-note-building"],
    },
  ],
  items: [
    card("b-lodge", "lodge", "A dome."),
    {
      id: "b-secret",
      kind: "question",
      sourceRef: "b-source",
      payload: {
        stem: "The exam's own question",
        options: [
          { text: "yes", correct: true },
          { text: "no", correct: false },
        ],
      },
    },
  ],
  tasks: [
    { id: "b-recall", type: "recall", itemIds: ["d-dam", "b-lodge"] },
    { id: "b-exam-task", type: "choice", itemIds: ["b-secret"] },
  ],
  exams: [
    {
      id: "b-exam",
      topicId: "b",
      title: "Exam",
      description: "",
      questions: [{ taskId: "b-exam-task", points: 1 }],
      durationMinutes: 10,
      ruleset: {
        passPercent: 50,
        partialCredit: false,
        negativeMarking: false,
      },
    },
  ],
  resources: [{ id: "b-source", title: "R", path: "https://example.com" }],
  notes: [{ stem: "building", markdown: NOTE }],
};
const domain: DomainDocument = {
  domain: {
    id: "d",
    code: "d",
    kind: "general",
    title: "Beavers",
    glossLanguage: "en",
  },
  entries: [card("d-dam", "dam")],
  families: [],
};
const assets = {
  audioByBook: new Map(),
  imageByBook: new Map([["b", ["b-pond"]]]),
  audioByDomain: new Map(),
  imageByDomain: new Map(),
};

function draftOf(
  ofBook: BookDocument = book,
  ofDomain: DomainDocument = domain,
  canEditLexicon = true,
): ChangeDraft {
  const { content, parsed } = draftContent(ofBook, ofDomain, assets);
  return {
    book: ofBook,
    domain: ofDomain,
    content,
    domainContent: {
      domain: parsed.domain,
      entries: parsed.entries,
      families: parsed.families,
      linksByEntryId: new Map(),
    },
    noteMarkdown: (stem) =>
      ofBook.notes.find((note) => note.stem === stem)?.markdown,
    canEditLexicon,
    problemsOf: (nextBook, nextDomain) =>
      documentProblems(nextBook, nextDomain, assets).all,
  };
}

/** Everything between the model's reply and the draft, all changes kept. */
function run(reply: unknown, draft = draftOf()) {
  const targets = changeTargets(draft, {});
  let count = 0;
  const read = readChanges(
    typeof reply === "string" ? reply : JSON.stringify(reply),
    targets,
    draft,
    (code) => `${code}-new-${(count += 1)}`,
  );
  if (read === null) {
    return null;
  }
  const { usable, dropped } = checkChanges(
    draft,
    read.changes,
    bookWords(draft.content, draft.domainContent, draft.noteMarkdown),
  );
  const changes = usable.map(({ change }) => change);
  return {
    changes,
    notes: usable.map(({ notes }) => notes),
    dropped: [...read.dropped, ...dropped],
    reason: read.reason,
    after: applyChanges(draft, changes),
  };
}
const form = (...changes: object[]) => ({ changes, reason: "" });

/** The number the model sees in front of a target. */
const numberOf = (title: string, draft = draftOf()): number =>
  changeTargets(draft, {}).findIndex((target) => target.title === title) + 1;

const shorten = {
  type: "reword",
  number: numberOf("dam"),
  field: "definition",
  text: "A wall of logs.",
};
const ask = {
  type: "addQuestion",
  number: 1,
  question: "Why build a dam?",
  options: [
    { text: "For deep water", correct: true, why: "It hides the door." },
    { text: "To catch fish", correct: false, why: "Beavers eat bark." },
  ],
};

describe("changeTargets", () => {
  it("offers texts only, and keeps a note's pictures out of them", () => {
    expect(
      changeTargets(draftOf(), {}).map(({ title, fields }) => [title, fields]),
    ).toEqual([
      ["Dams", { goal: "Say what a dam is." }],
      ["Building", { text: "A dam starts with *one* log." }],
      ["Building: Water", { text: "It gets deep." }],
      ["Building: Water", { text: "- Fish come later." }],
      ["dam", { definition: "What a dam is.", example: "" }],
      ["lodge", { definition: "What a lodge is.", example: "A dome." }],
    ]);
  });

  it("offers nothing of a shared lexicon that isn't the author's", () => {
    const fields = changeTargets(draftOf(book, domain, false), {}).map(
      (target) => [target.title, Object.keys(target.fields)],
    );
    expect(fields).toContainEqual(["dam", []]);
    expect(fields).toContainEqual(["lodge", ["definition", "example"]]);
  });

  it("lets an empty note be filled", () => {
    const empty = {
      ...book,
      notes: [{ stem: "building", markdown: "# New note\n\n" }],
    };
    const result = run(
      form({ type: "reword", number: 2, field: "text", text: "First words." }),
      draftOf(empty),
    );
    expect(result?.after.book.notes[0]?.markdown).toBe(
      "# New note\n\nFirst words.",
    );
  });
});

describe("a kept change", () => {
  it("replaces one text, shows up in the diff, and touches nothing else", () => {
    const result = run(form(shorten));
    const { after } = result!;
    expect(after.book).toBe(book);
    expect(after.domain.entries).toEqual([
      {
        ...card("d-dam", "dam"),
        payload: { term: "dam", definition: "A wall of logs." },
      },
    ]);
    const { status } = diffContent(book, after.book, domain, after.domain);
    expect([...status].filter(([, value]) => value !== "unchanged")).toEqual([
      ["d-dam", "changed"],
    ]);
    expect(result?.notes).toEqual([[{ kind: "length", words: 4, fits: true }]]);
  });

  it("leaves the documents it started from as they were, for the Undo", () => {
    const before = JSON.stringify([book, domain]);
    const result = run(
      form(shorten, ask, {
        type: "addNoteSection",
        number: 2,
        heading: "Tools",
        text: "Teeth.",
      }),
    );
    expect(result?.changes).toHaveLength(3);
    expect(JSON.stringify([book, domain])).toBe(before);
  });

  it("adds a question that passes the Book's checks, marked as the AI's", () => {
    const { after, notes } = run(form(ask))!;
    expect(after.book.items.at(-1)).toEqual({
      id: "b-new-1",
      kind: "question",
      sourceRef: "b-source",
      payload: {
        stem: "Why build a dam?",
        options: ask.options,
        generated: true,
      },
    });
    expect(after.book.tasks.at(-1)).toEqual({
      id: "b-new-2",
      type: "choice",
      itemIds: ["b-new-1"],
    });
    expect(after.book.units[0]).toMatchObject({
      itemIds: ["d-dam", "b-lodge", "b-new-1"],
      taskIds: ["b-recall", "b-new-2"],
    });
    expect(notes).toEqual([[{ kind: "explained", all: true }]]);
    expect(documentProblems(after.book, after.domain, assets).all).toEqual(
      documentProblems(book, domain, assets).all,
    );
  });

  it("adds a card to the lexicon and to the unit's own flashcards", () => {
    const { after } = run(
      form({
        type: "addCard",
        number: 1,
        term: "kit",
        definition: "A young beaver.",
        example: "",
      }),
    )!;
    expect(after.domain.entries.at(-1)).toEqual({
      id: "d-new-1",
      kind: "concept",
      sourceRef: "b-source",
      payload: { term: "kit", definition: "A young beaver.", generated: true },
    });
    expect(after.book.tasks[0]).toMatchObject({
      id: "b-recall",
      itemIds: ["d-dam", "b-lodge", "d-new-1"],
    });
    expect(after.book.tasks).toHaveLength(book.tasks.length);
  });

  it("puts a card into the Book when the lexicon isn't the author's", () => {
    const { after } = run(
      form({
        type: "addCard",
        number: 1,
        term: "kit",
        definition: "A young beaver.",
        example: "",
      }),
      draftOf(book, domain, false),
    )!;
    expect(after.domain).toBe(domain);
    expect(after.book.items.at(-1)).toMatchObject({ id: "b-new-1" });
  });

  it("changes several parts of one note without losing its picture", () => {
    const { after } = run(
      form(
        {
          type: "addNoteSection",
          number: 3,
          heading: "## Tools",
          text: "# Tools\n\nTeeth and paws.",
        },
        {
          type: "reword",
          number: 3,
          field: "text",
          text: "## Water\n\nIt gets **very** deep.",
        },
      ),
    )!;
    expect(after.book.notes[0]?.markdown).toBe(`# Building

A dam starts with *one* log.

## Water

It gets **very** deep.

[img:b-pond] The pond

- Fish come later.

## Tools

Teeth and paws.`);
  });
});

describe("what a model can't do", () => {
  const cases: [string, object, string][] = [
    ["a number that isn't there", { ...shorten, number: 99 }, "missing"],
    [
      "an id instead of a number",
      { ...shorten, number: "b-secret" },
      "missing",
    ],
    ["deleting", { type: "delete", number: shorten.number }, "not-possible"],
    ["emptying a text", { ...shorten, text: " " }, "not-possible"],
    [
      "a field the entry doesn't have",
      { ...shorten, field: "goal" },
      "not-possible",
    ],
    ["a setting", { ...shorten, field: "domainId", text: "x" }, "not-possible"],
    ["the same text again", { ...shorten, text: "What a dam is." }, "same"],
    [
      "a question without a wrong option",
      { ...ask, options: [ask.options[0]] },
      "problem",
    ],
    [
      "a card the unit has already",
      {
        type: "addCard",
        number: 1,
        term: "Dam",
        definition: "Another one.",
        example: "",
      },
      "same",
    ],
    [
      "a picture that isn't there",
      { type: "reword", number: 2, field: "text", text: "[img:b-none] Look" },
      "not-possible",
    ],
  ];
  it.each(cases)("%s changes nothing", (_name, change, reason) => {
    const result = run(form(change));
    expect(result?.dropped).toEqual([reason]);
    expect(result?.after.book).toBe(book);
    expect(result?.after.domain).toBe(domain);
  });

  it("never sees an exam question, and can't name one", () => {
    const { request } = buildChangeRequest({
      bookId: "b",
      title: "Beavers",
      targets: changeTargets(draftOf(), {}),
      history: [],
      wish: "Change the exam",
      domain: draftOf().domainContent,
      contextTokens: 12_000,
    });
    expect(request.system).not.toContain("The exam's own question");
    expect(request.system).toContain("definition: What a dam is.");
  });

  it("adds no question twice", () => {
    const first = run(form(ask, ask))!;
    expect(first.dropped).toEqual(["same"]);
    const again = run(form(ask), draftOf(first.after.book));
    expect(again?.dropped).toEqual(["same"]);
  });

  it("keeps the good suggestions next to a bad one", () => {
    const result = run(form({ ...shorten, number: 99 }, shorten, shorten));
    expect(result?.changes).toHaveLength(1);
    expect(result?.dropped).toEqual(["missing", "same"]);
  });

  it("reads a form with something around it, and nothing else", () => {
    expect(
      run(`Here you are:\n\`\`\`json\n${JSON.stringify(form(shorten))}\n\`\`\``)
        ?.changes,
    ).toHaveLength(1);
    expect(run("I'd shorten the definition.")).toBeNull();
    expect(run('{"changes":[{"type":"rew')).toBeNull();
    expect(run({ changes: [], reason: "I can't delete." })?.reason).toBe(
      "I can't delete.",
    );
  });
});

it("doesn't add a suggestion to a text that has changed since", () => {
  const { changes } = run(form(shorten))!;
  const edited = applyChanges(draftOf(), [
    { ...(changes[0] as Extract<Change, { type: "reword" }>), after: "Mine." },
  ]);
  const { usable, dropped } = checkChanges(
    draftOf(edited.book, edited.domain),
    changes,
    null,
  );
  expect(usable).toEqual([]);
  expect(dropped).toEqual(["outdated"]);
});

describe("a language Book", () => {
  const kyrgyz: DomainDocument = {
    domain: {
      id: "d",
      code: "d",
      kind: "language",
      title: "Kyrgyz",
      glossLanguage: "en",
      readAloudLang: "ky",
    },
    entries: [
      {
        id: "d-water",
        kind: "lexeme",
        sourceRef: "b-source",
        payload: {
          script: "суу",
          transliteration: "suu",
          gloss: "water",
          example: { text: "Суу муздак.", translation: "The water is cold." },
        },
      },
    ],
    families: [],
  };
  const lessons: BookDocument = {
    ...book,
    units: [
      {
        ...(book.units[0] as object),
        itemIds: ["d-water"],
        noteIds: [],
      },
    ],
    items: [],
    tasks: [{ id: "b-recall", type: "recall", itemIds: ["d-water"] }],
    exams: [],
    notes: [],
    topic: { ...(book.topic as object), examIds: [] },
  };
  const draft = draftOf(lessons, kyrgyz);

  it("lets its explanations be changed, never its words", () => {
    const water = changeTargets(draft, {})[1];
    expect(water?.fields).toEqual({
      definition: "water",
      translation: "The water is cold.",
    });
    const result = run(
      form(
        {
          type: "reword",
          number: 2,
          field: "translation",
          text: "Cold water.",
        },
        { type: "reword", number: 2, field: "script", text: "сув" },
        {
          type: "addCard",
          number: 1,
          term: "нан",
          definition: "bread",
          example: "",
        },
      ),
      draft,
    )!;
    expect(result.dropped).toEqual(["not-possible", "not-possible"]);
    expect(result.after.domain.entries[0]).toMatchObject({
      payload: {
        script: "суу",
        example: { text: "Суу муздак.", translation: "Cold water." },
      },
    });
  });

  it("doesn't offer the model a form for new words", () => {
    const { form: offered } = buildChangeRequest({
      bookId: "b",
      title: "Water",
      targets: changeTargets(draft, {}),
      history: [],
      wish: "Add a word",
      domain: draft.domainContent,
      contextTokens: 12_000,
    });
    expect(JSON.stringify(offered)).not.toContain("addCard");
  });

  it("drops a question with a word that isn't in the Book", () => {
    const asking = (word: string) => ({
      ...ask,
      question: `What does ${word} mean?`,
    });
    expect(run(form(asking("суу")), draft)?.dropped).toEqual([]);
    expect(run(form(asking("нан")), draft)?.dropped).toEqual(["words"]);
  });

  it("says so when it can't tell", () => {
    const { usable } = checkChanges(
      draft,
      readChanges(
        JSON.stringify(form(ask)),
        changeTargets(draft, {}),
        draft,
        (code) => `${code}-new`,
      )!.changes.map((change) =>
        change.type === "addQuestion"
          ? { ...change, taskId: "b-new-task" }
          : change,
      ),
      null,
    );
    expect(usable[0]?.notes).toContainEqual({ kind: "unchecked-words" });
  });
});

describe("the author's own files", () => {
  const NOTES =
    "The family sleeps on a dry platform above the waterline, and air gets in.";
  const file = (licence: SourceLicence, text = NOTES): SourceFile => ({
    id: "b/notes",
    bookId: "b",
    title: "Field notes",
    licence,
    allows: [],
    credit: "",
    text,
    addedAt: 0,
  });
  const copy = {
    ...shorten,
    text: "A family sleeps on a dry platform above the waterline.",
  };
  const notesOn = (change: object, files: SourceFile[]) => {
    const draft = draftOf();
    const read = readChanges(
      JSON.stringify(form(change)),
      changeTargets(draft, {}),
      draft,
      (code) => `${code}-new`,
    );
    return checkChanges(draft, read?.changes ?? [], null, files)
      .usable.flatMap(({ notes }) => notes)
      .filter(({ kind }) => kind === "copied");
  };

  it("are material without a number, so nothing can be changed in them", () => {
    const targets = changeTargets(draftOf(), {});
    const input = {
      bookId: "b",
      title: "Beavers",
      targets,
      history: [],
      wish: "Add a question about air",
      domain: draftOf().domainContent,
      contextTokens: 12_000,
    };
    const { request, targets: sent } = buildChangeRequest({
      ...input,
      sources: sourcePassages(file("own")),
    });
    expect(request.system).toContain(`Sources:\n- Field notes\n${NOTES}`);
    expect(request.system).toContain("never their sentences");
    expect(request.files).toEqual(["b/notes"]);
    expect(sent).toHaveLength(targets.length);
    expect(buildChangeRequest(input).request.system).not.toContain("Sources:");
  });

  it.each(["protected", "cc", "permission"] as const)(
    "stop a suggestion that repeats one that is %s",
    (licence) => {
      expect(notesOn(copy, [file(licence)])).toEqual([
        {
          kind: "copied",
          words: 9,
          passage: "family sleeps on a dry platform above the waterline",
          from: "Field notes",
        },
      ]);
    },
  );

  it("may be repeated when they are free or the author's own", () => {
    expect(notesOn(copy, [file("own"), file("free")])).toEqual([]);
  });

  it("are compared with every text of a new question", () => {
    const why = "Because the family sleeps on a dry platform above the water.";
    const change = {
      ...ask,
      options: [ask.options[0], { ...ask.options[1], why }],
    };
    expect(notesOn(change, [file("protected")])).toMatchObject([{ words: 9 }]);
    expect(notesOn(ask, [file("protected")])).toEqual([]);
  });

  it("are credited in the Book's description, after what stands there", () => {
    const draft = draftOf();
    const { book: after } = applyChanges(draft, [], ["Source: A, CC BY"]);
    expect(after.topic).toMatchObject({ description: "Source: A, CC BY" });
    expect(
      applyChanges({ book: after, domain }, [], ["Source: B"]).book.topic,
    ).toMatchObject({ description: "Source: A, CC BY\nSource: B" });
    expect(applyChanges(draft, []).book).toBe(book);
  });
});
