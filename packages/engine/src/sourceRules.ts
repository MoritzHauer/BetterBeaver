/**
 * What the app does with a text somebody added from elsewhere (plan 0030 step
 * 4). One table, and every caller asks it: the chat, the check before a
 * request leaves the device, suggested changes and the export. A "no" has no
 * "do it anyway".
 */

export const SOURCE_LICENCES = [
  "protected",
  "own",
  "free",
  "cc",
  "permission",
] as const;
export type SourceLicence = (typeof SOURCE_LICENCES)[number];

/** Everything that goes further than reading the text on this device. */
export const SOURCE_USES = ["online", "publicBook", "export"] as const;
export type SourceUse = (typeof SOURCE_USES)[number];

/** `ask`: the user says so, and until then it is a no. */
type Rule = boolean | "ask";

export const SOURCE_RULES: Record<
  SourceLicence,
  Readonly<Record<SourceUse, Rule>>
> = {
  /** Also everything nobody is sure about. */
  protected: { online: false, publicBook: false, export: false },
  own: { online: true, publicBook: true, export: "ask" },
  /** Public domain, CC0 and CC BY. */
  free: { online: true, publicBook: true, export: "ask" },
  /** Creative Commons with SA, NC or ND: sharing it has conditions the app
   * can't keep for the user. */
  cc: { online: true, publicBook: false, export: false },
  /** The user has it in writing and knows what it covers. */
  permission: { online: "ask", publicBook: "ask", export: "ask" },
};

/** One added text. It is kept apart from the Book on purpose: a Book gets
 * published, and must not even show which texts its author owns. */
export interface SourceFile {
  id: string;
  bookId: string;
  title: string;
  licence: SourceLicence;
  /** What the user said yes to where the table asks. */
  allows: readonly SourceUse[];
  /** Whom to name, for a licence that wants it. Empty when none does. */
  credit: string;
  text: string;
  addedAt: number;
}

/** A licence this version doesn't know counts as protected. */
const rulesOf = (licence: SourceLicence): Readonly<Record<SourceUse, Rule>> => {
  const rules = SOURCE_RULES as Partial<typeof SOURCE_RULES>;
  return rules[licence] ?? SOURCE_RULES.protected;
};

export function mayUseSource(
  { licence, allows }: Pick<SourceFile, "licence" | "allows">,
  use: SourceUse,
): boolean {
  const rule = rulesOf(licence)[use];
  return rule === "ask" ? allows.includes(use) : rule;
}

/** Whether a sentence may be taken over as it stands. */
export const mayCopy = ({ licence }: Pick<SourceFile, "licence">): boolean =>
  licence === "own" || licence === "free";

/**
 * A file that comes with a Book from somebody else. "My own" and "I have
 * permission" were true for them, so here they no longer count.
 */
export function receivedSource(file: SourceFile): SourceFile {
  return file.licence === "free"
    ? { ...file, allows: [] }
    : { ...file, licence: "protected", allows: [] };
}
