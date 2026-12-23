import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  type AuthoredQuestion,
  blankAnswer,
  buildQuestionItemQuestion,
  countMarks,
  type QuestionAnswer,
} from "@betterbeaver/engine";
import { itemSchema } from "@betterbeaver/schema";
import { useState } from "react";
import { withArrow } from "./diagramBoards";
import { QuestionBoard } from "./QuestionBoard";

/**
 * The boards answered on a diagram (plan 0029 §7), driven the way a keyboard
 * or a switch does: jsdom has no layout, so tap positions, drawing by drag
 * and looks were checked in a real browser.
 */

afterEach(cleanup);

function board(payload: object) {
  const item = itemSchema.parse({
    id: "q",
    kind: "question",
    sourceRef: "r",
    payload: { stem: "Stem", ...payload },
  });
  if (item.kind !== "question") {
    throw new Error("not a question");
  }
  const question: AuthoredQuestion = buildQuestionItemQuestion(item, "q");
  let latest: QuestionAnswer = blankAnswer(question);
  let check = () => {};
  function Harness() {
    const [answer, setAnswer] = useState(latest);
    const [reveal, setReveal] = useState(false);
    latest = answer;
    check = () => setReveal(true);
    return (
      <>
        <QuestionBoard
          question={question}
          answer={answer}
          onChange={setAnswer}
          reveal={reveal}
        />
        <button onClick={() => check()}>Check</button>
      </>
    );
  }
  render(<Harness />);
  return {
    answer: () => latest,
    marks: () => countMarks(question, latest),
    check: () => fireEvent.click(screen.getByRole("button", { name: "Check" })),
  };
}
const press = (name: string) =>
  fireEvent.keyDown(screen.getByRole("button", { name }), { key: "Enter" });
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

const CHAIN = "flowchart TD\n a[Page] --> b[Service] --> c[(Store)]";

describe("a gap", () => {
  it("shows the chosen option in the gap, then the right one", () => {
    const { check } = board({
      diagram: "flowchart TD\n a[Page] --> gap[?]",
      options: [
        { text: "Service", correct: true },
        { text: "Mail", correct: false },
      ],
    });
    const gap = () => document.querySelector(".diagram-box.gap")?.textContent;
    expect(gap()).toBe("?");
    click("Mail");
    expect(gap()).toBe("Mail");
    // One answer: the next tap moves the choice, without deselecting first.
    click("Service");
    expect(gap()).toBe("Service");
    click(/Mail/);
    check();
    expect(gap()).toBe("Service");
  });
});

describe("marks", () => {
  it("moves a single mark, and names the reasons once checked", () => {
    const { answer, marks, check } = board({
      diagram: `${CHAIN}\n a --> c\n %% a-->c: Skips the service.`,
      marks: ["a-->c"],
    });
    press("Page to Service");
    expect(answer()).toEqual({ kind: "choice", selected: [0] });
    press("Page to Store");
    expect(answer()).toEqual({ kind: "choice", selected: [2] });
    expect(marks()).toEqual({ right: 1, wrong: 0, required: 1 });
    expect(screen.queryByText(/Skips the service/)).toBeNull();
    check();
    expect(screen.getByText(/Skips the service/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Page to Store" })).toBeNull();
  });

  it("does not offer a given box, and stops at the number asked for", () => {
    const { answer } = board({
      diagram: `${CHAIN}\n d[Mail]:::given --> a`,
      marks: ["a", "b"],
    });
    expect(screen.queryByRole("button", { name: "Mail" })).toBeNull();
    press("Page");
    press("Store");
    press("Service");
    expect(answer()).toEqual({ kind: "choice", selected: [0, 2] });
    press("Store");
    press("Service");
    expect(answer()).toEqual({ kind: "choice", selected: [0, 1] });
  });
});

describe("sort", () => {
  const source = `flowchart TD
    subgraph x [Top]
      a[Page]
    end
    subgraph y [Bottom]
      b[Service] --> c[Store]
    end`;
  const current = () =>
    document.querySelector(".diagram-part.selected")?.textContent;

  it("always has a part picked up, moves one, and takes one back", () => {
    const { answer, marks } = board({ diagram: source, ask: "sort" });
    for (let i = 0; i < 3; i++) {
      click(current() === "Page" ? "Top" : "Bottom");
    }
    expect(marks()).toEqual({ right: 3, wrong: 0, required: 3 });
    expect(current()).toBeUndefined();
    click("Store");
    click("Top");
    expect(answer()).toEqual({ kind: "assign", chosen: [0, 1, 0] });
    click("Store");
    click("Store");
    expect(answer()).toEqual({ kind: "assign", chosen: [0, 1, null] });
  });

  it("draws the solution with its arrows once checked, not before", () => {
    const { check } = board({ diagram: source, ask: "sort" });
    expect(document.querySelector("svg")).toBeNull();
    check();
    expect(document.querySelectorAll(".diagram-arrow")).toHaveLength(1);
  });
});

describe("order", () => {
  it("fills the first hole", () => {
    const { answer } = board({
      ask: "order",
      diagram: "sequenceDiagram\n A->>B: one\n B->>A: two\n A->>B: three",
    });
    for (const text of ["three", "two", "one"]) {
      click(new RegExp(`^${text}`));
    }
    expect(answer()).toEqual({ kind: "order", placed: [2, 1, 0] });
    press("Take out step 1: three, A to B");
    expect(answer()).toEqual({ kind: "order", placed: [null, 1, 0] });
    click(/^three/);
    expect(answer()).toEqual({ kind: "order", placed: [2, 1, 0] });
  });
});

describe("connect", () => {
  it("draws, turns around, removes, and shows what was missing", () => {
    const { answer, check } = board({ diagram: CHAIN, ask: "connect" });
    press("Service");
    press("Page");
    expect(answer()).toEqual({ kind: "connect", arrows: ["b-->a"] });
    press("Page");
    press("Service");
    expect(answer()).toEqual({ kind: "connect", arrows: ["a-->b"] });
    press("Page to Service");
    expect(answer()).toEqual({ kind: "connect", arrows: [] });
    press("Page");
    press("Store");
    check();
    expect(document.querySelectorAll(".diagram-arrow.incorrect")).toHaveLength(
      1,
    );
    expect(document.querySelectorAll(".diagram-arrow.missed")).toHaveLength(2);
  });

  it("allows as many arrows as the solution has, and none twice or to itself", () => {
    expect(withArrow(["a-->b"], "b", "c", 1)).toEqual(["a-->b"]);
    expect(withArrow(["a-->b"], "b", "a", 1)).toEqual(["b-->a"]);
    expect(withArrow(["a-->b"], "a", "b", 2)).toEqual(["a-->b"]);
    expect(withArrow([], "a", "a", 2)).toEqual([]);
  });
});
