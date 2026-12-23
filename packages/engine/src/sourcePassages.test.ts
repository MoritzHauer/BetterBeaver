import { describe, expect, it } from "vitest";
import { sourcePassages } from "./sourcePassages.js";

const split = (text: string) =>
  sourcePassages({ id: "b/1", title: "Field notes", text });

describe("sourcePassages", () => {
  it("splits at headings and keeps paragraphs whole", () => {
    const passages = split(
      "---\nauthor: me\n---\nBefore.\n\n# Inside the lodge\nIt is dark\nand dry.\n\n- One [3]\n- Two\n\n## Air ##\n\nSee [the site](https://example.org) ![a pond](x.png).",
    );
    expect(
      passages.map(({ id, section, text }) => [id, section, text]),
    ).toEqual([
      ["b/1#0", "", "Before."],
      ["b/1#1", "Inside the lodge", "It is dark and dry.\n- One\n- Two"],
      ["b/1#2", "Air", "See the site a pond."],
    ]);
    expect(passages.map(({ title }) => title)).toEqual([
      "Field notes",
      "Field notes: Inside the lodge",
      "Field notes: Air",
    ]);
  });

  it("puts a word back together that was divided at a line's end", () => {
    expect(split("Die Erweiter-\nbarkeit, Nord-\nSüd")[0]?.text).toBe(
      "Die Erweiterbarkeit, Nord- Süd",
    );
  });

  it.each([
    ["sentences", "A beaver builds a dam out of logs and mud. "],
    ["words without an end", "beaver dam lodge "],
    ["signs without spaces", "河狸用木头和泥巴筑坝"],
  ])("cuts long %s without losing any", (_name, piece) => {
    const text = piece.repeat(200);
    const passages = split(text);
    expect(passages.length).toBeGreaterThan(1);
    for (const passage of passages) {
      expect(passage.text.length).toBeLessThanOrEqual(1300);
    }
    const letters = (all: string) => all.replace(/\s/g, "");
    expect(letters(passages.map((p) => p.text).join(""))).toBe(letters(text));
  });

  it("is quick with the largest file the app takes", () => {
    const start = performance.now();
    expect(
      split("A beaver builds a dam. ".repeat(90_000)).length,
    ).toBeGreaterThan(2000);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("has nothing to say about an empty file", () => {
    expect(split("\n\n---\n\n# Only a heading\n")).toEqual([]);
  });
});
