/**
 * What an authored question asks, and whether it can be answered at all
 * (plan 0027 §§1, 7; plan 0029 §§3, 5).
 *
 * Everything here reads the payload alone. The validator and the engine's
 * construction gate share it, so a draft the validator would reject is never
 * built into a question a learner could meet.
 */
import {
  arrowKey,
  type Diagram,
  type FlowDiagram,
  GAP_LABEL,
  parseDiagram,
} from "./diagram.js";
import type { QuestionPayload, TaskType } from "./entities.js";

/** The task types that play a `question` item. */
export const QUESTION_TASK_TYPES = [
  "choice",
  "assign",
  "order",
  "connect",
] as const satisfies readonly TaskType[];
export type QuestionTaskType = (typeof QUESTION_TASK_TYPES)[number];

export function isQuestionTaskType(type: TaskType): type is QuestionTaskType {
  return (QUESTION_TASK_TYPES as readonly TaskType[]).includes(type);
}

/**
 * The one task type that can play this question. Never authored twice: the
 * payload says what is asked, so the type follows from it (class (af) holds
 * an authored task to it).
 */
export function questionTaskType(payload: QuestionPayload): QuestionTaskType {
  if (payload.ask === "order" || payload.ask === "connect") {
    return payload.ask;
  }
  return payload.ask === "sort" || payload.labels !== undefined
    ? "assign"
    : "choice";
}

/** The parts of a diagram a `marks` question lets the learner tap: every
 * arrow, or every box that is not given away. */
export function markCandidates(
  diagram: FlowDiagram,
  marks: readonly string[],
): string[] {
  return marks[0]?.includes("-->") === true
    ? diagram.edges.map(arrowKey)
    : diagram.nodes.filter((node) => !node.given).map((node) => node.id);
}

/** The gap of a "missing box" question, if the diagram has one. */
export function gapOf(diagram: Diagram): string | undefined {
  return diagram.kind === "flow"
    ? diagram.nodes.find((node) => node.label === GAP_LABEL)?.id
    : undefined;
}

const hasDuplicates = (values: readonly string[]) =>
  new Set(values).size !== values.length;

/** Class (aj), the diagram's half: does it hold what is being asked? */
function askProblems(payload: QuestionPayload, diagram: Diagram): string[] {
  const { ask, marks } = payload;
  if (ask === "order") {
    return diagram.kind === "sequence" && diagram.steps.length >= 3
      ? []
      : ["order question needs a sequence diagram with at least 3 messages"];
  }
  if (diagram.kind !== "flow") {
    return [`${ask ?? "marks"} question needs a flowchart`];
  }
  if (ask === "sort") {
    const problems: string[] = [];
    if (diagram.groups.length < 2) {
      problems.push("sort question needs at least 2 groups");
    }
    for (const node of diagram.nodes) {
      if (node.group === undefined) {
        problems.push(`sort question: box "${node.id}" is in no group`);
      }
    }
    if (hasDuplicates(diagram.groups.map((group) => group.label))) {
      problems.push("sort question: two groups have the same label");
    }
    if (hasDuplicates(diagram.nodes.map((node) => node.label))) {
      problems.push("sort question: two boxes have the same label");
    }
    return problems;
  }
  if (ask === "connect") {
    if (diagram.edges.length === 0) {
      return ["connect question has no arrow to draw"];
    }
    const drawn = new Set(diagram.edges.map(arrowKey));
    return diagram.edges.some(({ from, to }) =>
      drawn.has(arrowKey({ from: to, to: from })),
    )
      ? [
          "connect question: two boxes are connected both ways (the board turns an arrow around instead)",
        ]
      : [];
  }
  const candidates = markCandidates(diagram, marks ?? []);
  const problems = (marks ?? []).flatMap((mark) =>
    candidates.includes(mark)
      ? []
      : [`mark "${mark}" is not something the learner can tap`],
  );
  if (hasDuplicates(marks ?? [])) {
    problems.push("a mark is listed twice");
  }
  if (problems.length === 0 && marks?.length === candidates.length) {
    problems.push("every part is marked (nothing to tell apart)");
  }
  return problems;
}

/** Everything that keeps `payload` from being answerable, as text without the
 * item's id. Classes (ae), (ai) for its diagrams, and (aj). */
export function questionProblems(payload: QuestionPayload): string[] {
  const { stem, options, labels, explanation, marks, ask } = payload;
  const problems: string[] = [];

  // --- class (ae): the words. Zod pins the shapes; blank text passes it. ---
  if (stem.trim() === "") {
    problems.push("question stem is blank");
  }
  for (const [index, option] of options.entries()) {
    if (option.text.trim() === "") {
      problems.push(`question option ${index + 1} is blank`);
    }
    if (option.why !== undefined && option.why.trim() === "") {
      problems.push(`question option ${index + 1} "why" is blank`);
    }
  }
  if (explanation !== undefined && explanation.trim() === "") {
    problems.push("question explanation is blank");
  }
  for (const [index, label] of (labels ?? []).entries()) {
    if (label.trim() === "") {
      problems.push(`assign question label ${index + 1} is blank`);
    }
  }

  // --- class (ai): every diagram parses ---
  const parsed =
    payload.diagram === undefined ? undefined : parseDiagram(payload.diagram);
  if (parsed !== undefined && "error" in parsed) {
    problems.push(`diagram: ${parsed.error}`);
  }
  for (const [index, option] of options.entries()) {
    const picture =
      option.diagram === undefined ? undefined : parseDiagram(option.diagram);
    if (picture !== undefined && "error" in picture) {
      problems.push(`option ${index + 1} diagram: ${picture.error}`);
    }
  }
  const diagram =
    parsed !== undefined && "diagram" in parsed ? parsed.diagram : undefined;

  // --- answered on the diagram itself: class (aj) ---
  if (ask !== undefined || marks !== undefined) {
    if (ask !== undefined && marks !== undefined) {
      problems.push('question has both "ask" and "marks"');
    }
    if (options.length > 0 || labels !== undefined) {
      problems.push(
        'question is answered on its diagram and takes no "options" or "labels"',
      );
    }
    if (payload.diagram === undefined) {
      problems.push('question has "ask" or "marks" but no "diagram"');
    }
    if (diagram !== undefined) {
      if (gapOf(diagram) !== undefined) {
        problems.push(
          `a "${GAP_LABEL}" box needs options to fill it (no "ask" or "marks")`,
        );
      }
      problems.push(...askProblems(payload, diagram));
    }
    return problems;
  }

  // --- answered by options: class (ae). A `choice` question with every
  // option correct (or none) leaves nothing to discriminate, and the pick
  // count, which is derived from the correct options rather than authored,
  // would be the whole list or zero. ---
  const correct = options.filter((option) => option.correct).length;
  if (options.length < 2) {
    problems.push(`question has ${options.length} option(s) (needs >= 2)`);
  } else if (labels === undefined && correct === 0) {
    problems.push("choice question has no correct option (nothing to pick)");
  } else if (labels === undefined && correct === options.length) {
    problems.push(
      "choice question has no incorrect option (every option is correct)",
    );
  }
  const drawnOptions = options.filter(
    (option) => option.diagram !== undefined,
  ).length;
  if (drawnOptions > 0) {
    if (drawnOptions !== options.length) {
      problems.push("some options have a diagram and some do not");
    }
    if (labels !== undefined) {
      problems.push('option diagrams and "labels" do not go together');
    }
  }
  if (diagram !== undefined && diagram.kind === "flow") {
    const gaps = diagram.nodes.filter((node) => node.label === GAP_LABEL);
    if (gaps.length > 1) {
      problems.push(
        `diagram has ${gaps.length} "${GAP_LABEL}" boxes (one at most)`,
      );
    }
    if (
      gaps.length > 0 &&
      (labels !== undefined || correct !== 1 || drawnOptions > 0)
    ) {
      problems.push(
        `a "${GAP_LABEL}" box needs a choice question with exactly one correct text option`,
      );
    }
  }
  return problems;
}
