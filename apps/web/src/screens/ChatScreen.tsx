import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Content } from "@betterbeaver/schema";
import type { AiModel, ChatScope, Passage } from "@betterbeaver/engine";
import {
  AiError,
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
import { allowBook, isBookAllowed } from "../ai/connection";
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
 * The AI chat about a unit, a lesson or a Book (plan 0030, spec 0030-1). It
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
  onOnlineAi,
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
  onOnlineAi: () => void;
  onPrivacy: () => void;
  onBack: () => void;
}) {
  const { entries, current, refresh, choose } = useModels();
  const bookId = content.topic.id;
  const [allowed, setAllowed] = useState(() => isBookAllowed(bookId));
  const { lessonId, unitId } = scope;
  const passages = useMemo(
    () => buildPassages(content, { lessonId, unitId }, noteMarkdown),
    [content, lessonId, unitId, noteMarkdown],
  );
  const title = scopeTitle(content, scope);
  const covers =
    unitId !== undefined ? "unit" : lessonId !== undefined ? "lesson" : "Book";

  const onDevice = entries?.find(
    ({ model, status }) => model.to === undefined && status.state === "ready",
  );

  let body: ReactNode;
  if (title === undefined) {
    body = <p>This part of the Book isn&rsquo;t there any more.</p>;
  } else if (entries === null) {
    body = <p>Loading&hellip;</p>;
  } else if (current?.status.state === "ready") {
    const { model } = current;
    const permission = isPrivate && model.to !== undefined && (
      <PrivateBookSwitch
        to={model.to}
        allowed={allowed}
        onChange={(next) => {
          allowBook(bookId, next);
          setAllowed(next);
        }}
      />
    );
    body = (
      <Chat
        key={chatId(bookId, scope)}
        id={chatId(bookId, scope)}
        bookId={bookId}
        model={model}
        permission={permission}
        locked={permission !== false && !allowed}
        {...(onDevice === undefined
          ? {}
          : { onUseDevice: () => choose(onDevice.model.id) })}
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
              bookId,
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
    const connected = entries.find(
      ({ model, status }) => model.to !== undefined && status.state === "ready",
    );
    const onlineCard = (
      <OnlineCard
        to={connected?.model.to}
        onUse={
          connected === undefined
            ? onOnlineAi
            : () => choose(connected.model.id)
        }
      />
    );
    body =
      current?.model.to !== undefined &&
      current.status.state === "unavailable" ? (
        <>
          <img
            className="chat-art"
            src={icon("beaver_sleeping_floating")}
            alt=""
          />
          <h1>{current.model.to} can&rsquo;t answer now</h1>
          <p>{current.status.reason}</p>
          <div className="grade-buttons">
            <button className="primary" onClick={onOnlineAi}>
              Connect again
            </button>
            <button onClick={onSettings}>AI settings</button>
          </div>
          {copy}
        </>
      ) : current === undefined || current.status.state === "unavailable" ? (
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
          {onlineCard}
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
          {onlineCard}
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

/** The way to an answer that works everywhere, phones included. */
function OnlineCard({
  to,
  onUse,
}: {
  /** Who is connected already, if anybody. */
  to: string | undefined;
  onUse: () => void;
}) {
  const offline = isOffline();
  return (
    <section className="card chat-card">
      <h2>Online</h2>
      <p>
        Questions leave this device and go to {to ?? "a company you choose"}.
        You need internet and an account there.
      </p>
      <div className="grade-buttons">
        <button disabled={offline} onClick={onUse}>
          {to === undefined ? "Use online AI" : `Ask ${to}`}
        </button>
      </div>
      {offline && (
        <p className="setting-hint">
          Offline mode is on. Turn it off in Settings to use online AI.
        </p>
      )}
    </section>
  );
}

/** Nothing from a private Book leaves the device before this is on (plan 0030
 * decision 10): it may hold material that was never meant to be passed on. */
function PrivateBookSwitch({
  to,
  allowed,
  onChange,
}: {
  to: string;
  allowed: boolean;
  onChange: (allowed: boolean) => void;
}) {
  return (
    <section className="card chat-card">
      <label className="ai-model">
        <input
          type="checkbox"
          checked={allowed}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>
          <strong>Send parts of this private Book to {to}</strong>
          <span className="status">
            Turn this on only if you&rsquo;re allowed to pass its content on. A
            copy you may use yourself, like a scanned textbook, usually
            isn&rsquo;t yours to pass on.
          </span>
        </span>
      </label>
    </section>
  );
}

/** Whether the browser says it has a connection. */
function useConnected(): boolean {
  const [connected, setConnected] = useState(navigator.onLine);
  useEffect(() => {
    const update = (): void => setConnected(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return connected;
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
  bookId,
  model,
  permission,
  locked,
  onUseDevice,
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
  bookId: string;
  model: AiModel;
  /** The private Book's switch, where there is one. */
  permission: ReactNode;
  /** That switch is off, so nothing can be asked. */
  locked: boolean;
  /** Lets the model on this device answer instead, if there is one. */
  onUseDevice?: () => void;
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
  // The question never got out, so it can simply be sent again.
  const [unreached, setUnreached] = useState(false);
  const connected = useConnected();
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
    const userMessage: ChatMessage = { role: "user", text: question };
    const asked: ChatMessage[] = [...messages, userMessage];
    setMessages(asked);
    setDraft("");
    setError(null);
    setUnreached(false);
    setArriving("");

    let sent: Passage[] = [];
    const known = addWords(
      words,
      asked
        .filter(({ role }) => role === "user")
        .map((message) => message.text),
    );
    let raw = "";
    let left: ChatMessage["sent"];
    let failure: Error | null = null;
    let cut = false;
    try {
      const built = buildAnswerRequest({
        bookId,
        title,
        passages,
        history: messages,
        question,
        domain,
        contextTokens: await model.contextTokens(),
      });
      sent = built.passages;
      if (model.to !== undefined) {
        const before = built.request.messages.length - 1;
        left = {
          to: model.to,
          what: [
            "Your question",
            ...(before > 0
              ? [`${plural(before, "earlier message")} from this chat`]
              : []),
            ...(sent.length > 0
              ? [
                  `${knows(sent, language !== undefined)}: ${[...new Set(sent.map((passage) => passage.title))].join(", ")}`,
                ]
              : []),
          ],
          text: [
            built.request.system,
            ...built.request.messages.map(
              ({ role, text: said }) =>
                `${role === "user" ? "You" : "Answer"}: ${said}`,
            ),
          ].join("\n\n"),
        };
      }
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
      cut = raw !== "" && reason instanceof AiError && reason.kind === "cut";
      if (!mine.signal.aborted && !cut) {
        failure = reason instanceof Error ? reason : new Error(String(reason));
      }
    }
    if (mine !== controller.current) {
      // The screen is gone, or the chat was started over.
      return;
    }
    controller.current = null;
    setArriving(null);
    // Stopping cuts a word or a citation in half like a pause does.
    const answer = readAnswer(raw, sent, known, mine.signal.aborted || cut);
    if (failure !== null || answer.text === "") {
      // Nothing came of it, so the question goes back to where it can be
      // sent again instead of standing there unanswered.
      setMessages(messages);
      setDraft(question);
      setUnreached(
        failure instanceof AiError && failure.kind === "no-connection",
      );
      setError(
        failure === null
          ? mine.signal.aborted
            ? null
            : "The model gave no answer. Try asking it another way."
          : failure instanceof AiError
            ? failure.message
            : `The model couldn’t answer: ${failure.message}`,
      );
      return;
    }
    keep([
      ...messages,
      { ...userMessage, ...(left === undefined ? {} : { sent: left }) },
      {
        role: "assistant",
        text: answer.text,
        sourceIds: answer.sources.map((passage) => passage.id),
        ...(answer.replaced > 0 ? { replaced: answer.replaced } : {}),
        ...(mine.signal.aborted ? { stopped: true } : {}),
        ...(cut ? { cut: true } : {}),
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
      {model.to !== undefined && (
        <p className="chat-strip">
          <strong>
            {model.place === "online" ? "Online: " : ""}
            {model.to}
          </strong>{" "}
          {model.place === "device"
            ? "A program on this device answers"
            : connected
              ? "Questions leave this device"
              : "No internet connection"}{" "}
          <button className="plain link-button" onClick={onSettings}>
            Switch
          </button>
        </p>
      )}
      {permission}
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
      {error !== null &&
        (unreached ? (
          <section className="card chat-card" role="alert">
            <h2>Not sent: no connection</h2>
            <p>{error} Your question stays here until you send it.</p>
            <div className="grade-buttons">
              <button className="primary" onClick={() => void ask(draft)}>
                Try again
              </button>
              {onUseDevice !== undefined && (
                <button
                  onClick={() => {
                    setError(null);
                    onUseDevice();
                  }}
                >
                  Ask the model on this device
                </button>
              )}
            </div>
          </section>
        ) : (
          <p className="error-text" role="alert">
            {error}
          </p>
        ))}
      {unsaved && (
        <p className="error-text">
          This chat couldn&rsquo;t be saved. It&rsquo;s gone when you leave.
        </p>
      )}
      {arriving === null && messages !== null && !locked && !unreached && (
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
                disabled={draft.trim() === "" || messages === null || locked}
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
            {locked
              ? "Turn on the switch above to ask about this private Book."
              : model.place === "device"
                ? "Answers are written by AI on this device and can be wrong."
                : `Answers are written by AI and can be wrong. Each question is sent to ${model.to ?? "the service"}.`}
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
        <div>
          <Paragraphs text={message.text} />
        </div>
        {message.sent !== undefined && (
          <details className="chat-sent">
            <summary>What was sent to {message.sent.to}</summary>
            <ul>
              {message.sent.what.map((part) => (
                <li key={part}>{part}</li>
              ))}
            </ul>
            <details>
              <summary>The exact text</summary>
              <pre>{message.sent.text}</pre>
            </details>
          </details>
        )}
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
    message.cut === true && "The answer got too long and was cut off here.",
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
