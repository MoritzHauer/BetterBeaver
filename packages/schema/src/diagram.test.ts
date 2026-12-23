import { describe, expect, it } from "vitest";
import {
  describeDiagram,
  type FlowDiagram,
  noteDiagramSources,
  parseDiagram,
  type SequenceDiagram,
} from "./diagram.js";

function flow(...lines: string[]): FlowDiagram {
  const parsed = parseDiagram(["flowchart TD", ...lines].join("\n"));
  if ("error" in parsed || parsed.diagram.kind !== "flow") {
    throw new Error("error" in parsed ? parsed.error : "not a flowchart");
  }
  return parsed.diagram;
}

function errorOf(source: string): string {
  const parsed = parseDiagram(source);
  return "error" in parsed ? parsed.error : "parsed";
}

describe("parseDiagram: flowchart", () => {
  it("reads boxes, stores, arrows, labels and chains", () => {
    const diagram = flow(
      "  shop[Shop page] -->|asks| cart[Cart<br>service] -.-> db[(Prices)]",
      "",
      '  cart --> x["Label (with) | signs"]',
    );
    expect(diagram.nodes).toEqual([
      { id: "shop", label: "Shop page", store: false, given: false },
      { id: "cart", label: "Cart\nservice", store: false, given: false },
      { id: "db", label: "Prices", store: true, given: false },
      { id: "x", label: "Label (with) | signs", store: false, given: false },
    ]);
    expect(diagram.edges).toEqual([
      { from: "shop", to: "cart", label: "asks", dashed: false },
      { from: "cart", to: "db", dashed: true },
      { from: "cart", to: "x", dashed: false },
    ]);
  });

  it("puts a box in the group it is first written in", () => {
    const diagram = flow(
      "user[Customer]",
      "subgraph sys [Shop system]",
      "  web[Web] --> user",
      "end",
      "web --> mail",
    );
    expect(diagram.groups).toEqual([{ id: "sys", label: "Shop system" }]);
    expect(diagram.nodes.map((node) => [node.id, node.group])).toEqual([
      ["user", undefined],
      ["web", "sys"],
      ["mail", undefined],
    ]);
  });

  it("lets a later line name a box it met without a label", () => {
    const diagram = flow("a --> b", "b[(Store)]:::given");
    expect(diagram.nodes[1]).toEqual({
      id: "b",
      label: "Store",
      store: true,
      given: true,
    });
  });

  it("reads what a comment says about a part, and only that", () => {
    const diagram = flow(
      "a[A] --> b[B]",
      "%% a: Says: hello.",
      "%% b --> a: Points the wrong way.",
      "%% just a comment",
    );
    expect([...diagram.about]).toEqual([
      ["a", "Says: hello."],
      ["b-->a", "Points the wrong way."],
    ]);
  });

  it.each([
    ["pie\n a", 'line 1: a diagram starts with "flowchart TD"'],
    ["", "line 1: a diagram starts with"],
    ["flowchart TD", "no boxes"],
    ["flowchart TD\n a --- b", 'line 2: cannot read "--- b"'],
    ["flowchart TD\n a --> b & c", 'line 2: cannot read "& c"'],
    ["flowchart TD\n\n style a fill:#f00", 'line 3: cannot read "a fill'],
    ["flowchart TD\n a{Choice}", 'line 2: cannot read "{Choice}"'],
    ["flowchart TD\n a[ ] --> b", 'box "a" has a blank label'],
    ["flowchart TD\n a --> b\n a -.-> b", 'line 3: two arrows run from "a"'],
    ["flowchart TD\n a --> a", "to itself"],
    ["flowchart TD\n a:::hot", 'unknown class ":::hot"'],
    ["flowchart TD\n subgraph g [G]\n a", 'group "g" has no "end"'],
    ["flowchart TD\n a\n end", '"end" without a "subgraph"'],
    ["flowchart TD\n subgraph g [G]\n end\n a", 'group "g" has no boxes'],
    [
      "flowchart TD\n subgraph g [G]\n a\n end\n a --> g",
      '"g" names both a group and a box',
    ],
    [
      "flowchart TD\n subgraph g [G]\n subgraph h [H]\n a\n end\n end",
      "a group inside a group",
    ],
    ["flowchart TD\n a\n %% nope: text", '"nope", which is no box'],
    ["flowchart TD\n a\n %% a:", '"%% a:" says nothing'],
  ])("rejects %j", (source, message) => {
    expect(errorOf(source)).toContain(message);
  });
});

describe("parseDiagram: sequenceDiagram", () => {
  const source = [
    "sequenceDiagram",
    "  participant s as Shop page",
    "  participant o as Orders",
    "  s->>o: order: two books",
    "  o->>w: ship",
    "  o-->>s: confirmed",
  ].join("\n");

  it("reads participants in order, and one met only in a message", () => {
    const parsed = parseDiagram(source);
    const diagram = (parsed as { diagram: SequenceDiagram }).diagram;
    expect(diagram.participants).toEqual([
      { id: "s", label: "Shop page" },
      { id: "o", label: "Orders" },
      { id: "w", label: "w" },
    ]);
    expect(diagram.steps).toEqual([
      { from: "s", to: "o", text: "order: two books", dashed: false },
      { from: "o", to: "w", text: "ship", dashed: false },
      { from: "o", to: "s", text: "confirmed", dashed: true },
    ]);
  });

  it.each([
    ["sequenceDiagram", "no messages"],
    ["sequenceDiagram\n a->>b", 'line 2: cannot read "a->>b"'],
    ["sequenceDiagram\n a->>a: think", "to itself"],
    ["sequenceDiagram\n loop every day", 'cannot read "loop every day"'],
  ])("rejects %j", (bad, message) => {
    expect(errorOf(bad)).toContain(message);
  });
});

describe("describeDiagram", () => {
  it("says the picture in words", () => {
    expect(
      describeDiagram(
        flow(
          "subgraph g [Shop]",
          "a[Web<br>app]",
          "end",
          "a -->|JSON| b[API]",
          "c[Alone]",
        ),
      ),
    ).toBe("Shop: Web app; Web app to API (JSON); Alone");
  });
});

describe("noteDiagramSources", () => {
  it("finds every closed fence and no open one", () => {
    expect(
      noteDiagramSources(
        [
          "# Layers",
          "```mermaid",
          "flowchart TD",
          "  a",
          "```",
          "Text.",
          "```mermaid",
          "never closed",
        ].join("\n"),
      ),
    ).toEqual(["flowchart TD\n  a"]);
  });
});
