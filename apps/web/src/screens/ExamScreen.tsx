/**
 * The exam run (plan 0027 §6): intro, runner, report.
 *
 * One component with three phases rather than three screens, because they
 * share one thing that cannot be split — the attempt. The runner needs it to
 * answer, the intro needs it to offer Resume, the report needs the answers it
 * left behind, and the timer that ends the run belongs to none of them alone.
 *
 * **The one genuinely new interaction in the app is that nothing grades
 * before Submit.** Every other question in BetterBeaver answers immediately;
 * here answers are revisitable in both directions until one submit, and the
 * only feedback before it is the navigator's answered/unanswered marks.
 *
 * The boards themselves are the practice session's boards (`questionInputs`),
 * so a question reads identically wherever it is asked.
 */
import { useEffect, useRef, useState } from "react";
import { ConfirmSheet } from "../components/Sheet";
import type { Content, Exam } from "@betterbeaver/schema";
import type { AssignQuestion, ChoiceQuestion } from "@betterbeaver/engine";
import {
  buildTaskSession,
  examIsGenerated,
  readinessByLesson,
  scoreExam,
  type ExamAnswer,
  type ExamResult,
} from "@betterbeaver/engine";
import {
  AssignBoard,
  ChoiceBoard,
  QuestionFeedback,
} from "./session/questionInputs";
import { questionInstruction } from "./session/interactions";
import {
  readExamRecord,
  saveAnswer,
  startAttempt,
  submitAttempt,
  type ExamAttempt,
} from "../progress/exam-attempts";
import { formatNumber, formatPercent, t } from "../i18n";

/** How often the countdown re-renders. A second is the resolution the
 * learner reads; the deadline itself is an absolute timestamp, so a missed
 * tick costs display accuracy and never a minute of the run. */
const TICK_MS = 1000;

/** Builds every exam question once, keyed by its entry's `taskId`.
 *
 * The rng is never consumed — neither builder samples or shuffles, and
 * option order is the authored order (plan 0027 §5); the boards' display
 * shuffle is seeded from the stem — so an exam renders identically on every
 * visit without storing anything about how it was built. */
export function buildExamQuestions(
  exam: Exam,
  content: Content,
): Map<string, ChoiceQuestion | AssignQuestion> {
  const questions = new Map<string, ChoiceQuestion | AssignQuestion>();
  for (const entry of exam.questions) {
    const task = content.tasks.find((t) => t.id === entry.taskId);
    if (task === undefined) {
      continue;
    }
    const [built] = buildTaskSession(task, content, () => 0);
    if (built?.kind === "choice" || built?.kind === "assign") {
      questions.set(entry.taskId, built);
    }
  }
  return questions;
}

function formatClock(msLeft: number): string {
  const seconds = Math.max(0, Math.ceil(msLeft / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Points as the report shows them: whole where whole, one decimal where
 * partial credit made them fractional. `2` rather than `2.0`, `0.7` rather
 * than `0.6666666666666666`. */
function formatPoints(points: number): string {
  return Number.isInteger(points) ? String(points) : formatNumber(points, 1);
}

function pointsLabel(points: number): string {
  return points === 1 ? t("1 point") : t("{points} points", { points });
}

export function ExamScreen({
  content,
  exam,
  questionIndex,
  atEnd,
  onOpenQuestion,
  onOpenIntro,
  onOpenReport,
  onPracticeMissed,
  onReview,
  onBack,
}: {
  content: Content;
  exam: Exam;
  /** The runner's question, or `undefined` for the intro. */
  questionIndex?: number;
  atEnd?: boolean;
  onOpenQuestion: (index: number) => void;
  onOpenIntro: () => void;
  onOpenReport: () => void;
  /** Hands the missed questions' tasks to an ordinary practice session,
   * which grades them into SRS normally — the only path by which anything
   * an exam touched reaches the scheduler (plan 0027 §6). */
  onPracticeMissed: (taskIds: string[]) => void;
  /** Opens review mode (plan 0027 §6 amendment): the intro's second action,
   * alongside Start. */
  onReview: () => void;
  onBack: () => void;
}) {
  const [questions] = useState(() => buildExamQuestions(exam, content));
  const [record, setRecord] = useState(() => readExamRecord(exam.id));
  const [now, setNow] = useState(() => Date.now());
  const [restartAsked, setRestartAsked] = useState(false);
  const [submitAsked, setSubmitAsked] = useState(false);

  const attempt = record.attempt;
  const maxPoints = exam.questions.reduce(
    (sum, question) => sum + question.points,
    0,
  );

  // The clock is wall-clock and absolute (plan 0027 §6), so this interval
  // only decides how often the display refreshes — it never accumulates the
  // elapsed time, and a backgrounded tab that fires no ticks at all still
  // comes back to the correct remaining time.
  useEffect(() => {
    if (attempt === undefined) {
      return;
    }
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [attempt]);

  // A deadline in the past submits on open, wherever "open" happens to be:
  // an attempt resumed hours later, or the tab that was left running. This
  // is what makes the absolute deadline safe — the run ends at its own
  // wall-clock time whether or not anything was watching.
  useEffect(() => {
    if (attempt !== undefined && now >= attempt.deadlineAt) {
      submitAttempt(exam.id, attempt.deadlineAt);
      setRecord(readExamRecord(exam.id));
      onOpenReport();
    }
  }, [attempt, now, exam.id, onOpenReport]);

  // Next and Submit are at the bottom of a question taller than a phone
  // screen, and the window keeps its scroll offset — so each question opens
  // at its top, and so does the report, whose verdict was scrolled away. Runs after `ExamNavigator`'s own effect (children first),
  // whose `scrollIntoView` only happened to pull the window most of the way
  // up; the bar's horizontal centring is its own scroll and stays.
  useEffect(() => {
    if (questionIndex !== undefined || atEnd === true) {
      window.scrollTo(0, 0);
    }
  }, [questionIndex, atEnd]);

  function answerCurrent(taskId: string, answer: ExamAnswer) {
    saveAnswer(exam.id, taskId, answer);
    setRecord(readExamRecord(exam.id));
  }

  function start() {
    startAttempt(exam.id, exam.ruleset.timeLimitMinutes);
    setRecord(readExamRecord(exam.id));
    onOpenQuestion(0);
  }

  function submit() {
    setSubmitAsked(false);
    submitAttempt(exam.id);
    setRecord(readExamRecord(exam.id));
    onOpenReport();
  }

  // --- the report ---

  if (atEnd === true) {
    const answers = new Map(
      Object.entries(record.lastResult?.answers ?? {}),
    ) as ReadonlyMap<string, ExamAnswer>;
    const result = scoreExam(exam, questions, answers);
    return (
      <ExamReport
        exam={exam}
        content={content}
        result={result}
        answers={answers}
        questions={questions}
        submitted={record.lastResult !== undefined}
        onPracticeMissed={onPracticeMissed}
        onBack={onBack}
      />
    );
  }

  // --- the runner ---

  if (questionIndex !== undefined && attempt !== undefined) {
    const entry = exam.questions[questionIndex];
    const question =
      entry === undefined ? undefined : questions.get(entry.taskId);
    if (entry === undefined || question === undefined) {
      // A `?q=` past the end, or a question the content no longer resolves.
      // The intro is the honest landing place; it is one tap from the run.
      return (
        <main className="exam">
          <p className="status">
            {t("That question is not part of this exam.")}
          </p>
          <button onClick={onOpenIntro}>{t("Back to the exam")}</button>
        </main>
      );
    }
    const answer = attempt.answers[entry.taskId];
    const isLastQuestion = questionIndex + 1 === exam.questions.length;
    const openCount = exam.questions.filter(
      ({ taskId }) => attempt.answers[taskId] === undefined,
    ).length;
    return (
      <main className="exam">
        <div className="exam-header">
          {/* Leaving mid-run is safe and always was: the deadline is
              wall-clock, so the attempt keeps running and the intro offers
              it back (plan 0027 §6). What was missing was a way out that
              looks like every other screen's. */}
          <button
            className="plain exam-back"
            onClick={onOpenIntro}
            aria-label={t("Back to the exam overview")}
          >
            <img
              className="icon-glyph"
              src={`${import.meta.env.BASE_URL}art/icons/arrow_W.png`}
              alt=""
            />
          </button>
          <ExamNavigator
            exam={exam}
            attempt={attempt}
            current={questionIndex}
            onOpenQuestion={onOpenQuestion}
          />
          <ExamClock deadlineAt={attempt.deadlineAt} now={now} />
        </div>
        <p className="status">
          {t("Question {n} of {total} · {points}", {
            n: questionIndex + 1,
            total: exam.questions.length,
            points: pointsLabel(entry.points),
          })}
        </p>
        <h2 className="session-instruction">{questionInstruction(question)}</h2>
        {question.kind === "choice" ? (
          <ChoiceBoard
            question={question}
            selected={answer?.kind === "choice" ? answer.selected : []}
            onChange={(selected) =>
              answerCurrent(entry.taskId, { kind: "choice", selected })
            }
          />
        ) : (
          <AssignBoard
            question={question}
            chosen={
              answer?.kind === "assign"
                ? answer.chosen
                : question.rows.map(() => null)
            }
            onChange={(chosen) =>
              answerCurrent(entry.taskId, { kind: "assign", chosen })
            }
          />
        )}
        <div className="exam-actions">
          <button
            disabled={questionIndex === 0}
            onClick={() => onOpenQuestion(questionIndex - 1)}
          >
            {t("‹ Back")}
          </button>
          {/* "Next" leads until there is no next, and handing in always asks
              first: it ends the exam for good, and on the last question the
              button sits where "Next" was a tap earlier. */}
          {isLastQuestion ? null : (
            <button
              className="primary"
              onClick={() => onOpenQuestion(questionIndex + 1)}
            >
              {t("Next ›")}
            </button>
          )}
          <button
            className={isLastQuestion ? "primary" : "plain"}
            onClick={() => setSubmitAsked(true)}
          >
            {t("Submit")}
          </button>
        </div>
        {submitAsked && (
          <ConfirmSheet
            icon="trophy"
            title={t("Submit the exam?")}
            body={
              openCount === 0
                ? t("Every question is answered. You cannot change them later.")
                : openCount === 1
                  ? t("1 question is still open. You cannot answer it later.")
                  : t(
                      "{n} questions are still open. You cannot answer them later.",
                      { n: openCount },
                    )
            }
            cancelLabel={t("Keep going")}
            confirmLabel={t("Submit")}
            onCancel={() => setSubmitAsked(false)}
            onConfirm={submit}
          />
        )}
      </main>
    );
  }

  // --- the intro ---

  const resumable = attempt !== undefined && now < attempt.deadlineAt;
  return (
    <main className="exam">
      <header className="screen-header">
        <button className="plain" onClick={onBack}>
          <img
            className="icon-glyph"
            src={`${import.meta.env.BASE_URL}art/icons/arrow_W.png`}
            alt=""
          />{" "}
          {content.topic.title}
        </button>
      </header>
      <h1>{exam.title}</h1>
      {examIsGenerated(exam, content) ? (
        <p className="badge-generated">{t("AI-generated")}</p>
      ) : null}
      <p>{exam.description}</p>
      <ul className="exam-facts">
        <li>{t("{n} questions", { n: exam.questions.length })}</li>
        <li>{pointsLabel(maxPoints)}</li>
        <li>
          {t("Pass mark {passPercent}%", {
            passPercent: exam.ruleset.passPercent,
          })}
        </li>
        <li>
          {t("{timeLimitMinutes} minutes in one go", {
            timeLimitMinutes: exam.ruleset.timeLimitMinutes,
          })}
        </li>
      </ul>
      {resumable ? (
        <p className="status">
          {t("An attempt is still running — {time} left.", {
            time: formatClock(attempt.deadlineAt - now),
          })}
        </p>
      ) : null}
      <div className="exam-actions">
        {resumable ? (
          <>
            <button className="primary" onClick={() => onOpenQuestion(0)}>
              {t("Resume")}
            </button>
            {/* Before this there was no way to abandon a running attempt:
                the intro offered Resume and nothing else, so a half-finished
                run had to be sat out or submitted. */}
            <button onClick={() => setRestartAsked(true)}>
              {t("Start over")}
            </button>
          </>
        ) : (
          <button className="primary" onClick={start}>
            {t("Start exam")}
          </button>
        )}
        <button onClick={onReview}>{t("Practice run (no time limit)")}</button>
        {record.lastResult !== undefined ? (
          <button onClick={onOpenReport}>{t("See the last result")}</button>
        ) : null}
      </div>
      {restartAsked && (
        <ConfirmSheet
          icon="repeat"
          title={t("Start the exam over?")}
          body={t(
            "The running attempt will be discarded: all its answers are lost and the clock starts again.",
          )}
          cancelLabel={t("Resume")}
          confirmLabel={t("Start over")}
          onCancel={() => setRestartAsked(false)}
          onConfirm={() => {
            setRestartAsked(false);
            // `startAttempt` overwrites the record's attempt outright, so
            // this is the discard as well as the restart.
            start();
          }}
        />
      )}
    </main>
  );
}

/** The visible countdown. Its own component so the per-second re-render does
 * not take the boards with it. */
function ExamClock({ deadlineAt, now }: { deadlineAt: number; now: number }) {
  const left = deadlineAt - now;
  // Under a minute the clock is the thing on screen that matters most.
  const urgent = left <= 60_000;
  return (
    <p className={urgent ? "exam-clock urgent" : "exam-clock"}>
      {formatClock(left)}
    </p>
  );
}

/** Answered/unanswered at a glance, and a jump to any question — free
 * movement in both directions is the point of deferred grading. */
function ExamNavigator({
  exam,
  attempt,
  current,
  onOpenQuestion,
}: {
  exam: Exam;
  attempt: ExamAttempt;
  current: number;
  onOpenQuestion: (index: number) => void;
}) {
  const currentRef = useRef<HTMLButtonElement | null>(null);
  // The bar holds about six cells at phone width, so at question 20 the
  // learner would otherwise be looking at 1-6 with no idea where they are.
  useEffect(() => {
    currentRef.current?.scrollIntoView?.({
      block: "nearest",
      inline: "center",
    });
  }, [current]);
  return (
    <nav className="exam-nav" aria-label={t("Questions")}>
      {exam.questions.map((entry, index) => {
        const answered = attempt.answers[entry.taskId] !== undefined;
        const classes = [
          "exam-nav-cell",
          answered ? "answered" : "",
          index === current ? "current" : "",
        ]
          .filter((c) => c !== "")
          .join(" ");
        return (
          <button
            key={entry.taskId}
            ref={index === current ? currentRef : undefined}
            className={classes}
            aria-current={index === current ? "true" : undefined}
            aria-label={
              answered
                ? t("Question {n}, answered", { n: index + 1 })
                : t("Question {n}, open", { n: index + 1 })
            }
            onClick={() => onOpenQuestion(index)}
          >
            {index + 1}
          </button>
        );
      })}
    </nav>
  );
}

function ExamReport({
  exam,
  content,
  result,
  answers,
  questions,
  submitted,
  onPracticeMissed,
  onBack,
}: {
  exam: Exam;
  content: Content;
  result: ExamResult;
  answers: ReadonlyMap<string, ExamAnswer>;
  questions: ReadonlyMap<string, ChoiceQuestion | AssignQuestion>;
  submitted: boolean;
  onPracticeMissed: (taskIds: string[]) => void;
  onBack: () => void;
}) {
  if (!submitted) {
    return (
      <main className="exam">
        <p className="status">{t("There is no result for this exam yet.")}</p>
        <button onClick={onBack}>{t("Back")}</button>
      </main>
    );
  }
  const missed = result.questions
    .filter((question) => !question.correct)
    .map((question) => question.taskId);
  // Readiness per lesson (plan 0027 §4/§6 amendment), weakest first: the
  // same per-lesson buckets the Book card's "weakest" line reads, sorted
  // here rather than by the engine, since "weakest first" is this report's
  // presentation choice — `readinessByLesson` itself only names the single
  // weakest lesson id.
  const readiness = readinessByLesson(
    exam,
    result.questions,
    content.topic.lessonIds,
  );
  const sortedReadiness = [...readiness.buckets].sort(
    (a, b) => a.percent - b.percent,
  );
  const lessonTitle = (lessonId: string | null): string =>
    lessonId === null
      ? t("Other")
      : (content.lessons.find((l) => l.id === lessonId)?.title ?? lessonId);
  return (
    <main className="exam">
      <h1>{exam.title}</h1>
      <p className={result.passed ? "exam-verdict passed" : "exam-verdict"}>
        {result.passed ? t("Passed") : t("Not passed")}
      </p>
      <p className="status">
        {t("{scored} of {max} points · {percent}% · pass mark {mark}%", {
          scored: formatPoints(result.total),
          max: result.maxPoints,
          percent: formatNumber(result.percentage, 1),
          mark: exam.ruleset.passPercent,
        })}
      </p>
      {examIsGenerated(exam, content) ? (
        <p className="status">
          {t(
            "AI-generated and calibrated against nothing: this result says nothing about a real exam.",
          )}
        </p>
      ) : null}
      <section className="exam-readiness">
        <h2>{t("Readiness by lesson")}</h2>
        <ul className="exam-facts">
          {sortedReadiness.map((bucket) => (
            <li key={bucket.lessonId ?? "other"}>
              {lessonTitle(bucket.lessonId)}: {formatPoints(bucket.points)} /{" "}
              {formatPoints(bucket.maxPoints)} ·{" "}
              {formatPercent(bucket.percent, 1)}
            </li>
          ))}
        </ul>
      </section>
      <ol className="card-list">
        {result.questions.map((scored, index) => {
          const question = questions.get(scored.taskId);
          return (
            <li key={scored.taskId} className="card">
              <div>
                <p className="status">
                  {t("Question {n} · {scored} of {points}", {
                    n: index + 1,
                    scored: formatPoints(scored.scored),
                    points: pointsLabel(scored.points),
                  })}
                  {scored.correct ? " ✓" : ""}
                </p>
                {question === undefined ? (
                  <p className="status">
                    {t("This question no longer exists.")}
                  </p>
                ) : question.kind === "choice" ? (
                  <ChoiceBoard
                    question={question}
                    selected={
                      answers.get(scored.taskId)?.kind === "choice"
                        ? (
                            answers.get(scored.taskId) as {
                              kind: "choice";
                              selected: number[];
                            }
                          ).selected
                        : []
                    }
                    onChange={() => undefined}
                    whys={question.whys}
                    reveal
                    disabled
                  />
                ) : (
                  <AssignBoard
                    question={question}
                    chosen={
                      answers.get(scored.taskId)?.kind === "assign"
                        ? (
                            answers.get(scored.taskId) as {
                              kind: "assign";
                              chosen: (number | null)[];
                            }
                          ).chosen
                        : question.rows.map(() => null)
                    }
                    onChange={() => undefined}
                    whys={question.whys}
                    reveal
                    disabled
                  />
                )}
                {/* Plan 0027 §6: the report shows the same teaching the Check
                    and Review do — the reason per option, then the
                    explanation. A learner reading a failed exam is exactly
                    who needs it. */}
                {question === undefined ? null : (
                  <QuestionFeedback
                    explanation={question.explanation}
                    generated={question.explanationGenerated}
                  />
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {missed.length > 0 ? (
        <button className="primary" onClick={() => onPracticeMissed(missed)}>
          {t("Practice the missed questions ({n})", { n: missed.length })}
        </button>
      ) : null}
      <button onClick={onBack}>{t("Back")}</button>
    </main>
  );
}
