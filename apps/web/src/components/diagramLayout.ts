/**
 * Where a diagram's boxes and arrows go (plan 0029 §2). Pure geometry, no
 * React and no DOM, so it can be tested as numbers.
 *
 * Our own few rules instead of a graph library, because the diagrams are
 * small, the screen is a phone and the author has to be able to predict the
 * picture:
 *
 * - groups are full-width bands, stacked in the order they are written;
 * - boxes outside a group form their own block, above or below a band
 *   depending on whether they are written before or after it;
 * - inside a block, an arrow points to a later row, and boxes in a row keep
 *   the order they are written in;
 * - an arrow is a straight line, bent only as far as needed to miss a box.
 *
 * `flowchart LR` is the same thing on its side. (Dagre was tried: it
 * reorders boxes, runs arrows behind them and grows sideways.)
 */
import {
  arrowKey,
  type DiagramNode,
  type FlowDiagram,
  type SequenceDiagram,
} from "@betterbeaver/schema";

export type Point = readonly [x: number, y: number];

/** Centre and size, in SVG units: one unit is one CSS pixel at full size. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface LabelledBox extends Box {
  lines: string[];
}
/** A line from rim to rim, bent towards `via` when it has to miss a box. */
export interface Route {
  from: Point;
  to: Point;
  via?: Point;
  /** Where the arrow's own label goes, when it has one. */
  label?: Point;
}
export interface FlowLayout {
  /** `viewBox`: x, y, width, height. */
  view: readonly [number, number, number, number];
  boxes: Map<string, LabelledBox>;
  /** `title` is where the label starts: clear of the arrows if it can be. */
  bands: (Box & { label: string; title: Point })[];
  /** By `arrowKey`. Empty on a drawing board, which draws its own. */
  routes: ReadonlyMap<string, Route>;
  /** The widest a label runs, in characters. */
  wrap: number;
}

export const FONT = 14;
export const LINE = 17;
export const BAND_FONT = 12.5;
/** Room around the picture: a ✓ sits on a box's corner. */
const MARGIN = 9;
/** A generous average glyph width at `FONT`: a box that is a little too wide
 * is fine, text running out of one is not. */
const GLYPH = 7.7;
/** What fits a phone at full size, and the smallest at three quarters. */
const MAX_WIDTH = 344;
const GAP = 14;
const BAND_LABEL = 20;
const BAND_PAD = 10;

/** Greedy wrap at `max` characters; an author's own `\n` always breaks. */
export function wrapLabel(label: string, max: number): string[] {
  return label.split("\n").flatMap((line) => {
    const out: string[] = [];
    for (const word of line.split(/\s+/)) {
      const last = out.at(-1);
      if (last !== undefined && last.length + 1 + word.length <= max) {
        out[out.length - 1] = `${last} ${word}`;
      } else {
        out.push(word);
      }
    }
    return out;
  });
}

export const textWidth = (lines: readonly string[]) =>
  Math.max(...lines.map((line) => line.length)) * GLYPH;

const mid = (a: Point, b: Point): Point => [
  (a[0] + b[0]) / 2,
  (a[1] + b[1]) / 2,
];

/** The point at `t` (0…1) along a route. */
export function along({ from, to, via }: Route, t: number): Point {
  const c = via ?? mid(from, to);
  const at = (i: 0 | 1) =>
    (1 - t) ** 2 * from[i] + 2 * t * (1 - t) * c[i] + t * t * to[i];
  return [at(0), at(1)];
}

const STEPS = Array.from({ length: 25 }, (_, i) => i / 24);

const inside = ([x, y]: Point, box: Box, pad: number) =>
  Math.abs(x - box.x) < box.w / 2 + pad &&
  Math.abs(y - box.y) < box.h / 2 + pad;

/** Where the line from a box's centre towards `target` leaves the box. */
export function rim(box: Box, [x, y]: Point, pad = 0): Point {
  const dx = x - box.x;
  const dy = y - box.y;
  const f = Math.min(
    (box.w / 2 + pad) / (Math.abs(dx) || 1e-6),
    (box.h / 2 + pad) / (Math.abs(dy) || 1e-6),
  );
  return [box.x + dx * f, box.y + dy * f];
}

/** How far to push the bend sideways, tried in this order. */
const BENDS = [0, 44, -44, 88, -88, 132, -132, 190, -190, 260, -260];

/**
 * An arrow between two boxes that misses all the others.
 *
 * `apart` keeps it off the straight line, for a pair with an arrow each way:
 * "sideways" is relative to the arrow's own direction, so the two always bend
 * to opposite sides. `width` keeps the bend on a board of fixed size.
 */
export function route(
  a: Box,
  b: Box,
  others: readonly Box[],
  { apart = false, width }: { apart?: boolean; width?: number } = {},
): Route {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const [mx, my] = mid([a.x, a.y], [b.x, b.y]);
  let best: Route | undefined;
  let least = Infinity;
  for (const bend of apart ? BENDS.slice(1) : BENDS) {
    const via: Point | undefined =
      bend === 0
        ? undefined
        : [
            mx - ((b.y - a.y) / length) * bend,
            my + ((b.x - a.x) / length) * bend,
          ];
    const candidate: Route = {
      from: rim(a, via ?? [b.x, b.y], 1),
      to: rim(b, via ?? [a.x, a.y], 3),
      ...(via !== undefined ? { via } : {}),
    };
    const cost = STEPS.filter((t) => {
      const p = along(candidate, t);
      return (
        others.some((box) => inside(p, box, 5)) ||
        (width !== undefined && (p[0] < 4 || p[0] > width - 4))
      );
    }).length;
    if (cost < least) {
      least = cost;
      best = candidate;
    }
    if (cost === 0) {
      break;
    }
  }
  return best!;
}

/** The arrow nearest to a tap, and only if it is near: where two cross, both
 * of their tap areas cover the crossing and the one on top would always win. */
export function nearestRoute(
  routes: ReadonlyMap<string, Route>,
  [x, y]: Point,
  within = 26,
): string | undefined {
  let best: string | undefined;
  let least = within;
  for (const [key, line] of routes) {
    for (const t of STEPS) {
      const [px, py] = along(line, t);
      const distance = Math.hypot(px - x, py - y);
      if (distance < least) {
        least = distance;
        best = key;
      }
    }
  }
  return best;
}

interface Block {
  label?: string;
  nodes: DiagramNode[];
}

/** Bands and the runs of boxes between them, in written order. */
function blocksOf(diagram: FlowDiagram): Block[] {
  const blocks: Block[] = [];
  const byGroup = new Map<string, Block>();
  let run: Block | undefined;
  for (const node of diagram.nodes) {
    if (node.group === undefined) {
      if (run === undefined) {
        run = { nodes: [] };
        blocks.push(run);
      }
      run.nodes.push(node);
      continue;
    }
    let block = byGroup.get(node.group);
    if (block === undefined) {
      const group = diagram.groups.find((g) => g.id === node.group);
      block = { label: group?.label ?? node.group, nodes: [] };
      byGroup.set(node.group, block);
      blocks.push(block);
      run = undefined;
    }
    block.nodes.push(node);
  }
  return blocks;
}

/** Rows of one block: every arrow leads to a later row (longest path), except
 * one that closes a circle, which has to lead back somewhere. */
function rowsOf(nodes: DiagramNode[], diagram: FlowDiagram): DiagramNode[][] {
  const ids = new Set(nodes.map((node) => node.id));
  const next = new Map<string, string[]>(nodes.map((node) => [node.id, []]));
  for (const { from, to } of diagram.edges) {
    if (ids.has(from) && ids.has(to)) {
      next.get(from)!.push(to);
    }
  }
  const forward: [string, string][] = [];
  const state = new Map<string, "open" | "done">();
  const finished: string[] = [];
  const visit = (id: string) => {
    state.set(id, "open");
    for (const to of next.get(id)!) {
      if (state.get(to) !== "open") {
        forward.push([id, to]);
      }
      if (!state.has(to)) {
        visit(to);
      }
    }
    state.set(id, "done");
    finished.push(id);
  };
  for (const { id } of nodes) {
    if (!state.has(id)) {
      visit(id);
    }
  }
  const rank = new Map(nodes.map((node) => [node.id, 0]));
  for (const id of finished.reverse()) {
    for (const [from, to] of forward) {
      if (from === id) {
        rank.set(to, Math.max(rank.get(to)!, rank.get(id)! + 1));
      }
    }
  }
  // A box nothing points to sits right above what it points to, not at the
  // very top with an arrow through everything in between.
  for (const { id } of nodes) {
    const targets = forward.filter(([from]) => from === id);
    if (targets.length > 0 && !forward.some(([, to]) => to === id)) {
      rank.set(id, Math.min(...targets.map(([, to]) => rank.get(to)!)) - 1);
    }
  }
  const rows: DiagramNode[][] = [];
  for (const node of nodes) {
    (rows[rank.get(node.id)!] ??= []).push(node);
  }
  return rows.filter((row) => row !== undefined);
}

function sized(node: DiagramNode, wrap: number) {
  const lines = wrapLabel(node.label, wrap);
  return {
    lines,
    w: Math.max(54, textWidth(lines) + 20),
    h: lines.length * LINE + (node.store ? 31 : 23),
  };
}

type Size = ReturnType<typeof sized>;

const titleWidth = (label: string) => textWidth([label]) * (BAND_FONT / FONT);

/** Splits a row that is wider than a phone. */
function fold(row: DiagramNode[], size: Map<string, Size>): DiagramNode[][] {
  const slot = Math.max(...row.map(({ id }) => size.get(id)!.w)) + GAP;
  const fits = Math.max(1, Math.floor((MAX_WIDTH + GAP) / slot));
  const parts = Math.ceil(row.length / fits);
  const per = Math.ceil(row.length / parts);
  return Array.from({ length: parts }, (_, i) =>
    row.slice(i * per, (i + 1) * per),
  ).filter((part) => part.length > 0);
}

/** Lays out rows of boxes, block by block, along the diagram's direction. */
function place(
  blocks: { label?: string; rows: DiagramNode[][] }[],
  size: Map<string, Size>,
  // `bandGap` separates two bands, which need less room than two rows: their
  // own padding is there already.
  {
    across,
    gap,
    bandGap,
    spread,
  }: { across: boolean; gap: number; bandGap: number; spread: boolean },
): Pick<FlowLayout, "boxes" | "bands"> & { width: number; height: number } {
  // `long` runs along the arrows (down, or right for LR), `wide` across them.
  const long = (s: { w: number; h: number }) => (across ? s.w : s.h);
  const wide = (s: { w: number; h: number }) => (across ? s.h : s.w);
  const banded = blocks.some((block) => block.label !== undefined);
  const pad = banded ? BAND_PAD : 0;
  const breadth = Math.max(
    spread ? MAX_WIDTH - 2 * pad : 0,
    // A lone arrow runs down the middle: room for the label beside it.
    ...(across ? [] : blocks).map(({ label = "" }) =>
      label === "" ? 0 : 2 * (titleWidth(label) + 16 - pad),
    ),
    ...blocks.flatMap(({ rows }) =>
      rows.map(
        // Equal slots, so that boxes line up from row to row.
        (row) =>
          row.length *
            Math.max(...row.map(({ id }) => wide(size.get(id)!) + GAP)) -
          GAP,
      ),
    ),
  );
  const boxes = new Map<string, LabelledBox>();
  const bands: FlowLayout["bands"] = [];
  const labelTop = banded && !across ? BAND_LABEL : 0;
  const top = pad + (banded && across ? BAND_LABEL : 0);
  let at = 0;
  for (const [index, { label, rows }] of blocks.entries()) {
    const start = at;
    if (label !== undefined) {
      at += pad + labelTop;
    }
    for (const [r, row] of rows.entries()) {
      const depth = Math.max(...row.map(({ id }) => long(size.get(id)!)));
      const edge = Math.max(...row.map(({ id }) => wide(size.get(id)!))) / 2;
      for (const [i, { id }] of row.entries()) {
        const s = size.get(id)!;
        const slot =
          spread && row.length > 1
            ? edge + (i * (breadth - 2 * edge)) / (row.length - 1)
            : ((i + 0.5) * breadth) / row.length;
        const l = at + depth / 2;
        boxes.set(id, {
          ...s,
          x: across ? l : pad + slot,
          y: across ? top + slot : l,
        });
      }
      at += depth + (r === rows.length - 1 ? 0 : gap);
    }
    if (label !== undefined) {
      at += pad;
      const full = breadth + pad + top;
      bands.push({
        label,
        x: across ? (start + at) / 2 : full / 2,
        y: across ? full / 2 : (start + at) / 2,
        title: across ? [start + 10, 15] : [10, start + 15],
        w: across ? at - start : full,
        h: across ? full : at - start,
      });
    }
    const next = blocks[index + 1];
    if (next !== undefined) {
      at += label !== undefined && next.label !== undefined ? bandGap : gap;
    }
  }
  const full = breadth + pad + top;
  return {
    boxes,
    bands,
    width: across ? at : full,
    height: across ? full : at,
  };
}

/** A finished diagram. `wrap` is the widest a label may run, in characters. */
export function layoutFlow(diagram: FlowDiagram, wrap = 16): FlowLayout {
  const across = diagram.direction === "LR";
  const ranked = blocksOf(diagram).map(({ label, nodes }) => ({
    label,
    rows: rowsOf(nodes, diagram),
  }));
  // Break labels before breaking rows.
  let size = new Map<string, Size>();
  let used = wrap;
  for (const max of [wrap, 13, 10].filter((m) => m <= wrap)) {
    used = max;
    size = new Map(diagram.nodes.map((node) => [node.id, sized(node, max)]));
    if (
      across ||
      ranked.every(({ rows }) => rows.every((r) => fold(r, size).length === 1))
    ) {
      break;
    }
  }
  const labels = diagram.edges.flatMap(({ label }) =>
    label === undefined ? [] : [wrapLabel(label, 14)],
  );
  const gap =
    labels.length === 0
      ? 32
      : 34 +
        (across
          ? Math.max(...labels.map(textWidth))
          : Math.max(...labels.map((lines) => lines.length)) * LINE);
  const { boxes, bands, width, height } = place(
    ranked.map(({ label, rows }) => ({
      ...(label !== undefined ? { label } : {}),
      rows: across ? rows : rows.flatMap((row) => fold(row, size)),
    })),
    size,
    {
      across,
      gap,
      bandGap: labels.length === 0 ? 12 : gap - 16,
      spread: false,
    },
  );

  const drawn = new Set(diagram.edges.map(arrowKey));
  const routes = new Map<string, Route>();
  const taken: Box[] = [...boxes.values()];
  for (const edge of diagram.edges) {
    const a = boxes.get(edge.from)!;
    const b = boxes.get(edge.to)!;
    const line = route(
      a,
      b,
      [...boxes.values()].filter((box) => box !== a && box !== b),
      { apart: drawn.has(arrowKey({ from: edge.to, to: edge.from })) },
    );
    if (edge.label !== undefined) {
      const lines = wrapLabel(edge.label, 14);
      const s = { w: textWidth(lines), h: lines.length * LINE };
      const free = [0.5, 0.4, 0.6, 0.3, 0.7, 0.25, 0.75].map((t) =>
        along(line, t),
      );
      const [x, y] =
        free.find(
          ([px, py]) =>
            !taken.some(
              (box) =>
                Math.abs(px - box.x) < (box.w + s.w) / 2 &&
                Math.abs(py - box.y) < (box.h + s.h) / 2,
            ),
        ) ?? free[0]!;
      taken.push({ x, y, ...s });
      line.label = [x, y];
    }
    routes.set(arrowKey(edge), line);
  }

  for (const band of bands) {
    const [x, y] = band.title;
    const length = titleWidth(band.label);
    const last = band.x + band.w / 2 - 10 - length;
    const crossings = [...routes.values()].flatMap((line) =>
      STEPS.map((t) => along(line, t)).filter(
        ([, py]) => Math.abs(py - y) < LINE / 2,
      ),
    );
    for (let at = x; at <= last; at += 4) {
      if (!crossings.some(([px]) => px > at - 5 && px < at + length + 5)) {
        band.title = [at, y];
        break;
      }
    }
  }

  // Bends and labels may stick out of the block of boxes.
  const all: Box[] = [
    { x: width / 2, y: height / 2, w: width, h: height },
    ...taken,
    ...[...routes.values()].flatMap((line) =>
      STEPS.map((t) => {
        const [x, y] = along(line, t);
        return { x, y, w: 4, h: 4 };
      }),
    ),
  ];
  const left = Math.min(...all.map((box) => box.x - box.w / 2)) - MARGIN;
  const up = Math.min(...all.map((box) => box.y - box.h / 2)) - MARGIN;
  const right = Math.max(...all.map((box) => box.x + box.w / 2)) + MARGIN;
  const down = Math.max(...all.map((box) => box.y + box.h / 2)) + MARGIN;
  return {
    view: [left, up, right - left, down - up],
    boxes,
    bands,
    routes,
    wrap: used,
  };
}

/**
 * The board of a "draw the arrows" question: the same bands, but rows filled
 * without a look at the arrows, since a layout that follows them gives the
 * answer away. `order` (indices into `diagram.nodes`) is the caller's shuffle,
 * for the same reason. Roomy, because fingers draw here.
 */
export function layoutBoard(
  diagram: FlowDiagram,
  order: readonly number[],
): FlowLayout {
  const shuffled = {
    ...diagram,
    nodes: order.map((index) => diagram.nodes[index]!),
  };
  const wrap = 13;
  const size = new Map(
    diagram.nodes.map((node) => [node.id, sized(node, wrap)]),
  );
  const position = new Map(diagram.groups.map((g, index) => [g.label, index]));
  const { boxes, bands, width, height } = place(
    blocksOf(shuffled)
      // The shuffle orders the boxes; the bands stay as written.
      .sort(
        (a, b) =>
          (position.get(a.label ?? "") ?? -1) -
          (position.get(b.label ?? "") ?? -1),
      )
      .map(({ label, nodes }) => ({
        ...(label !== undefined ? { label } : {}),
        rows: Array.from({ length: Math.ceil(nodes.length / 2) }, (_, i) =>
          nodes.slice(i * 2, i * 2 + 2),
        ),
      })),
    size,
    { across: false, gap: 58, bandGap: 40, spread: true },
  );
  return {
    view: [-MARGIN, -MARGIN, width + 2 * MARGIN, height + 2 * MARGIN],
    boxes,
    bands,
    routes: new Map(),
    wrap,
  };
}

export interface SequenceLayout {
  view: readonly [number, number, number, number];
  /** One per participant, aligned with `diagram.participants`. */
  heads: LabelledBox[];
  /** One per position; every row is as tall as the tallest message needs, so
   * that filling a row does not move the others. */
  rows: Box[];
}

/** Room for a row's number, left of the first participant. */
const NUMBERS = 22;

export function layoutSequence(diagram: SequenceDiagram): SequenceLayout {
  const { participants, steps } = diagram;
  const column = new Map(participants.map((p, index) => [p.id, index]));
  const labels = participants.map(({ label }) => wrapLabel(label, 9));
  const texts = steps.map(({ text }) => wrapLabel(text, 14));
  const step = Math.max(
    ...labels.map((lines) => textWidth(lines) + 20),
    // A message must fit between the lifelines it runs between.
    ...steps.map(({ from, to }, index) => {
      const span = Math.abs(column.get(from)! - column.get(to)!);
      return (textWidth(texts[index]!) + 12) / span;
    }),
  );
  const headHeight = Math.max(...labels.map((l) => l.length)) * LINE + 17;
  const rowHeight = Math.max(...texts.map((l) => l.length)) * LINE + 23;
  const width = NUMBERS + step * participants.length;
  const heads = labels.map((lines, index) => ({
    lines,
    x: NUMBERS + step * (index + 0.5),
    y: headHeight / 2,
    w: textWidth(lines) + 14,
    h: headHeight,
  }));
  const rows = steps.map((_, index) => ({
    x: width / 2,
    y: headHeight + 6 + rowHeight * (index + 0.5),
    w: width,
    h: rowHeight - 4,
  }));
  return {
    view: [-2, -2, width + 4, headHeight + 6 + rowHeight * steps.length + 4],
    heads,
    rows,
  };
}
