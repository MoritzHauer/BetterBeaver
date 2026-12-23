import { Fragment, useEffect, useRef, useState } from "react";
import type { Content, Item } from "@betterbeaver/schema";
import {
  TASK_ALLOWED_ITEM_KINDS,
  TASK_TYPES,
  stripClozeMarkup,
} from "@betterbeaver/schema";
import { ConfirmSheet } from "../components/Sheet";
import { SettingsSheet } from "../components/SettingsSheet";
import { UndoToast, useUndoSnapshot } from "../components/UndoToast";
import {
  checkTaskIds,
  countUnitQuestions,
  diffNoteBlocks,
  drillItemIds,
  recallableTaskIds,
} from "@betterbeaver/engine";
import type { TapLookup } from "../components/TappableText";
import { TappableText } from "../components/TappableText";
import { NoteView } from "../components/NoteView";
import { NoteEditor } from "../components/NoteEditor";
import { EntryPopup } from "../components/EntryPopup";
import { ArrowDownIcon, ArrowUpIcon, Icon } from "../components/icons";
import { type UnitContentsRow, UnitContents } from "./UnitContents";
import { noteTitle } from "../content/noteTitle";
import { useEditSession } from "./edit/EditSessionContext";
import {
  ProblemMarker,
  type UnitEditOps,
  unitEditOps,
  withPayload,
  withOptionalKey,
} from "./edit/inPlace";
import { AssetRefPicker, EntityPicker, RowActions } from "./edit/fields";
import { MorphologyFields } from "./edit/entryMorphology";
import {
  type ExerciseOffer,
  exerciseLabel,
  exerciseOffers,
  itemLabel,
  validTypesFor,
} from "./edit/exerciseOffers";
import { CoverageGrid } from "./edit/CoverageGrid";
import { type DiffView, diffView } from "./edit/diffView";
import { unitPoolOptionsGroupedByLesson } from "./entityPicker";
import { getLexiconAssetUrl } from "../content/bundled";
import { getNoteMarkdown } from "../content/source";
import { exerciseName } from "../exerciseNames";
import { usePageSlide } from "../pageSlide";
import { useSwipe } from "../swipe";
import { SpeakerButton } from "../tts";
import { FeedbackWidget } from "../components/FeedbackWidget";
import { BookWatermark } from "../components/BookWatermark";
import { t } from "../i18n";

type LexemeItem = Extract<Item, { kind: "lexeme" }>;
type ConceptItem = Extract<Item, { kind: "concept" }>;
type ExampleItem = Extract<Item, { kind: "sentence" | "pair" }>;

/** A loosely-typed value as display text. The diff renders base-side
 * entities, which arrive as `unknown` off a stored document. */
const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

type PageKind =
  | "overview"
  | "theory"
  | "vocabulary"
  | "concepts"
  | "examples"
  // The unit Check (plan 0027 §12): the unit's `choice`/`assign` questions,
  // answered once, with feedback. Present only when the unit has one, and
  // the last page a learner sees — see `hasCheck`/`checkOnly` below.
  | "check"
  // Edit-only (spec 0021-8 §3): a task has no learner surface — it only
  // exists inside a running session — so this dot appears after the content
  // pages, and only while a session is open.
  | "exercises";

/** Plan 0021 decision 12, worded for someone who has never heard the word
 * "domain": this Book points at a lexicon somebody else maintains. */
const SHARED_LEXICON_NOTE = t(
  "these words come from somewhere else — you can use them, but not change them",
);

/** The `⚙` sheet's title is the row's own text, never the id (spec 0021-13
 * §2) — obvious which row you opened. A freshly added row has no text yet,
 * so this falls back to a generic label instead of an empty heading. */
function rowSheetTitle(text: string, fallback: string): string {
  return text.trim() === "" ? fallback : text;
}

/** A field whose learner rendering wraps — `definition` here, `text`/
 * `translation`/`contrast` on the Examples page, and the same fields in
 * `SessionEditSheet`'s sheet, which shares this control (spec 0021-13
 * Context) — auto-grows instead of clipping (spec 0021-13 §1). Same
 * `scrollHeight` measurement `NoteEditor`'s prose textarea uses (spec
 * 0021-12 §2), minus its auto-focus: this one sits in a list of rows the
 * author may not be touching, and stealing focus on every render would yank
 * it away from whichever field they actually are typing in.
 *
 * `[value]`, unlike `NoteEditor`'s version: that one measures a single
 * mounted textarea, this one is mounted once per row on a page of rows, all
 * re-rendering together on every keystroke in any of them (they all read
 * off the same `session.book`) — an effect with no dep array would re-measure
 * every one of them on every keystroke in any of them. */
export function GrowingTextarea({
  value,
  onChange,
  ariaLabel,
  singleLine = false,
}: {
  value: string;
  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  /** Omitted inside a `<label>`, which names the field already. */
  ariaLabel?: string;
  /** A title: it wraps like the learner's own heading instead of being cut
   * off by the field, but holds no line break of its own. */
  singleLine?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el === null) {
      return;
    }
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      aria-label={ariaLabel}
      value={value}
      onKeyDown={(e) => {
        if (singleLine && e.key === "Enter") {
          e.preventDefault();
        }
      }}
      onChange={(e) => {
        if (singleLine) {
          // Only a paste can bring one in; Enter is stopped above.
          e.target.value = e.target.value.replace(/\s*\n\s*/g, " ");
        }
        onChange(e);
      }}
    />
  );
}

/**
 * What every item row hides behind its `⚙` (spec 0021-8 §2b, §2c; moved from
 * an inline expansion into `SettingsSheet` by spec 0021-13 §2, contents
 * unchanged): the source it came from, and its asset refs. **This is the
 * only surface that can set `audioRef`/`imageRef` at all** once slice 11
 * deletes the form editor — without it Listen, Dictation, Shadowing and
 * Picture become permanently unreachable, since §1a greys them for exactly
 * these refs.
 */
/**
 * Reordering, inside a row's `⚙` sheet rather than on the row (owner
 * decision 2026-08-06, from browser-verifying slice 13). The rail's four
 * 44px targets — spec 0021-12 §1's floor, which does not shrink — measured a
 * fixed 196px at every viewport: 55% of a 390px phone's table, leaving the
 * Definition column 88px against the 274px a learner reads. Spec 0021-13 §1
 * already scopes `↑ ↓` to the rail "where order is content", so the two that
 * squeeze a real table column move here and `⚙ −` stay on the row.
 *
 * Cards keep theirs inline (Examples, Exercises): they are full-width and
 * have no column to squeeze.
 */
function MoveRowButtons({
  onUp,
  onDown,
  noun,
}: {
  onUp: () => void;
  onDown: () => void;
  /** "And its subject" (spec 0021-12 §1) — never a bare "Move up". */
  noun: string;
}) {
  return (
    <div className="row-sheet-order">
      <button
        type="button"
        onClick={onUp}
        aria-label={t("Move {noun} up", { noun })}
      >
        <ArrowUpIcon /> {t("Move up")}
      </button>
      <button
        type="button"
        onClick={onDown}
        aria-label={t("Move {noun} down", { noun })}
      >
        <ArrowDownIcon /> {t("Move down")}
      </button>
    </div>
  );
}

export function RowExtras({ item, edit }: { item: Item; edit: UnitEditOps }) {
  const raw = edit.raw(item.id) ?? { id: item.id };
  /** The one optional prose field per kind that `EntryPopup` renders and no
   * other in-place surface sets (spec 0021-11 §1) — `DomainEditor`'s and
   * `BookEditor`'s entry forms were the only way in. */
  const prose = (label: string, path: [string] | [string, string]) => (
    <>
      <label className="field">
        {label}
        <textarea
          rows={2}
          value={edit.payloadValue(item.id, ...path)}
          onChange={(e) =>
            edit.patchEntity(withPayload(raw, path, e.target.value))
          }
        />
      </label>
      <ProblemMarker
        problems={edit.fieldProblems(item.id, `payload.${path.join(".")}`)}
      />
    </>
  );
  const ref = (
    label: string,
    kind: "audio" | "image",
    path: [string] | [string, string],
    required = false,
  ) => (
    <AssetRefPicker
      label={label}
      assets={edit.assetsFor(item.id, kind)}
      selected={edit.payloadValue(item.id, ...path)}
      // Through `withPayload`, so clearing **deletes the key**: `slugSchema`
      // rejects `""`, and an emptied ref left as `""` is unpublishable.
      onChange={(stem) => edit.patchEntity(withPayload(raw, path, stem))}
      {...(() => {
        const upload = edit.uploadAssetFor(item.id);
        return upload !== undefined ? { onUpload: upload } : {};
      })()}
      required={required}
    />
  );
  return (
    <>
      {/* No `freeTextWhenEmpty` (§2b): slice 10 seeds a resource at Book
          creation, so an escape hatch that lets an author type a stem would
          outlive the problem it exists for. */}
      {edit.resources.length === 0 ? (
        <p className="status">
          {t("add a source first — Sources, on the Book")}
        </p>
      ) : (
        <label className="field">
          {t("Source")}
          <select
            value={typeof raw.sourceRef === "string" ? raw.sourceRef : ""}
            onChange={(e) =>
              edit.patchEntity({ ...raw, sourceRef: e.target.value })
            }
          >
            <option value="">{t("(none)")}</option>
            {edit.resources.map((resource) => (
              <option key={resource.id} value={resource.id}>
                {typeof resource.title === "string" && resource.title !== ""
                  ? resource.title
                  : resource.id}
              </option>
            ))}
          </select>
        </label>
      )}
      <ProblemMarker problems={edit.fieldProblems(item.id, "sourceRef")} />
      {/* A lexeme's example is a text/translation pair, and surfaces in
          `EntryPopup` under the word's gloss. A **concept's** example is not
          here: the Concepts page now renders it behind a `<details>` and
          edits it there, where the learner reads it, so a second editor for
          the same one field would be two sources of truth for it. */}
      {item.kind === "lexeme" && (
        <>
          {prose(t("Example"), ["example", "text"])}
          {prose(t("Example translation"), ["example", "translation"])}
        </>
      )}
      {/* Plan 0023 §6's `bound`/`variants`/`components`, in their own module
          so this file does not grow further; it returns null for the kinds
          whose payloads have no breakdown. */}
      <MorphologyFields item={item} edit={edit} />
      {item.kind === "pair" ? (
        <>
          {/* The only mandatory slugs in the schema (§2c). */}
          {ref(t("First audio"), "audio", ["a", "audioRef"], true)}
          {ref(t("Second audio"), "audio", ["b", "audioRef"], true)}
        </>
      ) : (
        <>
          {ref(t("Audio"), "audio", ["audioRef"])}
          {/* A sentence has no `imageRef`: the validator exempts it from the
              image check (`validate.ts:635`) because the field isn't there. */}
          {item.kind !== "sentence" && ref(t("Image"), "image", ["imageRef"])}
        </>
      )}
    </>
  );
}

/**
 * One concept on the Concepts page. Replaces the `Term | Definition` table
 * (owner decision 2026-09-20, grilled against the live `sa` Book): German
 * compound terms like `Softwareintensives System` sized the Term column off
 * their longest word, leaving the definition ~210px of a 390px phone for
 * text that runs 100-180 characters. A heading over its own paragraph gives
 * the definition the full width instead.
 *
 * Three branches in `ExampleCard`'s order — diff, edit, learner — because
 * the two pages now answer the same three questions the same way. The
 * learner branch is hairline-separated prose (`.concept-list`); diff and
 * edit are `.card`s, since a tinted base/changed pair and an editable row
 * are objects you compare and manipulate rather than prose you read.
 *
 * `payload.example` surfaces here for the first time: it was authored on
 * every `sa` concept and reachable only through the `⚙` sheet, so no learner
 * had ever seen one. Behind a native `<details>` — the page is 10-13
 * concepts long and the example is support, not the definition. None of the
 * 79 Kyrgyz concepts has one, hence the learner-side guard; edit mode always
 * offers the disclosure, or a concept with no example yet would have no way
 * to gain one.
 */
function ConceptCard({
  item,
  edit,
  onRemove,
  onSettings,
  diff,
}: {
  item: ConceptItem;
  edit?: UnitEditOps;
  /** Routes through the page's undo toast (spec 0021-13 §4), as every other
   * `−` on this trail does. */
  onRemove?: () => void;
  onSettings?: () => void;
  diff?: DiffView;
}) {
  if (diff !== undefined) {
    // The three RENDERED fields only (§3: the field is the granularity) — a
    // concept whose `sourceRef`, asset refs or `components` changed is not a
    // pair. `example` joins them now that the learner can see it; under the
    // table it was excluded for exactly the same reason, inverted.
    const shown = {
      payload: {
        term: item.payload.term,
        definition: item.payload.definition,
        example: item.payload.example,
      },
    };
    const was = diff.changedFrom<{
      payload?: { term?: string; definition?: string; example?: string };
    }>(item.id, shown);
    const body = (payload: {
      term?: string;
      definition?: string;
      example?: string;
    }) => (
      <>
        <h2 className="concept-term">{text(payload.term)}</h2>
        <p className="concept-definition">{text(payload.definition)}</p>
        {text(payload.example) !== "" && (
          <p className="concept-example-text">{text(payload.example)}</p>
        )}
        {item.payload.generated === true && <GeneratedBadge />}
      </>
    );
    return (
      <>
        {was !== undefined && (
          <li className="card padded diff-old">{body(was.payload ?? {})}</li>
        )}
        <li className={`card padded ${diff.className(item.id, shown) ?? ""}`}>
          {body(item.payload)}
        </li>
      </>
    );
  }

  if (edit !== undefined) {
    // A concept can be a shared-lexicon entry this Book may not change
    // (plan 0021 decision 12) — the table rendered those as plain text, and
    // so does this.
    const editable = edit.canEditRow(item.id);
    const set = (field: string, value: string) =>
      edit.patchEntity(
        withPayload(edit.raw(item.id) ?? { id: item.id }, [field], value),
      );
    const field = (label: string, name: string, multiline: boolean) => (
      <>
        <label className="field">
          {label}
          {multiline ? (
            editable ? (
              <GrowingTextarea
                ariaLabel={label}
                value={edit.payloadValue(item.id, name)}
                onChange={(e) => set(name, e.target.value)}
              />
            ) : (
              edit.payloadValue(item.id, name)
            )
          ) : (
            <input
              type="text"
              readOnly={!editable}
              value={edit.payloadValue(item.id, name)}
              onChange={(e) => set(name, e.target.value)}
            />
          )}
        </label>
        <ProblemMarker
          problems={edit.fieldProblems(item.id, `payload.${name}`)}
        />
      </>
    );
    return (
      <li className="card padded unit-row-card">
        {field(t("Term"), "term", false)}
        {field(t("Definition"), "definition", true)}
        {/* Open when there is something to see, so an author is never
            told a field is empty by a closed disclosure they must guess at. */}
        <details
          className="concept-example"
          open={edit.payloadValue(item.id, "example") !== ""}
        >
          <summary>{t("Example")}</summary>
          {field(t("Example"), "example", true)}
        </details>
        <ProblemMarker problems={edit.entityProblems(item.id)} />
        {item.payload.generated === true && <GeneratedBadge />}
        {/* `↑ ↓` inline, unlike the table this replaces: they moved into the
            `⚙` sheet (owner decision 2026-08-06) because a four-icon rail ate
            55% of the Definition column's width. A full-width card has no
            column to squeeze, which is why Examples and Exercises always kept
            theirs here. */}
        <RowActions
          onUp={() => edit.moveRow(item.id, -1)}
          onDown={() => edit.moveRow(item.id, 1)}
          upLabel={t("Move concept up")}
          downLabel={t("Move concept down")}
          onRemove={onRemove}
          removeLabel={edit.removeLabel(item.id)}
          {...(editable && onSettings !== undefined
            ? { onSettings, settingsLabel: t("Concept settings") }
            : {})}
        />
      </li>
    );
  }

  return (
    <li>
      <h2 className="concept-term">{item.payload.term}</h2>
      <p className="concept-definition">{item.payload.definition}</p>
      {item.payload.example !== undefined && item.payload.example !== "" && (
        <details className="concept-example">
          <summary>{t("Example")}</summary>
          <p className="concept-example-text">{item.payload.example}</p>
        </details>
      )}
      {item.payload.generated === true && <GeneratedBadge />}
    </li>
  );
}

/** On a card the AI has written, as on its questions (plan 0030). */
const GeneratedBadge = () => (
  <p className="badge-generated">{t("AI-generated")}</p>
);

/** An "Examples" card: `sentence` and `pair` items only (kind-partitioned
 * unit restructure) — `lexeme`/`concept` now render as table rows instead.
 * The target-language script is wrapped in `TappableText` (full-string
 * whitespace tokenization is correct here, unlike notes: a sentence/pair's
 * script is pure target-language text, not mixed prose); translation/contrast
 * text stays plain. */
function ExampleCard({
  item,
  lookup,
  bookDocId,
  edit,
  onRemove,
  onSettings,
  diff,
}: {
  item: ExampleItem;
  lookup: TapLookup;
  bookDocId: string;
  edit?: UnitEditOps;
  /** Routes through the page's undo toast (spec 0021-13 §4) — never
   * `edit.removeRow` directly, so a delete here is undoable like every
   * other `−` on this trail. */
  onRemove?: () => void;
  /** Opens the row's `⚙` sheet (spec 0021-13 §2), rendered by the page body
   * alongside Vocabulary's and Concepts' own: this card is module-local
   * with one call site, so hoisting the sheet up costs nothing
   * `openLexeme`/`openConcept` don't already pay. */
  onSettings?: () => void;
  diff?: DiffView;
}) {
  const [showTranslation, setShowTranslation] = useState(false);

  if (diff !== undefined) {
    // Read-only, tinted, with the base card directly above a changed one.
    // The card renders the payload only, so a change confined to `sourceRef`
    // is not a pair (§3: the field is the granularity).
    const shown = { payload: item.payload };
    const was = diff.changedFrom<{ payload?: Record<string, unknown> }>(
      item.id,
      shown,
    );
    const body = (payload: Record<string, unknown> | undefined) =>
      item.kind === "sentence" ? (
        <>
          <p>{stripClozeMarkup(text(payload?.text))}</p>
          <strong>{text(payload?.translation)}</strong>
        </>
      ) : (
        <>
          <strong>
            {text((payload?.a as { script?: unknown } | undefined)?.script)} /{" "}
            {text((payload?.b as { script?: unknown } | undefined)?.script)}
          </strong>
          <p>{text(payload?.contrast)}</p>
        </>
      );
    return (
      <>
        {was !== undefined && (
          <li className="card padded diff-old">{body(was.payload)}</li>
        )}
        <li className={`card padded ${diff.className(item.id, shown) ?? ""}`}>
          {body(item.payload)}
        </li>
      </>
    );
  }

  if (edit !== undefined) {
    const raw = edit.raw(item.id) ?? { id: item.id };
    const set = (path: [string] | [string, string], value: string) =>
      edit.patchEntity(withPayload(raw, path, value));
    const editable = edit.canEditRow(item.id);
    // A field whose learner rendering wraps — `text`, `translation`,
    // `contrast` — auto-grows instead of clipping (spec 0021-13 §1), the
    // same `GrowingTextarea` the Concepts page's Definition uses. `First`/
    // `Second` stay single-line inputs: a pair's script is a short token,
    // the same call Vocabulary's Script/Gloss already make.
    const field = (
      label: string,
      path: [string] | [string, string],
      multiline = false,
    ) => (
      <>
        <label className="field">
          {label}
          {multiline ? (
            editable ? (
              <GrowingTextarea
                ariaLabel={label}
                value={edit.payloadValue(item.id, ...path)}
                onChange={(e) => set(path, e.target.value)}
              />
            ) : (
              edit.payloadValue(item.id, ...path)
            )
          ) : (
            <input
              type="text"
              readOnly={!editable}
              value={edit.payloadValue(item.id, ...path)}
              onChange={(e) => set(path, e.target.value)}
            />
          )}
        </label>
        <ProblemMarker
          problems={edit.fieldProblems(item.id, `payload.${path.join(".")}`)}
        />
      </>
    );
    return (
      <li className="card padded unit-row-card">
        {item.kind === "sentence" ? (
          <>
            {field(t("Text"), ["text"], true)}
            {field(t("Translation"), ["translation"], true)}
          </>
        ) : (
          <>
            {field(t("First"), ["a", "script"])}
            {field(t("Second"), ["b", "script"])}
            {field(t("Contrast"), ["contrast"], true)}
          </>
        )}
        <ProblemMarker problems={edit.entityProblems(item.id)} />
        <RowActions
          onUp={() => edit.moveRow(item.id, -1)}
          onDown={() => edit.moveRow(item.id, 1)}
          onRemove={onRemove}
          removeLabel={edit.removeLabel(item.id)}
          {...(editable && onSettings !== undefined
            ? { onSettings, settingsLabel: t("Example settings") }
            : {})}
        />
      </li>
    );
  }

  if (item.kind === "sentence") {
    return (
      <li className="card padded">
        <p>
          <TappableText
            text={stripClozeMarkup(item.payload.text)}
            lookup={lookup}
          />
        </p>
        {showTranslation ? (
          <strong>{item.payload.translation}</strong>
        ) : (
          <button
            type="button"
            className="plain text-action"
            onClick={() => setShowTranslation(true)}
          >
            {t("Show translation")}
          </button>
        )}
        <FeedbackWidget
          docId={bookDocId}
          contentKind="item"
          contentId={item.id}
        />
      </li>
    );
  }
  return (
    <li className="card padded">
      <strong>
        <TappableText text={item.payload.a.script} lookup={lookup} /> /{" "}
        <TappableText text={item.payload.b.script} lookup={lookup} />
      </strong>
      <p>{item.payload.contrast}</p>
      <FeedbackWidget
        docId={bookDocId}
        contentKind="item"
        contentId={item.id}
      />
    </li>
  );
}

/** One Theory note plus its pin control: no grade buttons here — pinning
 * schedules the note into the review queue (its first SRS state), where it
 * then behaves as a flashcard via `SessionScreen`'s `NoteReview`. */
/**
 * One note, diffed **by block** (spec 0021-9 §2a). `documentDiff` compares
 * whole fields, so a note's entire markdown is one field and a one-word edit
 * would read as "the whole note changed".
 *
 * Each block renders through the same `NoteView` the learner sees, from its
 * verbatim `raw` — so a tinted block looks like the note it came from.
 */
function NoteDiff({
  before,
  after,
  lookup,
  bookId,
}: {
  before: string;
  after: string;
  lookup: TapLookup;
  bookId: string;
}) {
  return (
    <section className="note">
      {diffNoteBlocks(before, after).map((entry, index) => (
        <div
          key={index}
          className={
            entry.status === "added"
              ? "diff-new"
              : entry.status === "removed"
                ? "diff-old"
                : undefined
          }
        >
          <NoteView
            markdown={entry.block.raw}
            lookup={lookup}
            bookId={bookId}
          />
        </div>
      ))}
    </section>
  );
}

function NoteCard({
  markdown,
  lookup,
  pinned,
  onPin,
  bookDocId,
  bookId,
  noteId,
  edit,
  stem,
  inSession,
  onDelete,
}: {
  markdown: string;
  lookup: TapLookup;
  pinned: boolean;
  onPin: () => void;
  bookDocId: string;
  /** The bare Book id (spec 0021-2 §2c) — `getAssetUrl` takes the book
   * directory, not `bookDocId`'s `topic:`-prefixed document id. */
  bookId: string;
  noteId: string;
  edit?: UnitEditOps;
  stem: string;
  /** True in Preview: the learner tree renders, but nothing writes. */
  inSession?: boolean;
  /** Deletes the whole note, through the screen's undo snapshot. Only read
   * in edit mode, where the button that calls it renders. */
  onDelete?: () => void;
}) {
  if (edit !== undefined) {
    return (
      <section className="note">
        <NoteEditor
          markdown={markdown}
          onChange={(next) => edit.setNoteMarkdown(stem, next)}
          assets={edit.imageAssets}
          {...(edit.uploadAsset !== undefined
            ? { onUploadAsset: edit.uploadAsset }
            : {})}
          {...(edit.lexicon !== undefined ? { lexicon: edit.lexicon } : {})}
        />
        {/* No pin control: pinning a draft note into your own review queue
            is meaningless. Not `danger` (spec 0021-12 done-criteria: "no red
            word"), and it now routes through the same one-step undo as every
            other `−` (`onDelete`, wired in 2026-08-06). It keeps its words
            rather than becoming a bare `−`: this deletes a whole note, not a
            row, and the icon vocabulary's `−` means "this row". */}
        <button className="plain" onClick={onDelete}>
          {t("Delete this note")}
        </button>
      </section>
    );
  }
  return (
    <section className="note">
      <NoteView markdown={markdown} lookup={lookup} bookId={bookId} />
      {/* Preview plays the draft but **records nothing** (spec 0021-9 §1):
          pinning a draft note into your own review queue is a write, and
          reporting a problem in content you are drafting is a loop. */}
      {inSession ? null : (
        <>
          {/* ponytail: pin is one-way — unpinning means removing SRS state,
          add when someone actually asks for it */}
          <button className="plain" disabled={pinned} onClick={onPin}>
            <Icon name="pin" />{" "}
            {pinned ? t("Pinned for review") : t("Pin for review")}
          </button>
          <FeedbackWidget
            docId={bookDocId}
            contentKind="note"
            contentId={noteId}
          />
        </>
      )}
    </section>
  );
}

/**
 * One existing exercise (spec 0021-8 §1b). Every control here is a picker
 * over what the unit already holds — there is no free-text id field, and the
 * type `<select>` lists only types this exercise's current items support.
 *
 * The type and its instructions move behind the card's own `⚙` (spec
 * 0021-13 §3), with the sheet's open state kept **local to this component**
 * rather than hoisted to `UnitScreen`'s body the way Vocabulary/Concepts/
 * Examples keep theirs: `SessionEditSheet` renders this same component from
 * outside `UnitScreen` entirely, over a different `expandedRow` (it has
 * none), so a page-level `openX` lookup would have nothing to read there.
 */
export function ExerciseCard({
  taskId,
  edit,
  itemById,
  unitItems,
  onDelete,
}: {
  taskId: string;
  edit: UnitEditOps;
  itemById: Map<string, Item>;
  unitItems: Item[];
  /** Absent in the session sheet (spec 0021-11 §3): deleting the exercise
   * you are practising would leave the session running over nothing. */
  onDelete?: (label: string) => void;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const raw = edit.rawTask(taskId);
  if (raw === undefined) {
    // A `taskIds` entry pointing at no task — routine mid-edit, and
    // `checkReferences` already names it on the unit.
    return (
      <li className="card status">{t("an exercise that no longer exists")}</li>
    );
  }
  const itemIds = Array.isArray(raw.itemIds) ? (raw.itemIds as string[]) : [];
  const items = itemIds.flatMap((id) => {
    const item = itemById.get(id);
    return item !== undefined ? [item] : [];
  });
  const type = TASK_TYPES.find((t) => t === raw.type) ?? TASK_TYPES[0];
  // The current type is always offered, even when the items no longer
  // support it: dropping it would leave the `<select>` showing blank and
  // silently rewrite the exercise on the next change. The marker below says
  // what is wrong with it.
  const typeOptions = [...new Set([type, ...validTypesFor(items, unitItems)])];
  const allowed = TASK_ALLOWED_ITEM_KINDS[type];
  const label = exerciseLabel(type, items);
  return (
    <li className="card padded">
      <strong>{label}</strong>
      <EntityPicker
        label={t("Items")}
        options={unitItems
          .filter((item) => allowed.includes(item.kind))
          .map((item) => ({ id: item.id, title: itemLabel(item) }))}
        selected={itemIds}
        onChange={(ids) => edit.patchTask({ ...raw, itemIds: ids })}
        multiple
        ordered
        // Taking a word out of an exercise leaves the word alone — the
        // picker's default "Delete" would say otherwise.
        removeLabel={() => t("Remove")}
      />
      <ProblemMarker problems={edit.problemsFor(taskId)} />
      <RowActions
        onSettings={() => setSettingsOpen(true)}
        settingsLabel={t("Exercise settings")}
        {...(onDelete !== undefined ? { onRemove: () => onDelete(label) } : {})}
      />
      {settingsOpen && (
        <SettingsSheet
          title={rowSheetTitle(label, t("New exercise"))}
          onDismiss={() => setSettingsOpen(false)}
        >
          <label className="field">
            {t("Type")}
            <select
              value={type}
              onChange={(e) => edit.patchTask({ ...raw, type: e.target.value })}
            >
              {typeOptions.map((option) => (
                <option key={option} value={option}>
                  {exerciseName(option)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            {t("Instructions")}
            <textarea
              rows={2}
              value={
                typeof raw.instructions === "string" ? raw.instructions : ""
              }
              onChange={(e) =>
                // Optional, so an emptied box **deletes** the key rather
                // than leaving `""` behind (same rule as every other
                // optional field).
                edit.patchTask(
                  withOptionalKey(raw, "instructions", e.target.value),
                )
              }
            />
          </label>
        </SettingsSheet>
      )}
    </li>
  );
}

/** One row of the `+ add an exercise` list (§1a): a tap that builds a valid
 * exercise, or a greyed line saying why it cannot. */
function OfferRow({
  offer,
  itemById,
  onAdd,
}: {
  offer: ExerciseOffer;
  itemById: Map<string, Item>;
  onAdd: () => void;
}) {
  if (offer.reason !== null) {
    return (
      <li className="status">
        {exerciseName(offer.type)} — {offer.reason}
      </li>
    );
  }
  const items = offer.itemIds.flatMap((id) => {
    const item = itemById.get(id);
    return item !== undefined ? [item] : [];
  });
  return (
    <li>
      <button type="button" className="editor-add" onClick={onAdd}>
        + {exerciseLabel(offer.type, items)}
      </button>
    </li>
  );
}

export function UnitScreen({
  content,
  unitId,
  lookup,
  onPractice,
  onCheck,
  itemLevels,
  onRecall,
  onPinNote,
  isNotePinned,
  onEdit,
  onAsk,
  onBack,
  startAtEnd,
  startAtPage,
  noteMarkdown = (stem) => getNoteMarkdown(content.topic.id, stem),
}: {
  content: Content;
  unitId: string;
  /** Tap-to-lookup dependencies (plan 0006 step 4): note views are a pinned
   * non-graded surface. */
  lookup: TapLookup;
  /** Unit-scoped now (plan 0010): launches one pooled, shuffled session
   * across the whole unit's task set, rather than picking a single task. */
  onPractice: () => void;
  /** Launches the unit Check session (plan 0027 §12) — always every question
   * of the unit, on a first visit and a return alike. */
  onCheck: () => void;
  /** Each item's level, keyed by item id, for "answered correctly: n / m"
   * (plan 0027 §12) — `null` while they are still loading. */
  itemLevels: ReadonlyMap<string, number> | null;
  /** Launches a practice-only recall session over the linked unit's tasks (plan 0016). */
  onRecall: (linkedUnitId: string) => void;
  /** Pins a note for review — schedules it, entering it into the domain's
   * review queue like any other unit (it reviews as a flashcard there). */
  onPinNote: (noteId: string) => void;
  /** Whether a note already has SRS state (= is pinned), read once per unit. */
  isNotePinned: (noteId: string) => Promise<boolean>;
  /** Authors only (plan 0012): opens this unit in the editor — or the
   * currently shown theory note, when the Theory page is open. */
  onEdit?: (target?: { noteStem?: string }) => void;
  /** Opens the AI chat (plan 0030), with the page to come back to; absent
   * while editing. */
  onAsk?: (page: string | undefined) => void;
  onBack: () => void;
  /** Opens on the last content page instead of the Overview — how the
   * practice session's back-swipe returns you to where you left the trail. */
  startAtEnd?: boolean;
  /** Opens on a named page: how a publish error lands on the row that caused
   * it rather than on the unit's Overview (spec 0021-10 §3). Ignored when the
   * page isn't in this trail. */
  startAtPage?: string;
  /** Raw note markdown by stem. Defaults to the module-global
   * `getNoteMarkdown`, which only knows published text — edit mode passes
   * the draft's own instead (spec 0021-5 §2d). */
  noteMarkdown?: (stem: string) => string | undefined;
}) {
  // Which shipped lexicon entry's popup is open, if any (kind-partitioned
  // restructure's Vocabulary table): opened by id directly, same
  // "open a known entry" pattern the synonym chips used —
  // never re-resolved by token, since the table row already is the entry.
  const [openEntryId, setOpenEntryId] = useState<string | null>(null);
  // Edit mode (plan 0021 §3): `null` in learner mode, and every editable
  // surface below is `edit === null ? <text> : <input>`. One implementation,
  // never a parallel edit view — two trees of the same screen is exactly the
  // duplication this plan exists to remove.
  const session = useEditSession();
  const edit = unitEditOps(session, unitId);
  // Diff renders the union read-only with per-element tints (spec 0021-9
  // §3); Preview plays the draft for real, so it keeps the Practice bar.
  const diff = diffView(session);
  const playing = session === null || session.view === "preview";
  // Which row's `⚙` sheet is open (spec 0021-13 §2 — transliteration and
  // `RowExtras` both live there now, not in an inline expansion), across
  // Vocabulary, Concepts and Examples alike. One id serves every page: only
  // one row's controls can be open at a time regardless of which page it's
  // on. Deliberately not reset when `unitId` changes — `App.tsx` reuses this
  // instance across units (see the keyboard effect below), and an id from
  // the previous unit simply matches no row here, so the only effect is that
  // coming back re-opens the row you left open.
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  // Undo toast (spec 0021-13 §4): one snapshot for every `−` on Vocabulary,
  // Concepts and Examples — Exercises keeps its own confirm-then-delete
  // sheet instead (see `removeWithUndo`'s doc comment) — never a stack, same
  // as slice 12's note-table undo.
  const { message: undoMessage, capture, undo } = useUndoSnapshot();
  /** `bookNoun` names the Book-owned case ("Concept" here, "Example" on the
   * Examples page) — the lexicon case is always "Word" and always unlinks,
   * regardless of page or item kind, which is the distinction slice 6 §2d
   * exists to protect: do not merge the two.
   *
   * Exercises does **not** route through this: `UnitScreen.exercises.test.
   * tsx` pins a confirm-then-delete flow for a task ("deletes an exercise
   * behind a confirm that names it") that predates this slice and is a
   * behavioural assertion, not a stale locator — spec 0021-13 §6 says stop
   * rather than change one of those. It is also the wrong shape for this
   * helper regardless: `isBookItem` only knows `items`, so a `taskId` would
   * always take the `else` branch and read "Word deleted" for an exercise. */
  function removeWithUndo(ops: UnitEditOps, id: string, bookNoun: string) {
    const bookBefore = session?.book;
    if (bookBefore === undefined) {
      return;
    }
    if (ops.isBookItem(id)) {
      capture(bookNoun, () => session?.changeBook(bookBefore));
    } else {
      capture(t("Word"), () => session?.changeBook(bookBefore), t("unlinked"));
    }
    ops.removeRow(id);
  }
  /** The Theory page's whole-note delete, on the same one snapshot. Added
   * 2026-08-06 as a follow-up to slice 13, which deferred it as Theory-page
   * behaviour; it was the last destructive action in edit mode with no undo,
   * and the largest — a note goes in one tap. `removeNoteByStem` is a
   * `changeBook`, so the same restore closure covers it. */
  function removeNoteWithUndo(ops: UnitEditOps, noteStem: string) {
    const bookBefore = session?.book;
    if (bookBefore === undefined) {
      return;
    }
    capture(t("Note"), () => session?.changeBook(bookBefore));
    ops.removeNoteByStem(noteStem);
  }
  // Exercises page (spec 0021-8 §1): whether the offer list is open, and
  // which exercise is awaiting a delete confirmation.
  const [showOffers, setShowOffers] = useState(false);
  const [pendingTask, setPendingTask] = useState<{
    id: string;
    label: string;
  } | null>(null);

  // The trail page index — the unit's only pager since 2026-09-20, when
  // Concepts and Examples gave up the per-section sub-pagers plan 0010
  // design section 4 gave them and scrolled their lists instead.
  // `startAtEnd` seeds an out-of-range sentinel rather than a real index:
  // which pages exist isn't known until `pages` is built further down, and
  // everything below reads the clamped `pageIndex` anyway.
  const [page, setPage] = useState(startAtEnd ? Number.MAX_SAFE_INTEGER : 0);
  // Seeded once from `startAtPage`, then owned by the trail: `pages` isn't
  // built yet here, so the index is resolved in an effect below rather than
  // guessed.
  const startedAtPageRef = useRef(startAtPage);

  const unit = content.units.find((u) => u.id === unitId);

  const itemById = new Map(content.items.map((item) => [item.id, item]));
  const noteById = new Map(content.notes.map((note) => [note.id, note]));

  const domainId = lookup.domainContent.domain.id;
  const readAloudLang = lookup.domainContent.domain.readAloudLang;

  const notes =
    unit === undefined
      ? []
      : unit.noteIds.flatMap((noteId) => {
          const note = noteById.get(noteId);
          if (note === undefined) {
            return [];
          }
          const markdown = noteMarkdown(note.stem);
          return markdown === undefined
            ? []
            : [{ noteId, stem: note.stem, markdown }];
        });

  // Which of this unit's notes are already scheduled (= pinned), read once
  // per unit; a tap adds optimistically since recordGrade can't unpin.
  const [pinnedNoteIds, setPinnedNoteIds] = useState<ReadonlySet<string>>(
    new Set(),
  );
  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      notes.map(
        async ({ noteId }) => [noteId, await isNotePinned(noteId)] as const,
      ),
    ).then((pairs) => {
      if (!cancelled) {
        setPinnedNoteIds(new Set(pairs.filter(([, p]) => p).map(([id]) => id)));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [unitId]);

  const items =
    unit === undefined
      ? []
      : unit.itemIds.flatMap((itemId) => {
          const item = itemById.get(itemId);
          return item !== undefined ? [item] : [];
        });
  const lexemes = items.filter(
    (item): item is LexemeItem => item.kind === "lexeme",
  );
  const lexemesHaveAudio = lexemes.some(
    (item) => item.payload.audioRef !== undefined,
  );
  // The row whose `⚙` opened a sheet (spec 0021-13 §2), or `undefined` on
  // every other render — including every render of every other page, which
  // is why this is looked up rather than stored as its own boolean.
  const openLexeme = lexemes.find((item) => item.id === expandedRow);
  const concepts = items.filter(
    (item): item is ConceptItem => item.kind === "concept",
  );
  const examples = items.filter(
    (item): item is ExampleItem =>
      item.kind === "sentence" || item.kind === "pair",
  );

  // The unit Check (plan 0027 §12): present whenever the unit has at least
  // one `choice`/`assign` task, in edit mode too — there is no question
  // editor, so an empty Check page would have no add control.
  const checkIds = unit === undefined ? [] : checkTaskIds(unit, content);
  const hasCheck = checkIds.length > 0;
  // The unit's question items, for the Check page's "answered correctly:
  // n / m" — `n` counts these at level ≥ 1 in `itemLevels`.
  const checkItemIds =
    unit === undefined
      ? []
      : unit.itemIds.filter((id) => itemById.get(id)?.kind === "question");
  // `checkOnly` — a unit with questions but no drillable item — gates the
  // Practice bar, the trail's practice dot and `goNext`'s last-page jump
  // (below). Gated on this, never on "the drill is empty": a notes-only unit
  // also has an empty drill and must keep Practice, whose summary is its
  // only way forward.
  const drillable =
    unit === undefined
      ? []
      : drillItemIds(unit, content, lookup.domainContent.domain.exercises);
  const checkOnly = hasCheck && unit !== undefined && drillable.length === 0;
  // An info unit (validator class (i)): notes, no questions, nothing to
  // drill. Practice still has to stay — its summary is the only way on to
  // the next unit — but offering it as "Practice 0" describes the one thing
  // it does not do.
  const infoOnly = !hasCheck && unit !== undefined && drillable.length === 0;

  // Edit mode shows all five content pages whether or not they have content
  // yet: each page owns its own add control, so an empty page hidden is a
  // page you can never put the first word, concept or example on.
  const pages: PageKind[] = [
    "overview",
    // `diff !== null` too: a unit whose only change is a deleted note has
    // no draft notes at all, and without the dot the deletion is unreachable.
    ...(notes.length > 0 || edit !== null || diff !== null
      ? (["theory"] as const)
      : []),
    // Not in a Book whose lexicon holds concepts: its words are the Concepts
    // page's rows, so this one had an empty table and no add control.
    ...(lexemes.length > 0 || (edit !== null && edit.entryKind !== "concept")
      ? (["vocabulary"] as const)
      : []),
    ...(concepts.length > 0 || edit !== null ? (["concepts"] as const) : []),
    ...(examples.length > 0 || edit !== null ? (["examples"] as const) : []),
    ...(hasCheck ? (["check"] as const) : []),
    ...(edit !== null || diff !== null ? (["exercises"] as const) : []),
  ];
  // Never read `page` directly below: it may still hold `startAtEnd`'s
  // sentinel, which no arithmetic would ever walk back into range.
  const pageIndex = Math.min(page, pages.length - 1);
  const currentPage = pages[pageIndex];
  const atLastPage = pageIndex === pages.length - 1;

  const practiceCount =
    unit === undefined
      ? 0
      : countUnitQuestions(
          {
            ...unit,
            taskIds: unit.taskIds.filter((id) => !checkIds.includes(id)),
          },
          content,
        );

  /** The first page's list (`UnitContents`): one row per page after it. */
  function contentsRow(kind: PageKind, index: number): UnitContentsRow[] {
    const counted = (ids: string[], count: string) => {
      const known = ids.filter((id) => (itemLevels?.get(id) ?? 0) >= 1).length;
      return known === 0
        ? count
        : `${count} · ${t("{n} answered correctly", { n: known })}`;
    };
    const ids = (of: { id: string }[]) => of.map(({ id }) => id);
    const row = (icon: string, title: string, detail: string) => [
      { key: kind, icon, title, detail, onOpen: () => turnTo(index) },
    ];
    switch (kind) {
      case "theory":
        return row(
          "book_front",
          t("Theory"),
          notes
            .map(({ markdown }) => noteTitle(markdown, ""))
            .filter((title) => title !== "")
            .join(" · "),
        );
      case "vocabulary":
        return row(
          "letters",
          t("Vocabulary"),
          counted(
            ids(lexemes),
            lexemes.length === 1
              ? t("1 word")
              : t("{n} words", { n: lexemes.length }),
          ),
        );
      case "concepts":
        return row(
          "lightbulb",
          t("Concepts"),
          counted(
            ids(concepts),
            concepts.length === 1
              ? t("1 concept")
              : t("{n} concepts", { n: concepts.length }),
          ),
        );
      case "examples":
        return row(
          "beaver_pencil",
          t("Examples"),
          examples.length === 1
            ? t("1 example")
            : t("{n} examples", { n: examples.length }),
        );
      case "check":
        return row(
          "checkmark",
          t("Check"),
          counted(
            checkItemIds,
            checkItemIds.length === 1
              ? t("1 question")
              : t("{n} questions", { n: checkItemIds.length }),
          ),
        );
      default:
        return [];
    }
  }

  const slide = usePageSlide(pageIndex);

  function turnTo(index: number) {
    if (index === pageIndex) {
      slide.onDrag(null);
      return;
    }
    slide.beforeChange();
    setPage(index);
  }
  function goPrev() {
    turnTo(Math.max(0, pageIndex - 1));
  }
  function goNext() {
    // Practice is the trail's last dot (owner request): advancing past the
    // final page starts the unit's tasks instead of going nowhere. A
    // checkOnly unit has no drill to start, so its last page (the Check)
    // does nothing here — the page's own Start check button is the only way
    // forward (plan 0027 §12).
    if (atLastPage) {
      slide.onDrag(null);
      if (!checkOnly) {
        onPractice();
      }
      return;
    }
    turnTo(pageIndex + 1);
  }

  useEffect(() => {
    const target = startedAtPageRef.current;
    startedAtPageRef.current = undefined;
    if (target === undefined) {
      return;
    }
    const index = pages.indexOf(target as PageKind);
    if (index !== -1) {
      setPage(index);
    }
    // Once, on the render that mounted with a target — a later navigation
    // inside the trail must not be yanked back.
  }, [pages.length]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "ArrowLeft") {
        goPrev();
      } else if (event.key === "ArrowRight") {
        goNext();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
    // `page`/`onPractice`/`checkOnly` are read by goNext — without them here
    // the handler keeps the first render's unit and page (App.tsx renders
    // UnitScreen unkeyed, so switching units reuses this instance).
  }, [pages.length, page, onPractice, checkOnly]);

  const swipe = useSwipe({
    onSwipeLeft: goNext,
    onSwipeRight: goPrev,
    onDrag(dx) {
      // Nothing lies past this edge, so the page only gives a little.
      const atEdge =
        dx !== null && (dx > 0 ? pageIndex === 0 : atLastPage && checkOnly);
      slide.onDrag(atEdge ? dx / 4 : dx);
    },
  });

  if (unit === undefined) {
    return (
      <main>
        <button onClick={onBack}>
          <Icon name="back" /> {t("Back")}
        </button>
        <p>{t("Unknown unit: {unitId}", { unitId })}</p>
      </main>
    );
  }

  // Both pages scroll their whole list (owner decision 2026-09-20), the way
  // Vocabulary has since plan 0011 — so the lookups run over every concept
  // and every example, not a chunk. The trail is now the only pager on the
  // screen; a real `sa` unit used to show "Page 1 of 2" under it.
  const openConcept = concepts.find((item) => item.id === expandedRow);
  const openExample = examples.find((item) => item.id === expandedRow);

  // The Book's other units, by title and grouped by lesson, for the two
  // unit-reference controls on Overview. A unit never references itself
  // (validator class (l)), so it simply isn't offered.
  const unitPool =
    edit === null
      ? []
      : unitPoolOptionsGroupedByLesson(
          content.topic.lessonIds.flatMap((id) => {
            const lesson = content.lessons.find((l) => l.id === id);
            return lesson !== undefined ? [lesson] : [];
          }),
          content.units.filter((u) => u.id !== unitId),
        );

  return (
    <main className="unit-screen" {...swipe}>
      <BookWatermark bookId={content.topic.id} />
      <header className="screen-header">
        <button className="plain exit" aria-label={t("Back")} onClick={onBack}>
          <Icon name="back" />
        </button>
        <div className="trail">
          {pages.map((pageKind, index) => (
            <button
              key={pageKind}
              type="button"
              // Exercises is marked out from the content pages (spec 0021-8
              // §3): it is edit-only, and a dot identical to its neighbours
              // would read as one more thing the learner will see.
              className={`dot${pageKind === "exercises" ? " exercises" : ""}${
                index === pageIndex ? " active" : ""
              }`}
              aria-label={t("Page {n} of {total}", {
                n: index + 1,
                total: pages.length,
              })}
              onClick={() => turnTo(index)}
            />
          ))}
          {!checkOnly && (
            <button
              type="button"
              className="dot practice"
              aria-label={t("Practice")}
              onClick={onPractice}
            />
          )}
        </div>
        {onAsk !== undefined && (
          <button
            className="plain ask-button"
            aria-label={t("Ask")}
            onClick={() => onAsk(currentPage)}
          >
            <img
              className="icon-glyph"
              src={`${import.meta.env.BASE_URL}art/icons/beaver_chatting.png`}
              alt=""
            />{" "}
            <span>{t("Ask")}</span>
          </button>
        )}
        {onEdit !== undefined && (
          <button
            className="plain"
            aria-label={t("Edit content")}
            onClick={() =>
              onEdit(
                currentPage === "theory" && notes.length === 1
                  ? { noteStem: notes[0]?.stem }
                  : undefined,
              )
            }
          >
            <Icon name="edit" />
          </button>
        )}
      </header>

      <div className="unit-page" ref={slide.ref}>
        {currentPage === "overview" ? (
          edit === null ? (
            <>
              {/* Old above new only when *these two* changed — a unit whose
                `itemIds` changed shows its title and goal once (§3). */}
              {(() => {
                const shown = { title: unit.title, goal: unit.goal };
                const was = diff?.changedFrom<typeof shown>(unit.id, shown);
                return (
                  <>
                    {was !== undefined && (
                      <div className="diff-old">
                        <h1>{was.title ?? ""}</h1>
                        <p>{was.goal ?? ""}</p>
                      </div>
                    )}
                    <div className={diff?.className(unit.id, shown)}>
                      <h1>{unit.title}</h1>
                      <p>{unit.goal}</p>
                    </div>
                  </>
                );
              })()}
              {/* Reporting a problem in your own draft is a loop. */}
              {session === null && (
                <FeedbackWidget
                  docId={`topic:${content.topic.id}`}
                  contentKind="unit"
                  contentId={unit.id}
                />
              )}
              {(unit.recallUnitIds ?? []).flatMap((id) => {
                const linkedUnit = content.units.find((u) => u.id === id);
                // An all-question linked unit has nothing cross-unit recall
                // can sample (plan 0027 §5): its `choice`/`assign` tasks never
                // leave their own Check, so a Remember card into it would open
                // an empty session.
                if (
                  linkedUnit === undefined ||
                  recallableTaskIds(linkedUnit, content).length === 0
                ) {
                  return [];
                }
                return [
                  <button
                    key={linkedUnit.id}
                    type="button"
                    className="card recall"
                    onClick={() => onRecall(linkedUnit.id)}
                  >
                    {t("Remember: {title}", { title: linkedUnit.title })}
                  </button>,
                ];
              })}
              {playing && (
                <UnitContents
                  rows={[
                    ...pages.flatMap(contentsRow),
                    ...(drillable.length > 0
                      ? [
                          {
                            key: "practice",
                            icon: "target",
                            title: t("Practice"),
                            detail:
                              practiceCount === 1
                                ? t("1 question")
                                : t("{n} questions", { n: practiceCount }),
                            onOpen: onPractice,
                          },
                        ]
                      : []),
                  ]}
                />
              )}
            </>
          ) : (
            <>
              <label className="field">
                {t("Title")}
                <GrowingTextarea
                  singleLine
                  value={unit.title}
                  onChange={(e) =>
                    edit.patchUnit({ ...edit.rawUnit, title: e.target.value })
                  }
                />
              </label>
              <ProblemMarker problems={edit.fieldProblems(unit.id, "title")} />
              <label className="field">
                {t("Goal")}
                <textarea
                  rows={3}
                  value={unit.goal}
                  onChange={(e) =>
                    edit.patchUnit({ ...edit.rawUnit, goal: e.target.value })
                  }
                />
              </label>
              <ProblemMarker problems={edit.fieldProblems(unit.id, "goal")} />
              {/* Problems naming this unit and nothing narrower — "unit has
                zero tasks" is the common one — belong here, once. */}
              <ProblemMarker problems={edit.entityProblems(unit.id)} />
              {/* Both live on the unit even though their learner surfaces are
                elsewhere: the lock icon on the Lesson screen, and the
                "Remember:" cards above. */}
              <EntityPicker
                label={t("Unlocks after")}
                options={unitPool}
                selected={
                  unit.unlocksAfterUnitId !== undefined
                    ? [unit.unlocksAfterUnitId]
                    : []
                }
                onChange={(ids) =>
                  edit.patchUnit(
                    withOptionalKey(edit.rawUnit, "unlocksAfterUnitId", ids[0]),
                  )
                }
                multiple={false}
                groupBy
              />
              <EntityPicker
                label={t("Remember")}
                options={unitPool}
                selected={unit.recallUnitIds ?? []}
                onChange={(ids) =>
                  edit.patchUnit({ ...edit.rawUnit, recallUnitIds: ids })
                }
                multiple
                groupBy
              />
            </>
          )
        ) : null}

        {currentPage === "theory" ? (
          <>
            <p className="eyebrow">
              <img
                className="icon-glyph"
                src={`${import.meta.env.BASE_URL}art/icons/book_front.png`}
                alt=""
              />{" "}
              {t("Theory")}
            </p>
            {/* All of a unit's notes share one trail dot — stacked here
              rather than paginated into subscreens. */}
            {diff !== null &&
              notes.map((note) => (
                <div
                  key={note.noteId}
                  className={
                    // A *changed* note is diffed by block inside `NoteDiff`
                    // (§2a), so tinting the wrapper too would paint the whole
                    // note the colour of its one edited paragraph. An added or
                    // removed note has no blocks to distinguish and keeps it.
                    diff.status(note.stem) === "changed"
                      ? undefined
                      : (diff.className(note.stem) ?? undefined)
                  }
                >
                  <NoteDiff
                    before={text(
                      (
                        diff.changedFrom<{ markdown?: unknown }>(note.stem) ??
                        // A note the draft removed is in the union as its base
                        // copy, so its "before" is the text on screen.
                        (diff.status(note.stem) === "removed"
                          ? { markdown: note.markdown }
                          : {})
                      ).markdown,
                    )}
                    after={note.markdown}
                    lookup={lookup}
                    bookId={content.topic.id}
                  />
                </div>
              ))}
            {diff === null &&
              notes.map((note) => (
                <NoteCard
                  key={note.noteId}
                  markdown={note.markdown}
                  lookup={lookup}
                  pinned={pinnedNoteIds.has(note.noteId)}
                  onPin={() => {
                    onPinNote(note.noteId);
                    setPinnedNoteIds(new Set([...pinnedNoteIds, note.noteId]));
                  }}
                  bookDocId={`topic:${content.topic.id}`}
                  bookId={content.topic.id}
                  noteId={note.noteId}
                  stem={note.stem}
                  {...(edit !== null
                    ? { onDelete: () => removeNoteWithUndo(edit, note.stem) }
                    : {})}
                  inSession={session !== null}
                  {...(edit !== null ? { edit } : {})}
                />
              ))}
            {edit !== null && (
              <button
                type="button"
                className="editor-add"
                onClick={edit.addNote}
              >
                {t("+ note")}
              </button>
            )}
          </>
        ) : null}

        {currentPage === "vocabulary" ? (
          <>
            <p className="eyebrow">
              <img
                className="icon-glyph"
                src={`${import.meta.env.BASE_URL}art/icons/letters.png`}
                alt=""
              />{" "}
              {t("Vocabulary")}
            </p>
            {edit !== null &&
              !edit.canEditLexicon &&
              (lexemes.length === 0 ||
                lexemes.some((item) => edit.isLexiconEntry(item.id))) && (
                <p className="status">{SHARED_LEXICON_NOTE}</p>
              )}
            {/* Propose mode's gap, stated rather than a silent empty table
              (spec 0021-13 §5): a book-owned lexeme item is schema-legal
              (validate.ts class (x)), just unreachable from this UI today —
              so this keys off `lexemes` itself, not the domain's shared
              `entryKind`, the same row-based test the note above and the
              Concepts page both use. Zero rows plus a read-only lexicon
              means there is nothing this mode can show, not nothing there
              is to show. */}
            {edit !== null &&
            !edit.canEditLexicon &&
            lexemes.length === 0 ? null : (
              <table className="vocab-table unit-row-table">
                <thead>
                  <tr>
                    <th>{t("Script")}</th>
                    <th>{t("Gloss")}</th>
                    {lexemesHaveAudio ? <th>{t("Audio")}</th> : null}
                    {edit !== null ? <th className="unit-row-actions" /> : null}
                  </tr>
                </thead>
                <tbody>
                  {lexemes.map((item) => {
                    const editable = edit !== null && edit.canEditRow(item.id);
                    return (
                      <Fragment key={item.id}>
                        <tr>
                          <td>
                            {editable ? (
                              <>
                                <input
                                  type="text"
                                  aria-label={t("Script")}
                                  value={edit.payloadValue(item.id, "script")}
                                  onChange={(e) =>
                                    edit.patchEntity(
                                      withPayload(
                                        edit.raw(item.id) ?? { id: item.id },
                                        ["script"],
                                        e.target.value,
                                      ),
                                    )
                                  }
                                />
                                <ProblemMarker
                                  problems={edit.fieldProblems(
                                    item.id,
                                    "payload.script",
                                  )}
                                />
                              </>
                            ) : (
                              <button
                                type="button"
                                className="plain tappable-token"
                                onClick={() => setOpenEntryId(item.id)}
                              >
                                {item.payload.script}
                              </button>
                            )}
                          </td>
                          <td>
                            {editable ? (
                              <>
                                <input
                                  type="text"
                                  aria-label={t("Gloss")}
                                  value={edit.payloadValue(item.id, "gloss")}
                                  onChange={(e) =>
                                    edit.patchEntity(
                                      withPayload(
                                        edit.raw(item.id) ?? { id: item.id },
                                        ["gloss"],
                                        e.target.value,
                                      ),
                                    )
                                  }
                                />
                                <ProblemMarker
                                  problems={edit.fieldProblems(
                                    item.id,
                                    "payload.gloss",
                                  )}
                                />
                              </>
                            ) : (
                              item.payload.gloss
                            )}
                          </td>
                          {/* The speaker stays a speaker (§2c): setting
                          `audioRef` is slice 8's expanded row, and a row
                          with no audio shows nothing rather than an empty
                          control. */}
                          {lexemesHaveAudio ? (
                            <td>
                              <SpeakerButton
                                text={item.payload.script}
                                lang={readAloudLang}
                                assetUrl={
                                  item.payload.audioRef !== undefined
                                    ? getLexiconAssetUrl(
                                        domainId,
                                        "audio",
                                        item.payload.audioRef,
                                      )
                                    : undefined
                                }
                              />
                            </td>
                          ) : null}
                          {edit !== null ? (
                            <td className="unit-row-actions">
                              {/* Shown even on a row whose fields are read-only:
                              all three write `unit.itemIds`, which the Book
                              owns, never the lexicon. Reordering and
                              unlinking a borrowed word are the author's to
                              do; changing the word itself is not. */}
                              {/* No `↑ ↓` here — see `MoveRowButtons`: on a
                                table row they cost 92px of column width.
                                The `⚙` is therefore offered even on a
                                read-only row, because reordering now lives
                                inside it and reordering is this Book's to
                                do — without it a borrowed word could not be
                                moved at all. */}
                              <RowActions
                                onRemove={() =>
                                  removeWithUndo(edit, item.id, t("Word"))
                                }
                                removeLabel={edit.removeLabel(item.id)}
                                onSettings={() => setExpandedRow(item.id)}
                                settingsLabel={t("Word settings")}
                              />
                              <ProblemMarker
                                problems={edit.entityProblems(item.id)}
                              />
                            </td>
                          ) : null}
                        </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
            {edit !== null &&
              edit.entryKind === "lexeme" &&
              edit.canEditLexicon && (
                <button
                  type="button"
                  className="editor-add"
                  onClick={edit.addEntry}
                >
                  {t("+ word")}
                </button>
              )}
            {edit !== null && openLexeme !== undefined && (
              <SettingsSheet
                title={rowSheetTitle(openLexeme.payload.script, t("New word"))}
                onDismiss={() => setExpandedRow(null)}
              >
                {/* The word itself is only editable when this Book maintains
                  the lexicon. The sheet still opens for a borrowed word,
                  because reordering moved into it and that is the Book's
                  own `unit.itemIds` — so the fields guard, not the sheet. */}
                {edit.canEditRow(openLexeme.id) ? (
                  <>
                    <label className="field">
                      {t("Transliteration")}
                      <input
                        type="text"
                        value={edit.payloadValue(
                          openLexeme.id,
                          "transliteration",
                        )}
                        onChange={(e) =>
                          edit.patchEntity(
                            withPayload(
                              edit.raw(openLexeme.id) ?? { id: openLexeme.id },
                              ["transliteration"],
                              e.target.value,
                            ),
                          )
                        }
                      />
                    </label>
                    <ProblemMarker
                      problems={edit.fieldProblems(
                        openLexeme.id,
                        "payload.transliteration",
                      )}
                    />
                    <RowExtras item={openLexeme} edit={edit} />
                  </>
                ) : null}
                <MoveRowButtons
                  onUp={() => edit.moveRow(openLexeme.id, -1)}
                  onDown={() => edit.moveRow(openLexeme.id, 1)}
                  noun={t("word")}
                />
              </SettingsSheet>
            )}
          </>
        ) : null}

        {currentPage === "concepts" ? (
          <>
            <p className="eyebrow">
              <img
                className="icon-glyph"
                src={`${import.meta.env.BASE_URL}art/icons/lightbulb.png`}
                alt=""
              />{" "}
              {t("Concepts")}
            </p>
            {edit !== null &&
              !edit.canEditLexicon &&
              concepts.some((item) => edit.isLexiconEntry(item.id)) && (
                <p className="status">{SHARED_LEXICON_NOTE}</p>
              )}
            {/* No per-concept `FeedbackWidget` (owner decision, reaffirmed
              2026-09-20 once cards removed the width excuse): 10-13 thumb
              pairs down a page meant to be read is repeated chrome, and the
              unit-level widget on Overview still covers reports. */}
            <ul
              className={
                edit !== null || diff !== null ? "card-list" : "concept-list"
              }
            >
              {concepts.map((item) => (
                <ConceptCard
                  key={item.id}
                  item={item}
                  {...(edit !== null
                    ? {
                        edit,
                        onRemove: () =>
                          removeWithUndo(edit, item.id, t("Concept")),
                        onSettings: () => setExpandedRow(item.id),
                      }
                    : {})}
                  {...(diff !== null ? { diff } : {})}
                />
              ))}
            </ul>
            {edit !== null && (
              <button
                type="button"
                className="editor-add"
                onClick={() => edit.addItem("concept")}
              >
                {t("+ concept")}
              </button>
            )}
            {/* `+ word` lives on whichever page this Book's lexicon actually
              shows up on — a `general` lexicon holds concepts, so its words
              are these rows, not the Vocabulary table's (§2e). Offering it
              on Vocabulary regardless would add a row that vanishes from the
              page you tapped. */}
            {edit !== null &&
              edit.entryKind === "concept" &&
              edit.canEditLexicon && (
                <button
                  type="button"
                  className="editor-add"
                  onClick={edit.addEntry}
                >
                  {t("+ word")}
                </button>
              )}
            {edit !== null && openConcept !== undefined && (
              <SettingsSheet
                title={rowSheetTitle(
                  openConcept.payload.term,
                  t("New concept"),
                )}
                onDismiss={() => setExpandedRow(null)}
              >
                {/* No `MoveRowButtons` here: the card's own rail carries
                  `↑ ↓` again, and two ways to reorder one concept is one
                  more than the sheet is for. Vocabulary's sheet keeps its
                  pair — that page is still a table with a column to
                  squeeze. */}
                <RowExtras item={openConcept} edit={edit} />
              </SettingsSheet>
            )}
          </>
        ) : null}

        {currentPage === "examples" ? (
          <>
            <p className="eyebrow">
              <img
                className="icon-glyph"
                src={`${import.meta.env.BASE_URL}art/icons/beaver_pencil.png`}
                alt=""
              />{" "}
              {t("Examples")}
            </p>
            <ul className="card-list">
              {examples.map((item) => (
                <ExampleCard
                  key={item.id}
                  item={item}
                  lookup={lookup}
                  bookDocId={`topic:${content.topic.id}`}
                  {...(edit !== null
                    ? {
                        edit,
                        onRemove: () =>
                          removeWithUndo(edit, item.id, t("Example")),
                        onSettings: () => setExpandedRow(item.id),
                      }
                    : {})}
                  {...(diff !== null ? { diff } : {})}
                />
              ))}
            </ul>
            {edit !== null && (
              <>
                <button
                  type="button"
                  className="editor-add"
                  onClick={() => edit.addItem("sentence")}
                >
                  {t("+ sentence")}
                </button>
                <button
                  type="button"
                  className="editor-add"
                  onClick={() => edit.addItem("pair")}
                >
                  {t("+ pair")}
                </button>
              </>
            )}
            {edit !== null && openExample !== undefined && (
              <SettingsSheet
                title={rowSheetTitle(
                  itemLabel(openExample),
                  openExample.kind === "sentence"
                    ? t("New sentence")
                    : t("New pair"),
                )}
                onDismiss={() => setExpandedRow(null)}
              >
                <RowExtras item={openExample} edit={edit} />
              </SettingsSheet>
            )}
          </>
        ) : null}

        {currentPage === "check" ? (
          <>
            <p className="eyebrow">{t("Check")}</p>
            <p className="status">
              {checkItemIds.length === 1
                ? t("1 question")
                : t("{n} questions", { n: checkItemIds.length })}
            </p>
            <p className="status">
              {t("answered correctly: {n} / {total}", {
                n:
                  itemLevels === null
                    ? "…"
                    : checkItemIds.filter(
                        (id) => (itemLevels.get(id) ?? 0) >= 1,
                      ).length,
                total: checkItemIds.length,
              })}
            </p>
            <button className="primary" onClick={onCheck}>
              {t("Start check")}
            </button>
          </>
        ) : null}

        {currentPage === "exercises" && diff !== null ? (
          <>
            <p className="eyebrow">{t("Exercises")}</p>
            {/* Read-only and tinted. An exercise has no screen of its own, so
              this is where What-changed lands a changed one (spec 0021-9
              §4). */}
            <ul className="card-list">
              {unit.taskIds.map((taskId) => {
                const task = content.tasks.find((t) => t.id === taskId);
                const items = (task?.itemIds ?? []).flatMap((id) => {
                  const item = itemById.get(id);
                  return item !== undefined ? [item] : [];
                });
                return (
                  <li
                    key={taskId}
                    className={`card padded ${diff.className(taskId) ?? ""}`}
                  >
                    <strong>
                      {task === undefined
                        ? t("an exercise that no longer exists")
                        : exerciseLabel(task.type, items)}
                    </strong>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}

        {currentPage === "exercises" && edit !== null ? (
          <>
            <p className="eyebrow">
              <img
                className="icon-glyph"
                src={`${import.meta.env.BASE_URL}art/icons/beaver_pencil.png`}
                alt=""
              />{" "}
              {t("Exercises")}
            </p>
            {/* Preview first, overrides under it (plan 0026 §8): the page
              stops being a list of things to add and becomes what this
              unit's words can actually be asked, with the authored list as
              the override for the cells where the constructed exercise is
              not what you want. */}
            <CoverageGrid unit={unit} content={content} itemById={itemById} />
            <ul className="card-list">
              {edit.taskIds.map((taskId) => (
                <ExerciseCard
                  key={taskId}
                  taskId={taskId}
                  edit={edit}
                  itemById={itemById}
                  unitItems={items}
                  onDelete={(label) => setPendingTask({ id: taskId, label })}
                />
              ))}
            </ul>
            {/* Unit-level problems land on Overview, but "unit has zero tasks"
              is only actionable here, so it is repeated beside the list it
              is about. */}
            <ProblemMarker problems={edit.entityProblems(unit.id)} />
            <button
              type="button"
              className="editor-add"
              onClick={() => setShowOffers((open) => !open)}
            >
              {t("+ add an exercise")}
            </button>
            {showOffers && (
              <ul className="editor-list exercise-offers">
                {/* Nothing here can produce a publish error (§1a): each row is
                  pre-filled with the items its type accepts, and a type this
                  unit cannot support is greyed with the reason rather than
                  hidden — hiding it would leave the author guessing why
                  Listen never appears. */}
                {exerciseOffers(unit.itemIds, itemById).map((offer, index) => (
                  <OfferRow
                    key={`${offer.type}-${offer.kind ?? index}`}
                    offer={offer}
                    itemById={itemById}
                    onAdd={() => {
                      edit.addTask(offer.type, offer.itemIds);
                      setShowOffers(false);
                    }}
                  />
                ))}
              </ul>
            )}
          </>
        ) : null}
      </div>

      {pendingTask !== null && (
        <ConfirmSheet
          icon="lock_key"
          title={t("Delete this exercise?")}
          body={t("“{label}” will be removed from this unit.", {
            label: pendingTask.label,
          })}
          cancelLabel={t("Keep it")}
          confirmLabel={t("Delete")}
          onCancel={() => setPendingTask(null)}
          onConfirm={() => {
            setPendingTask(null);
            edit?.removeTask(pendingTask.id);
          }}
        />
      )}

      {/* One bar, two jobs (owner request): it walks the trail forward until
          the last content page, where it becomes the Practice launcher —
          `goNext` already treats "past the end" as Practice.
          Hidden in edit mode (spec 0021-6 §1): practising a draft is what
          Preview is for (slice 9), and a Practice button that starts a
          session over half-typed content is a trap. Also hidden on a
          checkOnly unit's last page (the Check): the page's own Start check
          button is the only action there (plan 0027 §12); every earlier
          page still gets this bar as "Next". */}
      {playing && !(checkOnly && atLastPage) && (
        <div className="action-bar unit-practice-bar">
          <div className="action-bar-inner unit-practice-bar-inner">
            <button className="unit-practice-button" onClick={goNext}>
              <span>
                {atLastPage
                  ? infoOnly
                    ? t("Done")
                    : t("Practice")
                  : pageIndex === 0
                    ? t("Start")
                    : t("Next")}
              </span>
              {atLastPage && !infoOnly && (
                <span className="unit-practice-count">{practiceCount}</span>
              )}
            </button>
          </div>
        </div>
      )}

      {openEntryId !== null ? (
        <EntryPopup
          token={openEntryId}
          entryId={openEntryId}
          lookup={lookup}
          onClose={() => setOpenEntryId(null)}
        />
      ) : null}
      {undoMessage !== null && (
        <UndoToast message={undoMessage} onUndo={undo} />
      )}
    </main>
  );
}
