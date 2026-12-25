import { describe, expect, it } from "vitest";
import type { Content, Item } from "@betterbeaver/schema";
import type { DomainContent } from "./domain.js";
import { sourcePassages } from "./sourcePassages.js";
import {
  UNKNOWN_WORD,
  addWords,
  bookLanguage,
  bookWords,
  buildAnswerRequest,
  buildPassages,
  copyText,
  readAnswer,
  selectPassages,
} from "./tutorContext.js";

const concept = (id: string, term: string, definition: string): Item => ({
  id,
  kind: "concept",
  payload: { term, definition },
  sourceRef: "src",
});
const lexeme = (id: string, script: string, gloss: string): Item => ({
  id,
  kind: "lexeme",
  payload: { script, transliteration: "x", gloss },
  sourceRef: "src",
});
const question = (id: string, stem: string): Item => ({
  id,
  kind: "question",
  payload: {
    stem,
    options: [
      { text: "Yes", correct: true, why: "because" },
      { text: "Never", correct: false },
    ],
  },
  sourceRef: "src",
});
const unit = (id: string, lessonId: string, itemIds: string[]) => ({
  id,
  lessonId,
  title: `Title ${id}`,
  goal: `Goal ${id}`,
  itemIds,
  taskIds: [],
  noteIds: id === "u1" ? ["n1"] : [],
});

const content: Content = {
  topic: {
    id: "b",
    code: "b",
    domainId: "d",
    title: "Book",
    description: "",
    lessonIds: ["l1", "l2"],
  },
  // Stored out of order on purpose: reading order comes from the ids.
  lessons: [
    { id: "l2", topicId: "b", title: "Two", goal: "", unitIds: ["u3"] },
    { id: "l1", topicId: "b", title: "One", goal: "", unitIds: ["u1", "u2"] },
  ],
  units: [
    unit("u3", "l2", ["c3"]),
    unit("u2", "l1", ["c1", "c2", "q2"]),
    unit("u1", "l1", ["c1", "q1", "s1"]),
  ],
  items: [
    concept("c1", "Dam", "A wall of logs."),
    concept("c2", "Lodge", "A dome of mud."),
    concept("c3", "Kit", "A young beaver."),
    question("q1", "Is this practice?"),
    question("q2", "Is this the exam?"),
    {
      id: "s1",
      kind: "sentence",
      payload: {
        text: "Beavers {{c1::gnaw}} wood.",
        translation: "They chew.",
      },
      sourceRef: "src",
    },
  ],
  tasks: [
    { id: "t1", type: "choice", itemIds: ["q1"] },
    { id: "t2", type: "choice", itemIds: ["q2"] },
  ],
  exams: [
    {
      id: "e",
      topicId: "b",
      title: "Exam",
      description: "",
      questions: [{ taskId: "t2", points: 1 }],
      ruleset: {
        passPercent: 60,
        timeLimitMinutes: 10,
        partialCredit: false,
        negativeMarking: false,
      },
    },
  ],
  resources: [],
  notes: [{ id: "n1", stem: "note" }],
};
const markdown = (stem: string) =>
  stem === "note"
    ? "# Wood\n\nIntro with **bold** and [icon:log_1] icon.\n\n## Bark\n\n- soft\n- tasty\n"
    : undefined;

const general: DomainContent = {
  domain: {
    id: "d",
    code: "d",
    kind: "general",
    title: "Domain",
    glossLanguage: "en",
  },
  entries: [],
  families: [],
  linksByEntryId: new Map(),
};
const kyrgyz: DomainContent = {
  ...general,
  domain: { ...general.domain, kind: "language", readAloudLang: "ky" },
  entries: [lexeme("w2", "рахмат", "thank you")],
};
const kyrgyzContent: Content = {
  ...content,
  items: [lexeme("c1", "салам", "hello"), lexeme("c2", "жакшы", "good")],
};

const ids = (passages: readonly { id: string }[]) => passages.map((p) => p.id);

describe("buildPassages", () => {
  it("puts diagrams into words, in notes and in questions", () => {
    const flow = "flowchart LR\n  a[Shop] --> b[Cart]\n  b --> c[Bank]";
    const asked: Content = {
      ...content,
      items: [
        concept("c1", "Dam", "A wall of logs."),
        {
          id: "q1",
          kind: "question",
          payload: {
            stem: "Which arrow leaves the shop?",
            options: [],
            diagram: flow,
            marks: ["a-->b"],
          },
          sourceRef: "src",
        },
      ],
    };
    const [, note, , onDiagram] = buildPassages(
      asked,
      { unitId: "u1" },
      () => `# Pictures\n\n\`\`\`mermaid\n${flow}\n\`\`\``,
    );
    expect(note?.text).toBe("Diagram: Shop to Cart; Cart to Bank");
    expect(onDiagram?.text).toBe(
      "Question: Which arrow leaves the shop?\nDiagram: Shop to Cart; Cart to Bank\nright: Shop to Cart",
    );
  });

  it("covers one unit, in reading order, with its note split at headings", () => {
    const passages = buildPassages(
      content,
      { lessonId: "l1", unitId: "u1" },
      markdown,
    );
    expect(ids(passages)).toEqual(["u1", "n1#0", "n1#1", "c1", "q1", "s1"]);
    expect(passages[1]).toMatchObject({
      title: "Wood",
      text: "Intro with bold and icon.",
      page: "theory",
    });
    expect(passages[2]).toMatchObject({
      title: "Wood: Bark",
      text: "- soft\n- tasty",
    });
    expect(passages[5]?.text).toBe("Beavers gnaw wood. (They chew.)");
  });

  it("covers the whole Book in lesson order and lists a shared card once", () => {
    const passages = buildPassages(content, {}, markdown);
    expect(ids(passages).filter((id) => !id.startsWith("n1"))).toEqual([
      "u1",
      "c1",
      "q1",
      "s1",
      "u2",
      "c2",
      "u3",
      "c3",
    ]);
  });

  it("never includes an exam's question, although a unit owns it", () => {
    for (const scope of [{}, { lessonId: "l1", unitId: "u2" }]) {
      const text = buildPassages(content, scope, markdown)
        .map((p) => p.title + p.text)
        .join("\n");
      expect(text).not.toContain("Is this the exam?");
    }
  });
});

describe("selectPassages", () => {
  const passages = buildPassages(content, {}, markdown);

  it("keeps everything when it fits", () => {
    expect(selectPassages(passages, "dam", 10_000)).toHaveLength(
      passages.length,
    );
  });

  it("finds the card a question is about, also in another word form", () => {
    expect(ids(selectPassages(passages, "What are lodges?", 20))).toEqual([
      "c2",
    ]);
  });

  it("falls back to titles and goals when nothing matches", () => {
    expect(ids(selectPassages(passages, "xyz", 40))).toEqual(["u1", "u2"]);
  });

  it("stays inside the budget", () => {
    expect(selectPassages(passages, "beaver wood dam lodge", 0)).toEqual([]);
  });
});

describe("buildAnswerRequest", () => {
  const passages = buildPassages(content, { unitId: "u1" }, markdown);
  const input = {
    bookId: "b",
    title: "Title u1",
    passages,
    history: [],
    question: "What is a dam?",
    domain: general,
    contextTokens: 6000,
  };

  it("numbers the passages the way readAnswer reads them back", () => {
    const { request, passages: sent } = buildAnswerRequest(input);
    const dam = sent.findIndex((p) => p.id === "c1");
    expect(request.system).toContain(`[${dam + 1}] Dam\nDam: A wall of logs.`);
    expect(readAnswer(`Logs [${dam + 1}].`, sent, null).sources[0]?.id).toBe(
      "c1",
    );
    expect(copyText(request)).toContain("Question: What is a dam?");
  });

  it("ends with the rule that a small model otherwise forgets", () => {
    const { system } = buildAnswerRequest(input).request;
    expect(system.split("\n").at(-1)).toMatch(/language of the learner's/);
  });

  it("drops old citations and starts the history with the user", () => {
    const { request } = buildAnswerRequest({
      ...input,
      history: [
        { role: "assistant", text: "left over" },
        { role: "user", text: "Hi" },
        { role: "assistant", text: "It is a wall [2, 3]." },
      ],
    });
    expect(request.messages).toEqual([
      { role: "user", text: "Hi" },
      { role: "assistant", text: "It is a wall." },
      { role: "user", text: "What is a dam?" },
    ]);
  });

  it("keeps only the newest messages when the chat gets long", () => {
    const history = Array.from({ length: 40 }, (_, index) => ({
      role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: `message ${index} ${"word ".repeat(40)}`,
    }));
    const { request } = buildAnswerRequest({
      ...input,
      history,
      contextTokens: 2000,
    });
    expect(request.messages.length).toBeLessThan(12);
    expect(request.messages[0]?.role).toBe("user");
    expect(request.messages.at(-2)?.text).toContain("message 39");
  });

  it("tells the model which language it must not invent words in", () => {
    const { request } = buildAnswerRequest({ ...input, domain: kyrgyz });
    expect(bookLanguage(kyrgyz)).toBe("Kyrgyz");
    expect(request.system).toContain("This Book teaches Kyrgyz.");
    expect(buildAnswerRequest(input).request.system).not.toContain("teaches");
  });
});

describe("the user's own files", () => {
  const passages = buildPassages(content, { unitId: "u1" }, markdown);
  const notes = sourcePassages({
    id: "b/notes",
    title: "Field notes",
    text: "# Air\n\nThe roof is thin, so air gets in.",
  });
  const input = {
    bookId: "b",
    title: "Title u1",
    passages,
    history: [],
    question: "How does air get in?",
    domain: general,
    contextTokens: 6000,
  };

  it("come after the Book, marked, and are named in the request", () => {
    const { request, passages: sent } = buildAnswerRequest({
      ...input,
      sources: notes,
    });
    expect(sent.at(-1)).toMatchObject({
      kind: "source",
      fileTitle: "Field notes",
      section: "Air",
    });
    expect(request.system).toContain(
      `[${sent.length}] Field notes: Air (source file)\nThe roof is thin`,
    );
    expect(request.files).toEqual(["b/notes"]);
    expect(buildAnswerRequest(input).request.files).toEqual([]);
  });

  it("leave room for the Book, however long they are", () => {
    const long = sourcePassages({
      id: "b/long",
      title: "Long",
      text: "The dam holds the water back and beavers build it. ".repeat(2000),
    });
    const { passages: sent } = buildAnswerRequest({
      ...input,
      question: "What is a dam?",
      sources: long,
      contextTokens: 3000,
    });
    expect(ids(sent)).toEqual(
      expect.arrayContaining(passages.map(({ id }) => id)),
    );
    expect(sent.some(({ kind }) => kind === "source")).toBe(true);
    expect(sent.length).toBeLessThan(passages.length + long.length);
  });

  it("don't travel in an answer when they may not come along themselves", () => {
    const history = [
      { role: "user" as const, text: "Is there air?" },
      {
        role: "assistant" as const,
        text: "The roof is thin, so air gets in.",
        files: ["b/notes"],
      },
      { role: "user" as const, text: "What is a dam?" },
      { role: "assistant" as const, text: "A wall of logs.", files: [] },
    ];
    const without = buildAnswerRequest({ ...input, history }).request;
    expect(JSON.stringify(without)).not.toContain("roof");
    expect(without.messages.map(({ text }) => text)).toEqual([
      "What is a dam?",
      "A wall of logs.",
      input.question,
    ]);
    expect(without.files).toEqual([]);
    const { request } = buildAnswerRequest({
      ...input,
      history,
      sources: notes,
    });
    expect(request.messages).toHaveLength(5);
    // Only what a model needs to know, or it would be sent as well.
    expect(Object.keys(request.messages[1] ?? {})).toEqual(["role", "text"]);
  });
});

describe("readAnswer", () => {
  const passages = buildPassages(content, { unitId: "u1" }, markdown);

  it("collects citations once each and drops numbers that don't exist", () => {
    const answer = readAnswer(
      "One [4][1]. Two [4, 99]. Three [0].",
      passages,
      null,
    );
    expect(answer.text).toBe("One. Two. Three.");
    expect(ids(answer.sources)).toEqual(["c1", "u1"]);
  });

  it("replaces foreign words the Book doesn't have", () => {
    const words = bookWords(kyrgyzContent, kyrgyz, () => undefined);
    const answer = readAnswer(
      "Say салам or Рахмат, never кечиресиз.",
      passages,
      addWords(words, ["What about жок?"]),
    );
    expect(answer.text).toBe(`Say салам or Рахмат, never ${UNKNOWN_WORD}.`);
    expect(answer.replaced).toBe(1);
    expect(readAnswer("жок", passages, addWords(words, ["жок"])).replaced).toBe(
      0,
    );
  });

  it("holds back a word or citation that is still arriving", () => {
    const words = bookWords(kyrgyzContent, kyrgyz, () => undefined);
    expect(readAnswer("Say сал", passages, words, true).text).toBe("Say");
    expect(readAnswer("A wall [", passages, null, true).text).toBe("A wall");
    expect(readAnswer("A wall [1, ", passages, null, true).text).toBe("A wall");
  });
});

describe("bookWords", () => {
  it("is off where the app can't tell the languages apart", () => {
    const none = () => undefined;
    expect(bookWords(content, general, none)).toBeNull();
    const spanish = { ...kyrgyz, entries: [lexeme("w", "hola", "hello")] };
    expect(bookWords(content, spanish, none)).toBeNull();
    // Kyrgyz explained in Russian: the same script on both sides.
    const russian = { ...kyrgyz, entries: [lexeme("w", "салам", "привет")] };
    expect(bookWords(content, russian, none)).toBeNull();
  });
});
