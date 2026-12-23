import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type {
  Change,
  ChangeNote,
  DropReason,
  QuestionOption,
  SourceFile,
} from "@betterbeaver/engine";
import {
  DEFINITION_WORDS,
  bookLanguage,
  checkChanges,
  countWords,
} from "@betterbeaver/engine";
import type { ChatMessage } from "../ai/chat-store";
import { NoteView } from "../components/NoteView";
import type { TapLookup } from "../components/TappableText";
import { locale, t } from "../i18n";
import type { EditSessionValue } from "./edit/EditSessionContext";

/**
 * What the AI suggests to somebody who edits a Book (plan 0030 decision 11):
 * the card in the chat, and the page where each suggestion stands next to the
 * old text. Nothing here writes to the Book. `onAdd` gets what the author
 * keeps, and all of it is one edit.
 */

const icon = (name: string): string =>
  `${import.meta.env.BASE_URL}art/icons/${name}.png`;

function fieldName(change: Extract<Change, { type: "reword" }>): string {
  switch (change.field) {
    case "definition":
      return change.page === "concepts"
        ? t("Definition")
        : change.page === "vocabulary"
          ? t("Meaning")
          : t("Explanation");
    case "example":
      return t("Example");
    case "translation":
      return t("Translation");
    case "goal":
      return t("Goal");
    case "text":
      return t("Text");
  }
}

/** What a change is about, and in a few words what it does. */
function summary(change: Change): { title: string; detail: string } {
  switch (change.type) {
    case "reword": {
      const field = fieldName(change);
      return {
        title: change.title,
        detail:
          change.before === ""
            ? t("{field} added", { field })
            : t("{field}: {before} words to {after}", {
                field,
                before: countWords(change.before),
                after: countWords(change.after),
              }),
      };
    }
    case "addCard":
      return { title: t("New card"), detail: change.term };
    case "addQuestion":
      return { title: t("New question"), detail: change.stem };
    case "addNoteSection":
      return { title: t("New section"), detail: change.heading };
  }
}

const DROPPED: Record<DropReason, string> = {
  missing: t("it’s about something this Book doesn’t have"),
  "not-possible": t("the AI can’t make this kind of change"),
  same: t("it’s in the Book already"),
  words: t("it has a word this Book doesn’t have"),
  problem: t("it wouldn’t work in the Book"),
  outdated: t("the text has changed since"),
};

/** Why the author gets to see fewer suggestions than the AI had. */
function Dropped({ reasons }: { reasons: readonly DropReason[] }) {
  if (reasons.length === 0) {
    return null;
  }
  const why = [...new Set(reasons)].map((reason) => DROPPED[reason]).join("; ");
  return (
    <p className="status">
      {reasons.length === 1
        ? t("1 suggestion left out: {why}.", { why })
        : t("{n} suggestions left out: {why}.", { n: reasons.length, why })}
    </p>
  );
}

/** What the beaver says about its suggestions. */
export function changesHeadline({ text, changes = [], added }: ChatMessage) {
  const n = changes.length;
  if (added !== undefined) {
    return added === 1
      ? t("You added 1 change.")
      : t("You added {n} changes.", { n: added });
  }
  if (n === 0) {
    return text === "" ? t("I have no suggestion for this.") : text;
  }
  return n === 1
    ? t("I have a suggestion. Nothing has changed yet.")
    : t("I have {n} suggestions. Nothing has changed yet.", { n });
}

/** The suggestions as they stand in the chat. */
export function SuggestedChanges({
  message: { changes = [], dropped = [], added },
  onReview,
}: {
  message: ChatMessage;
  /** Absent while the Book can't be changed. */
  onReview: (() => void) | undefined;
}) {
  if (changes.length === 0) {
    return <Dropped reasons={dropped} />;
  }
  return (
    <section className="card chat-card change-list">
      <h2>
        {changes.length === 1
          ? t("1 suggested change")
          : t("{n} suggested changes", { n: changes.length })}
      </h2>
      <ul>
        {changes.map((change, index) => {
          const { title, detail } = summary(change);
          return (
            <li key={index}>
              <strong>{title}</strong>
              <span className="status">{detail}</span>
            </li>
          );
        })}
      </ul>
      <Dropped reasons={dropped} />
      {added === undefined && (
        <div className="grade-buttons">
          <button
            className="primary"
            disabled={onReview === undefined}
            onClick={onReview}
          >
            {changes.length === 1 ? t("Review change") : t("Review changes")}
          </button>
        </div>
      )}
    </section>
  );
}

/** Every suggestion next to what it replaces. The author decides on each. */
export function ReviewChanges({
  draft,
  changes,
  known,
  files,
  used,
  kept,
  onKept,
  lookup,
  showUnit,
  onReword,
  onAdd,
  onBack,
}: {
  draft: EditSessionValue;
  changes: readonly Change[];
  /** The words the chat may use, `null` when the app can't tell. */
  known: ReadonlySet<string> | null;
  /** All the author has added to this Book. */
  files: readonly SourceFile[];
  /** The ids of those the AI had for these suggestions. */
  used: readonly string[];
  /** What the author has decided so far. */
  kept: ReadonlyMap<Change, boolean>;
  onKept: (kept: ReadonlyMap<Change, boolean>) => void;
  /** With the draft's own words in it. */
  lookup: TapLookup;
  /** Whether the chat is about more than one unit. */
  showUnit: boolean;
  /** Asks the AI for another try, in these words. */
  onReword: (wish: string) => void;
  onAdd: (kept: Change[], credits: string[]) => void;
  onBack: () => void;
}) {
  const { book, domain } = draft;
  // Tried again on the draft as it is now: the chat may be from last week.
  const { usable, dropped } = useMemo(
    () => checkChanges(draft, changes, known, files),
    [book, domain, changes, files],
  );
  const chosen = usable
    .filter((entry) => copiedIn(entry.notes) === undefined)
    .map(({ change }) => change)
    .filter((change) => kept.get(change) === true);
  const credits = files
    .filter(({ id, credit }) => credit !== "" && used.includes(id))
    .map(({ credit }) => t("Source, reworded: {credit}", { credit }))
    .filter((line) => !draft.content.topic.description.includes(line));
  const [named, setNamed] = useState(true);
  const isPrivate = draft.mode === "private";
  const n = chosen.length;

  useEffect(() => {
    // The chat was scrolled to its end.
    window.scrollTo?.(0, 0);
  }, []);

  return (
    <>
      <header className="screen-header">
        <button className="plain exit" aria-label={t("Back")} onClick={onBack}>
          <img className="icon-glyph" src={icon("arrow_W")} alt="" />
        </button>
        <h1>
          {usable.length === 1
            ? t("Review 1 change")
            : t("Review {n} changes", { n: usable.length })}
        </h1>
      </header>
      <Dropped reasons={dropped} />
      {usable.length === 0 && (
        <p>{t("None of these suggestions fits the Book any more.")}</p>
      )}
      <ul className="card-list change-review">
        {usable.map(({ change, notes }, index) => (
          <li key={index}>
            <ChangeCard
              change={change}
              notes={notes}
              draft={draft}
              lookup={lookup}
              showUnit={showUnit}
              kept={kept.get(change)}
              onChoose={(keep) => onKept(new Map(kept).set(change, keep))}
              onReword={onReword}
            />
          </li>
        ))}
        {usable.length > 0 && credits.length > 0 && (
          <li>
            <section className="card" aria-label={t("Name the source")}>
              <h2>{t("Name the source")}</h2>
              <p className="status">
                {t(
                  "The AI had this text for its suggestions, and its licence asks for a credit. It goes into the Book’s description.",
                )}
              </p>
              <ins className="diff-new" aria-label={t("Suggested")}>
                {credits.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </ins>
              <KeepOrSkip kept={named} onChoose={setNamed} />
            </section>
          </li>
        )}
      </ul>
      {usable.length > 0 && (
        <div className="action-bar">
          <div className="action-bar-inner">
            <button
              className="primary"
              disabled={n === 0}
              onClick={() => onAdd(chosen, named ? credits : [])}
            >
              {isPrivate
                ? n === 1
                  ? t("Add 1 change to the Book")
                  : t("Add {n} changes to the Book", { n })
                : n === 1
                  ? t("Add 1 change to the draft")
                  : t("Add {n} changes to the draft", { n })}
            </button>
            <p className="setting-hint">
              {isPrivate
                ? t("You can undo this right after.")
                : draft.mode === "propose"
                  ? t("Nobody sees them until you send your suggestion.")
                  : t("Learners see nothing until you publish.")}
            </p>
          </div>
        </div>
      )}
    </>
  );
}

const KIND: Record<Change["page"], string> = {
  overview: t("Unit"),
  theory: t("Note"),
  concepts: t("Card"),
  vocabulary: t("Word"),
  examples: t("Example"),
  check: t("Question|noun"),
  exercises: t("Question|noun"),
};

function ChangeCard({
  change,
  notes,
  draft,
  lookup,
  showUnit,
  kept,
  onChoose,
  onReword,
}: {
  change: Change;
  notes: readonly ChangeNote[];
  draft: EditSessionValue;
  lookup: TapLookup;
  showUnit: boolean;
  kept: boolean | undefined;
  onChoose: (keep: boolean) => void;
  onReword: (wish: string) => void;
}) {
  const copied = copiedIn(notes);
  const title = change.type === "reword" ? change.title : summary(change).title;
  const unit = draft.content.units.find(({ id }) => id === change.unitId);
  const right =
    change.type === "addQuestion"
      ? change.options.filter(({ correct }) => correct).length
      : 0;
  const about = [
    ...(showUnit && unit !== undefined ? [unit.title] : []),
    ...(change.type === "reword"
      ? [KIND[change.page], fieldName(change)]
      : change.type === "addNoteSection"
        ? [t("After “{title}”", { title: change.title })]
        : [
            ...(change.type === "addQuestion"
              ? [
                  right === 1
                    ? t("One right answer")
                    : t("{n} right answers", { n: right }),
                ]
              : []),
            t("Marked “AI-generated”"),
          ]),
  ].join(" · ");
  return (
    <section className="card" aria-label={title}>
      <h2>{title}</h2>
      <p className="status">{about}</p>
      {change.type === "reword" && change.before !== "" && (
        <del className="diff-old" aria-label={t("Before")}>
          <Written change={change} text={change.before} lookup={lookup} />
        </del>
      )}
      <ins className="diff-new" aria-label={t("Suggested")}>
        <Suggested change={change} lookup={lookup} />
      </ins>
      {notes.map((note, index) => (
        <Note key={index} note={note} lookup={lookup} />
      ))}
      {copied === undefined ? (
        <KeepOrSkip kept={kept} onChoose={onChoose} />
      ) : (
        <div className="change-choice">
          <button
            // The passage itself stays out of it: the next request may go to
            // another model than the one that wrote it.
            onClick={() =>
              onReword(
                t(
                  "Make your suggestion for “{title}” again, in new words. It was too close to a source.",
                  { title: change.title },
                ),
              )
            }
          >
            {t("Reword")}
          </button>
          <button aria-pressed={kept === false} onClick={() => onChoose(false)}>
            {t("Skip")}
          </button>
        </div>
      )}
    </section>
  );
}

const copiedIn = (
  notes: readonly ChangeNote[],
): Extract<ChangeNote, { kind: "copied" }> | undefined =>
  notes.find((note) => note.kind === "copied");

const KeepOrSkip = ({
  kept,
  onChoose,
}: {
  kept: boolean | undefined;
  onChoose: (keep: boolean) => void;
}) => (
  <div className="change-choice">
    <button aria-pressed={kept === true} onClick={() => onChoose(true)}>
      {t("Keep")}
    </button>
    <button aria-pressed={kept === false} onClick={() => onChoose(false)}>
      {t("Skip")}
    </button>
  </div>
);

function Suggested({
  change,
  lookup,
}: {
  change: Change;
  lookup: TapLookup;
}): ReactNode {
  switch (change.type) {
    case "reword":
      return <Written change={change} text={change.after} lookup={lookup} />;
    case "addNoteSection":
      return (
        <Written
          change={change}
          text={`## ${change.heading}\n\n${change.text}`}
          lookup={lookup}
        />
      );
    case "addCard":
      return (
        <>
          <p>
            <strong>{change.term}</strong>
          </p>
          <p>{change.definition}</p>
          {change.example !== "" && (
            <p>
              {t("Example")}: {change.example}
            </p>
          )}
        </>
      );
    case "addQuestion":
      return (
        <>
          <p>
            <strong>{change.stem}</strong>
          </p>
          <ul className="change-options">
            {change.options.map((option, index) => (
              <Option key={index} option={option} />
            ))}
          </ul>
        </>
      );
  }
}

/** A note's text looks as it does in the Book, everything else is plain. */
function Written({
  change,
  text,
  lookup,
}: {
  change: Change;
  text: string;
  lookup: TapLookup;
}) {
  return change.type === "addNoteSection" || change.page === "theory" ? (
    // No pictures in it, so the Book's id has nothing to look up.
    <NoteView markdown={text} bookId="" lookup={lookup} />
  ) : (
    <p>{text}</p>
  );
}

const Option = ({
  option: { text, correct, why },
}: {
  option: QuestionOption;
}) => (
  <li>
    {correct ? (
      <strong>
        <span aria-hidden="true">✓ </span>
        {text} <span className="chat-spoken">({t("right")})</span>
      </strong>
    ) : (
      text
    )}
    {why !== "" && <span className="status">{why}</span>}
  </li>
);

function Note({ note, lookup }: { note: ChangeNote; lookup: TapLookup }) {
  const [fine, text] = ((): [boolean, string] => {
    switch (note.kind) {
      case "length":
        return note.fits
          ? [true, t("{n} words, fits as an answer option", { n: note.words })]
          : [
              false,
              t("{n} words, too long as an answer option. Up to {most} fit.", {
                n: note.words,
                most: DEFINITION_WORDS,
              }),
            ];
      case "explained":
        return note.all
          ? [true, t("Has a right and a wrong option, each explained")]
          : [false, t("Not every option is explained")];
      case "copied":
        return [
          false,
          t("{n} words in a row match “{title}”: “{passage}”", {
            n: note.words,
            title: note.from,
            passage: note.passage,
          }),
        ];
      case "unchecked-words":
        return [
          false,
          t("The app can’t check the {language} words in it.", {
            language: bookLanguage(lookup.domainContent, locale) ?? "",
          }),
        ];
    }
  })();
  return (
    <p className={fine ? "change-note fine" : "change-note"}>
      <span aria-hidden="true">{fine ? "✓" : "!"}</span> {text}
    </p>
  );
}
