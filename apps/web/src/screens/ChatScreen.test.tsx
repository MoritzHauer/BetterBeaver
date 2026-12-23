import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { Content, Item } from "@betterbeaver/schema";
import type {
  AiModel,
  AiRequest,
  DomainContent,
  ModelStatus,
  SourceFile,
} from "@betterbeaver/engine";
import { AiError } from "@betterbeaver/engine";
import type { ChatMessage } from "../ai/chat-store";
import { prepareModel } from "../ai/choice";
import { AiSettingsCard } from "../components/AiSettingsCard";
import type { TapLookup } from "../components/TappableText";
import { ChatScreen } from "./ChatScreen";

/**
 * The chat against two fake models (spec 0030-1 §6). That the second one works
 * with no change to a screen is the point of the model list, so it is what
 * most of this file is run through.
 */

const { models, saved, sources } = vi.hoisted(() => ({
  models: [] as AiModel[],
  saved: new Map<string, ChatMessage[]>(),
  sources: { files: [] as SourceFile[], unreadable: false },
}));
vi.mock("../ai/models", () => ({ MODELS: models }));
// jsdom has no IndexedDB; `ChatScreen.e2e.test.ts` covers the real store.
vi.mock("../ai/chat-store", async (original) => ({
  ...(await original<typeof import("../ai/chat-store")>()),
  readChat: (id: string) => Promise.resolve(saved.get(id) ?? []),
  saveChat: (id: string, messages: ChatMessage[]) =>
    Promise.resolve(void saved.set(id, messages)),
  deleteChat: (id: string) => Promise.resolve(void saved.delete(id)),
  clearChats: () => Promise.resolve(saved.clear()),
}));

vi.mock("../content/source-files", async (original) => ({
  ...(await original<typeof import("../content/source-files")>()),
  readSourceFiles: () =>
    sources.unreadable
      ? Promise.reject(new Error("no database here"))
      : Promise.resolve(sources.files),
}));

const NOTES =
  "# Air\n\nThe family sleeps on a dry platform above the waterline.";
const sourceFile = (more: Partial<SourceFile> = {}): SourceFile => ({
  id: "b/notes",
  bookId: "b",
  title: "Field notes",
  licence: "protected",
  allows: [],
  credit: "",
  text: NOTES,
  addedAt: 0,
  ...more,
});

function fakeModel(
  id: string,
  answer: AiModel["answer"],
  status: ModelStatus = { state: "ready" },
  /** The service that gets the questions, for an online one. */
  to?: string,
) {
  const model = {
    id,
    name: `Model ${id}`,
    about: "A fake.",
    place: to === undefined ? ("device" as const) : ("online" as const),
    to,
    contextTokens: () => Promise.resolve(6000),
    status: vi.fn(() => Promise.resolve(status)),
    prepare: vi.fn<AiModel["prepare"]>(() => Promise.resolve()),
    answer: vi.fn(answer),
    fillForm: () => Promise.resolve(""),
  };
  models.push(model);
  return model;
}
const says = (text: string) => () => Promise.resolve(text);

const item = (id: string, term: string, definition: string): Item => ({
  id,
  kind: "concept",
  payload: { term, definition },
  sourceRef: "src",
});
const examQuestion: Item = {
  id: "q",
  kind: "question",
  payload: {
    stem: "Secret exam question?",
    options: [
      { text: "Yes", correct: true },
      { text: "No", correct: false },
    ],
  },
  sourceRef: "src",
};
const content: Content = {
  topic: {
    id: "b",
    code: "b",
    domainId: "d",
    title: "Book",
    description: "",
    lessonIds: ["l"],
  },
  lessons: [
    { id: "l", topicId: "b", title: "Lesson", goal: "", unitIds: ["u"] },
  ],
  units: [
    {
      id: "u",
      lessonId: "l",
      title: "Beaver basics",
      goal: "Know a beaver",
      itemIds: ["c1", "c2", "q"],
      taskIds: ["t"],
      noteIds: [],
    },
  ],
  items: [
    item("c1", "Dam", "A wall of logs."),
    item("c2", "Lodge", "A dome of mud."),
    examQuestion,
  ],
  tasks: [{ id: "t", type: "choice", itemIds: ["q"] }],
  exams: [
    {
      id: "e",
      topicId: "b",
      title: "Exam",
      description: "",
      questions: [{ taskId: "t", points: 1 }],
      ruleset: {
        passPercent: 60,
        timeLimitMinutes: 10,
        partialCredit: false,
        negativeMarking: false,
      },
    },
  ],
  resources: [],
  notes: [],
};
const general: DomainContent = {
  domain: {
    id: "d",
    code: "d",
    kind: "general",
    title: "Domain",
    glossLanguage: "en",
  },
  entries: [],
  families: [],
  linksByEntryId: new Map(),
};
const lookupFor = (domainContent: DomainContent): TapLookup => ({
  domainContent,
  listStore: {} as TapLookup["listStore"],
  userEntryStore: {} as TapLookup["userEntryStore"],
});
const noNotes = () => undefined;

function open(domain = general, isPrivate = false) {
  const onOpen = vi.fn();
  const onOnlineAi = vi.fn();
  const onSources = vi.fn();
  render(
    <ChatScreen
      content={content}
      lookup={lookupFor(domain)}
      scope={{ lessonId: "l", unitId: "u" }}
      noteMarkdown={noNotes}
      isPrivate={isPrivate}
      editing={undefined}
      onOpen={onOpen}
      onSources={onSources}
      onSettings={() => {}}
      onOnlineAi={onOnlineAi}
      onPrivacy={() => {}}
      onBack={() => {}}
    />,
  );
  return { onOpen, onOnlineAi, onSources };
}

async function ask(text: string) {
  const input = await screen.findByLabelText("Ask about this unit");
  await waitFor(() => {
    fireEvent.change(input, { target: { value: text } });
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Send" }).disabled,
    ).toBe(false);
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

const log = () => document.querySelector(".chat-log")?.textContent;

beforeEach(() => {
  localStorage.clear();
  models.length = 0;
  saved.clear();
  sources.files = [];
  sources.unreadable = false;
});
afterEach(cleanup);

describe("asking", () => {
  it("shows the answer with its card, which opens where it belongs", async () => {
    // [1] is the unit itself, [2] the first card.
    const model = fakeModel("a", says("It is a wall of logs [2]."));
    const { onOpen } = open();
    await ask("What is a dam?");

    const chip = await screen.findByRole("button", { name: "1 Dam" });
    expect(log()).toContain("It is a wall of logs.");
    expect(saved.get("b/l/u")).toHaveLength(2);
    expect(model.prepare).not.toHaveBeenCalled();

    fireEvent.click(chip);
    expect(screen.getByRole("dialog").textContent).toContain(
      "Dam: A wall of logs.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Open in the unit" }));
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ unitId: "u", page: "concepts" }),
    );
  });

  it("never sends an exam's question to the model", async () => {
    const model = fakeModel("a", says("Fine [2]."));
    open();
    await ask("Tell me the Secret exam question");
    await screen.findByRole("button", { name: "1 Dam" });
    const request = model.answer.mock.calls[0]?.[0] as AiRequest;
    expect(request.system).toContain("A wall of logs.");
    expect(request.system).not.toContain("Secret");
  });

  it("says so when an answer names no card", async () => {
    fakeModel("a", says("Beavers are great."));
    open();
    await ask("Hi");
    expect(await screen.findByText(/No card is named/)).toBeTruthy();
  });

  it("gives the question back when the model fails, and saves nothing", async () => {
    fakeModel("a", () => Promise.reject(new Error("out of memory")));
    open();
    await ask("What is a dam?");
    expect(await screen.findByText(/out of memory/)).toBeTruthy();
    expect(
      screen.getByLabelText<HTMLInputElement>("Ask about this unit").value,
    ).toBe("What is a dam?");
    expect(log()).toBe("");
    expect(saved.size).toBe(0);
  });

  it("keeps what had arrived when stopped", async () => {
    fakeModel("a", (_request, onText, signal) => {
      onText("It is a wall [2] and");
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      });
    });
    open();
    await ask("What is a dam?");
    // The word still being written is held back.
    await waitFor(() => expect(log()).toBe("What is a dam?It is a wall"));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText("You stopped this answer.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "1 Dam" })).toBeTruthy();
    expect(saved.get("b/l/u")?.[1]).toMatchObject({ stopped: true });
  });

  it("opens a saved chat again and can start over", async () => {
    fakeModel("a", says(""));
    saved.set("b/l/u", [
      { role: "user", text: "Earlier" },
      // `gone` was a card once; it must not turn into a dead link.
      { role: "assistant", text: "Answer", sourceIds: ["gone", "c2"] },
    ]);
    open();
    expect(await screen.findByRole("button", { name: "1 Lodge" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start over" }));
    fireEvent.click(
      screen.getAllByRole("button", { name: "Start over" }).at(-1)!,
    );
    expect(log()).toBe("");
    expect(saved.size).toBe(0);
  });
});

describe("a language Book", () => {
  it("replaces words it doesn't have", async () => {
    fakeModel("a", says("Say салам, not кечиресиз [2]."));
    open({
      ...general,
      domain: { ...general.domain, kind: "language", readAloudLang: "ky" },
      entries: [
        {
          id: "w",
          kind: "lexeme",
          payload: { script: "салам", transliteration: "s", gloss: "hello" },
          sourceRef: "src",
        },
      ],
    });
    expect(
      await screen.findByText(/Kyrgyz words here come only from this Book/),
    ).toBeTruthy();
    await ask("How do I greet someone?");
    expect(await screen.findByText(/1 word left out/)).toBeTruthy();
    expect(log()).toContain("салам");
    expect(log()).not.toContain("кечиресиз");
  });
});

describe("an online model", () => {
  const ready: ModelStatus = { state: "ready" };

  it("names the service and shows the whole text it got", async () => {
    const model = fakeModel("a", says("A wall [2]."), ready, "OpenRouter");
    open();
    expect(await screen.findByText("Online: OpenRouter")).toBeTruthy();
    expect(screen.getByText(/Each question is sent to/)).toBeTruthy();
    await ask("What is a dam?");
    await screen.findByText("What was sent to OpenRouter");
    const request = model.answer.mock.calls[0]?.[0] as AiRequest;
    expect(request.bookId).toBe("b");
    const sent = saved.get("b/l/u")?.[0]?.sent;
    expect(sent?.text).toContain(request.system);
    expect(sent?.text).toContain("What is a dam?");
    expect(sent?.what[0]).toBe("Your question");
    expect(sent?.what[1]).toContain("2 cards");
    expect(sent?.what[1]).toContain("Dam");
  });

  it("shows no such thing for a model of the device", async () => {
    fakeModel("a", says("A wall [2]."));
    open();
    await ask("What is a dam?");
    await screen.findByRole("button", { name: "1 Dam" });
    expect(screen.queryByText(/What was sent|Online:/)).toBeNull();
    expect(saved.get("b/l/u")?.[0]?.sent).toBeUndefined();
  });

  it("keeps the question without internet and lets the device answer", async () => {
    const service = fakeModel(
      "a",
      () => Promise.reject(new AiError("no-connection", "It needs internet.")),
      ready,
      "OpenRouter",
    );
    const own = fakeModel("b", says("A wall [2]."));
    open();
    await ask("What is a dam?");
    expect(await screen.findByText("Not sent: no connection")).toBeTruthy();
    expect(saved.size).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(service.answer).toHaveBeenCalledTimes(2));

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Ask the model on this device",
      }),
    );
    await waitFor(() => expect(screen.queryByText(/^Online:/)).toBeNull());
    // Switching alone sends nothing.
    expect(own.answer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("button", { name: "1 Dam" });
    expect(own.answer).toHaveBeenCalledOnce();
  });

  it("shows the service's failure as one sentence", async () => {
    fakeModel(
      "a",
      () => Promise.reject(new AiError("failed", "The limit is reached.")),
      ready,
      "OpenRouter",
    );
    open();
    await ask("Hi");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The limit is reached.",
    );
  });

  it("keeps an answer that hit its length limit, and says so", async () => {
    fakeModel(
      "a",
      (_request, onText) => {
        onText("A wall [2]. And");
        return Promise.reject(new AiError("cut", "Stopped."));
      },
      ready,
      "OpenRouter",
    );
    open();
    await ask("Hi");
    expect(await screen.findByText(/was cut off here/)).toBeTruthy();
    expect(saved.get("b/l/u")?.[1]).toMatchObject({ cut: true });
  });

  it("asks nothing about a private Book before its switch is on", async () => {
    const model = fakeModel("a", says("A wall [2]."), ready, "OpenRouter");
    open(general, true);
    const input = await screen.findByLabelText("Ask about this unit");
    fireEvent.change(input, { target: { value: "Hi" } });
    const send = screen.getByRole<HTMLButtonElement>("button", {
      name: "Send",
    });
    expect(send.disabled).toBe(true);
    expect(
      screen.queryByRole("button", { name: "Quiz me on this" }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: /private Book/ }));
    await ask("Hi");
    await screen.findByRole("button", { name: "1 Dam" });
    expect(model.answer).toHaveBeenCalledOnce();
    cleanup();

    // Remembered for this Book, and it can be taken back.
    open(general, true);
    const again = await screen.findByRole<HTMLInputElement>("checkbox", {
      name: /private Book/,
    });
    expect(again.checked).toBe(true);
    fireEvent.click(again);
    expect(localStorage.getItem("bb.ai.online.books")).toBe("[]");
  });

  it("leaves a private Book alone when the device answers", async () => {
    fakeModel("a", says("A wall [2]."));
    open(general, true);
    await ask("Hi");
    await screen.findByRole("button", { name: "1 Dam" });
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("is offered where no model runs", async () => {
    fakeModel("a", says(""), { state: "unavailable", reason: "No." });
    const { onOnlineAi } = open();
    fireEvent.click(
      await screen.findByRole("button", { name: "Use online AI" }),
    );
    expect(onOnlineAi).toHaveBeenCalledOnce();
  });

  it("says why it can't answer, instead of quietly using another one", async () => {
    localStorage.setItem("bb.ai.model", "a");
    fakeModel(
      "a",
      says(""),
      { state: "unavailable", reason: "Your key is gone." },
      "OpenRouter",
    );
    const other = fakeModel("b", says("A wall [2]."));
    open();
    expect(await screen.findByText("Your key is gone.")).toBeTruthy();
    expect(other.answer).not.toHaveBeenCalled();
  });
});

describe("choosing the model", () => {
  it("answers with the one picked in Settings", async () => {
    const first = fakeModel("a", says("first [2]"));
    const second = fakeModel("b", says("second [2]"));
    render(<AiSettingsCard onOnlineAi={() => {}} />);
    fireEvent.click(await screen.findByRole("radio", { name: /Model b/ }));
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLInputElement>("radio", { name: /Model b/ })
          .checked,
      ).toBe(true),
    );
    cleanup();

    open();
    await ask("Hi");
    await waitFor(() => expect(log()).toContain("second"));
    expect(second.answer).toHaveBeenCalledOnce();
    expect(first.answer).not.toHaveBeenCalled();
  });

  it("skips one that can't run here", async () => {
    fakeModel("a", says("first"), { state: "unavailable", reason: "No." });
    fakeModel("b", says("second [2]"));
    open();
    await ask("Hi");
    await waitFor(() => expect(log()).toContain("second"));
  });

  it("drops the Experimental badge only after a passed check", async () => {
    fakeModel("a", says("The Book doesn't say."));
    render(<AiSettingsCard onOnlineAi={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check model" }));
    expect(await screen.findByText(/Not passed: 6 of 20 right/)).toBeTruthy();
    expect(screen.getByText("Experimental")).toBeTruthy();

    cleanup();
    localStorage.setItem(
      "bb.ai.check.a",
      JSON.stringify({
        right: 18,
        wordsPerSecond: 9,
        cleanStarts: 3,
        passed: true,
      }),
    );
    render(<AiSettingsCard onOnlineAi={() => {}} />);
    expect(await screen.findByText(/Passed: 18 of 20 right/)).toBeTruthy();
    expect(screen.queryByText("Experimental")).toBeNull();
  });
});

describe("without a model", () => {
  it("downloads one and goes straight to the chat", async () => {
    const model = fakeModel("a", says("Hi"), { state: "download" });
    model.prepare.mockImplementation((onProgress) => {
      onProgress(0.4);
      model.status.mockResolvedValue({ state: "ready" });
      return Promise.resolve();
    });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Download" }));
    expect(await screen.findByLabelText("Ask about this unit")).toBeTruthy();
  });

  it("downloads nothing in Offline mode", async () => {
    localStorage.setItem("bb.offline", "on");
    const model = fakeModel("a", says("Hi"), { state: "download" });
    open();
    const button = await screen.findByRole<HTMLButtonElement>("button", {
      name: "Download",
    });
    expect(button.disabled).toBe(true);
    // And not through the gate either, whatever a button allows.
    await expect(
      prepareModel(model, () => {}, new AbortController().signal),
    ).rejects.toThrow(/Offline mode/);
    expect(model.prepare).not.toHaveBeenCalled();
  });

  it("says why, and copies the question with the unit's material", async () => {
    fakeModel("a", says(""), { state: "unavailable", reason: "Too small." });
    const writeText = vi.fn<(text: string) => Promise<void>>(() =>
      Promise.resolve(),
    );
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    open(general, true);
    expect(await screen.findByText(/Too small\./)).toBeTruthy();
    expect(screen.getByText("This is a private Book.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Your question"), {
      target: { value: "What is a dam?" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Copy question and material" }),
    );
    expect(await screen.findByText(/^Copied/)).toBeTruthy();
    expect(writeText.mock.calls[0]?.[0]).toMatch(
      /A wall of logs\.[^]*Question: What is a dam\?$/,
    );
    vi.unstubAllGlobals();
  });
});

describe("the user's own files", () => {
  const question = "Where do they sleep?";
  // [1] is the unit, [2] and [3] the cards, [4] the file.
  const FROM_FILE = "On a dry platform [4].";

  it("are read by a model on this device, and shown where it cites one", async () => {
    sources.files = [sourceFile()];
    const model = fakeModel("a", says(FROM_FILE));
    const { onSources } = open();
    await ask(question);
    fireEvent.click(
      await screen.findByRole("button", { name: "1 Field notes: Air" }),
    );
    const sheet = screen.getByRole("dialog");
    expect(sheet.querySelector("mark")?.textContent).toBe(
      "The family sleeps on a dry platform above the waterline.",
    );
    expect(sheet.textContent).toContain("Section “Air” · Protected");
    expect(sheet.textContent).toContain("This Book is public");
    expect(screen.queryByText("Open in the unit")).toBeNull();
    screen.getByText(/knows 2 cards, 1 source file/);
    const request = model.answer.mock.calls[0]?.[0] as AiRequest;
    expect(request.files).toEqual(["b/notes"]);
    expect(saved.get("b/l/u")?.[1]?.files).toEqual(["b/notes"]);
    fireEvent.click(screen.getByRole("button", { name: "Source files" }));
    expect(onSources).toHaveBeenCalled();
  });

  it("don't reach an online model unless the licence allows it", async () => {
    sources.files = [
      sourceFile(),
      sourceFile({
        id: "b/free",
        title: "Free notes",
        licence: "free",
        credit: "A. Author, CC BY 4.0",
        text: "Beavers rest in their lodge by day.",
      }),
    ];
    // An answer from the time before the model was changed.
    saved.set("b/l/u", [
      { role: "user", text: "Is it dry there?" },
      {
        role: "assistant",
        text: "The platform is dry.",
        files: ["b/notes"],
        sourceIds: [],
      },
    ]);
    const model = fakeModel(
      "a",
      says("In their lodge [4]."),
      { state: "ready" },
      "Some service",
    );
    open();
    await ask(question);
    await screen.findByRole("button", { name: "1 Free notes" });
    const request = model.answer.mock.calls[0]?.[0] as AiRequest;
    expect(JSON.stringify(request)).not.toMatch(
      /platform|Field notes|b\/notes/,
    );
    expect(request.files).toEqual(["b/free"]);
    screen.getByText(
      "Not sent to Some service, because of the licence: Field notes",
    );
    // The licence asks for it, so it stands there without a tap.
    expect(log()).toContain("Source: A. Author, CC BY 4.0");
  });

  it("stay out of what is copied for another app", async () => {
    sources.files = [
      sourceFile(),
      sourceFile({
        id: "b/own",
        title: "Mine",
        licence: "own",
        text: "I saw.",
      }),
    ];
    const writeText = vi.fn<(text: string) => Promise<void>>(() =>
      Promise.resolve(),
    );
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    open();
    fireEvent.change(await screen.findByLabelText("Your question"), {
      target: { value: question },
    });
    fireEvent.click(screen.getByText("Copy question and material"));
    vi.unstubAllGlobals();
    const [copied] = writeText.mock.calls[0]!;
    expect(copied).toContain("I saw.");
    expect(copied).not.toMatch(/platform|Field notes/);
    screen.getByText("Not copied, because of the licence: Field notes");
  });

  it("don't stop the chat when they can't be read", async () => {
    sources.unreadable = true;
    fakeModel("a", says("A wall of logs [2]."));
    open();
    await ask("What is a dam?");
    await screen.findByRole("button", { name: "1 Dam" });
    screen.getByText(/source files couldn’t be read/);
  });
});
