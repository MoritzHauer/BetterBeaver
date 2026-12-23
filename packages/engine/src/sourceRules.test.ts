import { describe, expect, it } from "vitest";
import type { SourceFile, SourceLicence, SourceUse } from "./sourceRules.js";
import {
  SOURCE_LICENCES,
  SOURCE_USES,
  mayCopy,
  mayUseSource,
  receivedSource,
} from "./sourceRules.js";

/** The table in plan 0030's spec for step 4, cell by cell: without a word
 * from the user, and after they ticked everything the app lets them tick. */
const no = [false, false] as const;
const yes = [true, true] as const;
const asks = [false, true] as const;
const TABLE: Record<
  SourceLicence,
  Record<SourceUse, readonly [boolean, boolean]>
> = {
  protected: { online: no, publicBook: no, export: no },
  own: { online: yes, publicBook: yes, export: asks },
  free: { online: yes, publicBook: yes, export: asks },
  cc: { online: yes, publicBook: no, export: no },
  permission: { online: asks, publicBook: asks, export: asks },
};

describe("mayUseSource", () => {
  it.each(
    SOURCE_LICENCES.flatMap((licence) =>
      SOURCE_USES.map((use) => ({ licence, use })),
    ),
  )("$licence: $use", ({ licence, use }) => {
    expect([
      mayUseSource({ licence, allows: [] }, use),
      mayUseSource({ licence, allows: SOURCE_USES }, use),
    ]).toEqual(TABLE[licence][use]);
  });

  it("asks for each use on its own", () => {
    const file = { licence: "permission", allows: ["online"] } as const;
    expect(SOURCE_USES.filter((use) => mayUseSource(file, use))).toEqual([
      "online",
    ]);
  });

  it("treats a licence it doesn't know as protected", () => {
    const licence = "from-a-newer-version" as SourceLicence;
    expect(
      SOURCE_USES.some((use) =>
        mayUseSource({ licence, allows: SOURCE_USES }, use),
      ),
    ).toBe(false);
    expect(mayCopy({ licence })).toBe(false);
  });
});

it("doesn't believe what a licence said about somebody else", () => {
  const received = (licence: SourceLicence) => {
    const file: SourceFile = {
      id: "b/1",
      bookId: "b",
      title: "Notes",
      licence,
      allows: SOURCE_USES,
      credit: "",
      text: "Text",
      addedAt: 0,
    };
    const { licence: now, allows } = receivedSource(file);
    return [now, allows];
  };
  expect(SOURCE_LICENCES.map(received)).toEqual([
    ["protected", []],
    ["protected", []],
    ["free", []],
    ["protected", []],
    ["protected", []],
  ]);
});
