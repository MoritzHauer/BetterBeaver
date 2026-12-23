import { describe, expect, it } from "vitest";
import { type Content, type Item, itemSchema } from "@betterbeaver/schema";
import { constructibleExercises } from "./construct.js";
import {
  type AssignQuestion,
  type AuthoredQuestion,
  blankAnswer,
  buildQuestionItemQuestion,
  type ChoiceQuestion,
  countMarks,
  fitAnswer,
  isAnswered,
  isFullMarks,
  type QuestionAnswer,
} from "./question.js";
import { buildReviewSession, buildTaskSession } from "./session.js";

type QuestionItem = Extract<Item, { kind: "question" }>;

function item(payload: object): QuestionItem {
  const parsed = itemSchema.parse({
    id: "q",
    kind: "question",
    sourceRef: "r",
    payload: { stem: "Stem", ...payload },
  });
  return parsed as QuestionItem;
}
const build = (payload: object) =>
  buildQuestionItemQuestion(item(payload), "q");
const correct = (question: AuthoredQuestion, answer: QuestionAnswer) =>
  isFullMarks(countMarks(question, answer));

const shop = [
  "flowchart TD",
  " subgraph pages [Pages]",
  "  page[Shop<br>page]",
  "  admin[Admin page]",
  " end",
  " subgraph services [Services]",
  "  cart[Cart] --> price[Price service]:::given",
  " end",
  " page --> cart",
  " admin --> price",
  " page --> price",
  " %% cart: Adds things up.",
  " %% page-->price: Goes around the cart.",
].join("\n");
const sequence = [
  "sequenceDiagram",
  " participant s as Shop",
  " s->>o: order",
  " o->>p: charge",
  " p-->>o: ok",
  " p-->>o: ok",
  " o-->>s: confirmed",
].join("\n");

describe("choice", () => {
  const question = build({
    options: [
      { text: "A", correct: true },
      { text: "B", correct: true },
      { text: "C", correct: false },
      { text: "D", correct: true },
    ],
  }) as ChoiceQuestion;

  it("accepts exactly the correct set, in any order", () => {
    expect(correct(question, { kind: "choice", selected: [3, 0, 1] })).toBe(
      true,
    );
  });

  it("rejects a partial answer, a full one with a wrong pick, and none", () => {
    for (const selected of [[0, 1], [0, 1, 2], []]) {
      expect(correct(question, { kind: "choice", selected })).toBe(false);
    }
  });

  it("ignores duplicates and an answer of another kind", () => {
    expect(
      countMarks(question, { kind: "choice", selected: [0, 0, 2] }),
    ).toEqual({ right: 1, wrong: 1, required: 3 });
    expect(countMarks(question, { kind: "connect", arrows: ["a"] })).toEqual({
      right: 0,
      wrong: 0,
      required: 3,
    });
  });

  it("carries the diagram, and the options' own diagrams", () => {
    const drawn = build({
      diagram: "flowchart TD\n a[?] --> b",
      options: [
        { text: "A", correct: true, diagram: "flowchart TD\n a --> b" },
        { text: "B", correct: false, diagram: "flowchart TD\n b --> a" },
      ],
    }) as ChoiceQuestion;
    expect(drawn.diagram?.kind).toBe("flow");
    expect(drawn.choiceDiagrams).toHaveLength(2);
  });
});

describe("assign", () => {
  const question = build({
    options: [
      { text: "A", correct: true },
      { text: "B", correct: false },
      { text: "C", correct: true },
    ],
    labels: ["Richtig", "Falsch"],
  }) as AssignQuestion;

  it("accepts every row correctly labelled", () => {
    expect(correct(question, { kind: "assign", chosen: [0, 1, 0] })).toBe(true);
  });

  it("counts an unanswered row as neither right nor wrong, so not correct", () => {
    const answer: QuestionAnswer = { kind: "assign", chosen: [0, null, 1] };
    expect(countMarks(question, answer)).toEqual({
      right: 1,
      wrong: 1,
      required: 3,
    });
    expect(correct(question, answer)).toBe(false);
    expect(isAnswered(question, answer)).toBe(false);
  });
});

describe("marks", () => {
  it("offers every arrow, named in words, with its reason", () => {
    const question = build({ diagram: shop, marks: ["page-->price"] });
    expect(question).toMatchObject({
      kind: "choice",
      choices: [
        "Cart to Price service",
        "Shop page to Cart",
        "Admin page to Price service",
        "Shop page to Price service",
      ],
      correctIndices: [3],
      selectCount: 1,
      whys: [undefined, undefined, undefined, "Goes around the cart."],
      parts: {
        ids: ["cart-->price", "page-->cart", "admin-->price", "page-->price"],
      },
    });
  });

  it("offers every box except a given one", () => {
    const question = build({
      diagram: shop,
      marks: ["admin", "cart"],
    }) as ChoiceQuestion;
    expect(question.parts?.ids).toEqual(["page", "admin", "cart"]);
    expect(question.correctIndices).toEqual([1, 2]);
    expect(correct(question, { kind: "choice", selected: [2, 1] })).toBe(true);
  });
});

describe("sort", () => {
  it("is a row assignment to the diagram's groups", () => {
    const question = build({ diagram: shop, ask: "sort" }) as AssignQuestion;
    expect(question).toMatchObject({
      kind: "assign",
      rows: ["Shop page", "Admin page", "Cart", "Price service"],
      labels: ["Pages", "Services"],
      correctLabelIndex: [0, 0, 1, 1],
      whys: [undefined, undefined, "Adds things up.", undefined],
    });
    expect(question.diagram).toBeUndefined();
    expect(question.sorts?.edges).toHaveLength(4);
    expect(
      countMarks(question, { kind: "assign", chosen: [0, 1, 1, 1] }),
    ).toEqual({ right: 3, wrong: 1, required: 4 });
  });
});

describe("order", () => {
  const question = build({ diagram: sequence, ask: "order" });

  it("counts positions, and two identical messages are interchangeable", () => {
    expect(correct(question, { kind: "order", placed: [0, 1, 3, 2, 4] })).toBe(
      true,
    );
    expect(
      countMarks(question, { kind: "order", placed: [1, 0, 2, null, 4] }),
    ).toEqual({ right: 2, wrong: 2, required: 5 });
  });
});

describe("connect", () => {
  const question = build({ diagram: shop, ask: "connect" });

  it("counts arrows, direction included", () => {
    const arrows = ["page-->cart", "admin-->price", "price-->page"];
    expect(countMarks(question, { kind: "connect", arrows })).toEqual({
      right: 2,
      wrong: 1,
      required: 4,
    });
    expect(
      correct(question, {
        kind: "connect",
        arrows: [
          "page-->price",
          "admin-->price",
          "page-->cart",
          "cart-->price",
        ],
      }),
    ).toBe(true);
  });
});

describe("every kind", () => {
  const kinds: [string, object][] = [
    ["choice", { diagram: shop, marks: ["cart"] }],
    ["assign", { diagram: shop, ask: "sort" }],
    ["order", { diagram: sequence, ask: "order" }],
    ["connect", { diagram: shop, ask: "connect" }],
  ];

  it.each(kinds)("%s starts blank: nothing right, nothing wrong", (_, raw) => {
    const question = build(raw);
    const blank = blankAnswer(question);
    expect(blank.kind).toBe(question.kind);
    expect(countMarks(question, blank)).toMatchObject({ right: 0, wrong: 0 });
    expect(countMarks(question, undefined)).toEqual(
      countMarks(question, blank),
    );
    expect(isAnswered(question, blank)).toBe(false);
  });

  it.each(kinds)(
    "%s is built the same for its task and for Review",
    (type, raw) => {
      const q = item(raw);
      const task = { id: "t", type, itemIds: ["q"] };
      const content = {
        topic: {},
        lessons: [],
        units: [{ id: "u", itemIds: ["q"], taskIds: ["t"], noteIds: [] }],
        items: [q],
        tasks: [task],
        exams: [],
        resources: [],
        notes: [],
      } as unknown as Content;
      const built = buildTaskSession(content.tasks[0]!, content, () => 0);
      expect(built).toEqual([buildQuestionItemQuestion(q, "q")]);
      expect(
        buildReviewSession([{ id: "q", item: q }], content, () => 0),
      ).toEqual(built);
      expect(constructibleExercises(q, content)).toEqual([type]);
    },
  );

  it.each(kinds)(
    "%s: a stored answer to other content still fits",
    (_, raw) => {
      const question = build(raw);
      const blank = blankAnswer(question);
      const stale: QuestionAnswer[] = [
        { kind: "choice", selected: [99] },
        { kind: "assign", chosen: [99, null, 0, 0, 0, 0, 0, 0, 0] },
        { kind: "order", placed: [99] },
        { kind: "connect", arrows: ["gone-->cart"] },
      ];
      expect(fitAnswer(question, undefined)).toEqual(blank);
      for (const answer of stale) {
        const fitted = fitAnswer(question, answer);
        expect(fitted.kind).toBe(question.kind);
        expect(Object.values(fitted)[1]).toHaveLength(
          answer.kind === "assign" && question.kind === "assign"
            ? question.rows.length
            : (Object.values(blank)[1] as unknown[]).length,
        );
        expect(JSON.stringify(fitted)).not.toMatch(/99|gone/);
      }
    },
  );

  it("withholds a draft that is not answerable yet", () => {
    const content = { units: [] } as unknown as Content;
    expect(
      constructibleExercises(
        item({ diagram: "flowchart TD\n a ==> b", ask: "connect" }),
        content,
      ),
    ).toEqual([]);
  });
});
