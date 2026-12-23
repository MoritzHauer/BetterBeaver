import { describe, expect, it } from "vitest";
import {
  arrowKey,
  type FlowDiagram,
  parseDiagram,
  type SequenceDiagram,
} from "@betterbeaver/schema";
import {
  along,
  type Box,
  type FlowLayout,
  layoutBoard,
  layoutFlow,
  layoutSequence,
  nearestRoute,
  wrapLabel,
} from "./diagramLayout";

function parse(source: string) {
  const result = parseDiagram(source);
  if ("error" in result) {
    throw new Error(result.error);
  }
  return result.diagram;
}
const flow = (body: string, direction = "TD") =>
  parse(`flowchart ${direction}\n${body}`) as FlowDiagram;

const overlap = (a: Box, b: Box) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 &&
  Math.abs(a.y - b.y) < (a.h + b.h) / 2;

/** The two things a picture must never do. */
function expectReadable(layout: FlowLayout, diagram: FlowDiagram) {
  const boxes = [...layout.boxes.entries()];
  for (const [i, [id, box]] of boxes.entries()) {
    for (const [other, that] of boxes.slice(i + 1)) {
      expect(overlap(box, that), `${id} over ${other}`).toBe(false);
    }
  }
  for (const edge of diagram.edges) {
    const line = layout.routes.get(arrowKey(edge))!;
    for (const [id, box] of boxes) {
      if (id === edge.from || id === edge.to) {
        continue;
      }
      for (let t = 0; t <= 1; t += 0.05) {
        const [x, y] = along(line, t);
        expect(
          overlap({ x, y, w: 0, h: 0 }, box),
          `${arrowKey(edge)} behind ${id}`,
        ).toBe(false);
      }
    }
  }
}

const LAYERS = `
  subgraph pages [Pages]
    shop[Shop page]
    admin[Admin page]
  end
  subgraph services [Services]
    cart[Cart]
    price[Price service]
  end
  subgraph data [Data access]
    prices[Price table]
    orders[Order table]
  end
  shop --> cart
  admin --> price
  cart --> orders
  price --> prices
  admin --> orders`;

describe("layoutFlow", () => {
  it.each([
    ["layers with an arrow that skips one", LAYERS, "TD"],
    ["the same on its side", LAYERS, "LR"],
    ["a fan", "a --> b\n a --> c\n a --> d\n a --> e\n a --> f", "TD"],
    ["a shortcut past a chain", "a --> b --> c --> d\n a --> d", "TD"],
    ["a cycle", "a --> b --> c\n c --> a", "TD"],
    ["both ways", "a --> b\n b --> a", "TD"],
  ])("overlaps nothing: %s", (_, body, direction) => {
    const diagram = flow(body, direction);
    expectReadable(layoutFlow(diagram), diagram);
  });

  it("stacks the bands as written, and keeps the written order in a row", () => {
    const { bands, boxes } = layoutFlow(flow(LAYERS));
    expect(bands.map((band) => band.label)).toEqual([
      "Pages",
      "Services",
      "Data access",
    ]);
    expect(bands[0]!.y).toBeLessThan(bands[1]!.y);
    expect(boxes.get("prices")!.x).toBeLessThan(boxes.get("orders")!.x);
  });

  it("stays narrow enough for a 320 px phone however wide a row is written", () => {
    const wide = flow(
      ["one", "two", "three", "four", "five"]
        .map((id) => `${id}[A rather long label]\n root --> ${id}`)
        .join("\n"),
    );
    // 288 px of room, at no less than three quarters of full size.
    expect(layoutFlow(wide).view[2]).toBeLessThanOrEqual(288 / 0.75);
  });

  it("keeps a band's title clear of the arrow into it", () => {
    const { bands, routes } = layoutFlow(
      flow(
        "subgraph x [Pages]\n a\n end\n subgraph y [Data access]\n b\n end\n a --> b",
      ),
    );
    const [title] = bands[1]!.title;
    const [arrow] = along(routes.get("a-->b")!, 0.5);
    expect(title + "Data access".length * 6).toBeLessThan(arrow);
  });
});

describe("layoutBoard", () => {
  it("places the boxes without a look at the arrows", () => {
    const order = [2, 0, 1];
    const boxes = "a\n b\n c\n";
    const one = layoutBoard(flow(`${boxes} a --> b --> c`), order);
    const other = layoutBoard(flow(`${boxes} c --> a`), order);
    expect([...one.boxes]).toEqual([...other.boxes]);
    expect(one.routes.size).toBe(0);
  });
});

describe("layoutSequence", () => {
  it("has a row per step, and room between the lifelines for the longest text", () => {
    const diagram = parse(
      "sequenceDiagram\n A->>B: hi\n B->>C: a much longer message text\n C-->>A: ok",
    ) as SequenceDiagram;
    const { heads, rows } = layoutSequence(diagram);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((row) => row.h)).size).toBe(1);
    expect(heads[1]!.x - heads[0]!.x).toBeGreaterThan(80);
  });
});

describe("nearestRoute", () => {
  it("picks the closest arrow within reach, and none beyond it", () => {
    const routes = new Map([
      ["a-->b", { from: [0, 0], to: [0, 100] }],
      ["c-->d", { from: [30, 0], to: [30, 100] }],
    ] as const);
    expect(nearestRoute(routes, [10, 50])).toBe("a-->b");
    expect(nearestRoute(routes, [20, 50])).toBe("c-->d");
    expect(nearestRoute(routes, [200, 50])).toBeUndefined();
  });
});

describe("wrapLabel", () => {
  it("breaks at spaces and at the author's breaks, never inside a word", () => {
    expect(wrapLabel("Order repository", 10)).toEqual(["Order", "repository"]);
    expect(wrapLabel("a\nb", 10)).toEqual(["a", "b"]);
    expect(wrapLabel("Donaudampfschiff", 5)).toEqual(["Donaudampfschiff"]);
  });
});
