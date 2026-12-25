import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Content } from "@betterbeaver/schema";
import type {
  AiModel,
  AiRequest,
  Change,
  ChatScope,
  HistoryMessage,
  Material,
  Passage,
  PassageWords,
  SourceFile,
  SourcePassage,
} from "@betterbeaver/engine";
import {
  AiError,
  NOT_COVERED,
  UNKNOWN_WORD,
  addWords,
  bookLanguage,
  bookWords,
  buildAnswerRequest,
  buildChangeRequest,
  buildPassages,
  changeTargets,
  changeText,
  checkChanges,
  copyText,
  isForeignWord,
  languageName,
  mayUseSource,
  readAnswer,
  readChanges,
  scopeTitle,
  sourcePassages,
} from "@betterbeaver/engine";
import type { ChatMessage } from "../ai/chat-store";
import { chatId, deleteChat, readChat, saveChat } from "../ai/chat-store";
import { useModels } from "../ai/choice";
import { allowBook, isBookAllowed } from "../ai/connection";
import { ConfirmSheet, Sheet } from "../components/Sheet";
import { SourceSheet } from "../components/SourceSheet";
import type { TapLookup } from "../components/TappableText";
import { TappableText } from "../components/TappableText";
import { newEntityId } from "../content/entity-ids";
import { readSourceFiles } from "../content/source-files";
import { locale, t } from "../i18n";
import type { EditSessionValue } from "./edit/EditSessionContext";
import {
  CopyCard,
  DownloadCard,
  OnlineCard,
  PrivateBookSwitch,
} from "./ChatCards";
import {
  ReviewChanges,
  SuggestedChanges,
  changesHeadline,
} from "./SuggestedChanges";

const icon = (name: string): string =>
  `${import.meta.env.BASE_URL}art/icons/${name}.png`;

/** What another app may take: they all read far more than a model that runs
 * on the device. */
const COPY_TOKENS = 30_000;

/** What the chat covers, in whole sentences: German bends each of the three
 * its own way. */
const COVERS = {
  unit: {
    ask: t("Ask about this unit"),
    explain: t("Explain this unit simply"),
    change: t("Describe a change to this unit"),
  },
  lesson: {
    ask: t("Ask about this lesson"),
    explain: t("Explain this lesson simply"),
    change: t("Describe a change to this lesson"),
  },
  book: {
    ask: t("Ask about this Book"),
    explain: t("Explain this Book simply"),
    change: t("Describe a change to this Book"),
  },
};
type Covers = keyof typeof COVERS;

/** The words the app adds to a source. The model gets them too. */
const PASSAGE_WORDS: PassageWords = {
  unit: t("Unit"),
  example: t("Example"),
  question: t("Question|noun"),
  diagram: t("Diagram"),
  right: t("right"),
  wrong: t("wrong"),
  note: t("Note"),
  arrow: (from, to) => t("{from} to {to}", { from, to }),
};
const NOT_IN_BOOK = t("The Book doesn't say.");

/** What stands in for a word the Book doesn't have is saved in English. */
const shown = (text: string): string =>
  text.replaceAll(UNKNOWN_WORD, t("[word not in this Book]"));

/** The chat as the model reads it: suggested changes are part of what was
 * said, or "a bit shorter" would mean nothing in the next message. */
const historyOf = (messages: readonly ChatMessage[]): HistoryMessage[] =>
  messages.map(({ role, text, changes = [], files }) => ({
    role,
    text: changes.map(changeText).join("\n") || text || "No suggestions.",
    files,
  }));

/** What a chat needs from App to change the Book it is about. There is none
 * where the Book can't be edited. */
export interface ChatEditing {
  /** Whether the "Change" tab is open. */
  on: boolean;
  onTab: (on: boolean) => void;
  /** `null` while it is loading, and when `problem` says why there is none. */
  draft: EditSessionValue | null;
  problem: string | null;
  /** Leads to edit mode, where a problem can be dealt with. */
  onEdit: () => void;
  /** The message whose suggestions are being reviewed. */
  review: number | undefined;
  onReview: (index: number | undefined) => void;
  /** Puts changes into the draft, and the credits into the Book's
   * description. `restoreChat` belongs to their Undo. */
  onAdd: (kept: Change[], credits: string[], restoreChat: () => void) => void;
}

/** "5 cards, 1 note": what the answers can draw on. */
function knows(passages: readonly Material[], language: boolean): string {
  const count = (kind: Material["kind"]): number =>
    passages.filter((passage) => passage.kind === kind).length;
  const notes = new Set(
    passages
      .filter((passage) => passage.kind === "note")
      .map((passage) => passage.id.split("#")[0]),
  ).size;
  const files = new Set(
    passages.flatMap((passage) =>
      passage.kind === "source" ? passage.fileId : [],
    ),
  ).size;
  const cards = count("card");
  const examples = count("sentence");
  const questions = count("question");
  return [
    cards > 0 &&
      (language
        ? cards === 1
          ? t("1 word")
          : t("{n} words", { n: cards })
        : cards === 1
          ? t("1 card")
          : t("{n} cards", { n: cards })),
    examples > 0 &&
      (examples === 1 ? t("1 example") : t("{n} examples", { n: examples })),
    questions > 0 &&
      (questions === 1
        ? t("1 question")
        : t("{n} questions", { n: questions })),
    notes > 0 && (notes === 1 ? t("1 note") : t("{n} notes", { n: notes })),
    files > 0 &&
      (files === 1 ? t("1 source file") : t("{n} source files", { n: files })),
  ]
    .filter(Boolean)
    .join(", ");
}

/** The texts the user added to a Book, or why there are none to use. */
interface Sources {
  files: readonly SourceFile[];
  /** All of them in parts, in the order of the files. */
  passages: readonly SourcePassage[];
  state: "loading" | "ready" | "failed";
}

function useSources(bookId: string): Sources {
  const [sources, setSources] = useState<Sources>({
    files: [],
    passages: [],
    state: "loading",
  });
  useEffect(() => {
    let live = true;
    readSourceFiles(bookId).then(
      (files) =>
        live &&
        setSources({
          files,
          passages: files.flatMap(sourcePassages),
          state: "ready",
        }),
      () => live && setSources((before) => ({ ...before, state: "failed" })),
    );
    return () => {
      live = false;
    };
  }, [bookId]);
  return sources;
}

/** Which files may go into a request, and which only the licence keeps out of
 * it. `sendOnline` looks at the first rule once more. */
function usableSources(
  { files, passages }: Sources,
  { online, publicBook }: { online: boolean; publicBook: boolean },
): {
  passages: SourcePassage[];
  notOnline: string[];
  notInBook: string[];
} {
  const notOnline = files.filter(
    (file) => online && !mayUseSource(file, "online"),
  );
  const notInBook = files.filter(
    (file) =>
      publicBook &&
      !mayUseSource(file, "publicBook") &&
      !notOnline.includes(file),
  );
  const out = new Set([...notOnline, ...notInBook].map(({ id }) => id));
  return {
    passages: passages.filter(({ fileId }) => !out.has(fileId)),
    notOnline: notOnline.map(({ title }) => title),
    notInBook: notInBook.map(({ title }) => title),
  };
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
  editing,
  onOpen,
  onSources,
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
  editing: ChatEditing | undefined;
  /** Shows a source where it belongs, in its unit. */
  onOpen: (passage: Passage) => void;
  onSources: () => void;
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
    () =>
      buildPassages(content, { lessonId, unitId }, noteMarkdown, PASSAGE_WORDS),
    [content, lessonId, unitId, noteMarkdown],
  );
  const sources = useSources(bookId);
  const usable = useMemo(
    () =>
      usableSources(sources, {
        online: current?.model.to !== undefined,
        publicBook: editing?.on === true && !isPrivate,
      }),
    [sources, current?.model.to, editing?.on, isPrivate],
  );
  const title = scopeTitle(content, scope);
  const covers: Covers =
    unitId !== undefined ? "unit" : lessonId !== undefined ? "lesson" : "book";

  const onDevice = entries?.find(
    ({ model, status }) => model.to === undefined && status.state === "ready",
  );

  const header = (
    <header className="screen-header">
      <button className="plain exit" aria-label={t("Back")} onClick={onBack}>
        <img className="icon-glyph" src={icon("arrow_W")} alt="" />
      </button>
      {title !== undefined && current?.status.state === "ready" && (
        <div>
          <h1>{t("Ask the beaver")}</h1>
          <p className="status">
            {title} ·{" "}
            {editing?.on === true
              ? t("you can edit this Book")
              : t("knows {what}", {
                  what: knows(
                    [...passages, ...usable.passages],
                    bookLanguage(lookup.domainContent) !== undefined,
                  ),
                })}
          </p>
        </div>
      )}
    </header>
  );

  let body: ReactNode;
  if (title === undefined) {
    body = <p>{t("This part of the Book isn’t there any more.")}</p>;
  } else if (entries === null || sources.state === "loading") {
    body = <p>{t("Loading…")}</p>;
  } else if (current?.status.state === "ready") {
    const { model, status } = current;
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
        header={header}
        bookId={bookId}
        scope={scope}
        editing={editing}
        model={model}
        permission={permission}
        warning={status.state === "ready" ? status.warning : undefined}
        locked={permission !== false && !allowed}
        {...(onDevice === undefined
          ? {}
          : { onUseDevice: () => choose(onDevice.model.id) })}
        content={content}
        lookup={lookup}
        title={title}
        covers={covers}
        passages={passages}
        sources={sources}
        usable={usable}
        isPrivate={isPrivate}
        noteMarkdown={noteMarkdown}
        onOpen={onOpen}
        onSources={onSources}
        onSettings={onSettings}
      />
    );
  } else {
    // The text goes to another company, whatever model the app itself has.
    const copyable = usableSources(sources, {
      online: true,
      publicBook: false,
    });
    const copy = (
      <CopyCard
        isPrivate={isPrivate}
        notCopied={copyable.notOnline}
        onSources={onSources}
        textFor={(question) =>
          copyText(
            buildAnswerRequest({
              bookId,
              title,
              passages,
              sources: copyable.passages,
              history: [],
              question,
              domain: lookup.domainContent,
              contextTokens: COPY_TOKENS,
              notCovered: NOT_IN_BOOK,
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
          <h1>
            {t("{service} can’t answer now", { service: current.model.to })}
          </h1>
          <p>{current.status.reason}</p>
          <div className="grade-buttons">
            <button className="primary" onClick={onOnlineAi}>
              {t("Connect again")}
            </button>{" "}
            <button onClick={onSettings}>{t("AI settings")}</button>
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
          <h1>{t("No AI model runs on this device yet")}</h1>
          <p>
            {current?.status.state === "unavailable"
              ? current.status.reason
              : null}{" "}
            {t("The rest of the Book works as before.")}
          </p>
          {onlineCard}
          {copy}
        </>
      ) : (
        <>
          <img className="chat-art" src={icon("beaver_chatting")} alt="" />
          <h1>{t("Get the AI model")}</h1>
          <p>{t("It answers from this Book. You download it once.")}</p>
          <DownloadCard
            model={current.model}
            started={current.status.state === "downloading"}
            onReady={refresh}
          />
          {onlineCard}
          {copy}
          <button className="plain chat-not-now" onClick={onBack}>
            {t("Not now")}
          </button>
          <p className="setting-hint">
            {current.model.onDevice === undefined
              ? t("Whoever hosts the download sees your IP address.")
              : t("{host} sees your IP address and that you use this app.", {
                  host: current.model.onDevice.from,
                })}{" "}
            <button className="plain link-button" onClick={onPrivacy}>
              Datenschutz
            </button>
          </p>
        </>
      );
  }

  return (
    <main className="chat-screen">
      {/* The chat brings its own: a review has another one. */}
      {title !== undefined && current?.status.state === "ready" ? null : header}
      {body}
    </main>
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

function Chat({
  id,
  header,
  bookId,
  scope,
  editing,
  model,
  permission,
  warning,
  locked,
  onUseDevice,
  content,
  lookup,
  title,
  covers,
  passages,
  sources,
  usable,
  isPrivate,
  noteMarkdown,
  onOpen,
  onSources,
  onSettings,
}: {
  id: string;
  header: ReactNode;
  bookId: string;
  scope: ChatScope;
  editing: ChatEditing | undefined;
  model: AiModel;
  /** The private Book's switch, where there is one. */
  permission: ReactNode;
  /** What went wrong the last time this model ran. */
  warning: string | undefined;
  /** That switch is off, so nothing can be asked. */
  locked: boolean;
  /** Lets the model on this device answer instead, if there is one. */
  onUseDevice?: () => void;
  content: Content;
  lookup: TapLookup;
  title: string;
  covers: Covers;
  passages: Passage[];
  sources: Sources;
  /** The part of them that this model and this tab may use. */
  usable: ReturnType<typeof usableSources>;
  isPrivate: boolean;
  noteMarkdown: (stem: string) => string | undefined;
  onOpen: (passage: Passage) => void;
  onSources: () => void;
  onSettings: () => void;
}) {
  // The draft while changes are asked for, `null` otherwise.
  const changing = editing?.on === true;
  const draftBook = changing ? editing.draft : null;
  const domain = draftBook?.domainContent ?? lookup.domainContent;
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [draft, setDraft] = useState("");
  // The answer while it is being written; `null` when none is.
  const [arriving, setArriving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The question never got out, so it can simply be sent again.
  const [unreached, setUnreached] = useState(false);
  const connected = useConnected();
  const [unsaved, setUnsaved] = useState(false);
  const [source, setSource] = useState<Material | null>(null);
  // Here and not in the review, so that a detour to the chat keeps them.
  const [kept, setKept] = useState<ReadonlyMap<Change, boolean>>(new Map());
  const [startingOver, setStartingOver] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const words = useMemo(
    () => bookWords(content, domain, noteMarkdown),
    [content, domain, noteMarkdown],
  );
  const language = bookLanguage(domain, locale);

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

  const reviewed =
    editing?.review === undefined ? undefined : messages?.[editing.review];
  // Without the files nobody can tell whether a suggestion copies from one.
  const unread = changing && sources.state === "failed";
  const reviewing =
    !unread &&
    draftBook !== null &&
    reviewed?.changes !== undefined &&
    reviewed.added === undefined;
  const last = messages?.at(-1);
  const length = messages?.length ?? 0;
  useEffect(() => {
    if (length > 0 && !reviewing) {
      // Not in jsdom, which has no layout to scroll.
      end.current?.scrollIntoView?.({ block: "end" });
    }
  }, [length, arriving === null, reviewing]);

  function keep(next: ChatMessage[]): void {
    setMessages(next);
    saveChat(id, next).then(
      () => setUnsaved(false),
      () => setUnsaved(true),
    );
  }

  /** One request to the model: `result` makes a message of whatever has come
   * of it, or `null` when that is nothing. */
  interface Turn {
    request: AiRequest;
    sent: Material[];
    run: (signal: AbortSignal) => Promise<void>;
    result: (half: boolean) => ChatMessage | null;
  }

  function answerTo(question: string, contextTokens: number): Turn {
    const { request, passages: sent } = buildAnswerRequest({
      bookId,
      title,
      passages,
      sources: usable.passages,
      history: historyOf(messages ?? []),
      question,
      domain,
      contextTokens,
      notCovered: NOT_IN_BOOK,
    });
    // A word from a file is as good as one from the Book here. In a suggested
    // change it isn't: the Book would then have a word nobody checked.
    const known = knownWith(
      question,
      ...sent.flatMap((part) => (part.kind === "source" ? part.text : [])),
    );
    let raw = "";
    return {
      request,
      sent,
      run: async (signal) => {
        raw = await model.answer(
          request,
          (soFar) => {
            raw = soFar;
            if (!signal.aborted) {
              setArriving(readAnswer(soFar, sent, known, true).text);
            }
          },
          signal,
        );
      },
      result: (half) => {
        const answer = readAnswer(raw, sent, known, half);
        return answer.text === ""
          ? null
          : {
              role: "assistant",
              text: answer.text,
              sourceIds: answer.sources.map((passage) => passage.id),
              ...(request.files.length > 0
                ? { files: [...request.files] }
                : {}),
              ...(answer.replaced > 0 ? { replaced: answer.replaced } : {}),
            };
      },
    };
  }

  function changesFor(
    draft: EditSessionValue,
    wish: string,
    contextTokens: number,
  ): Turn {
    const {
      request,
      form,
      targets,
      sources: added,
    } = buildChangeRequest({
      bookId,
      title,
      targets: changeTargets(draft, scope, PASSAGE_WORDS),
      sources: usable.passages,
      history: historyOf(messages ?? []),
      wish,
      domain,
      contextTokens,
    });
    let raw = "";
    return {
      request,
      sent: [...targets, ...added],
      run: async (signal) => {
        raw = await model.fillForm(request, form, signal);
      },
      result: () => {
        const read = readChanges(raw, targets, draft, newEntityId);
        if (read === null) {
          return null;
        }
        const known = knownWith(wish);
        const { usable: possible, dropped } = checkChanges(
          draft,
          read.changes,
          known,
          sources.files,
        );
        return {
          role: "assistant",
          text: readAnswer(read.reason, [], known, false).text,
          changes: possible.map(({ change }) => change),
          dropped: [...read.dropped, ...dropped],
          ...(request.files.length > 0 ? { files: [...request.files] } : {}),
        };
      },
    };
  }

  /** The words an answer may use: the Book's, and whatever the user wrote. */
  const knownWith = (...more: string[]): ReadonlySet<string> | null =>
    addWords(words, [
      ...(messages ?? [])
        .filter(({ role }) => role === "user")
        .map((message) => message.text),
      ...more,
    ]);

  /** What a request takes along to somebody outside this app. */
  function leaving(to: string, { request, sent }: Turn): ChatMessage["sent"] {
    const before = request.messages.length - 1;
    const titles = new Set(sent.map((passage) => passage.title));
    return {
      to,
      what: [
        t("Your question"),
        ...(before > 0
          ? [
              before === 1
                ? t("1 earlier message from this chat")
                : t("{n} earlier messages from this chat", { n: before }),
            ]
          : []),
        ...(sent.length > 0
          ? [
              `${knows(sent, language !== undefined)}: ${[...titles].join(", ")}`,
            ]
          : []),
      ],
      text: [
        request.system,
        ...request.messages.map(
          ({ role, text: said }) =>
            `${role === "user" ? t("You") : t("Answer")}: ${said}`,
        ),
      ].join("\n\n"),
    };
  }

  async function ask(text: string): Promise<void> {
    const question = text.trim();
    if (question === "" || messages === null || arriving !== null) {
      return;
    }
    const mine = new AbortController();
    controller.current = mine;
    const userMessage: ChatMessage = { role: "user", text: question };
    setMessages([...messages, userMessage]);
    setDraft("");
    setError(null);
    setUnreached(false);
    setArriving("");

    let turn: Turn | undefined;
    let failure: Error | null = null;
    let cut = false;
    try {
      const contextTokens = await model.contextTokens();
      turn =
        draftBook === null
          ? answerTo(question, contextTokens)
          : changesFor(draftBook, question, contextTokens);
      await turn.run(mine.signal);
    } catch (reason) {
      cut =
        reason instanceof AiError &&
        reason.kind === "cut" &&
        turn?.result(true) != null;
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
    const answer = turn?.result(mine.signal.aborted || cut) ?? null;
    if (failure !== null || turn === undefined || answer === null) {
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
            : draftBook === null
              ? t("The model gave no answer. Try asking it another way.")
              : t(
                  "The app couldn’t read the suggestions. Try again, or pick another model.",
                )
          : failure instanceof AiError
            ? failure.kind === "cut" && draftBook !== null
              ? t("That got too long. Ask for fewer changes at a time.")
              : failure.message
            : t("The model couldn’t answer: {reason}", {
                reason: failure.message,
              }),
      );
      return;
    }
    keep([
      ...messages,
      {
        ...userMessage,
        ...(model.to === undefined ? {} : { sent: leaving(model.to, turn) }),
      },
      {
        ...answer,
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

  const sourceFile =
    source?.kind === "source"
      ? sources.files.find(({ id: fileId }) => fileId === source.fileId)
      : undefined;
  const cards = passages.filter((passage) => passage.kind === "card");
  const suggestions = changing
    ? [
        ...(language === undefined ? [t("Shorten the long definitions")] : []),
        t("Add a question"),
      ]
    : [
        COVERS[covers].explain,
        t("Quiz me on this"),
        ...(cards[0] !== undefined && cards[1] !== undefined
          ? [t("Compare {a} and {b}", { a: cards[0].title, b: cards[1].title })]
          : []),
      ];
  const glosses = languageName(domain.domain.glossLanguage, locale);
  // Changes need the draft, and somebody has to be allowed to see it.
  const waiting =
    messages === null || locked || unread || (changing && draftBook === null);

  if (reviewing && messages !== null && editing !== undefined) {
    return (
      <ReviewChanges
        draft={draftBook}
        changes={reviewed.changes ?? []}
        known={knownWith()}
        files={sources.files}
        used={reviewed.files ?? []}
        kept={kept}
        onKept={setKept}
        lookup={{ ...lookup, domainContent: draftBook.domainContent }}
        showUnit={scope.unitId === undefined}
        onBack={() => editing.onReview(undefined)}
        onReword={(wish) => {
          editing.onReview(undefined);
          void ask(wish);
        }}
        onAdd={(chosen, credits) => {
          keep(
            messages.map((message) =>
              message === reviewed
                ? { ...message, added: chosen.length }
                : message,
            ),
          );
          editing.onAdd(chosen, credits, () => {
            // If it can't be saved, the chat says "added" and nothing worse.
            saveChat(id, messages).catch(() => {});
          });
        }}
      />
    );
  }

  return (
    <>
      {header}
      <details className="card-menu chat-menu">
        <summary aria-label={t("More actions")}>⋯</summary>
        <div className="grade-buttons">
          <button className="plain" onClick={onSources}>
            {t("Source files")}
          </button>
          <button className="plain" onClick={onSettings}>
            {t("AI settings")}
          </button>
          {length > 0 && (
            <button className="plain" onClick={() => setStartingOver(true)}>
              {t("Start over")}
            </button>
          )}
        </div>
      </details>
      {model.to !== undefined && (
        <p className="chat-strip">
          <strong>
            {model.place === "online"
              ? t("Online: {service}", { service: model.to })
              : model.to}
          </strong>{" "}
          {model.place === "device"
            ? t("A program on this device answers")
            : connected
              ? t("Questions leave this device")
              : t("No internet connection")}{" "}
          <button className="plain link-button" onClick={onSettings}>
            {t("Switch|to another model")}
          </button>
        </p>
      )}
      {permission}
      {warning !== undefined && messages?.length === 0 && (
        <p className="status">{warning}</p>
      )}
      {sources.state === "failed" && (
        <p className="error-text" role="alert">
          {t("Your source files couldn’t be read. Reload the app.")}
        </p>
      )}
      {usable.notOnline.length > 0 && (
        <p className="status">
          {t("Not sent to {service}, because of the licence: {titles}", {
            service: model.to ?? "",
            titles: usable.notOnline.join(", "),
          })}
        </p>
      )}
      {usable.notInBook.length > 0 && (
        <p className="status">
          {t(
            "Not used for changes to this public Book, because of the licence: {titles}",
            { titles: usable.notInBook.join(", ") },
          )}
        </p>
      )}
      {language !== undefined && (
        <p className="chat-notice">
          <img className="icon-glyph" src={icon("lock_key")} alt="" />
          <span>
            {words !== null
              ? usable.passages.length > 0 && !changing
                ? t(
                    "{language} words here come only from this Book and your source files. The AI explains in {glosses} and doesn’t write new {language}.",
                    { language, glosses },
                  )
                : t(
                    "{language} words here come only from this Book. The AI explains in {glosses} and doesn’t write new {language}.",
                    { language, glosses },
                  )
              : t(
                  "The app can’t check {language} words in an answer, so compare them with the Book’s cards.",
                  { language },
                )}
          </span>
        </p>
      )}
      <ul className="chat-log">
        {(messages ?? []).map((message, index) => (
          <Message
            key={index}
            message={message}
            passages={passages}
            sources={sources}
            lookup={lookup}
            onSource={setSource}
            onReview={
              draftBook === null || arriving !== null
                ? undefined
                : () => editing?.onReview(index)
            }
          />
        ))}
        {arriving !== null && (
          <li className="chat-answer">
            <img src={icon("beaver_chatting")} alt={t("Beaver")} />
            <div>
              {arriving === "" ? (
                <p className="status">
                  {changing
                    ? t("Working on suggestions…")
                    : t("Reading the cards…")}
                </p>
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
          ? t("Answering")
          : last?.role === "assistant"
            ? shown(
                last.changes === undefined ? last.text : changesHeadline(last),
              )
            : ""}
      </p>
      {error !== null &&
        (unreached ? (
          <section className="card chat-card" role="alert">
            <h2>{t("Not sent: no connection")}</h2>
            <p>
              {error} {t("Your question stays here until you send it.")}
            </p>
            <div className="grade-buttons">
              <button className="primary" onClick={() => void ask(draft)}>
                {t("Try again")}
              </button>
              {onUseDevice !== undefined && (
                <button
                  onClick={() => {
                    setError(null);
                    onUseDevice();
                  }}
                >
                  {t("Ask the model on this device")}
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
          {t("This chat couldn’t be saved. It’s gone when you leave.")}
        </p>
      )}
      {changing && editing.problem !== null && (
        <section className="card chat-card">
          <p>{editing.problem}</p>
          <div className="grade-buttons">
            <button onClick={editing.onEdit}>{t("Open edit mode")}</button>
          </div>
        </section>
      )}
      {arriving === null && !waiting && !unreached && (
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
          {editing !== undefined && (
            <div className="chat-tabs">
              {[false, true].map((on) => (
                <button
                  key={String(on)}
                  type="button"
                  aria-pressed={changing === on}
                  disabled={arriving !== null}
                  onClick={() => editing.onTab(on)}
                >
                  {on ? t("Change") : t("Ask")}
                </button>
              ))}
            </div>
          )}
          <div className="chat-input">
            <input
              type="text"
              aria-label={COVERS[covers][changing ? "change" : "ask"]}
              placeholder={COVERS[covers][changing ? "change" : "ask"]}
              autoComplete="off"
              enterKeyHint="send"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            {arriving === null ? (
              <button
                className="primary"
                aria-label={t("Send")}
                disabled={draft.trim() === "" || waiting}
              >
                ↑
              </button>
            ) : (
              <button
                type="button"
                aria-label={t("Stop")}
                onClick={() => controller.current?.abort()}
              >
                <img className="icon-glyph" src={icon("stop")} alt="" />
              </button>
            )}
          </div>
          <p className="setting-hint">
            {locked
              ? t("Turn on the switch above to ask about this private Book.")
              : changing
                ? draftBook === null && editing.problem === null
                  ? t("Loading…")
                  : `${
                      draftBook?.mode === "private"
                        ? t("Changes go into the Book after you review them.")
                        : t("Changes go into your draft after you review them.")
                    } ${t("The AI can’t publish or delete anything.")}${
                      model.to === undefined
                        ? ""
                        : ` ${t("Each request goes to {service}, with the parts of the Book it is about.", { service: model.to })}`
                    }`
                : model.place === "device"
                  ? t(
                      "Answers are written by AI on this device and can be wrong.",
                    )
                  : t(
                      "Answers are written by AI and can be wrong. Each question is sent to {service}.",
                      { service: model.to ?? "" },
                    )}
          </p>
        </form>
      </div>
      {source?.kind === "source" && sourceFile !== undefined && (
        <SourceSheet
          passage={source}
          passages={sources.passages}
          file={sourceFile}
          note={
            isPrivate || mayUseSource(sourceFile, "publicBook")
              ? undefined
              : t(
                  "This Book is public, so the AI doesn’t use this text to suggest changes to it.",
                )
          }
          onClose={() => setSource(null)}
        />
      )}
      {source !== null && source.kind !== "source" && (
        <Sheet label={source.title} onDismiss={() => setSource(null)}>
          <h2>{source.title}</h2>
          <Paragraphs text={source.text} />
          <div className="sheet-actions">
            <button onClick={() => setSource(null)}>{t("Close")}</button>
            <button className="primary" onClick={() => onOpen(source)}>
              {t("Open in the unit")}
            </button>
          </div>
        </Sheet>
      )}
      {startingOver && (
        <ConfirmSheet
          icon="beaver_chatting"
          title={t("Start over?")}
          body={t("This deletes the conversation from this device.")}
          cancelLabel={t("Keep it")}
          confirmLabel={t("Start over")}
          onCancel={() => setStartingOver(false)}
          onConfirm={startOver}
        />
      )}
    </>
  );
}

function Paragraphs({ text, lookup }: { text: string; lookup?: TapLookup }) {
  return shown(text)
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
  sources: { files, passages: fromFiles },
  lookup,
  onSource,
  onReview,
}: {
  message: ChatMessage;
  passages: Passage[];
  sources: Sources;
  lookup: TapLookup;
  onSource: (passage: Material) => void;
  /** Absent while the Book can't be changed. */
  onReview: (() => void) | undefined;
}) {
  if (message.role === "user") {
    return (
      <li className="chat-question">
        <div>
          <Paragraphs text={message.text} />
        </div>
        {message.sent !== undefined && (
          <details className="chat-sent">
            <summary>
              {t("What was sent to {service}", { service: message.sent.to })}
            </summary>
            <ul>
              {message.sent.what.map((part) => (
                <li key={part}>{part}</li>
              ))}
            </ul>
            <details>
              <summary>{t("The exact text")}</summary>
              <pre>{message.sent.text}</pre>
            </details>
          </details>
        )}
      </li>
    );
  }
  if (message.changes !== undefined) {
    return (
      <li>
        <div className="chat-answer">
          <img src={icon("beaver_chatting")} alt={t("Beaver")} />
          <div>
            <Paragraphs text={changesHeadline(message)} />
          </div>
        </div>
        <SuggestedChanges message={message} onReview={onReview} />
      </li>
    );
  }
  // Looked up again on every visit: the Book may have changed since, and a
  // link to a card that is gone would be worse than none.
  const sources: Material[] = (message.sourceIds ?? []).flatMap(
    (id) =>
      passages.find((passage) => passage.id === id) ??
      fromFiles.find((passage) => passage.id === id) ??
      [],
  );
  const credits = files.filter(
    ({ id, credit }) =>
      credit !== "" &&
      sources.some((part) => part.kind === "source" && part.fileId === id),
  );
  const notes = [
    ...credits.map(({ credit }) => t("Source: {credit}", { credit })),
    sources.length === 0 &&
      ![NOT_COVERED, NOT_IN_BOOK].some((said) => message.text.includes(said)) &&
      t("No card is named as the source, so check this one yourself."),
    message.replaced !== undefined &&
      (message.replaced === 1
        ? t("1 word left out because this Book doesn’t have it.")
        : t("{n} words left out because this Book doesn’t have them.", {
            n: message.replaced,
          })),
    message.stopped === true && t("You stopped this answer."),
    message.cut === true && t("The answer got too long and was cut off here."),
  ].filter((note) => note !== false);
  const isLanguage = bookLanguage(lookup.domainContent) !== undefined;
  return (
    <li className="chat-answer">
      <img src={icon("beaver_chatting")} alt={t("Beaver")} />
      <div>
        <Paragraphs text={message.text} {...(isLanguage ? { lookup } : {})} />
        {sources.length > 0 && (
          <div className="chips">
            {sources.map((passage, index) => (
              <button
                key={passage.id}
                className={
                  passage.kind === "source"
                    ? "chat-source from-file"
                    : "chat-source"
                }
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
