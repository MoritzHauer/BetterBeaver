import { describe, expect, it } from "vitest";
import { itemSchema, type QuestionPayload } from "./entities.js";
import { questionProblems, questionTaskType } from "./question.js";

/** Through the schema, so a payload that zod would reject fails the test. */
function payload(raw: object): QuestionPayload {
  const item = itemSchema.parse({
    id: "q",
    kind: "question",
    sourceRef: "r",
    payload: { stem: "Which?", ...raw },
  });
  if (item.kind !== "question") {
    throw new Error("unreachable");
  }
  return item.payload;
}

const options = [
  { text: "Repository", correct: true },
  { text: "Broker", correct: false },
];
const chain = "flowchart TD\n a[A] --> b[B] --> c[C]:::given";
const layers = [
  "flowchart TD",
  " subgraph up [Up]",
  "  a[A]",
  " end",
  " subgraph down [Down]",
  "  b[B]",
  " end",
  " a --> b",
].join("\n");
const sequence = "sequenceDiagram\n a->>b: one\n b->>c: two\n c->>a: three";

describe("questionTaskType", () => {
  it.each([
    ["choice", { options }],
    ["choice", { diagram: chain, options }],
    ["choice", { diagram: chain, marks: ["a"] }],
    ["assign", { options, labels: ["Yes", "No"] }],
    ["assign", { diagram: layers, ask: "sort" }],
    ["order", { diagram: sequence, ask: "order" }],
    ["connect", { diagram: chain, ask: "connect" }],
  ])("plays as %s: %j", (type, raw) => {
    expect(questionTaskType(payload(raw))).toBe(type);
    expect(questionProblems(payload(raw))).toEqual([]);
  });
});

describe("questionProblems (classes (ai) and (aj))", () => {
  it.each([
    // Diagrams that do not parse.
    [{ options, diagram: "flowchart TD\n a ==> b" }, "diagram: line 2"],
    [
      { options: options.map((o) => ({ ...o, diagram: "nope" })) },
      "option 2 diagram: line 1",
    ],
    // Nothing to answer with.
    [{ diagram: chain }, "question has 0 option(s)"],
    [{ ask: "connect" }, 'no "diagram"'],
    [{ ask: "sort", diagram: layers, options }, 'takes no "options"'],
    [{ ask: "connect", diagram: chain, marks: ["a"] }, 'both "ask" and'],
    // The gap.
    [{ diagram: "flowchart TD\n a[?] --> b[?]", options }, '2 "?" boxes'],
    [
      {
        diagram: "flowchart TD\n a[?] --> b",
        options: [...options, { text: "Cache", correct: true }],
      },
      "exactly one correct text option",
    ],
    [{ diagram: "flowchart TD\n a[?] --> b", marks: ["b"] }, "needs options"],
    // Option diagrams.
    [
      { options: [{ ...options[0], diagram: chain }, options[1]] },
      "some options have a diagram",
    ],
    [
      {
        options: options.map((o) => ({ ...o, diagram: chain })),
        labels: ["Yes", "No"],
      },
      'option diagrams and "labels"',
    ],
    // Marks.
    [{ diagram: chain, marks: ["x"] }, 'mark "x"'],
    [{ diagram: chain, marks: ["c"] }, 'mark "c"'], // given away
    [{ diagram: chain, marks: ["a", "a-->b"] }, 'mark "a-->b"'],
    [{ diagram: chain, marks: ["b-->a"] }, 'mark "b-->a"'],
    [{ diagram: chain, marks: ["a", "a"] }, "listed twice"],
    [{ diagram: chain, marks: ["a", "b"] }, "every part is marked"],
    [{ diagram: sequence, marks: ["a"] }, "needs a flowchart"],
    // Sort.
    [{ diagram: chain, ask: "sort" }, "at least 2 groups"],
    [{ diagram: `${layers}\n d[D]`, ask: "sort" }, 'box "d" is in no group'],
    [{ diagram: layers.replace("b[B]", "b[A]"), ask: "sort" }, "two boxes"],
    [
      {
        diagram:
          "flowchart TD\n subgraph x [Same]\n a\n end\n subgraph y [Same]\n b\n end",
        ask: "sort",
      },
      "two groups",
    ],
    // Connect.
    [{ diagram: "flowchart TD\n a\n b", ask: "connect" }, "no arrow to draw"],
    [
      { diagram: "flowchart TD\n a --> b\n b --> a", ask: "connect" },
      "connected both ways",
    ],
    // Order.
    [{ diagram: chain, ask: "order" }, "needs a sequence diagram"],
    [
      { diagram: "sequenceDiagram\n a->>b: one\n b->>a: two", ask: "order" },
      "at least 3 messages",
    ],
  ])("rejects %j", (raw, message) => {
    expect(questionProblems(payload(raw)).join("\n")).toContain(message);
  });
});
