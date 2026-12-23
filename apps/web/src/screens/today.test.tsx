import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { BookSummary } from "@betterbeaver/engine";
import { createLocalStorageProgressStore } from "../progress/local-storage";
import { type BookStudy, nextStep, NextStepCard, Week } from "./today";

const book = (id: string): BookSummary => ({
  id,
  title: `Book ${id}`,
  description: "",
  domainId: id,
});
const books = [book("a"), book("b"), book("c")];
const study = (next: string | null): BookStudy => ({
  percent: 10,
  started: true,
  finished: next === null,
  next: next === null ? null : { unit: next, lesson: "Lesson" },
});

describe("nextStep", () => {
  const all = new Map([
    ["a", study("Unit a")],
    ["b", study("Unit b")],
    ["c", study(null)],
  ]);

  it("stays with the Book studied last, even when another has words due", () => {
    expect(nextStep(books, all, new Map([["a", 4]]), "b")).toMatchObject({
      kind: "unit",
      book: books[1],
      unit: "Unit b",
    });
  });

  it("offers due words before the next unit, and names what follows", () => {
    expect(nextStep(books, all, new Map([["b", 4]]), "b")).toMatchObject({
      kind: "review",
      due: 4,
      then: "Unit b",
    });
  });

  it("leaves a finished Book for the first with words due, then the first with a unit left", () => {
    expect(nextStep(books, all, new Map([["b", 2]]), "c")).toMatchObject({
      kind: "review",
      book: books[1],
    });
    expect(nextStep(books, all, new Map(), "c")).toMatchObject({
      kind: "unit",
      book: books[0],
    });
    expect(nextStep(books, all, new Map(), null)).toMatchObject({
      book: books[0],
    });
  });

  it("is null when nothing is left to do", () => {
    const finished = new Map(books.map(({ id }) => [id, study(null)]));
    expect(nextStep(books, finished, new Map(), "a")).toBeNull();
  });
});

describe("Today's card and week", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it("plays the Book it shows", () => {
    const onPlay = vi.fn();
    render(
      <NextStepCard
        step={{ kind: "review", book: books[1]!, due: 1, then: null }}
        onPlay={onPlay}
      />,
    );
    screen.getByRole("heading", { name: "1 word to review" });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onPlay).toHaveBeenCalledWith("b");
  });

  it("offers no button on a finished day", () => {
    render(<NextStepCard step={null} onPlay={vi.fn()} />);
    screen.getByRole("heading", { name: "All done for today" });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("marks the practiced days, on both sides of a gap", async () => {
    const store = createLocalStorageProgressStore();
    // Mon 21 Dec 2026, then a gap, then Wed and Thu.
    await store.setStreak("a", { lastActiveDay: "2026-12-21", length: 1 });
    await store.setStreak("a", { lastActiveDay: "2026-12-23", length: 1 });
    await store.setStreak("a", { lastActiveDay: "2026-12-24", length: 2 });
    render(<Week today="2026-12-24" />);

    expect(screen.getAllByRole("listitem").map((day) => day.ariaLabel)).toEqual(
      [
        "Monday: practiced",
        "Tuesday",
        "Wednesday: practiced",
        "Thursday: practiced",
        "Friday",
        "Saturday",
        "Sunday",
      ],
    );
  });
});
