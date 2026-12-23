import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useSwipe } from "./swipe";

/**
 * Which touches turn a page (owner report, 2026-12-23: "triggers way too
 * fast"). Before `useSwipe`, 40px of X travel was the whole test, so each of
 * the "ignores" cases below flipped the Unit trail.
 */

type Point = [x: number, y: number];

const onLeft = vi.fn();
const onRight = vi.fn();
const onDrag = vi.fn();

function Screen() {
  return (
    <main {...useSwipe({ onSwipeLeft: onLeft, onSwipeRight: onRight, onDrag })}>
      <p>prose</p>
      <div className="wide" style={{ overflowX: "auto" }}>
        <span>cell</span>
      </div>
      <input />
      <dialog>
        <p>sheet</p>
      </dialog>
    </main>
  );
}

function drag(selector: string, ...points: Point[]) {
  const target = document.querySelector(selector)!;
  const touches = ([clientX, clientY]: Point) => [{ clientX, clientY }];
  fireEvent.touchStart(target, { touches: touches(points[0]!) });
  for (const point of points.slice(1)) {
    fireEvent.touchMove(target, { touches: touches(point) });
  }
  fireEvent.touchEnd(target, { changedTouches: touches(points.at(-1)!) });
}

// No `globals: true` in this project, so RTL's auto-cleanup never runs.
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useSwipe", () => {
  it("turns the page on a deliberate sideways swipe, either way", () => {
    render(<Screen />);
    drag("p", [300, 400], [250, 405], [180, 415]);
    expect(onLeft).toHaveBeenCalledTimes(1);
    expect(onRight).not.toHaveBeenCalled();

    drag("p", [60, 400], [110, 395], [180, 390]);
    expect(onRight).toHaveBeenCalledTimes(1);
    expect(onLeft).toHaveBeenCalledTimes(1);
  });

  it("reports the finger's travel, and lets go of a drag that turns nothing", () => {
    render(<Screen />);
    drag("p", [300, 400], [280, 400], [260, 402]);
    expect(onDrag.mock.calls).toEqual([[-40], [null]]);

    onDrag.mockClear();
    drag("p", [300, 400], [280, 400], [180, 402]);
    expect(onDrag.mock.calls).toEqual([[-120]]);

    onDrag.mockClear();
    drag("p", [300, 400], [295, 300], [200, 100]);
    expect(onDrag).not.toHaveBeenCalled();
  });

  it.each<[string, string, Point[]]>([
    [
      "a short nudge",
      "p",
      [
        [200, 400],
        [170, 400],
        [140, 400],
      ],
    ],
    [
      "a scroll that drifts sideways",
      "p",
      [
        [230, 550],
        [220, 480],
        [130, 250],
      ],
    ],
    // Set off vertically, ended up mostly sideways: still a scroll.
    [
      "a scroll that curves",
      "p",
      [
        [300, 400],
        [298, 430],
        [100, 440],
      ],
    ],
    [
      "a diagonal",
      "p",
      [
        [300, 400],
        [260, 370],
        [180, 310],
      ],
    ],
    [
      "a drag inside an open sheet",
      "dialog p",
      [
        [300, 400],
        [250, 400],
        [100, 400],
      ],
    ],
    [
      "a drag in a text field",
      "input",
      [
        [300, 400],
        [250, 400],
        [100, 400],
      ],
    ],
  ])("ignores %s", (_name, selector, points) => {
    render(<Screen />);
    drag(selector, ...points);
    expect(onLeft).not.toHaveBeenCalled();
    expect(onRight).not.toHaveBeenCalled();
  });

  it("leaves a sideways-scrolling box to scroll, and only then", () => {
    render(<Screen />);
    const box = document.querySelector(".wide")!;
    const sideways: Point[] = [
      [300, 400],
      [250, 400],
      [100, 400],
    ];

    // jsdom has no layout: scrollWidth and clientWidth are both 0, a box
    // whose content fits.
    drag(".wide span", ...sideways);
    expect(onLeft).toHaveBeenCalledTimes(1);

    Object.defineProperty(box, "scrollWidth", { value: 500 });
    drag(".wide span", ...sideways);
    expect(onLeft).toHaveBeenCalledTimes(1);
  });

  it("ignores a pinch, and a touch the browser took over", () => {
    render(<Screen />);
    const p = document.querySelector("p")!;
    const end = { changedTouches: [{ clientX: 100, clientY: 400 }] };
    const finger = { clientX: 300, clientY: 400 };

    fireEvent.touchStart(p, { touches: [finger, finger] });
    fireEvent.touchEnd(p, end);
    fireEvent.touchStart(p, { touches: [finger] });
    fireEvent.touchCancel(p);
    fireEvent.touchEnd(p, end);
    expect(onLeft).not.toHaveBeenCalled();
  });
});
