import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Content } from "@betterbeaver/schema";
import type { AiModel, ChatScope, Passage } from "@betterbeaver/engine";
import {
  NOT_COVERED,
  addWords,
  bookLanguage,
  bookWords,
  buildAnswerRequest,
  buildPassages,
  copyText,
  isForeignWord,
  languageName,
  readAnswer,
  scopeTitle,
} from "@betterbeaver/engine";
import type { ChatMessage } from "../ai/chat-store";
import { chatId, deleteChat, readChat, saveChat } from "../ai/chat-store";
import { prepareModel, readCheck, useModels } from "../ai/choice";
import { ProgressBar } from "../components/ProgressBar";
import { ConfirmSheet, Sheet } from "../components/Sheet";
import type { TapLookup } from "../components/TappableText";
import { TappableText } from "../components/TappableText";
import { isOffline } from "../offline";

const icon = (name: string): string =>
  `${import.meta.env.BASE_URL}art/icons/${name}.png`;

/** What another app may take: they all read far more than a model that runs
 * on the device. */
const COPY_TOKENS = 30_000;

const plural = (count: number, one: string): string =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

/** "5 cards, 1 note": what the answers can draw on. */
function knows(passages: readonly Passage[], language: boolean): string {
  const count = (kind: Passage["kind"]): number =>
    passages.filter((passage) => passage.kind === kind).length;
  const notes = new Set(
    passages
      .filter((passage) => passage.kind === "note")
      .map((passage) => passage.id.split("#")[0]),
  ).size;
  return [
    [count("card"), language ? "word" : "card"] as const,
    [count("sentence"), "example"] as const,
    [count("question"), "question"] as const,
    [notes, "note"] as const,
  ]
    .filter(([number]) => number > 0)
    .map(([number, name]) => plural(number, name))
    .join(", ");
}

/**
 * The AI chat about a unit, a lesson or a Book (plan 0029, spec 0029-1). It
 * never names a model: which one answers is `ai/choice.ts`' business.
 */
export function ChatScreen({
  content,
  lookup,
  scope,
  noteMarkdown,
  isPrivate,
  onOpen,
  onSettings,
  onPrivacy,
  onBack,
}: {
  content: Content;
  lookup: TapLookup;
  scope: ChatScope;
  noteMarkdown: (stem: string) => string | undefined;
  /** A private Book may hold material that must not be passed on. */
  isPrivate: boolean;
  /** Shows a source where it belongs, in its unit. */
  onOpen: (passage: Passage) => void;
  onSettings: () => void;
  onPrivacy: () => void;
  onBack: () => void;
}) {
  const { entries, current, refresh } = useModels();
  const { lessonId, unitId } = scope;
  const passages = useMemo(
    () => buildPassages(content, { lessonId, unitId }, noteMarkdown),
    [content, lessonId, unitId, noteMarkdown],
  );
  const title = scopeTitle(content, scope);
  const covers =
    unitId !== undefined ? "unit" : lessonId !== undefined ? "lesson" : "Book";

  let body: ReactNode;
  if (title === undefined) {
    body = <p>This part of the Book isn&rsquo;t there any more.</p>;
  } else if (entries === null) {
    body = <p>Loading&hellip;</p>;
  } else if (current?.status.state === "ready") {
    body = (
      <Chat
        key={chatId(content.topic.id, scope)}
        id={chatId(content.topic.id, scope)}
        model={current.model}
        content={content}
        lookup={lookup}
        title={title}
        covers={covers}
        passages={passages}
        noteMarkdown={noteMarkdown}
        onOpen={onOpen}
        onSettings={onSettings}
      />
    );
  } else {
    const copy = (
      <CopyCard
        isPrivate={isPrivate}
        covers={covers}
        textFor={(question) =>
          copyText(
            buildAnswerRequest({
              title,
              passages,
              history: [],
              question,
              domain: lookup.domainContent,
              contextTokens: COPY_TOKENS,
            }).request,
          )
        }
      />
    );
    body =
      current === undefined || current.status.state === "unavailable" ? (
        <>
          <img
            className="chat-art"
            src={icon("beaver_sleeping_floating")}
            alt=""
          />
          <h1>No AI model runs on this device yet</h1>
          <p>
            {current?.status.state === "unavailable"
              ? current.status.reason
              : null}{" "}
            The rest of the Book works as before.
          </p>
          {copy}
        </>
      ) : (
        <>
          <img className="chat-art" src={icon("beaver_chatting")} alt="" />
          <h1>Get the AI model</h1>
          <p>It answers from this Book. You download it once.</p>
          <DownloadCard
            model={current.model}
            started={current.status.state === "downloading"}
            onReady={refresh}
          />
          {copy}
          <button className="plain chat-not-now" onClick={onBack}>
            Not now
          </button>
          <p className="setting-hint">
            Whoever hosts the download sees your IP address.{" "}
            <button className="plain link-button" onClick={onPrivacy}>
              Datenschutz
            </button>
          </p>
        </>
      );
  }

  return (
    <main className="chat-screen">
      <header className="screen-header">
        <button className="plain exit" aria-label="Back" onClick={onBack}>
          <img className="icon-glyph" src={icon("arrow_W")} alt="" />
        </button>
        {title !== undefined && current?.status.state === "ready" && (
          <div>
            <h1>Ask the beaver</h1>
            <p className="status">
              {title}
              {" · knows "}
              {knows(
                passages,
                bookLanguage(lookup.domainContent) !== undefined,
              )}
            </p>
          </div>
        )}
      </header>
      {body}
    </main>
  );
}

function DownloadCard({
  model,
  started,
  onReady,
}: {
  model: AiModel;
  /** The browser is already downloading it, from an earlier visit. */
  started: boolean;
  onReady: () => void;
}) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function download(): Promise<void> {
    const mine = new AbortController();
    controller.current = mine;
    setError(null);
    setProgress(0);
    try {
      await prepareModel(model, setProgress, mine.signal);
      onReady();
    } catch (reason) {
      if (!mine.signal.aborted) {
        setProgress(null);
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    }
  }

  const offline = isOffline();
  return (
    <section className="card chat-card">
      <h2>
        On this device <ExperimentalBadge id={model.id} />
      </h2>
      <p>
        Nothing you ask leaves this device, and it works offline. Small models
        make more mistakes.
      </p>
      <p className="status">{model.about}</p>
      {progress === null ? (
        <button
          className="primary"
          disabled={offline}
          onClick={() => void download()}
        >
          {started ? "Continue the download" : "Download"}
        </button>
      ) : (
        <>
          <ProgressBar value={progress} max={1} />
          <p className="status">
            {progress < 1
              ? `${Math.floor(progress * 100)}% downloaded`
              : "Getting ready…"}
          </p>
        </>
      )}
      {offline && (
        <p className="setting-hint">
          Offline mode is on. Turn it off in Settings to download the model.
        </p>
      )}
      {error !== null && <p className="error-text">{error}</p>}
    </section>
  );
}

/** The way to ask on a device that has no model: the user takes the question
 * and the material to an app of their own. */
function CopyCard({
  isPrivate,
  covers,
  textFor,
}: {
  isPrivate: boolean;
  covers: string;
  textFor: (question: string) => string;
}) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<string | null>(null);
  return (
    <section className="card chat-card">
      <h2>Copy it to another AI app</h2>
      <p>
        We add this {covers}&rsquo;s cards and notes to your question. The other
        app gets all of it, and its own rules apply.
      </p>
      {isPrivate && (
        <p>
          <strong>This is a private Book.</strong> Only pass its content on if
          you&rsquo;re allowed to.
        </p>
      )}
      <textarea
        aria-label="Your question"
        placeholder="Your question"
        rows={2}
        value={question}
        onChange={(event) => {
          setQuestion(event.target.value);
          setResult(null);
        }}
      />
      <div className="grade-buttons">
        <button
          disabled={question.trim() === ""}
          onClick={() =>
            void navigator.clipboard
              .writeText(textFor(question.trim()))
              .then(() => setResult("Copied. Paste it into the other app."))
              .catch(() => setResult("Your browser didn’t allow copying."))
          }
        >
          Copy question and {covers}
        </button>
      </div>
      <p className="status" role="status">
        {result}
      </p>
    </section>
  );
}

/** Shown until the model has passed the check on this device. */
export function ExperimentalBadge({ id }: { id: string }) {
  return readCheck(id)?.passed === true ? null : (
    <span className="chat-badge">Experimental</span>
  );
}

function Chat({
  id,
  model,
  content,
  lookup,
  title,
  covers,
  passages,
  noteMarkdown,
  onOpen,
  onSettings,
}: {
  id: string;
  model: AiModel;
  content: Content;
  lookup: TapLookup;
  title: string;
  covers: string;
  passages: Passage[];
  noteMarkdown: (stem: string) => string | undefined;
  onOpen: (passage: Passage) => void;
  onSettings: () => void;
}) {
  const domain = lookup.domainContent;
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [draft, setDraft] = useState("");
  // The answer while it is being written; `null` when none is.
  const [arriving, setArriving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const [source, setSource] = useState<Passage | null>(null);
  const [startingOver, setStartingOver] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const words = useMemo(
    () => bookWords(content, domain, noteMarkdown),
    [content, domain, noteMarkdown],
  );
  const language = bookLanguage(domain);

  useEffect(() => {
    let live = true;
    void readChat(id).then((saved) => {
      if (live) {
        setMessages(saved);
      }
    });
    return () => {
      live = false;
      controller.current?.abort();
    };
  }, [id]);

  const length = messages?.length ?? 0;
  useEffect(() => {
    if (length > 0) {
      // Not in jsdom, which has no layout to scroll.
      end.current?.scrollIntoView?.({ block: "end" });
    }
  }, [length, arriving === null]);

  function keep(next: ChatMessage[]): void {
    setMessages(next);
    saveChat(id, next).then(
      () => setUnsaved(false),
      () => setUnsaved(true),
    );
  }

  async function ask(text: string): Promise<void> {
    const question = text.trim();
    if (question === "" || messages === null || arriving !== null) {
      return;
    }
    const mine = new AbortController();
    controller.current = mine;
    const asked: ChatMessage[] = [
      ...messages,
      { role: "user", text: question },
    ];
    setMessages(asked);
    setDraft("");
    setError(null);
    setArriving("");

    let sent: Passage[] = [];
    const known = addWords(
      words,
      asked
        .filter(({ role }) => role === "user")
        .map((message) => message.text),
    );
    let raw = "";
    let failure: string | null = null;
    try {
      const built = buildAnswerRequest({
        title,
        passages,
        history: messages,
        question,
        domain,
        contextTokens: await model.contextTokens(),
      });
      sent = built.passages;
      raw = await model.answer(
        built.request,
        (soFar) => {
          raw = soFar;
          if (!mine.signal.aborted) {
            setArriving(readAnswer(soFar, sent, known, true).text);
          }
        },
        mine.signal,
      );
    } catch (reason) {
      if (!mine.signal.aborted) {
        failure = reason instanceof Error ? reason.message : String(reason);
      }
    }
    if (mine !== controller.current) {
      // The screen is gone, or the chat was started over.
      return;
    }
    controller.current = null;
    setArriving(null);
    // Stopping cuts a word or a citation in half like a pause does.
    const answer = readAnswer(raw, sent, known, mine.signal.aborted);
    if (failure !== null || answer.text === "") {
      // Nothing came of it, so the question goes back to where it can be
      // sent again instead of standing there unanswered.
      setMessages(messages);
      setDraft(question);
      setError(
        failure === null
          ? mine.signal.aborted
            ? null
            : "The model gave no answer. Try asking it another way."
          : `The model couldn’t answer: ${failure}`,
      );
      return;
    }
    keep([
      ...asked,
      {
        role: "assistant",
        text: answer.text,
        sourceIds: answer.sources.map((passage) => passage.id),
        ...(answer.replaced > 0 ? { replaced: answer.replaced } : {}),
        ...(mine.signal.aborted ? { stopped: true } : {}),
      },
    ]);
  }

  function startOver(): void {
    const running = controller.current;
    controller.current = null;
    running?.abort();
    setStartingOver(false);
    setArriving(null);
    setError(null);
    setMessages([]);
    deleteChat(id).catch(() => setUnsaved(true));
  }

  const cards = passages.filter((passage) => passage.kind === "card");
  const suggestions = [
    `Explain this ${covers} simply`,
    "Quiz me on this",
    ...(cards[0] !== undefined && cards[1] !== undefined
      ? [`Compare ${cards[0].title} and ${cards[1].title}`]
      : []),
  ];
  const glosses = languageName(domain.domain.glossLanguage);

  return (
    <>
      {length > 0 && (
        <details className="card-menu chat-menu">
          <summary aria-label="More actions">⋯</summary>
          <div className="grade-buttons">
            <button className="plain" onClick={() => setStartingOver(true)}>
              Start over
            </button>
            <button className="plain" onClick={onSettings}>
              AI settings
            </button>
          </div>
        </details>
      )}
      {language !== undefined && (
        <p className="chat-notice">
          <img className="icon-glyph" src={icon("lock_key")} alt="" />
          <span>
            {words !== null
              ? `${language} words here come only from this Book. The AI explains in ${glosses} and doesn’t write new ${language}.`
              : `The app can’t check ${language} words in an answer, so compare them with the Book’s cards.`}
          </span>
        </p>
      )}
      <ul className="chat-log">
        {(messages ?? []).map((message, index) => (
          <Message
            key={index}
            message={message}
            passages={passages}
            lookup={lookup}
            onSource={setSource}
          />
        ))}
        {arriving !== null && (
          <li className="chat-answer">
            <img src={icon("beaver_chatting")} alt="Beaver" />
            <div>
              {arriving === "" ? (
                <p className="status">Reading the cards&hellip;</p>
              ) : (
                <Paragraphs text={arriving} />
              )}
            </div>
          </li>
        )}
      </ul>
      {/* The finished answer once, not every word while it is written. */}
      <p className="chat-spoken" role="status">
        {arriving !== null
          ? "Answering"
          : messages?.at(-1)?.role === "assistant"
            ? messages.at(-1)?.text
            : ""}
      </p>
      {error !== null && <p className="error-text">{error}</p>}
      {unsaved && (
        <p className="error-text">
          This chat couldn&rsquo;t be saved. It&rsquo;s gone when you leave.
        </p>
      )}
      {arriving === null && messages !== null && (
        <div className="chips chat-suggestions">
          {suggestions.map((text) => (
            <button key={text} onClick={() => void ask(text)}>
              {text}
            </button>
          ))}
        </div>
      )}
      <div ref={end} className="chat-end" />
      <div className="action-bar">
        <form
          className="action-bar-inner"
          onSubmit={(event) => {
            event.preventDefault();
            void ask(draft);
          }}
        >
          <div className="chat-input">
            <input
              type="text"
              aria-label={`Ask about this ${covers}`}
              placeholder={`Ask about this ${covers}`}
              autoComplete="off"
              enterKeyHint="send"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            {arriving === null ? (
              <button
                className="primary"
                aria-label="Send"
                disabled={draft.trim() === "" || messages === null}
              >
                ↑
              </button>
            ) : (
              <button
                type="button"
                aria-label="Stop"
                onClick={() => controller.current?.abort()}
              >
                <img className="icon-glyph" src={icon("stop")} alt="" />
              </button>
            )}
          </div>
          <p className="setting-hint">
            Answers are written by AI
            {model.place === "device" ? " on this device" : ""} and can be
            wrong.
          </p>
        </form>
      </div>
      {source !== null && (
        <Sheet label={source.title} onDismiss={() => setSource(null)}>
          <h2>{source.title}</h2>
          <Paragraphs text={source.text} />
          <div className="sheet-actions">
            <button onClick={() => setSource(null)}>Close</button>
            <button className="primary" onClick={() => onOpen(source)}>
              Open in the unit
            </button>
          </div>
        </Sheet>
      )}
      {startingOver && (
        <ConfirmSheet
          icon="beaver_chatting"
          title="Start over?"
          body="This deletes the conversation from this device."
          cancelLabel="Keep it"
          confirmLabel="Start over"
          onCancel={() => setStartingOver(false)}
          onConfirm={startOver}
        />
      )}
    </>
  );
}

function Paragraphs({ text, lookup }: { text: string; lookup?: TapLookup }) {
  return text
    .split(/\n+/)
    .filter((line) => line.trim() !== "")
    .map((line, index) => (
      <p key={index}>
        {lookup === undefined
          ? line
          : // Only the taught language's words: a tap on an English one would
            // offer to add it to the word list.
            line
              .split(/([\p{L}\p{M}]+)/u)
              .map((part, at) =>
                isForeignWord(part) ? (
                  <TappableText key={at} text={part} lookup={lookup} />
                ) : (
                  part
                ),
              )}
      </p>
    ));
}

function Message({
  message,
  passages,
  lookup,
  onSource,
}: {
  message: ChatMessage;
  passages: Passage[];
  lookup: TapLookup;
  onSource: (passage: Passage) => void;
}) {
  if (message.role === "user") {
    return (
      <li className="chat-question">
        <Paragraphs text={message.text} />
      </li>
    );
  }
  // Looked up again on every visit: the Book may have changed since, and a
  // link to a card that is gone would be worse than none.
  const sources = (message.sourceIds ?? []).flatMap(
    (id) => passages.find((passage) => passage.id === id) ?? [],
  );
  const notes = [
    sources.length === 0 &&
      !message.text.includes(NOT_COVERED) &&
      "No card is named as the source, so check this one yourself.",
    message.replaced !== undefined &&
      `${plural(message.replaced, "word")} left out because this Book doesn’t have ${message.replaced === 1 ? "it" : "them"}.`,
    message.stopped === true && "You stopped this answer.",
  ].filter((note) => note !== false);
  const isLanguage = bookLanguage(lookup.domainContent) !== undefined;
  return (
    <li className="chat-answer">
      <img src={icon("beaver_chatting")} alt="Beaver" />
      <div>
        <Paragraphs text={message.text} {...(isLanguage ? { lookup } : {})} />
        {sources.length > 0 && (
          <div className="chips">
            {sources.map((passage, index) => (
              <button
                key={passage.id}
                className="chat-source"
                onClick={() => onSource(passage)}
              >
                {index + 1} {passage.title}
              </button>
            ))}
          </div>
        )}
        {notes.map((note) => (
          <p key={note} className="status">
            {note}
          </p>
        ))}
      </div>
    </li>
  );
}
