import type { AuthoredQuestion, QuestionAnswer } from "@betterbeaver/engine";
import {
  ConnectBoard,
  MarkBoard,
  OrderBoard,
  SortBoard,
} from "./diagramBoards";
import { AssignBoard, ChoiceBoard } from "./questionInputs";

/**
 * The board for any authored question (plan 0029 §7): the one place that
 * chooses, for practice, the exam runner and the exam report alike.
 *
 * `answer` is the caller's, and must be of the question's own kind — a stored
 * exam answer may not be, if the question was rewritten since, so callers
 * fall back to `blankAnswer`. `reveal` shows the truth and ends the editing.
 */
export function QuestionBoard({
  question,
  answer,
  onChange,
  reveal = false,
  shuffleSalt = "",
}: {
  question: AuthoredQuestion;
  answer: QuestionAnswer;
  onChange: (next: QuestionAnswer) => void;
  reveal?: boolean;
  /** Varies the displayed order; see `useDisplayOrder`. */
  shuffleSalt?: string;
}) {
  if (question.kind === "choice" && answer.kind === "choice") {
    const shared = {
      question,
      selected: answer.selected,
      onChange: (selected: number[]) => onChange({ kind: "choice", selected }),
      reveal,
    };
    return question.parts !== undefined ? (
      <MarkBoard {...shared} parts={question.parts} />
    ) : (
      <ChoiceBoard
        {...shared}
        disabled={reveal}
        whys={question.whys}
        shuffleSalt={shuffleSalt}
      />
    );
  }
  if (question.kind === "assign" && answer.kind === "assign") {
    const shared = {
      question,
      chosen: answer.chosen,
      onChange: (chosen: (number | null)[]) =>
        onChange({ kind: "assign", chosen }),
      reveal,
      shuffleSalt,
    };
    return question.sorts !== undefined ? (
      <SortBoard {...shared} solution={question.sorts} />
    ) : (
      <AssignBoard {...shared} disabled={reveal} whys={question.whys} />
    );
  }
  if (question.kind === "order" && answer.kind === "order") {
    return (
      <OrderBoard
        question={question}
        placed={answer.placed}
        onChange={(placed) => onChange({ kind: "order", placed })}
        reveal={reveal}
        shuffleSalt={shuffleSalt}
      />
    );
  }
  if (question.kind === "connect" && answer.kind === "connect") {
    return (
      <ConnectBoard
        question={question}
        arrows={answer.arrows}
        onChange={(arrows) => onChange({ kind: "connect", arrows })}
        reveal={reveal}
        shuffleSalt={shuffleSalt}
      />
    );
  }
  throw new Error(`a ${answer.kind} answer to a ${question.kind} question`);
}
