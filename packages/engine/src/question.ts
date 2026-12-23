/**
 * Authored questions (plan 0027 §§4-5, plan 0029 §§3-4): the four kinds, how
 * one is built from its item, and how an answer to one is graded.
 *
 * All of it is a pure function of the item's payload: nothing is sampled or
 * shuffled, so an exam renders and scores the same on every visit.
 */
import {
  arrowKey,
  type Diagram,
  flatLabel,
  type FlowDiagram,
  type Item,
  markCandidates,
  parseDiagram,
  type SequenceDiagram,
} from "@betterbeaver/schema";

interface AuthoredBase {
  unitId: string;
  stem: string;
  explanation?: string;
  /** Either flag set on the payload: the explanation and whys are
   *  model-written and unreviewed, and the renderer marks them. */
  explanationGenerated: boolean;
}

/**
 * A select-n multiple-choice question whose options are **authored on the
 * item**, not sampled from its unit siblings (plan 0027 §5).
 *
 * `selectCount` is derived — it is the number of correct options — because a
 * separately authored "pick 3" could disagree with the options themselves.
 * The human-readable "choose the three that fit best" belongs in the task's
 * `instructions`.
 *
 * Option order here is the authored order and every index refers to it; the
 * web boards shuffle only what they display (owner, 2026-10-15), so grading
 * and stored exam answers never depend on a shuffle.
 */
export interface ChoiceQuestion extends AuthoredBase {
  kind: "choice";
  choices: string[];
  correctIndices: number[];
  selectCount: number;
  /** Per choice, aligned with `choices`; undefined where the option has no authored reason. */
  whys: (string | undefined)[];
  /** Shown with the options, and holding the gap of a "missing box". */
  diagram?: Diagram;
  /** The options are drawn; `choices` then only names them. */
  choiceDiagrams?: Diagram[];
  /** The options are boxes or arrows of this diagram, tapped on it. `ids`
   *  (box ids or arrow keys) aligns with `choices`, which names them. */
  parts?: { diagram: FlowDiagram; ids: string[] };
}

/**
 * A row-wise assignment against authored labels (plan 0027 §5): every row is
 * judged independently, so elimination never helps.
 *
 * With two authored labels, `correct: true` on the option means the first
 * one, per the authoring rule that the affirmative label goes first where
 * there is one. A "sort" question (plan 0029 §3) is the same thing with the
 * groups of its diagram for labels.
 */
export interface AssignQuestion extends AuthoredBase {
  kind: "assign";
  rows: string[];
  labels: string[];
  correctLabelIndex: number[];
  /** Per row, aligned with `rows`; undefined where the option has no authored reason. */
  whys: (string | undefined)[];
  /** Shown with the rows. */
  diagram?: Diagram;
  /** The finished diagram the rows are sorted into, which is the solution:
   *  the labels are zones, and it is never shown before grading. */
  sorts?: FlowDiagram;
}

/** Rebuild a sequence diagram: `diagram.steps` is the solution. */
export interface OrderQuestion extends AuthoredBase {
  kind: "order";
  diagram: SequenceDiagram;
}

/** Draw the arrows of a flowchart: `diagram.edges` is the solution. */
export interface ConnectQuestion extends AuthoredBase {
  kind: "connect";
  diagram: FlowDiagram;
}

export type AuthoredQuestion =
  ChoiceQuestion | AssignQuestion | OrderQuestion | ConnectQuestion;

export function isAuthoredQuestion(question: {
  kind: string;
}): question is AuthoredQuestion {
  return (
    question.kind === "choice" ||
    question.kind === "assign" ||
    question.kind === "order" ||
    question.kind === "connect"
  );
}

/**
 * One question's answer, exactly as the shared boards produce it, so the exam
 * runner stores what it renders.
 *
 * - `choice`: the selected option indices.
 * - `assign`: one label index per row, `null` for a blank row.
 * - `order`: per position, the index of the message put there, or `null`.
 * - `connect`: the drawn arrows, as arrow keys.
 */
export type QuestionAnswer =
  | { kind: "choice"; selected: number[] }
  | { kind: "assign"; chosen: (number | null)[] }
  | { kind: "order"; placed: (number | null)[] }
  | { kind: "connect"; arrows: string[] };

type QuestionItem = Extract<Item, { kind: "question" }>;

/** Validated content only holds diagrams that parse (class (ai)), and drafts
 * reach this only past the same check (`canConstruct`). */
function readDiagram(source: string, itemId: string): Diagram {
  const parsed = parseDiagram(source);
  if ("error" in parsed) {
    throw new Error(`question "${itemId}": ${parsed.error}`);
  }
  return parsed.diagram;
}

function asFlow(diagram: Diagram | undefined, itemId: string): FlowDiagram {
  if (diagram?.kind !== "flow") {
    throw new Error(`question "${itemId}" needs a flowchart`);
  }
  return diagram;
}

/** A part's name in words: "Cart", or "Cart to Price service". */
function partName(diagram: FlowDiagram, part: string): string {
  return part
    .split("-->")
    .map((id) =>
      flatLabel(diagram.nodes.find((node) => node.id === id)?.label ?? id),
    )
    .join(" to ");
}

/** Builds the question one authored `question` item is — which of the four
 * kinds, is the payload's own answer (`questionTaskType`). The validator's
 * class (af) is what keeps an authored task from disagreeing. */
export function buildQuestionItemQuestion(
  item: QuestionItem,
  unitId: string,
): AuthoredQuestion {
  const { stem, options, labels, explanation, marks, ask } = item.payload;
  const base = {
    unitId,
    stem,
    ...(explanation !== undefined ? { explanation } : {}),
    explanationGenerated:
      item.payload.generated === true ||
      item.payload.explanationGenerated === true,
  };
  const diagram =
    item.payload.diagram === undefined
      ? undefined
      : readDiagram(item.payload.diagram, item.id);

  if (ask === "order") {
    if (diagram?.kind !== "sequence") {
      throw new Error(`question "${item.id}" needs a sequence diagram`);
    }
    return { kind: "order", ...base, diagram };
  }
  if (ask === "connect") {
    return { kind: "connect", ...base, diagram: asFlow(diagram, item.id) };
  }
  if (ask === "sort") {
    const sorts = asFlow(diagram, item.id);
    return {
      kind: "assign",
      ...base,
      rows: sorts.nodes.map((node) => flatLabel(node.label)),
      labels: sorts.groups.map((group) => flatLabel(group.label)),
      correctLabelIndex: sorts.nodes.map((node) =>
        sorts.groups.findIndex((group) => group.id === node.group),
      ),
      whys: sorts.nodes.map((node) => sorts.about.get(node.id)),
      sorts,
    };
  }
  if (marks !== undefined) {
    const flow = asFlow(diagram, item.id);
    const ids = markCandidates(flow, marks);
    return {
      kind: "choice",
      ...base,
      choices: ids.map((id) => partName(flow, id)),
      correctIndices: ids.flatMap((id, index) =>
        marks.includes(id) ? [index] : [],
      ),
      selectCount: marks.length,
      whys: ids.map((id) => flow.about.get(id)),
      parts: { diagram: flow, ids },
    };
  }

  const whys = options.map((option) => option.why);
  if (labels !== undefined) {
    return {
      kind: "assign",
      ...base,
      rows: options.map((option) => option.text),
      labels,
      correctLabelIndex: options.map((option) => (option.correct ? 0 : 1)),
      whys,
      ...(diagram !== undefined ? { diagram } : {}),
    };
  }
  const drawn = options.flatMap((option) =>
    option.diagram === undefined ? [] : [readDiagram(option.diagram, item.id)],
  );
  return {
    kind: "choice",
    ...base,
    choices: options.map((option) => option.text),
    correctIndices: options.flatMap((option, index) =>
      option.correct ? [index] : [],
    ),
    selectCount: options.filter((option) => option.correct).length,
    whys,
    ...(diagram !== undefined ? { diagram } : {}),
    ...(drawn.length > 0 ? { choiceDiagrams: drawn } : {}),
  };
}

/** An answer nobody has started yet. */
export function blankAnswer(question: AuthoredQuestion): QuestionAnswer {
  switch (question.kind) {
    case "choice":
      return { kind: "choice", selected: [] };
    case "assign":
      return { kind: "assign", chosen: question.rows.map(() => null) };
    case "order":
      return { kind: "order", placed: question.diagram.steps.map(() => null) };
    case "connect":
      return { kind: "connect", arrows: [] };
  }
}

/**
 * `answer` as an answer to `question`, or a blank one. A stored exam attempt
 * outlives the content it was given for, so an answer may be of another kind
 * or name a row, a message or a box that is gone; those parts read as not
 * answered.
 */
export function fitAnswer(
  question: AuthoredQuestion,
  answer: QuestionAnswer | undefined,
): QuestionAnswer {
  const below = (limit: number, value: number | null | undefined) =>
    value != null && value < limit ? value : null;
  if (question.kind === "choice" && answer?.kind === "choice") {
    const { length } = question.choices;
    return { ...answer, selected: answer.selected.filter((i) => i < length) };
  }
  if (question.kind === "assign" && answer?.kind === "assign") {
    return {
      ...answer,
      chosen: question.rows.map((_, row) =>
        below(question.labels.length, answer.chosen[row]),
      ),
    };
  }
  if (question.kind === "order" && answer?.kind === "order") {
    const { steps } = question.diagram;
    return {
      ...answer,
      placed: steps.map((_, i) => below(steps.length, answer.placed[i])),
    };
  }
  if (question.kind === "connect" && answer?.kind === "connect") {
    const ids = new Set(question.diagram.nodes.map((node) => node.id));
    return {
      ...answer,
      arrows: answer.arrows.filter((arrow) =>
        arrow.split("-->").every((id) => ids.has(id)),
      ),
    };
  }
  return blankAnswer(question);
}

/** The marks an answer got right and wrong, of how many there are. */
export interface Marks {
  right: number;
  wrong: number;
  required: number;
}

/**
 * The marks one answer gets right and wrong, against the authored truth — the
 * single grader behind practice, the Check, Review and exams.
 *
 * For `choice` the marks are the selected options, for `connect` the drawn
 * arrows. For `assign` they are the answered rows and for `order` the filled
 * positions: a blank one is neither right nor wrong, so it contributes
 * nothing and costs nothing — which is the iSAQB rule for a blank row,
 * falling out of the counting rather than special-cased.
 */
export function countMarks(
  question: AuthoredQuestion,
  answer: QuestionAnswer | undefined,
): Marks {
  const count = (required: number, given: boolean[]): Marks => {
    const right = given.filter(Boolean).length;
    return { right, wrong: given.length - right, required };
  };
  switch (question.kind) {
    case "choice": {
      const correct = new Set(question.correctIndices);
      const selected = answer?.kind === "choice" ? answer.selected : [];
      return count(
        question.correctIndices.length,
        [...new Set(selected)].map((index) => correct.has(index)),
      );
    }
    case "assign": {
      const chosen = answer?.kind === "assign" ? answer.chosen : [];
      return count(
        question.rows.length,
        question.correctLabelIndex.flatMap((label, row) => {
          const given = chosen[row] ?? null;
          return given === null ? [] : [given === label];
        }),
      );
    }
    case "order": {
      const { steps } = question.diagram;
      const placed = answer?.kind === "order" ? answer.placed : [];
      return count(
        steps.length,
        steps.flatMap((_, position) => {
          const given = placed[position] ?? null;
          return given === null ? [] : [isStepAt(question, position, given)];
        }),
      );
    }
    case "connect": {
      const solution = new Set(question.diagram.edges.map(arrowKey));
      const arrows = answer?.kind === "connect" ? answer.arrows : [];
      return count(
        solution.size,
        [...new Set(arrows)].map((arrow) => solution.has(arrow)),
      );
    }
  }
}

/** Whether message `step` belongs at `position`. Two messages that read the
 * same are interchangeable, since nobody could tell them apart. */
export function isStepAt(
  { diagram: { steps } }: OrderQuestion,
  position: number,
  step: number,
): boolean {
  const want = steps[position];
  const got = steps[step];
  return (
    want !== undefined &&
    got !== undefined &&
    want.from === got.from &&
    want.to === got.to &&
    want.text === got.text
  );
}

/** All of it right and nothing wrong: what practice grades. Partial
 * correctness is simply wrong there; an exam's partial credit is
 * `scoreExam`'s business and touches no SRS state. */
export const isFullMarks = ({ right, wrong, required }: Marks): boolean =>
  right === required && wrong === 0;

/** Every mark given. A board never takes more than that (plan 0027 §4), so
 * over-selection is unreachable rather than penalised. */
export function isAnswered(
  question: AuthoredQuestion,
  answer: QuestionAnswer,
): boolean {
  const { right, wrong, required } = countMarks(question, answer);
  return right + wrong === required;
}
