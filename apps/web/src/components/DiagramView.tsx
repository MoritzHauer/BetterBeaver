/**
 * Diagrams as SVG (plan 0029 §2). `diagramLayout.ts` decides where things go;
 * this file only draws them, in the app's colour tokens, so both themes and
 * every surface share one picture.
 *
 * - `DiagramView` is what a reader sees: one image, in words for a screen
 *   reader.
 * - `FlowPicture` and `SequencePicture` are what the boards build on: parts
 *   can carry a state and be tapped, and become buttons then.
 */
import {
  arrowKey,
  type Diagram,
  describeDiagram,
  flatLabel,
  type FlowDiagram,
  GAP_LABEL,
  gapOf,
  type SequenceDiagram,
  type SequenceStep,
} from "@betterbeaver/schema";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type SVGProps,
  useMemo,
} from "react";
import {
  along,
  BAND_FONT,
  type Box,
  type FlowLayout,
  FONT,
  layoutFlow,
  layoutSequence,
  LINE,
  nearestRoute,
  type Point,
  type Route,
  type SequenceLayout,
  wrapLabel,
} from "./diagramLayout";
import { t } from "../i18n";

/** An arrow in words: its accessible name, and its name in a reason. */
export const arrowName = (from: string, to: string) =>
  t("{from} to {to}", { from, to });

/** A diagram in words, for a screen reader. */
export const diagramInWords = (diagram: Diagram) =>
  describeDiagram(diagram, arrowName);

/** What grading, or a tap, says about a part. `missed` is a part that belongs
 * to the answer and was not given. */
export type PartState = "selected" | "correct" | "incorrect" | "missed";

/** Never enlarged; below three quarters the text gets too small to read, and
 * the figure around it scrolls instead (`.diagram`). */
function sizeOf([, , width]: readonly [number, number, number, number]) {
  return { width: "100%", maxWidth: width, minWidth: width * 0.75 };
}

/** A client position in the SVG's own units. */
export function toDiagram(
  svg: SVGSVGElement,
  { clientX, clientY }: { clientX: number; clientY: number },
  [x, y, width]: readonly [number, number, number, number],
): Point {
  const rect = svg.getBoundingClientRect();
  const scale = width / (rect.width || 1);
  return [x + (clientX - rect.left) * scale, y + (clientY - rect.top) * scale];
}

export function Lines({
  x,
  y,
  lines,
  className,
}: {
  x: number;
  y: number;
  lines: readonly string[];
  className?: string;
}) {
  return (
    <text
      className={className}
      textAnchor="middle"
      fontSize={FONT}
      dominantBaseline="central"
    >
      {lines.map((line, index) => (
        <tspan
          key={index}
          x={x}
          y={y + (index - (lines.length - 1) / 2) * LINE}
        >
          {line}
        </tspan>
      ))}
    </text>
  );
}

/** ✓ or ✕: a state is never told by colour alone. */
function Badge({ x, y, state }: { x: number; y: number; state?: PartState }) {
  if (state !== "correct" && state !== "incorrect") {
    return null;
  }
  return (
    <g className={`diagram-badge ${state}`} aria-hidden="true">
      <circle cx={x} cy={y} r={10} />
      <path
        d={
          state === "correct"
            ? `M${x - 4.5} ${y}l3.2 3.6 5.6-7`
            : `M${x - 3.6} ${y - 3.6}l7.2 7.2m0-7.2l-7.2 7.2`
        }
      />
    </g>
  );
}

const headPoints = (tip: Point, before: Point) => {
  const length = Math.hypot(tip[0] - before[0], tip[1] - before[1]) || 1;
  const ux = (tip[0] - before[0]) / length;
  const uy = (tip[1] - before[1]) / length;
  return {
    /** Where the line stops, so that it does not poke through the tip. */
    neck: [tip[0] - ux * 7, tip[1] - uy * 7] as const,
    head: [
      tip,
      [tip[0] - ux * 10 - uy * 5.5, tip[1] - uy * 10 + ux * 5.5],
      [tip[0] - ux * 10 + uy * 5.5, tip[1] - uy * 10 - ux * 5.5],
    ].join(" "),
  };
};

export function Arrow({ line, dashed }: { line: Route; dashed?: boolean }) {
  const { neck, head } = headPoints(line.to, line.via ?? line.from);
  return (
    <>
      <path
        className={`diagram-line${dashed === true ? " dashed" : ""}`}
        d={
          line.via === undefined
            ? `M${line.from.join(" ")}L${neck.join(" ")}`
            : `M${line.from.join(" ")}Q${line.via.join(" ")} ${neck.join(" ")}`
        }
      />
      <polygon className="diagram-head" points={head} />
    </>
  );
}

/** A store is a drum; everything else is a rounded box. */
function Outline({ box, store }: { box: Box; store: boolean }) {
  const { x, y, w, h } = box;
  const left = x - w / 2;
  const top = y - h / 2;
  if (!store) {
    return <rect x={left} y={top} width={w} height={h} rx={9} />;
  }
  const r = 6;
  return (
    <>
      <path
        d={`M${left} ${top + r}A${w / 2} ${r} 0 0 1 ${left + w} ${top + r}V${top + h - r}A${w / 2} ${r} 0 0 1 ${left} ${top + h - r}Z`}
      />
      <path
        className="diagram-lid"
        d={`M${left} ${top + r}A${w / 2} ${r} 0 0 0 ${left + w} ${top + r}`}
      />
    </>
  );
}

const button = (label: string, state: PartState | undefined) => ({
  role: "button",
  tabIndex: 0,
  "aria-label": label,
  "aria-pressed": state === "selected",
});

const onEnter = (act: () => void) => (event: KeyboardEvent) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    act();
  }
};

export function FlowPicture({
  diagram,
  layout,
  routes = layout.routes,
  states,
  fill,
  label,
  tapBox,
  onTap,
  onTapArrow,
  children,
  ...svg
}: {
  diagram: FlowDiagram;
  layout: FlowLayout;
  /** The arrows to draw, where they are not the diagram's own. */
  routes?: ReadonlyMap<string, Route>;
  /** By box id or arrow key. */
  states?: ReadonlyMap<string, PartState>;
  /** What stands in the gap instead of the `?`. */
  fill?: string | undefined;
  label: string;
  /** Which boxes can be tapped, if `onTap` is given. Default: all. */
  tapBox?: (id: string) => boolean;
  onTap?: (id: string) => void;
  onTapArrow?: (key: string) => void;
  children?: ReactNode;
} & Omit<SVGProps<SVGSVGElement>, "fill" | "onClick">) {
  const name = new Map(diagram.nodes.map((n) => [n.id, flatLabel(n.label)]));
  const edges = new Map(diagram.edges.map((edge) => [arrowKey(edge), edge]));
  const live = onTap !== undefined || onTapArrow !== undefined;

  /** One handler for the whole picture: near an arrow counts as on it. */
  function click(event: MouseEvent<SVGSVGElement>) {
    const part = (event.target as Element).closest<SVGElement>("[data-part]");
    const id = part?.dataset.part;
    const isArrow = id === undefined || id.includes("-->");
    if (!isArrow) {
      onTap?.(id);
      return;
    }
    // `detail` is 0 for a click no pointer made, which has no position.
    const key =
      event.detail === 0
        ? id
        : nearestRoute(
            routes,
            toDiagram(event.currentTarget, event, layout.view),
          );
    if (key !== undefined) {
      onTapArrow?.(key);
    }
  }

  return (
    <svg
      viewBox={layout.view.join(" ")}
      style={sizeOf(layout.view)}
      role={live ? "group" : "img"}
      aria-label={label}
      {...svg}
      {...(live ? { onClick: click } : {})}
    >
      {layout.bands.map((band, index) => (
        <g key={index} className="diagram-band">
          <rect
            x={band.x - band.w / 2}
            y={band.y - band.h / 2}
            width={band.w}
            height={band.h}
            rx={10}
          />
          <text
            x={band.title[0]}
            y={band.title[1]}
            fontSize={BAND_FONT}
            dominantBaseline="central"
          >
            {flatLabel(band.label)}
          </text>
        </g>
      ))}
      {[...routes].map(([key, line]) => {
        const state = states?.get(key);
        const [from = "", to = ""] = key.split("-->");
        return (
          <g
            key={key}
            data-part={key}
            className={`diagram-arrow${state !== undefined ? ` ${state}` : ""}`}
            {...(onTapArrow !== undefined
              ? {
                  ...button(
                    arrowName(name.get(from) ?? from, name.get(to) ?? to),
                    state,
                  ),
                  onKeyDown: onEnter(() => onTapArrow(key)),
                }
              : {})}
          >
            <Arrow line={line} dashed={edges.get(key)?.dashed} />
          </g>
        );
      })}
      {diagram.nodes.map((node) => {
        const box = layout.boxes.get(node.id)!;
        const state = states?.get(node.id);
        const isGap = node.label === GAP_LABEL;
        const text = isGap && fill !== undefined ? fill : node.label;
        const taps = onTap !== undefined && (tapBox?.(node.id) ?? true);
        return (
          <g
            key={node.id}
            {...(taps ? { "data-part": node.id } : {})}
            className={`diagram-box${isGap ? " gap" : ""}${node.given ? " given" : ""}${state !== undefined ? ` ${state}` : ""}`}
            {...(taps
              ? {
                  ...button(flatLabel(node.label), state),
                  onKeyDown: onEnter(() => onTap(node.id)),
                }
              : {})}
          >
            <Outline box={box} store={node.store} />
            <Lines
              x={box.x}
              y={box.y + (node.store ? 5 : 0)}
              lines={isGap ? wrapLabel(text, layout.wrap) : box.lines}
            />
          </g>
        );
      })}
      {/* Above the boxes: an arrow's words and every ✓ and ✕. */}
      {[...routes].map(([key, line]) => {
        const words = edges.get(key)?.label;
        const [x, y] = along(line, 0.5);
        return (
          <g key={key} aria-hidden="true" pointerEvents="none">
            {line.label !== undefined && words !== undefined ? (
              <Lines
                className="diagram-words"
                x={line.label[0]}
                y={line.label[1]}
                lines={wrapLabel(words, 14)}
              />
            ) : null}
            <Badge x={x} y={y} state={states?.get(key)} />
          </g>
        );
      })}
      {diagram.nodes.map(({ id }) => {
        const box = layout.boxes.get(id)!;
        return (
          <Badge
            key={id}
            x={box.x + box.w / 2 - 3}
            y={box.y - box.h / 2 + 2}
            state={states?.get(id)}
          />
        );
      })}
      {children}
    </svg>
  );
}

/** A sequence diagram with `rows[i]` in its i-th row, `null` for an empty
 * one: the finished picture passes every step, a board what is placed. */
export function SequencePicture({
  diagram,
  layout,
  rows,
  label,
  states,
  next,
  onTapRow,
}: {
  diagram: SequenceDiagram;
  layout: SequenceLayout;
  rows: readonly (SequenceStep | null)[];
  label: string;
  states?: readonly (PartState | undefined)[];
  /** The row the next message goes into. */
  next?: number;
  onTapRow?: (row: number) => void;
}) {
  const column = new Map(
    diagram.participants.map((p, index) => [p.id, layout.heads[index]!]),
  );
  const name = new Map(diagram.participants.map((p) => [p.id, p.label]));
  const [, , , height] = layout.view;
  return (
    <svg
      viewBox={layout.view.join(" ")}
      style={sizeOf(layout.view)}
      role={onTapRow !== undefined ? "group" : "img"}
      aria-label={label}
    >
      {layout.rows.map((row, index) => (
        <rect
          key={index}
          className={`diagram-row${index === next ? " next" : ""}${states?.[index] !== undefined ? ` ${states[index]}` : ""}`}
          x={0}
          y={row.y - row.h / 2}
          width={row.w}
          height={row.h}
          rx={8}
        />
      ))}
      {layout.heads.map((head, index) => (
        <g key={index} className="diagram-box">
          <path
            className="diagram-life"
            d={`M${head.x} ${head.h}V${height - 4}`}
          />
          <rect
            x={head.x - head.w / 2}
            y={0}
            width={head.w}
            height={head.h}
            rx={8}
          />
          <Lines x={head.x} y={head.y} lines={head.lines} />
        </g>
      ))}
      {layout.rows.map((row, index) => {
        const step = rows[index] ?? null;
        const state = states?.[index];
        const number = (
          <text
            className="diagram-number"
            x={7}
            y={row.y}
            fontSize={FONT}
            dominantBaseline="central"
          >
            {index + 1}
          </text>
        );
        if (step === null) {
          return <g key={index}>{number}</g>;
        }
        const from = column.get(step.from)!.x;
        const to = column.get(step.to)!.x;
        const side = Math.sign(to - from);
        const y = row.y + row.h / 2 - 9;
        return (
          <g
            key={index}
            className={`diagram-arrow${state !== undefined ? ` ${state}` : ""}`}
            {...(onTapRow !== undefined
              ? {
                  role: "button",
                  tabIndex: 0,
                  "aria-label": t("Take out step {n}: {message}", {
                    n: index + 1,
                    message: `${step.text}, ${arrowName(name.get(step.from) ?? step.from, name.get(step.to) ?? step.to)}`,
                  }),
                  onClick: () => onTapRow(index),
                  onKeyDown: onEnter(() => onTapRow(index)),
                }
              : {})}
          >
            <rect
              x={0}
              y={row.y - row.h / 2}
              width={row.w}
              height={row.h}
              fill="transparent"
            />
            {number}
            <Arrow
              line={{ from: [from + side, y], to: [to - side * 1.5, y] }}
              dashed={step.dashed}
            />
            <Lines
              className="diagram-words"
              x={(from + to) / 2}
              y={row.y - 7}
              lines={wrapLabel(step.text, 14)}
            />
            <Badge x={row.w - 9} y={row.y} state={state} />
          </g>
        );
      })}
    </svg>
  );
}

/** A finished flowchart. `gap` fills its `?` box, which is sized for the
 * longest thing that may stand there, so that choosing moves nothing. */
export function FlowView({
  diagram,
  compact = false,
  gap,
}: {
  diagram: FlowDiagram;
  compact?: boolean;
  gap?: { longest: string; fill?: string; state?: PartState };
}) {
  const longest = gap?.longest;
  const layout = useMemo(() => {
    const nodes = diagram.nodes.map((node) =>
      node.label === GAP_LABEL && longest !== undefined
        ? { ...node, label: longest }
        : node,
    );
    return layoutFlow({ ...diagram, nodes }, compact ? 11 : undefined);
  }, [diagram, compact, longest]);
  const id = gapOf(diagram);
  return (
    <div className="diagram">
      <FlowPicture
        diagram={diagram}
        layout={layout}
        label={diagramInWords(diagram)}
        fill={gap?.fill}
        {...(id !== undefined && gap?.state !== undefined
          ? { states: new Map([[id, gap.state]]) }
          : {})}
      />
    </div>
  );
}

function SequenceView({ diagram }: { diagram: SequenceDiagram }) {
  const layout = useMemo(() => layoutSequence(diagram), [diagram]);
  return (
    <div className="diagram">
      <SequencePicture
        diagram={diagram}
        layout={layout}
        rows={diagram.steps}
        label={diagramInWords(diagram)}
      />
    </div>
  );
}

/** A finished diagram, to look at. `compact` is for the small pictures of a
 * "pick the diagram" question. */
export function DiagramView({
  diagram,
  compact = false,
}: {
  diagram: Diagram;
  compact?: boolean;
}) {
  return diagram.kind === "flow" ? (
    <FlowView diagram={diagram} compact={compact} />
  ) : (
    <SequenceView diagram={diagram} />
  );
}
