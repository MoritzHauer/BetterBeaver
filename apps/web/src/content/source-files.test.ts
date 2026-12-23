import { describe, expect, it } from "vitest";
import { decodeText, readExportedSources } from "./source-files";

/** The store itself is covered in `SourceFiles.e2e.test.ts`. */

describe("readExportedSources", () => {
  it("takes nothing in an exported Book for granted", () => {
    const [unknown, known] = readExportedSources(
      [
        { title: "A", text: "x", licence: "mine", allows: ["online", "sell"] },
        {
          id: "b/1",
          bookId: "other",
          title: "B",
          text: "y",
          licence: "own",
          allows: ["export"],
          credit: 3,
          addedAt: 5,
        },
        { title: "No text" },
        null,
        "text",
      ],
      "b",
    );
    expect(unknown).toMatchObject({
      bookId: "b",
      licence: "protected",
      allows: ["online"],
    });
    expect(unknown?.id).toMatch(/^b\/.+/);
    expect(known).toEqual({
      id: "b/1",
      bookId: "b",
      title: "B",
      text: "y",
      licence: "own",
      allows: ["export"],
      credit: "",
      addedAt: 5,
    });
    expect(readExportedSources(undefined, "b")).toEqual([]);
  });

  it("gives a file from another Book an id of this one", () => {
    const [file] = readExportedSources(
      [{ id: "bb/1", title: "A", text: "x" }],
      "b",
    );
    expect(file?.id).toMatch(/^b\//);
  });
});

describe("decodeText", () => {
  const bytes = (...values: number[]) => new Uint8Array(values);
  it.each([
    ["UTF-8", new TextEncoder().encode("Größe"), "Größe"],
    ["the older Windows way", bytes(0x47, 0x72, 0xf6, 0xdf, 0x65), "Größe"],
    ["UTF-16", bytes(0xff, 0xfe, 0xf6, 0x00), "ö"],
    ["a picture", bytes(0x89, 0x50, 0x00, 0x1a), null],
  ])("reads %s", (_name, input, text) => {
    expect(decodeText(input)).toBe(text);
  });
});
