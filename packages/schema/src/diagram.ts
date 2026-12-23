/**
 * Diagrams as data (plan 0029 §1): a small, strict subset of Mermaid, parsed
 * here so the validator, the engine and the web renderer all read the same
 * picture.
 *
 * Mermaid because authors and models already write it and any Mermaid viewer
 * can preview the source; a subset because the app draws the picture itself
 * (the real library is ~940 KB and gives no control over tapping a box).
 * **Anything outside the subset is an error, never ignored**: a line that
 * silently disappeared would leave a diagram that teaches something its
 * author did not write.
 */

/** The label that turns a box into the gap of a "missing box" question. */
export const GAP_LABEL = "?";

export interface DiagramNode {
  id: string;
  /** May hold `\n` (written `<br>`). */
  label: string;
  /** `[(…)]`, drawn as a drum. */
  store: boolean;
  /** `:::given`: highlighted, and never itself an answer. */
  given: boolean;
  /** The `subgraph` this box sits in, by id. */
  group?: string;
}

export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
  dashed: boolean;
}

export interface FlowDiagram {
  kind: "flow";
  direction: "TB" | "LR";
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  groups: { id: string; label: string }[];
  /** `%% <part>: text` lines: what to say about a box (`cart`) or an arrow
   * (`cart-->db`). An arrow named here need not exist in the diagram: that is
   * how a "draw the arrows" question explains a wrong one. */
  about: ReadonlyMap<string, string>;
}

export interface SequenceStep {
  from: string;
  to: string;
  text: string;
  dashed: boolean;
}

export interface SequenceDiagram {
  kind: "sequence";
  participants: { id: string; label: string }[];
  steps: SequenceStep[];
}

export type Diagram = FlowDiagram | SequenceDiagram;

/** An arrow's name, everywhere one is needed: `marks`, `%%` lines, a drawn
 * answer. Dashed arrows are named the same way, since at most one arrow runs
 * from one box to another. */
export function arrowKey(arrow: { from: string; to: string }): string {
  return `${arrow.from}-->${arrow.to}`;
}

class DiagramError extends Error {}

const fail = (line: number, message: string): never => {
  throw new DiagramError(`line ${line}: ${message}`);
};

const clean = (text: string) =>
  text
    .replace(/\s*<br\s*\/?>\s*/g, "\n")
    .replace(/^"|"$/g, "")
    .trim();

/** A label is quoted, or free of the characters Mermaid itself trips over. */
const LABEL = `"[^"]*"|[^\\[\\](){}|"]+`;
const NODE = new RegExp(
  `(\\w+)(?:\\[\\((${LABEL})\\)\\]|\\[(${LABEL})\\])?(?::::(\\w+))?`,
  "y",
);
const ARROW = new RegExp(`\\s*(-->|-\\.->)(?:\\|(${LABEL})\\|)?\\s*`, "y");
const SUBGRAPH = new RegExp(`^subgraph\\s+(\\w+)(?:\\s*\\[(${LABEL})\\])?$`);
/** `%% cart: text` or `%% cart-->db: text`; any other `%%` is a comment. */
const ABOUT = /^%%\s*(\w+(?:\s*-->\s*\w+)?)\s*:\s*(.*)$/;
const PARTICIPANT = /^(?:participant|actor)\s+(\w+)(?:\s+as\s+(.+))?$/;
const STEP = /^(\w+)\s*(--?>>)\s*(\w+)\s*:\s*(.+)$/;

type Line = { text: string; number: number };

function parseFlow(lines: Line[], direction: "TB" | "LR"): FlowDiagram {
  const nodes = new Map<string, DiagramNode>();
  const edges = new Map<string, DiagramEdge>();
  const groups: FlowDiagram["groups"] = [];
  const about = new Map<string, string>();
  const aboutLines: { key: string; number: number }[] = [];
  let group: string | undefined;

  /** One box mention at `at`: declares it, or adds to what is known. */
  function readNode({ text, number }: Line, at: number): [string, number] {
    NODE.lastIndex = at;
    const match = NODE.exec(text);
    if (match === null) {
      return fail(number, `cannot read "${text.slice(at).trim() || text}"`);
    }
    const [, id = "", drum, box, className] = match;
    if (className !== undefined && className !== "given") {
      fail(number, `unknown class ":::${className}" (only ":::given")`);
    }
    const written = drum ?? box;
    const label = written === undefined ? undefined : clean(written);
    if (label === "") {
      fail(number, `box "${id}" has a blank label`);
    }
    const known = nodes.get(id);
    if (known === undefined) {
      nodes.set(id, {
        id,
        label: label ?? id,
        store: drum !== undefined,
        given: className !== undefined,
        ...(group !== undefined ? { group } : {}),
      });
    } else {
      if (label !== undefined) {
        known.label = label;
        known.store = drum !== undefined;
      }
      known.given ||= className !== undefined;
    }
    return [id, NODE.lastIndex];
  }

  for (const line of lines) {
    const { text, number } = line;
    if (text.startsWith("%%")) {
      const match = ABOUT.exec(text);
      if (match !== null) {
        const key = (match[1] ?? "").replace(/\s/g, "");
        if (match[2] === "") {
          fail(number, `"%% ${key}:" says nothing`);
        }
        about.set(key, match[2] ?? "");
        aboutLines.push({ key, number });
      }
      continue;
    }
    if (text === "end") {
      if (group === undefined) {
        fail(number, `"end" without a "subgraph"`);
      }
      group = undefined;
      continue;
    }
    if (/^subgraph\b/.test(text)) {
      const match = SUBGRAPH.exec(text);
      if (match === null) {
        fail(number, `write a group as "subgraph id [Label]"`);
      }
      const id = match?.[1] ?? "";
      if (group !== undefined) {
        fail(number, "a group inside a group is not supported");
      }
      if (groups.some((g) => g.id === id)) {
        fail(number, `group "${id}" is declared twice`);
      }
      group = id;
      groups.push({ id, label: clean(match?.[2] ?? id) });
      continue;
    }

    let [from, at] = readNode(line, 0);
    while (at < text.length) {
      ARROW.lastIndex = at;
      const match = ARROW.exec(text);
      if (match === null) {
        return fail(number, `cannot read "${text.slice(at).trim()}"`);
      }
      const [to, next] = readNode(line, ARROW.lastIndex);
      const edge: DiagramEdge = {
        from,
        to,
        dashed: match[1] === "-.->",
        ...(match[2] !== undefined ? { label: clean(match[2]) } : {}),
      };
      if (from === to) {
        fail(number, `an arrow from "${from}" to itself is not supported`);
      }
      if (edges.has(arrowKey(edge))) {
        fail(number, `two arrows run from "${from}" to "${to}"`);
      }
      edges.set(arrowKey(edge), edge);
      from = to;
      at = next;
    }
  }

  if (group !== undefined) {
    fail(lines.at(-1)?.number ?? 1, `group "${group}" has no "end"`);
  }
  for (const { id } of groups) {
    if (nodes.has(id)) {
      fail(1, `"${id}" names both a group and a box`);
    }
    if (![...nodes.values()].some((node) => node.group === id)) {
      fail(1, `group "${id}" has no boxes`);
    }
  }
  for (const { key, number } of aboutLines) {
    const missing = key.split("-->").find((id) => !nodes.has(id));
    if (missing !== undefined) {
      fail(number, `"%% ${key}:" is about "${missing}", which is no box`);
    }
  }
  if (nodes.size === 0) {
    fail(1, "the diagram has no boxes");
  }
  return {
    kind: "flow",
    direction,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    groups,
    about,
  };
}

function parseSequence(lines: Line[]): SequenceDiagram {
  const participants = new Map<string, string>();
  const steps: SequenceStep[] = [];
  for (const { text, number } of lines) {
    if (text.startsWith("%%")) {
      continue;
    }
    const declared = PARTICIPANT.exec(text);
    if (declared !== null) {
      participants.set(
        declared[1] ?? "",
        clean(declared[2] ?? declared[1] ?? ""),
      );
      continue;
    }
    const step = STEP.exec(text);
    if (step === null) {
      return fail(number, `cannot read "${text}"`);
    }
    const [, from = "", arrow, to = "", said = ""] = step;
    if (from === to) {
      fail(number, `a message from "${from}" to itself is not supported`);
    }
    for (const id of [from, to]) {
      if (!participants.has(id)) {
        participants.set(id, id);
      }
    }
    steps.push({ from, to, text: said.trim(), dashed: arrow === "-->>" });
  }
  if (steps.length === 0) {
    fail(1, "the diagram has no messages");
  }
  return {
    kind: "sequence",
    participants: [...participants].map(([id, label]) => ({ id, label })),
    steps,
  };
}

/** Parses one diagram, or says what is wrong with it, naming the line. */
export function parseDiagram(
  source: string,
): { diagram: Diagram } | { error: string } {
  const [head, ...lines] = source
    .split("\n")
    .map((text, index) => ({ text: text.trim(), number: index + 1 }))
    .filter(({ text }) => text !== "");
  const flow = /^(?:flowchart|graph)\s+(TD|TB|LR)$/.exec(head?.text ?? "");
  try {
    if (flow !== null) {
      return { diagram: parseFlow(lines, flow[1] === "LR" ? "LR" : "TB") };
    }
    if (head?.text === "sequenceDiagram") {
      return { diagram: parseSequence(lines) };
    }
    return {
      error: `line ${head?.number ?? 1}: a diagram starts with "flowchart TD", "flowchart LR" or "sequenceDiagram"`,
    };
  } catch (error) {
    if (error instanceof DiagramError) {
      return { error: error.message };
    }
    throw error;
  }
}

/** The fence of a diagram in a note's markdown (plan 0029 §6). */
export const DIAGRAM_OPEN = "```mermaid";
export const DIAGRAM_CLOSE = "```";

/**
 * The source of every diagram in a note, in document order. A fence that is
 * never closed is ordinary text, not a diagram.
 *
 * Here rather than in the engine, next to `parseNoteBlocks`, because the
 * on-disk content check needs it and `schema` cannot import the engine; an
 * engine test holds the two to the same answer.
 */
export function noteDiagramSources(markdown: string): string[] {
  const sources: string[] = [];
  let open: string[] | null = null;
  for (const line of markdown.split("\n")) {
    if (open === null) {
      open = line.trim() === DIAGRAM_OPEN ? [] : null;
    } else if (line.trim() === DIAGRAM_CLOSE) {
      sources.push(open.join("\n"));
      open = null;
    } else {
      open.push(line);
    }
  }
  return sources;
}

/** A label on one line, for a sentence or an accessible name. */
export const flatLabel = (label: string) => label.replace(/\n/g, " ");

/** The diagram in words: what a screen reader gets in place of the picture. */
export function describeDiagram(
  diagram: Diagram,
  /** Names an arrow, for an app that speaks another language. */
  arrow = (from: string, to: string) => `${from} to ${to}`,
): string {
  if (diagram.kind === "sequence") {
    const participants = new Map(
      diagram.participants.map((p) => [p.id, p.label]),
    );
    const name = (id: string) => participants.get(id) ?? id;
    return diagram.steps
      .map(
        (step, index) =>
          `${index + 1}. ${arrow(name(step.from), name(step.to))}: ${step.text}`,
      )
      .join("; ");
  }
  const labels = new Map(diagram.nodes.map((n) => [n.id, flatLabel(n.label)]));
  const name = (id: string) => labels.get(id) ?? id;
  const inGroups = diagram.groups.map(
    (group) =>
      `${group.label}: ${diagram.nodes
        .filter((node) => node.group === group.id)
        .map((node) => name(node.id))
        .join(", ")}`,
  );
  const connected = new Set(diagram.edges.flatMap((e) => [e.from, e.to]));
  return [
    ...inGroups,
    ...diagram.edges.map(
      (edge) =>
        `${arrow(name(edge.from), name(edge.to))}${edge.label === undefined ? "" : ` (${flatLabel(edge.label)})`}`,
    ),
    ...diagram.nodes
      .filter((node) => node.group === undefined && !connected.has(node.id))
      .map((node) => flatLabel(node.label)),
  ].join("; ");
}
