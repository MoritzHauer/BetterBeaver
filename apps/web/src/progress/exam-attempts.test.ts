import { beforeEach, describe, expect, it } from "vitest";
import type { QuestionAnswer } from "@betterbeaver/engine";
import {
  examKey,
  readExamRecord,
  saveAnswer,
  startAttempt,
} from "./exam-attempts";

beforeEach(() => {
  localStorage.clear();
});

const ANSWERS: Record<string, QuestionAnswer> = {
  choice: { kind: "choice", selected: [2] },
  assign: { kind: "assign", chosen: [0, null] },
  order: { kind: "order", placed: [1, null, 0] },
  connect: { kind: "connect", arrows: ["a-->b"] },
};

describe("stored exam answers", () => {
  it("survive a reload, whatever the question's kind", () => {
    startAttempt("e", 30);
    for (const [taskId, answer] of Object.entries(ANSWERS)) {
      saveAnswer("e", taskId, answer);
    }
    expect(readExamRecord("e").attempt?.answers).toEqual(ANSWERS);
  });

  it("are dropped when malformed, without losing the others", () => {
    startAttempt("e", 30);
    saveAnswer("e", "good", ANSWERS.order!);
    const stored = JSON.parse(localStorage.getItem(examKey("e"))!) as {
      attempt: { answers: Record<string, unknown> };
    };
    Object.assign(stored.attempt.answers, {
      a: { kind: "order", placed: ["1"] },
      b: { kind: "connect", arrows: [1] },
      c: { kind: "connect" },
      d: { kind: "essay", text: "" },
    });
    localStorage.setItem(examKey("e"), JSON.stringify(stored));
    expect(readExamRecord("e").attempt?.answers).toEqual({
      good: ANSWERS.order,
    });
  });
});
