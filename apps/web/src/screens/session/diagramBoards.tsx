/**
 * The four inputs answered on a diagram (plan 0029 §7). Like the two in
 * `questionInputs.tsx` they are presentational: the answer lives with the
 * caller, in authored indices, and `reveal` shows the truth against it.
 * Only what is not an answer yet (a part picked up, an arrow half drawn)
 * lives here.
 */
import {
  type AssignQuestion,
  type ChoiceQuestion,
  type ConnectQuestion,
  isStepAt,
  type OrderQuestion,
} from "@betterbeaver/engine";
import { arrowKey, flatLabel, type FlowDiagram } from "@betterbeaver/schema";
import {
  type PointerEvent,
  type ReactNode,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Arrow,
  arrowName,
  diagramInWords,
  FlowPicture,
  FlowView,
  type PartState,
  SequencePicture,
  toDiagram,
} from "../../components/DiagramView";
import {
  type Box,
  layoutBoard,
  layoutFlow,
  layoutSequence,
  type Point,
  rim,
  route,
} from "../../components/diagramLayout";
import { QuestionStem, toggled, useDisplayOrder } from "./questionInputs";
import { t } from "../../i18n";

/** The reasons of the parts an answer turned on: each one named, since they
 * stand below the picture rather than at their part. */
function Reasons({
  parts,
}: {
  parts: { name: string; why: string | undefined }[];
}) {
  const given = parts.filter((part) => part.why !== undefined);
  return given.length === 0 ? null : (
    <ul className="diagram-reasons">
      {given.map(({ name, why }) => (
        <li key={name}>
          <strong>{name}:</strong> {why}
        </li>
      ))}
    </ul>
  );
}

/** Tap the right boxes, or the right arrows, of a diagram. */
export function MarkBoard({
  question,
  parts: { diagram, ids },
  selected,
  onChange,
  reveal,
}: {
  question: ChoiceQuestion;
  parts: NonNullable<ChoiceQuestion["parts"]>;
  selected: readonly number[];
  onChange: (next: number[]) => void;
  reveal: boolean;
}) {
  const layout = useMemo(() => layoutFlow(diagram), [diagram]);
  const states = new Map<string, PartState>();
  for (const [index, id] of ids.entries()) {
    const chosen = selected.includes(index);
    const right = question.correctIndices.includes(index);
    if (chosen || (reveal && right)) {
      states.set(
        id,
        !reveal
          ? "selected"
          : chosen
            ? right
              ? "correct"
              : "incorrect"
            : "missed",
      );
    }
  }
  const tap = (id: string) =>
    onChange(toggled(selected, ids.indexOf(id), question.selectCount));
  const arrows = ids[0]?.includes("-->") === true;
  const count = question.selectCount;
  const instruction =
    count === 1
      ? arrows
        ? t("Tap one arrow.")
        : t("Tap one box.")
      : arrows
        ? t("Tap {count} arrows. ({n}/{count})", { count, n: selected.length })
        : t("Tap {count} boxes. ({n}/{count})", { count, n: selected.length });
  const labels = new Map(diagram.nodes.map((n) => [n.id, flatLabel(n.label)]));
  const partName = (id: string) => {
    const [from = "", to] = id
      .split("-->")
      .map((end) => labels.get(end) ?? end);
    return to === undefined ? from : arrowName(from, to);
  };
  return (
    <>
      <QuestionStem stem={question.stem} />
      <p className="status">{instruction}</p>
      <div className="diagram">
        <FlowPicture
          diagram={diagram}
          layout={layout}
          states={states}
          label={diagramInWords(diagram)}
          tapBox={(id) => ids.includes(id)}
          {...(reveal ? {} : arrows ? { onTapArrow: tap } : { onTap: tap })}
        />
      </div>
      {reveal ? (
        <Reasons
          parts={ids.flatMap((id, index) =>
            states.has(id)
              ? [{ name: partName(id), why: question.whys[index] }]
              : [],
          )}
        />
      ) : null}
    </>
  );
}

/**
 * Sort parts into zones. One part is always picked up already, so sorting is
 * one tap per part; tapping a placed part picks that one up instead, and
 * tapping it again puts it back.
 */
export function SortBoard({
  question,
  solution,
  chosen,
  onChange,
  reveal,
  shuffleSalt,
}: {
  question: AssignQuestion;
  solution: FlowDiagram;
  chosen: readonly (number | null)[];
  onChange: (next: (number | null)[]) => void;
  reveal: boolean;
  shuffleSalt: string;
}) {
  const order = useDisplayOrder(
    question.stem,
    question.rows.length,
    shuffleSalt,
  );
  const [picked, setPicked] = useState<number | null>(null);
  const waiting = order.filter((row) => (chosen[row] ?? null) === null);
  const current = reveal ? null : (picked ?? waiting[0] ?? null);

  function put(row: number, zone: number | null) {
    onChange(
      question.rows.map((_, index) =>
        index === row ? zone : (chosen[index] ?? null),
      ),
    );
    setPicked(null);
  }

  const part = (row: number) => {
    const zone = chosen[row] ?? null;
    const label = question.correctLabelIndex[row]!;
    const right = zone === label;
    const state = reveal
      ? right
        ? " correct"
        : " incorrect"
      : row === current
        ? " selected"
        : "";
    return (
      <button
        key={row}
        type="button"
        className={`diagram-part${state}`}
        aria-pressed={row === current}
        disabled={reveal}
        onClick={(event) => {
          // Not also a tap on the zone it lies in.
          event.stopPropagation();
          if (row === current && zone !== null) {
            put(row, null);
          } else {
            setPicked(row);
          }
        }}
      >
        {question.rows[row]}
        {reveal ? (right ? " ✓" : ` ✕ → ${question.labels[label]}`) : ""}
      </button>
    );
  };

  return (
    <>
      <QuestionStem stem={question.stem} />
      <p className="status">
        {current === null
          ? reveal
            ? ""
            : t("All sorted. Tap a part to move it.")
          : t("Tap where “{part}” belongs.", { part: question.rows[current]! })}
      </p>
      {waiting.length > 0 ? (
        <div className={`diagram-tray${reveal ? " done" : ""}`}>
          {waiting.map(part)}
        </div>
      ) : null}
      {question.labels.map((label, zone) => (
        <div
          key={zone}
          className={`diagram-zone${current !== null ? " open" : ""}`}
          onClick={() => {
            if (current !== null) {
              put(current, zone);
            }
          }}
        >
          {/* The whole zone takes the tap; this is its keyboard handle. */}
          <button type="button" className="plain" disabled={current === null}>
            {label}
          </button>
          <div>
            {order.filter((row) => (chosen[row] ?? null) === zone).map(part)}
          </div>
        </div>
      ))}
      {reveal ? (
        <>
          <Reasons
            parts={question.rows.flatMap((row, index) =>
              chosen[index] === question.correctLabelIndex[index]
                ? []
                : [{ name: row, why: question.whys[index] }],
            )}
          />
          {/* Arrows never were part of the question; now they teach. */}
          {solution.edges.length > 0 ? <FlowView diagram={solution} /> : null}
        </>
      ) : null}
    </>
  );
}

/** Rebuild a sequence diagram. A tap below fills the first free row; a tap on
 * a row takes its message out and leaves the hole, so the rest stays put. */
export function OrderBoard({
  question,
  placed,
  onChange,
  reveal,
  shuffleSalt,
}: {
  question: OrderQuestion;
  placed: readonly (number | null)[];
  onChange: (next: (number | null)[]) => void;
  reveal: boolean;
  shuffleSalt: string;
}) {
  const { diagram } = question;
  const { steps, participants } = diagram;
  const layout = useMemo(() => layoutSequence(diagram), [diagram]);
  const order = useDisplayOrder(question.stem, steps.length, shuffleSalt);
  const rows = steps.map((_, index) => placed[index] ?? null);
  const next = rows.indexOf(null);
  const name = new Map(participants.map((p) => [p.id, flatLabel(p.label)]));
  const states = rows.map((step, position): PartState | undefined =>
    !reveal || step === null
      ? undefined
      : isStepAt(question, position, step)
        ? "correct"
        : "incorrect",
  );
  const allRight = states.every((state) => state === "correct");
  const set = (position: number, step: number | null) =>
    onChange(rows.map((old, index) => (index === position ? step : old)));

  return (
    <>
      <QuestionStem stem={question.stem} />
      <p className="status">
        {reveal
          ? ""
          : next === -1
            ? t("All placed. Tap a step to take it out.")
            : t("Tap the message that comes next.")}
      </p>
      <div className="diagram">
        <SequencePicture
          diagram={diagram}
          layout={layout}
          rows={rows.map((step) => (step === null ? null : steps[step]!))}
          states={states}
          label={t("Your order. {steps}", {
            steps: rows
              .map(
                (step, i) =>
                  `${i + 1}: ${step === null ? t("empty") : steps[step]!.text}`,
              )
              .join("; "),
          })}
          {...(reveal
            ? {}
            : { next, onTapRow: (row: number) => set(row, null) })}
        />
      </div>
      {reveal ? (
        allRight ? null : (
          <>
            <p className="status">{t("The right order:")}</p>
            <div className="diagram">
              <SequencePicture
                diagram={diagram}
                layout={layout}
                rows={steps}
                label={diagramInWords(diagram)}
              />
            </div>
          </>
        )
      ) : (
        <div className="diagram-messages">
          {order.map((index) => {
            const step = steps[index]!;
            return (
              <button
                key={index}
                type="button"
                className="diagram-part"
                disabled={rows.includes(index)}
                onClick={() => set(next, index)}
              >
                {step.text}
                <small>
                  {name.get(step.from)} → {name.get(step.to)}
                </small>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

/** How far a finger may move and still have tapped. */
const DRAG_START = 10;

/** `arrows` with `from-->to` in it: a new arrow, or its twin turned around. */
export function withArrow(
  arrows: readonly string[],
  from: string,
  to: string,
  limit: number,
): string[] {
  const key = arrowKey({ from, to });
  const twin = arrowKey({ from: to, to: from });
  if (from === to || arrows.includes(key)) {
    return [...arrows];
  }
  if (arrows.includes(twin)) {
    return arrows.map((arrow) => (arrow === twin ? key : arrow));
  }
  return arrows.length >= limit ? [...arrows] : [...arrows, key];
}

/**
 * Draw the arrows: drag from box to box, or tap one and then the other. A tap
 * on an arrow removes it.
 */
export function ConnectBoard({
  question,
  arrows,
  onChange,
  reveal,
  shuffleSalt,
}: {
  question: ConnectQuestion;
  arrows: readonly string[];
  onChange: (next: string[]) => void;
  reveal: boolean;
  shuffleSalt: string;
}) {
  const { diagram } = question;
  const solution = diagram.edges.map(arrowKey);
  const order = useDisplayOrder(
    question.stem,
    diagram.nodes.length,
    shuffleSalt,
  );
  const layout = useMemo(() => layoutBoard(diagram, order), [diagram, order]);
  const boxes = [...layout.boxes.entries()];
  const [from, setFrom] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: string; to: Point } | null>(null);
  const press = useRef<{ x: number; y: number; box?: string } | null>(null);
  const dragged = useRef(false);

  const missed = reveal ? solution.filter((key) => !arrows.includes(key)) : [];
  const states = new Map<string, PartState>([
    ...arrows.map((key): [string, PartState] => [
      key,
      !reveal ? "selected" : solution.includes(key) ? "correct" : "incorrect",
    ]),
    ...missed.map((key): [string, PartState] => [key, "missed"]),
  ]);
  if (!reveal) {
    // An arrow just drawn needs no highlight; the box it starts from does.
    states.clear();
    for (const id of [from, drag?.from]) {
      if (id != null) {
        states.set(id, "selected");
      }
    }
  }
  const routes = new Map(
    [...arrows, ...missed].map((key) => {
      const [a = "", b = ""] = key.split("-->");
      return [
        key,
        route(
          layout.boxes.get(a)!,
          layout.boxes.get(b)!,
          boxes.flatMap(([id, box]) => (id === a || id === b ? [] : [box])),
          {
            width: layout.view[2],
            // The missed arrow beside the wrong one that runs the other way.
            apart: states.has(arrowKey({ from: b, to: a })),
          },
        ),
      ];
    }),
  );
  const nameOf = (id: string) =>
    flatLabel(diagram.nodes.find((node) => node.id === id)?.label ?? id);

  const boxAt = ([x, y]: Point): [string, Box] | undefined =>
    boxes.find(
      ([, box]) =>
        Math.abs(x - box.x) < box.w / 2 + 12 &&
        Math.abs(y - box.y) < box.h / 2 + 12,
    );
  const connect = (a: string, b: string) => {
    onChange(withArrow(arrows, a, b, solution.length));
    setFrom(null);
  };

  const pointer = {
    onPointerDown(event: PointerEvent<SVGSVGElement>) {
      dragged.current = false;
      if (!event.isPrimary) {
        return;
      }
      const box = boxAt(toDiagram(event.currentTarget, event, layout.view));
      press.current = {
        x: event.clientX,
        y: event.clientY,
        ...(box !== undefined ? { box: box[0] } : {}),
      };
    },
    onPointerMove(event: PointerEvent<SVGSVGElement>) {
      const start = press.current;
      if (start === null || !event.isPrimary) {
        return;
      }
      if (
        !dragged.current &&
        Math.hypot(event.clientX - start.x, event.clientY - start.y) <
          DRAG_START
      ) {
        return;
      }
      dragged.current = true;
      if (start.box !== undefined) {
        event.currentTarget.setPointerCapture(event.pointerId);
        setFrom(null);
        setDrag({
          from: start.box,
          to: toDiagram(event.currentTarget, event, layout.view),
        });
      }
    },
    onPointerUp() {
      const target = drag === null ? undefined : boxAt(drag.to);
      if (drag !== null && target !== undefined) {
        connect(drag.from, target[0]);
      }
      press.current = null;
      setDrag(null);
    },
    onPointerCancel() {
      press.current = null;
      setDrag(null);
    },
    /** A drag ends in a click too, which must not count as a tap. */
    onClickCapture(event: { detail: number; stopPropagation(): void }) {
      if (dragged.current && event.detail !== 0) {
        event.stopPropagation();
      }
    },
  };

  let rubber: ReactNode = null;
  if (drag !== null) {
    const start = layout.boxes.get(drag.from)!;
    const over = boxAt(drag.to);
    const to =
      over !== undefined && over[0] !== drag.from
        ? rim(over[1], [start.x, start.y], 3)
        : drag.to;
    rubber = (
      <g className="diagram-arrow selected" pointerEvents="none">
        <Arrow line={{ from: rim(start, to, 1), to }} />
      </g>
    );
  }

  const full = arrows.length >= solution.length;
  return (
    <>
      <QuestionStem stem={question.stem} />
      <p className="status">
        {solution.length === 1
          ? t("Draw 1 arrow. ({n}/1)", { n: arrows.length })
          : t("Draw {count} arrows. ({n}/{count})", {
              count: solution.length,
              n: arrows.length,
            })}{" "}
        {reveal
          ? ""
          : from !== null
            ? t("Now tap the box “{box}” points to.", { box: nameOf(from) })
            : full
              ? t("Tap an arrow to remove it.")
              : t("Drag from box to box, or tap one and then the other.")}
      </p>
      <div className="diagram">
        <FlowPicture
          diagram={diagram}
          layout={layout}
          routes={routes}
          states={states}
          label={reveal ? diagramInWords(diagram) : t("Drawing board")}
          {...(reveal
            ? {}
            : {
                className: "diagram-board",
                ...pointer,
                onTap: (id: string) =>
                  from === null ? setFrom(id) : connect(from, id),
                onTapArrow: (key: string) => {
                  onChange(arrows.filter((arrow) => arrow !== key));
                  setFrom(null);
                },
              })}
        >
          {rubber}
        </FlowPicture>
      </div>
      {reveal ? (
        <>
          {missed.length > 0 ? (
            <p className="status">
              {t("Dashed: the arrows that were missing.")}
            </p>
          ) : null}
          <Reasons
            parts={[...routes.keys()]
              .filter((key) => states.get(key) !== "correct")
              .map((key) => ({
                name: key.split("-->").map(nameOf).join(" → "),
                why: diagram.about.get(key),
              }))}
          />
        </>
      ) : (
        <button
          type="button"
          className="plain"
          disabled={arrows.length === 0}
          onClick={() => {
            onChange([]);
            setFrom(null);
          }}
        >
          {t("Clear all")}
        </button>
      )}
    </>
  );
}
