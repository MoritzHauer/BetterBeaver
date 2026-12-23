import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import type {
  SourceFile,
  SourceLicence,
  SourceUse,
} from "@betterbeaver/engine";
import {
  SOURCE_LICENCES,
  SOURCE_RULES,
  countWords,
  mayUseSource,
  sourcePassages,
} from "@betterbeaver/engine";
import { ConfirmSheet } from "../components/Sheet";
import { LICENCE_NAMES } from "../components/SourceSheet";
import {
  MOST_BYTES,
  decodeText,
  deleteSourceFile,
  newSourceId,
  readSourceFiles,
  saveSourceFile,
} from "../content/source-files";
import { t } from "../i18n";

/**
 * The texts a user keeps next to a Book for more context (plan 0030 step 4).
 * Every file says whose text it is, and `sourceRules.ts` says what follows
 * from that. The user reads both before a file is saved.
 */

const icon = (name: string): string =>
  `${import.meta.env.BASE_URL}art/icons/${name}.png`;

type Draft = Omit<SourceFile, "id" | "bookId" | "addedAt"> & {
  /** Set when only the licence of a saved file changes. */
  saved?: SourceFile;
  /** The name of the picked file. Its text isn't put into the text field: a
   * phone chokes on a book in there. */
  picked?: string;
};
const EMPTY: Draft = {
  title: "",
  text: "",
  licence: "protected",
  allows: [],
  credit: "",
};

type Step = "list" | "add" | "licence" | SourceFile;

export function SourcesScreen({
  bookId,
  bookTitle,
  isPrivate,
  named,
  onBack,
}: {
  bookId: string;
  bookTitle: string;
  isPrivate: boolean;
  /** The sources the Book itself names. Only for who edits it: to others it
   * would look like a request to get a copy of them. */
  named: readonly string[];
  onBack: () => void;
}) {
  const [files, setFiles] = useState<SourceFile[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("list");
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [deleting, setDeleting] = useState(false);

  async function load(): Promise<void> {
    try {
      setFiles(await readSourceFiles(bookId));
    } catch {
      setProblem(t("Your source files couldn’t be read. Reload the app."));
    }
  }
  useEffect(() => {
    void load();
  }, [bookId]);
  useEffect(() => {
    window.scrollTo?.(0, 0);
  }, [step]);

  function add(title: string): void {
    setDraft({ ...EMPTY, title });
    setProblem(null);
    setStep("add");
  }

  async function save(): Promise<void> {
    const { title, text, licence, allows, credit } = draft;
    const file: SourceFile = {
      id: newSourceId(bookId),
      bookId,
      addedAt: Date.now(),
      ...draft.saved,
      title: title.trim(),
      text,
      licence,
      allows,
      credit: licence === "free" ? credit.trim() : "",
    };
    setProblem(null);
    try {
      await saveSourceFile(file);
    } catch {
      setProblem(
        t("The file couldn’t be saved. There may be no space left for it."),
      );
      return;
    }
    await load();
    setStep("list");
  }

  async function remove(file: SourceFile): Promise<void> {
    setDeleting(false);
    try {
      await deleteSourceFile(file.id);
    } catch {
      setProblem(t("The file couldn’t be deleted. Try again."));
      return;
    }
    await load();
    setStep("list");
  }

  const back =
    step === "list"
      ? onBack
      : step === "licence"
        ? () => setStep(draft.saved ?? "add")
        : () => setStep("list");
  const alert = problem !== null && (
    <p className="error-text" role="alert">
      {problem}
    </p>
  );

  let body: ReactNode;
  if (step === "add") {
    body = (
      <AddText
        draft={draft}
        onChange={setDraft}
        onCancel={back}
        onNext={() => setStep("licence")}
      />
    );
  } else if (step === "licence") {
    body = (
      <Licence
        draft={draft}
        isPrivate={isPrivate}
        problem={alert}
        onChange={setDraft}
        onCancel={() => setStep(draft.saved ?? "list")}
        onSave={() => void save()}
      />
    );
  } else if (step !== "list") {
    body = (
      <>
        <h1>{step.title}</h1>
        <p className="status">{about(step)}</p>
        {step.credit !== "" && (
          <p>{t("Source: {credit}", { credit: step.credit })}</p>
        )}
        <div className="grade-buttons">
          <button
            onClick={() => {
              setDraft({ ...step, saved: step });
              setStep("licence");
            }}
          >
            {t("Change licence")}
          </button>
          <button onClick={() => setDeleting(true)}>{t("Delete")}</button>
        </div>
        {alert}
        <FileText file={step} />
        {deleting && (
          <ConfirmSheet
            icon="book_back"
            title={t("Delete this file?")}
            body={t(
              "“{title}” is deleted from this device. The Book stays as it is.",
              { title: step.title },
            )}
            cancelLabel={t("Keep it")}
            confirmLabel={t("Delete")}
            onCancel={() => setDeleting(false)}
            onConfirm={() => void remove(step)}
          />
        )}
      </>
    );
  } else {
    const missing = named.filter(
      (title, index) =>
        title.trim() !== "" &&
        named.indexOf(title) === index &&
        files?.some((file) => file.title === title) === false,
    );
    body = (
      <>
        <h1>{t("Source files")}</h1>
        <p>
          {t(
            "Texts of your own choice that give the AI more to go on when you ask about “{title}”.",
            { title: bookTitle },
          )}
        </p>
        {alert}
        <ul className="source-list">
          {files?.map((file) => (
            <li key={file.id}>
              <div>
                <strong>{file.title}</strong>
                <span className="status">{about(file)}</span>
              </div>
              <button
                aria-label={t("Open “{title}”", { title: file.title })}
                onClick={() => {
                  setProblem(null);
                  setStep(file);
                }}
              >
                {t("Open")}
              </button>
            </li>
          ))}
          {missing.map((title) => (
            <li key={title}>
              <div>
                <strong>{title}</strong>
                <span className="status">{t("No file added")}</span>
              </div>
              <button
                aria-label={t("Add a file for “{title}”", { title })}
                onClick={() => add(title)}
              >
                {t("Add file")}
              </button>
            </li>
          ))}
        </ul>
        <button className="primary" onClick={() => add("")}>
          {t("+ source file")}
        </button>
        <p className="chat-notice">
          <img className="icon-glyph" src={icon("lock_key")} alt="" />
          <span>
            {t(
              "Files stay on this device and are never published with the Book. The licence you pick decides whether parts of them may go to an online AI.",
            )}
          </span>
        </p>
      </>
    );
  }

  return (
    <main className="sources-screen">
      <header className="screen-header">
        <button className="plain exit" aria-label={t("Back")} onClick={back}>
          <img className="icon-glyph" src={icon("arrow_W")} alt="" />
        </button>
      </header>
      {body}
    </main>
  );
}

const about = (file: SourceFile): string =>
  `${LICENCE_NAMES[file.licence]} · ${
    mayUseSource(file, "online")
      ? t("online AI may read it")
      : t("never sent to online AI")
  }`;

function FileText({ file }: { file: SourceFile }) {
  const passages = sourcePassages(file);
  return (
    <div className="source-text">
      {passages.map(({ id, section, text }, index) => (
        <section key={id}>
          {section !== "" && section !== passages[index - 1]?.section && (
            <h2>{section}</h2>
          )}
          {text.split("\n").map((paragraph, at) => (
            <p key={at}>{paragraph}</p>
          ))}
        </section>
      ))}
    </div>
  );
}

function AddText({
  draft,
  onChange,
  onCancel,
  onNext,
}: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  onCancel: () => void;
  onNext: () => void;
}) {
  const { picked } = draft;
  const [problem, setProblem] = useState<string | null>(null);

  async function pick(file: File): Promise<void> {
    setProblem(null);
    const tooBig = file.size > MOST_BYTES;
    const text = tooBig
      ? null
      : decodeText(new Uint8Array(await file.arrayBuffer()));
    if (text === null) {
      setProblem(
        tooBig
          ? t("This file is too big. The app takes up to 2 MB of text.")
          : t("This isn’t a text file. Save it as Markdown or plain text."),
      );
      return;
    }
    onChange({
      ...draft,
      picked: file.name,
      text,
      title:
        draft.title.trim() === ""
          ? file.name.replace(/\.[^.]+$/, "")
          : draft.title,
    });
  }

  function next(): void {
    if (new Blob([draft.text]).size > MOST_BYTES) {
      setProblem(t("This text is too long. The app takes up to 2 MB of text."));
    } else if (sourcePassages({ ...draft, id: "" }).length === 0) {
      setProblem(t("There is no text in it."));
    } else {
      onNext();
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        next();
      }}
    >
      <h1>{t("Add a source file")}</h1>
      <p>{t("It’s saved on this device only.")}</p>
      <label className="source-pick">
        <img src={icon("book_front")} alt="" />
        <strong>{picked ?? t("Choose a file")}</strong>
        <span className="status">
          {picked === undefined
            ? t("Markdown or plain text")
            : t("{n} words", { n: countWords(draft.text) })}
        </span>
        <input
          type="file"
          aria-label={t("Choose a file")}
          accept=".md,.markdown,.txt,text/plain,text/markdown"
          onChange={(event) => {
            const [file] = event.target.files ?? [];
            // The same file can be picked again after it was changed.
            event.target.value = "";
            if (file !== undefined) {
              void pick(file);
            }
          }}
        />
      </label>
      {picked === undefined && (
        <label className="field">
          {t("Or paste text")}
          <textarea
            rows={5}
            placeholder={t("Paste a chapter or your own notes")}
            value={draft.text}
            onChange={(event) =>
              onChange({ ...draft, text: event.target.value })
            }
          />
        </label>
      )}
      <label className="field">
        {t("Name")}
        <input
          type="text"
          autoComplete="off"
          value={draft.title}
          onChange={(event) =>
            onChange({ ...draft, title: event.target.value })
          }
        />
      </label>
      {problem !== null && (
        <p className="error-text" role="alert">
          {problem}
        </p>
      )}
      <div className="sheet-actions">
        <button type="button" onClick={onCancel}>
          {t("Cancel")}
        </button>
        <button
          className="primary"
          disabled={draft.text.trim() === "" || draft.title.trim() === ""}
        >
          {t("Next: licence")}
        </button>
      </div>
    </form>
  );
}

const CHOICES: Record<SourceLicence, { name: string; hint: string }> = {
  protected: {
    name: t("Protected, or I’m not sure"),
    hint: t("Most books, textbooks and websites"),
  },
  own: {
    name: t("I wrote it myself"),
    hint: t("And I haven’t given the rights to a publisher"),
  },
  free: {
    name: t("Free to use"),
    hint: t("Public domain, CC0 or CC BY"),
  },
  cc: {
    name: t("Another Creative Commons licence"),
    hint: t("Its name contains SA, NC or ND"),
  },
  permission: {
    name: t("I have written permission"),
    hint: t("From the author or publisher"),
  },
};

const MAY: Record<SourceLicence, readonly string[]> = {
  protected: [
    t(
      "You may copy parts of a text, such as a chapter, for your own private use. Copies for work or for earning money need permission.",
    ),
    t(
      "Without permission you may not copy a whole book or magazine, get around copy protection, use a copy that is obviously illegal, or pass your copy on.",
    ),
  ],
  own: [
    t(
      "You decide what happens with it. If a publisher has the rights, pick “Protected”.",
    ),
  ],
  free: [
    t(
      "You may use it, change it and pass it on. CC BY asks you to name the author, link the licence and say that you changed the text. The app shows your credit line with every answer that cites the file.",
    ),
  ],
  cc: [
    t("Use it for your own study."),
    t(
      "Passing it on has conditions: SA asks for the same licence, NC rules out commercial use, ND rules out changed versions. So the app keeps it out of public Books.",
    ),
  ],
  permission: [
    t(
      "You may do what the permission says and nothing more. Tick above what it covers, and keep it.",
    ),
  ],
};

const READ_MORE: Partial<
  Record<SourceLicence, { href: string; name: string }>
> = {
  protected: {
    href: "https://www.gesetze-im-internet.de/urhg/__53.html",
    name: t("The law: § 53 UrhG"),
  },
  free: {
    href: "https://creativecommons.org/licenses/by/4.0/",
    name: t("The licence: CC BY 4.0"),
  },
};

function Licence({
  draft,
  isPrivate,
  problem,
  onChange,
  onCancel,
  onSave,
}: {
  draft: Draft;
  isPrivate: boolean;
  problem: ReactNode;
  onChange: (draft: Draft) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const { licence, allows, credit, saved } = draft;
  const [agreed, setAgreed] = useState(false);
  // CC BY needs a name, the other two free kinds don't. Asked, because an
  // empty field alone can't tell "nobody" from "forgotten".
  const [nobody, setNobody] = useState(
    saved?.licence === "free" && saved.credit === "",
  );
  const [saving, setSaving] = useState(false);
  useEffect(() => setSaving(false), [problem]);
  const ready =
    agreed && (licence !== "free" || nobody || credit.trim() !== "");
  const more = READ_MORE[licence];

  const rule = (text: string, use?: SourceUse): ReactNode => {
    const says = use === undefined || SOURCE_RULES[licence][use];
    return says === "ask" && use !== undefined ? (
      <li>
        <label>
          <span>{text}</span>
          <input
            type="checkbox"
            checked={allows.includes(use)}
            onChange={(event) =>
              onChange({
                ...draft,
                allows: event.target.checked
                  ? [...allows, use]
                  : allows.filter((other) => other !== use),
              })
            }
          />
        </label>
      </li>
    ) : (
      <li>
        <span>{text}</span>
        <strong className={says === true ? "yes" : "no"}>
          {says === true ? t("Yes") : t("No")}
        </strong>
      </li>
    );
  };

  return (
    <>
      <h1>{t("Whose text is this?")}</h1>
      <p>
        {t(
          "This decides what the app does with “{title}”. If you’re not sure, leave it on “Protected”.",
          { title: draft.title.trim() },
        )}
      </p>
      <fieldset className="source-licences">
        <legend className="chat-spoken">{t("Whose text is this?")}</legend>
        {SOURCE_LICENCES.map((name) => (
          <label key={name} className="ai-model">
            <input
              type="radio"
              name="licence"
              checked={licence === name}
              onChange={() => {
                // What was ticked was about the other choice.
                onChange({ ...draft, licence: name, allows: [] });
                setAgreed(false);
              }}
            />
            <span>
              <strong>{CHOICES[name].name}</strong>
              <span className="status">{CHOICES[name].hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {licence === "free" && (
        <>
          <label className="field">
            {t("Credit line")}
            <input
              type="text"
              autoComplete="off"
              disabled={nobody}
              placeholder={t("“Title” by author, link, CC BY 4.0")}
              value={nobody ? "" : credit}
              onChange={(event) =>
                onChange({ ...draft, credit: event.target.value })
              }
            />
          </label>
          <label className="ai-model">
            <input
              type="checkbox"
              checked={nobody}
              onChange={(event) => {
                setNobody(event.target.checked);
                onChange({ ...draft, credit: "" });
              }}
            />
            <span>
              {t("It’s public domain or CC0, so nobody has to be named")}
            </span>
          </label>
        </>
      )}
      <section className="card chat-card source-rules">
        <h2>{t("What the app will do")}</h2>
        <ul>
          {rule(t("Answer from it on this device"))}
          {rule(t("Send parts of it to an online AI you turned on"), "online")}
          {isPrivate
            ? rule(t("Use its facts for changes to this private Book"))
            : rule(
                t("Use its facts for changes to this public Book"),
                "publicBook",
              )}
          {isPrivate &&
            rule(t("Put it into the file when you export the Book"), "export")}
        </ul>
      </section>
      <h2>{t("What you may do")}</h2>
      {MAY[licence].map((text) => (
        <p key={text}>{text}</p>
      ))}
      <p className="status">
        {t("General information on German law, not legal advice.")}{" "}
        {more !== undefined && (
          <a href={more.href} target="_blank" rel="noreferrer">
            {more.name}
          </a>
        )}
      </p>
      <label className="ai-model consent-check">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(event) => setAgreed(event.target.checked)}
        />
        <strong>{t("I got this text legally and will keep to this")}</strong>
      </label>
      {problem}
      <div className="sheet-actions">
        <button onClick={onCancel}>{t("Cancel")}</button>
        <button
          className="primary"
          disabled={!ready || saving}
          onClick={() => {
            setSaving(true);
            onSave();
          }}
        >
          {saved === undefined ? t("Add file") : t("Save")}
        </button>
      </div>
    </>
  );
}
