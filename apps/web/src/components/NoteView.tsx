import { useState } from "react";
import {
  type CalloutVariant,
  type NoteBlock,
  parseNoteBlocks,
} from "@betterbeaver/engine";
import { getAssetUrl } from "../content/bundled";
import type { TapLookup } from "./TappableText";
import { EntryPopup } from "./EntryPopup";
import { NoteDiagram } from "./NoteDiagram";

/** Glyph per callout variant (spec 0021-2 §1b) — every one of these PNGs
 * already exists in `public/art/icons/`. Exported: `NoteEditor`'s
 * `.note-editor-callout-block` shows the same glyph its idle `NoteView`
 * counterpart does (spec 0021-12 §3), rather than re-deriving the mapping. */
export const CALLOUT_ICON: Record<CalloutVariant, string> = {
  note: "book_front",
  tip: "lightbulb",
  warning: "stop_sign",
  example: "beaver_pencil",
};

/** One inline run within a line of note markdown: `**bold**` is purely
 * visual, `*kyrgyz*` is the one tappable+italic unit (the plan 0006
 * note-rendering fix — see the task's "Concretely" section), `[icon:name]`
 * is one of the app's own `art/icons` glyphs, everything else is plain
 * prose. */
interface InlineSegment {
  kind: "plain" | "bold" | "kyrgyz" | "icon";
  text: string;
}

/** Splits a line of text into plain/bold/kyrgyz/icon runs. Non-greedy per
 * marker (not whole-line), so mid-word bold like `Саламат**сыз**бы` still
 * splits correctly. */
function parseInline(text: string): InlineSegment[] {
  return text
    .split(/(\*\*[^*]+\*\*|\*[^*]+\*|\[icon:[a-z0-9_]+\])/)
    .filter((part) => part.length > 0)
    .map((part) => {
      if (part.startsWith("**") && part.endsWith("**")) {
        return { kind: "bold", text: part.slice(2, -2) };
      }
      if (part.startsWith("*") && part.endsWith("*")) {
        return { kind: "kyrgyz", text: part.slice(1, -1) };
      }
      if (part.startsWith("[icon:")) {
        return { kind: "icon", text: part.slice(6, -1) };
      }
      return { kind: "plain", text: part };
    });
}

/** Splits a note's raw markdown into its display title and body blocks,
 * via the shared `parseNoteBlocks` (engine, spec 0021-1 §1). Unlike the
 * editor, which keeps every block for round-tripping, the renderer drops
 * everything before the first `title` block — a learner never saw that
 * content before this slice, and rendering it now would be a visible
 * behaviour change this slice must not make (§2). No title block at all
 * (an untitled note) keeps every block instead of dropping the lot. */
function parseBody(markdown: string): { title: string; blocks: NoteBlock[] } {
  const blocks = parseNoteBlocks(markdown);
  const titleIndex = blocks.findIndex((block) => block.kind === "title");
  if (titleIndex === -1) {
    return { title: "", blocks };
  }
  const title = blocks[titleIndex];
  return {
    title: title?.kind === "title" ? title.text : "",
    blocks: blocks.slice(titleIndex + 1),
  };
}

/** Renders one line's inline segments: `**bold**` as plain `<strong>`,
 * `*kyrgyz*` as a single tappable `<em>` unit (never re-split word-by-word,
 * so multi-word spans like `*Менин атым ...*` exact-match the lexicon entry
 * via `resolveToken`), plain runs as-is. */
function InlineRun({
  text,
  onTap,
}: {
  text: string;
  /** Absent inside `NoteEditor`'s idle prose blocks (spec 0021-12 §2): that
   * wrapper is itself `role="button"` (tap-to-edit), so a nested
   * `<button>` here would both be invalid-ish (a button inside a button's
   * accessible-name computation) and steal the tap instead of opening the
   * textarea. A non-interactive `<span className="tappable-kyrgyz">` keeps
   * the same look — italic plus the dotted underline, the same class the
   * tappable `<button>` below carries — without the interactive element, so
   * the word doesn't drift between the two renderers (§2); `NoteView` always
   * passes `onTap`, so its own markup — and every `NoteView.test.tsx`
   * assertion on it — is unchanged. */
  onTap?: (span: string) => void;
}) {
  return (
    <>
      {parseInline(text).map((segment, index) => {
        switch (segment.kind) {
          case "bold":
            return <strong key={index}>{segment.text}</strong>;
          case "kyrgyz":
            return onTap === undefined ? (
              <span key={index} className="tappable-kyrgyz">
                <em>{segment.text}</em>
              </span>
            ) : (
              <button
                key={index}
                type="button"
                className="plain tappable-kyrgyz"
                onClick={() => onTap(segment.text)}
              >
                <em>{segment.text}</em>
              </button>
            );
          case "icon":
            return (
              <img
                key={index}
                className="icon-glyph"
                src={`${import.meta.env.BASE_URL}art/icons/${segment.text}.png`}
                alt=""
              />
            );
          case "plain":
            return segment.text;
        }
      })}
    </>
  );
}

/**
 * How one prose block (`title`/`heading`/`paragraph`, and a `callout`'s
 * body) renders, shared with `NoteEditor`'s idle blocks (spec 0021-12 §2) so
 * the two never drift into showing an author different text in the two
 * modes. `title` matches today's `NoteView` exactly — plain text, no
 * `InlineRun` — a note's `# ` line has never carried inline markup here.
 */
export function ProseBlock({
  as,
  text,
  onTap,
}: {
  as: "h2" | "h3" | "p";
  text: string;
  onTap?: (span: string) => void;
}) {
  const Tag = as;
  return (
    <Tag>{as === "h2" ? text : <InlineRun text={text} onTap={onTap} />}</Tag>
  );
}

/**
 * Renders a unit note's raw markdown (plan 0006 note-rendering fix): the
 * `# ` line as a plain `<h2>` title, `## ` lines as `<h3>`,
 * blank-line-separated paragraphs, `- ` bullet lists and `| a | b |` tables
 * as `<p>`/`<ul><li>`/`<table>`, `> [!variant] title` callouts as a tinted
 * `<aside>` and `[img:stem] caption` figures as a `<figure>` (spec 0021-2),
 * and within each, `*kyrgyz*` inline spans as the only tappable content (via
 * a local `EntryPopup`, same one-popup-at-a-time pattern as `TappableText` —
 * not routed through `TappableText` itself, since that re-tokenizes by
 * whitespace, which would wrongly re-split a multi-word starred span).
 */
export function NoteView({
  markdown,
  lookup,
  bookId,
}: {
  markdown: string;
  lookup: TapLookup;
  /** The bare Book id `getAssetUrl` expects (never a `topic:`-prefixed
   * document id) — resolves a figure's `stem` to a URL (spec 0021-2 §2c). */
  bookId: string;
}) {
  const [tappedSpan, setTappedSpan] = useState<string | null>(null);
  const { title, blocks } = parseBody(markdown);

  return (
    <>
      {title !== "" ? <ProseBlock as="h2" text={title} /> : null}
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "heading":
            return (
              <ProseBlock
                key={index}
                as="h3"
                text={block.text}
                onTap={setTappedSpan}
              />
            );
          case "list":
            return (
              <ul key={index}>
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex}>
                    <InlineRun text={item} onTap={setTappedSpan} />
                  </li>
                ))}
              </ul>
            );
          case "table":
            return (
              <div key={index} className="note-table">
                <table className="vocab-table">
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {row.map((cell, cellIndex) => {
                          const Cell = rowIndex === 0 ? "th" : "td";
                          return (
                            <Cell key={cellIndex}>
                              <InlineRun text={cell} onTap={setTappedSpan} />
                            </Cell>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "paragraph":
            return (
              <ProseBlock
                key={index}
                as="p"
                text={block.text}
                onTap={setTappedSpan}
              />
            );
          case "callout":
            return (
              <aside key={index} className={`note-callout ${block.variant}`}>
                <img
                  className="icon-glyph"
                  src={`${import.meta.env.BASE_URL}art/icons/${CALLOUT_ICON[block.variant]}.png`}
                  alt=""
                />
                {block.title !== "" && <strong>{block.title}</strong>}
                <ProseBlock as="p" text={block.text} onTap={setTappedSpan} />
              </aside>
            );
          case "diagram":
            return <NoteDiagram key={index} source={block.source} />;
          case "figure": {
            // A stem that doesn't resolve (spec 0021-2 §2c) still renders
            // the caption — the useful part — rather than `<img src="undefined">`.
            const url = getAssetUrl(bookId, "img", block.stem);
            return (
              <figure key={index} className="note-figure">
                {url !== undefined && <img src={url} alt={block.caption} />}
                {block.caption !== "" && (
                  <figcaption>{block.caption}</figcaption>
                )}
              </figure>
            );
          }
        }
      })}
      {tappedSpan !== null ? (
        <EntryPopup
          token={tappedSpan}
          lookup={lookup}
          onClose={() => setTappedSpan(null)}
        />
      ) : null}
    </>
  );
}
