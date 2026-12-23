import { useEffect, useState } from "react";
import { localDay, weekOf, type BookSummary } from "@betterbeaver/engine";
import { Icon } from "../components/icons";
import { practicedDays } from "../stats";
import { locale, t } from "../i18n";

/** What Today knows about one Book's progress, derived in `App`. */
export interface BookStudy {
  /** Mean of its units' level bars, 0-100. */
  percent: number;
  /** Whether any of its words has been asked at all. */
  started: boolean;
  /** Every lesson complete. */
  finished: boolean;
  /** The first unit not gone through yet; `null` once there is none. */
  next: { unit: string; lesson: string } | null;
}

export type NextStep =
  | { kind: "review"; book: BookSummary; due: number; then: string | null }
  | {
      kind: "unit";
      book: BookSummary;
      unit: string;
      lesson: string;
      started: boolean;
    };

/**
 * The one thing Today offers. It stays with the Book studied last while that
 * has anything to do, then takes the first Book with words due, then the
 * first with a unit left. `null` when nothing is: that is a finished day.
 *
 * What the button then does is `playBook`'s call, by the same rule the
 * review/unit split here follows: due words first, then the next unit.
 */
export function nextStep(
  books: readonly BookSummary[],
  study: ReadonlyMap<string, BookStudy>,
  due: ReadonlyMap<string, number>,
  lastBookId: string | null,
): NextStep | null {
  const dueIn = (book: BookSummary) => due.get(book.id) ?? 0;
  const nextIn = (book: BookSummary) => study.get(book.id)?.next ?? null;
  const last = books.find((book) => book.id === lastBookId);
  const book =
    last !== undefined && (dueIn(last) > 0 || nextIn(last) !== null)
      ? last
      : (books.find((candidate) => dueIn(candidate) > 0) ??
        books.find((candidate) => nextIn(candidate) !== null));
  if (book === undefined) {
    return null;
  }
  const next = nextIn(book);
  if (dueIn(book) > 0) {
    return { kind: "review", book, due: dueIn(book), then: next?.unit ?? null };
  }
  return next === null
    ? null
    : {
        kind: "unit",
        book,
        ...next,
        started: study.get(book.id)?.started ?? false,
      };
}

/** Today's local date, kept right when a phone resumes the app the morning
 * after: nothing remounts then, so yesterday's plan would still be up. */
export function useToday(): string {
  const [day, setDay] = useState(() => localDay(new Date()));
  useEffect(() => {
    const check = () => setDay(localDay(new Date()));
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);
  return day;
}

export function NextStepCard({
  step,
  onPlay,
}: {
  step: NextStep | null;
  onPlay: (bookId: string) => void;
}) {
  if (step === null) {
    return (
      <section className="card padded next-step done">
        <img
          className="empty-state-icon"
          src={`${import.meta.env.BASE_URL}art/icons/beaver_sleeping_floating.png`}
          alt=""
        />
        <h2>{t("All done for today")}</h2>
        <p>{t("Nothing is due, and you have been through every unit.")}</p>
      </section>
    );
  }
  return (
    <section className="next-step">
      <p className="next-step-book">{step.book.title}</p>
      {step.kind === "review" ? (
        <>
          <h2>
            {step.due === 1
              ? t("1 word to review")
              : t("{n} words to review", { n: step.due })}
          </h2>
          {step.then !== null && (
            <p>{t("Then: {unit}", { unit: step.then })}</p>
          )}
        </>
      ) : (
        <>
          <h2>{step.unit}</h2>
          {/* A one-lesson Book often gives its lesson the Book's own title. */}
          {step.lesson !== step.unit && step.lesson !== step.book.title && (
            <p>{step.lesson}</p>
          )}
        </>
      )}
      <button type="button" onClick={() => onPlay(step.book.id)}>
        <Icon name="play" />
        {step.kind === "unit" && !step.started ? t("Start") : t("Continue")}
      </button>
    </section>
  );
}

/** This week, Monday first: which days had a graded answer. */
export function Week({ today }: { today: string }) {
  const practiced = practicedDays();
  const name = (day: string, weekday: "short" | "long") => {
    // Noon, so no time zone's midnight can move it to a neighbouring day.
    return new Date(`${day}T12:00`).toLocaleDateString(locale, { weekday });
  };
  return (
    <ol className="week" aria-label={t("This week")}>
      {weekOf(new Date(`${today}T12:00`)).map((day) => {
        const done = practiced.has(day);
        return (
          <li
            key={day}
            className={`${done ? "done" : ""}${day === today ? " today" : ""}`}
            aria-label={
              done
                ? t("{day}: practiced", { day: name(day, "long") })
                : name(day, "long")
            }
          >
            <span className="week-day" aria-hidden="true">
              {done ? "✓" : ""}
            </span>
            <span aria-hidden="true">{name(day, "short")}</span>
          </li>
        );
      })}
    </ol>
  );
}
