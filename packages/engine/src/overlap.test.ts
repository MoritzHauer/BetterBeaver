import { describe, expect, it } from "vitest";
import { findCopied } from "./overlap.js";

/** The same cases as `scripts/overlap-check.py --self-test`, minus those
 * about one book's glossary columns and about JSON files. */
const SOURCE =
  "Die Softwarearchitektur bestimmt maßgeblich die spätere Wartbarkeit1 und Erweiterbar-\nkeit eines komplexen Systems.";
const VERBATIM =
  "Die Softwarearchitektur bestimmt maßgeblich die spätere Wartbarkeit und Erweiterbarkeit eines komplexen Systems.";

const copied = (text: string, source = SOURCE) =>
  findCopied([text], source)[0] ?? null;

describe("findCopied", () => {
  it("finds a sentence in spite of its footnote and its line break", () => {
    expect(copied(VERBATIM)).toEqual({
      words: 12,
      passage: VERBATIM.slice(0, -1),
    });
  });

  it("lets a fresh sentence on the same subject pass", () => {
    expect(
      copied(
        "Wartbarkeit und Softwarearchitektur zählen zu den zentralen Qualitätsmerkmalen in jedem modernen Projekt.",
      ),
    ).toBeNull();
  });

  it("lets 7 words pass and stops at 8", () => {
    const words = VERBATIM.split(" ");
    expect(copied(words.slice(0, 7).join(" "))).toBeNull();
    expect(copied(words.slice(0, 8).join(" "))?.words).toBe(8);
  });

  it("isn't fooled by case, punctuation or bold", () => {
    expect(
      copied(
        "DIE Softwarearchitektur – bestimmt, massgeblich: **die** spätere (Wartbarkeit) und …",
      )?.words,
    ).toBe(8);
  });

  it("names the longest passage, as it stands in the text", () => {
    const source =
      "one two three four five six seven eight. Nothing here. a b c d e f g h i j";
    const text =
      "One two three four five six seven eight, then: A b c d, e f g h i j!";
    expect(copied(text, source)).toEqual({
      words: 10,
      passage: "A b c d, e f g h i j",
    });
  });

  it("answers for each text on its own", () => {
    const half = VERBATIM.split(" ");
    expect(
      findCopied(
        [half.slice(0, 5).join(" "), VERBATIM, half.slice(5).join(" "), ""],
        SOURCE,
      ).map((hit) => hit?.words ?? 0),
    ).toEqual([0, 12, 0, 0]);
  });
});
