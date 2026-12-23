import { describe, expect, it } from "vitest";
import { fromPath, toPath, type View } from "./route";

/**
 * The URL is the app's navigation state now, so a route that serialises one
 * way and parses back another is a screen the learner cannot return to with
 * the back button. Every variant round-trips.
 */
const started = (screen: View["screen"], sheet = false): View => ({
  started: true,
  screen,
  sheet,
});

const CASES: [string, View][] = [
  ["/", { started: false, screen: { screen: "books" }, sheet: false }],
  ["/books", started({ screen: "books" })],
  ["/books/demo", started({ screen: "book", bookId: "demo" })],
  ["/books/demo/ask", started({ screen: "chat", bookId: "demo" })],
  ["/books/demo/sources", started({ screen: "sources", bookId: "demo" })],
  [
    "/books/demo/lessons/l1/ask",
    started({ screen: "chat", bookId: "demo", lessonId: "l1" }),
  ],
  [
    "/books/demo/lessons/l1/units/u1/ask",
    started({
      screen: "chat",
      bookId: "demo",
      lessonId: "l1",
      unitId: "u1",
    }),
  ],
  [
    "/books/demo/ask?edit=1&review=0",
    started({ screen: "chat", bookId: "demo", editing: true, review: 0 }),
  ],
  [
    "/books/demo/lessons/l1/units/u1/ask?review=3",
    started({
      screen: "chat",
      bookId: "demo",
      lessonId: "l1",
      unitId: "u1",
      review: 3,
    }),
  ],
  [
    "/books/demo?edit=1",
    started({ screen: "book", bookId: "demo", editing: true }),
  ],
  [
    "/books/demo?settings=1",
    started({ screen: "book", bookId: "demo", atSettings: true }),
  ],
  [
    "/books/kyrgyz/lessons/l1",
    started({ screen: "lesson", bookId: "kyrgyz", lessonId: "l1" }),
  ],
  [
    "/books/kyrgyz/lessons/l1/units/u1",
    started({ screen: "unit", bookId: "kyrgyz", lessonId: "l1", unitId: "u1" }),
  ],
  [
    "/books/demo/lessons/l1/units/u1?end=1&page=p2",
    started({
      screen: "unit",
      bookId: "demo",
      lessonId: "l1",
      unitId: "u1",
      atEnd: true,
      atPage: "p2",
    }),
  ],
  [
    "/books/demo/lessons/l1/units/u1/practice",
    started({
      screen: "unit-session",
      bookId: "demo",
      lessonId: "l1",
      unitId: "u1",
    }),
  ],
  [
    "/books/demo/lessons/l1/units/u1/tasks/t1",
    started({
      screen: "task",
      bookId: "demo",
      lessonId: "l1",
      unitId: "u1",
      taskId: "t1",
    }),
  ],
  [
    "/books/demo/lessons/l1/units/u1/recall/u2",
    started({
      screen: "recall-session",
      bookId: "demo",
      lessonId: "l1",
      unitId: "u1",
      recallUnitId: "u2",
    }),
  ],
  [
    "/books/demo/lessons/l1/summary",
    started({ screen: "lesson-summary", bookId: "demo", lessonId: "l1" }),
  ],
  ["/domains/demo/review", started({ screen: "review", domainId: "demo" })],
  ["/library", started({ screen: "library" })],
  ["/author", started({ screen: "author" })],
  ["/settings", started({ screen: "settings" })],
  ["/stats", started({ screen: "stats" })],
  ["/about", started({ screen: "about" })],
  ["/impressum", started({ screen: "impressum" })],
  ["/privacy", started({ screen: "privacy" })],
  [
    "/books/demo/lessons/l1/units/u1/practice?sheet=1",
    started(
      {
        screen: "unit-session",
        bookId: "demo",
        lessonId: "l1",
        unitId: "u1",
      },
      true,
    ),
  ],
  [
    "/books/demo/lessons/l1/units/u1/check",
    started({
      screen: "unit-check",
      bookId: "demo",
      lessonId: "l1",
      unitId: "u1",
    }),
  ],
];

// The exam route (plan 0027 §6): a sibling of `/lessons/<lessonId>`, with
// three phases in the query rather than three routes.
CASES.push(
  [
    "/books/demo/exams/dx-exam-mock",
    started({ screen: "exam", bookId: "demo", examId: "dx-exam-mock" }),
  ],
  [
    "/books/demo/exams/dx-exam-mock?q=0",
    started({
      screen: "exam",
      bookId: "demo",
      examId: "dx-exam-mock",
      questionIndex: 0,
    }),
  ],
  [
    "/books/demo/exams/dx-exam-mock?q=17",
    started({
      screen: "exam",
      bookId: "demo",
      examId: "dx-exam-mock",
      questionIndex: 17,
    }),
  ],
  [
    "/books/demo/exams/dx-exam-mock?end=1",
    started({
      screen: "exam",
      bookId: "demo",
      examId: "dx-exam-mock",
      atEnd: true,
    }),
  ],
  [
    "/books/demo/exams/dx-exam-mock?review=1",
    started({
      screen: "exam",
      bookId: "demo",
      examId: "dx-exam-mock",
      review: true,
    }),
  ],
);

describe("route", () => {
  it.each(CASES)("round-trips %s", (path, view) => {
    expect(toPath(view)).toBe(path);
    expect(fromPath(path)).toEqual(view);
  });

  it("reads a path with or without the leading #", () => {
    expect(fromPath("#/books/demo")).toEqual(
      started({ screen: "book", bookId: "demo" }),
    );
  });

  it("treats the empty hash as the cover", () => {
    expect(fromPath("")).toEqual({
      started: false,
      screen: { screen: "books" },
      sheet: false,
    });
  });

  it("returns null for a route this build does not know", () => {
    // A link from a newer version, or a typo. The caller decides; silently
    // rewriting the URL would hide that anything was wrong.
    expect(fromPath("/books/demo/chapters/7")).toBeNull();
    expect(fromPath("/nonsense")).toBeNull();
    expect(fromPath("/domains/demo/study?mode=telepathy")).toBeNull();
  });

  it("reads a nonsense ?q= as the exam intro rather than a broken runner", () => {
    // A link this build cannot make sense of lands on the intro, which is
    // one tap from the runner — never on question NaN.
    expect(fromPath("/books/demo/exams/e?q=nope")).toEqual(
      started({ screen: "exam", bookId: "demo", examId: "e" }),
    );
    expect(fromPath("/books/demo/exams/e?q=-2")).toEqual(
      started({ screen: "exam", bookId: "demo", examId: "e" }),
    );
  });

  it("keeps ids that need escaping intact", () => {
    const view = started({
      screen: "unit",
      bookId: "b",
      lessonId: "l",
      unitId: "u",
      atPage: "a b&c",
    });
    expect(fromPath(toPath(view))).toEqual(view);
  });
});
