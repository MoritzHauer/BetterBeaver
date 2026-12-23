import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { BookDocument, DomainDocument } from "@betterbeaver/schema";
import type { AiModel, Change, SourceFile } from "@betterbeaver/engine";
import {
  AiError,
  applyChanges,
  documentProblems,
  draftContent,
} from "@betterbeaver/engine";
import type { ChatMessage } from "../ai/chat-store";
import type { TapLookup } from "../components/TappableText";
import { ChatScreen } from "./ChatScreen";
import type { EditSessionValue } from "./edit/EditSessionContext";

/**
 * Asking for changes in the chat (spec 0030-3): what the author gets to see,
 * and that nothing reaches the draft without them. Which changes a model can
 * suggest at all is the engine's (`changeList.test.ts`), and adding and
 * taking back in the whole app is `SuggestedChanges.e2e.test.ts`'.
 */

const { models, saved, sources } = vi.hoisted(() => ({
  models: [] as AiModel[],
  saved: new Map<string, ChatMessage[]>(),
  sources: { files: [] as SourceFile[], unreadable: false },
}));
vi.mock("../ai/models", () => ({ MODELS: models }));
vi.mock("../ai/chat-store", async (original) => ({
  ...(await original<typeof import("../ai/chat-store")>()),
  readChat: (id: string) => Promise.resolve(saved.get(id) ?? []),
  saveChat: (id: string, messages: ChatMessage[]) =>
    Promise.resolve(void saved.set(id, messages)),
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

const book: BookDocument = {
  topic: {
    id: "b",
    code: "b",
    domainId: "d",
    title: "Book",
    description: "",
    lessonIds: ["b-l"],
  },
  lessons: [
    { id: "b-l", topicId: "b", title: "Lesson", goal: "g", unitIds: ["b-u"] },
  ],
  units: [
    {
      id: "b-u",
      lessonId: "b-l",
      title: "Beaver basics",
      goal: "Know a beaver",
      itemIds: ["b-dam"],
      taskIds: ["b-t"],
      noteIds: [],
    },
  ],
  items: [
    {
      id: "b-dam",
      kind: "concept",
      sourceRef: "b-r",
      payload: { term: "Dam", definition: "A long wall made of many logs." },
    },
  ],
  tasks: [{ id: "b-t", type: "recall", itemIds: ["b-dam"] }],
  resources: [{ id: "b-r", title: "R", path: "" }],
  notes: [],
};
const domain: DomainDocument = {
  domain: {
    id: "d",
    code: "d",
    kind: "general",
    title: "Domain",
    glossLanguage: "en",
  },
  entries: [],
  families: [],
};
const NO_STEMS = {
  audioByBook: new Map(),
  imageByBook: new Map(),
  audioByDomain: new Map(),
  imageByDomain: new Map(),
};

function draftOf(
  documents: { book: BookDocument; domain: DomainDocument },
  mode: EditSessionValue["mode"],
): EditSessionValue {
  const { content, parsed } = draftContent(
    documents.book,
    documents.domain,
    NO_STEMS,
  );
  return {
    ...documents,
    mode,
    content,
    domainContent: { ...parsed, linksByEntryId: new Map() },
    noteMarkdown,
    canEditLexicon: true,
    problemsOf: (nextBook: BookDocument, nextDomain: DomainDocument) =>
      documentProblems(nextBook, nextDomain, NO_STEMS).all,
  } as unknown as EditSessionValue;
}
const noteMarkdown = () => undefined;

/** App's part of it, without the draft's storage. */
function Harness({
  mode,
  problem,
  onAdd,
}: {
  mode: EditSessionValue["mode"];
  problem: string | null;
  onAdd: (kept: Change[], credits: string[], restoreChat: () => void) => void;
}) {
  const [on, setOn] = useState(false);
  const [review, setReview] = useState<number | undefined>();
  const [draft, setDraft] = useState(() => draftOf({ book, domain }, mode));
  return (
    <ChatScreen
      content={draft.content}
      lookup={{ domainContent: draft.domainContent } as unknown as TapLookup}
      scope={{ lessonId: "b-l", unitId: "b-u" }}
      noteMarkdown={noteMarkdown}
      isPrivate={mode === "private"}
      editing={{
        on,
        onTab: setOn,
        draft: problem === null ? draft : null,
        problem,
        onEdit: () => {},
        review,
        onReview: setReview,
        onAdd: (kept, credits, restoreChat) => {
          onAdd(kept, credits, restoreChat);
          setDraft(draftOf(applyChanges(draft, kept, credits), mode));
          setReview(undefined);
        },
      }}
      onOpen={() => {}}
      onSources={() => {}}
      onSettings={() => {}}
      onOnlineAi={() => {}}
      onPrivacy={() => {}}
      onBack={() => {}}
    />
  );
}

const shorter = {
  type: "reword",
  number: 2,
  field: "definition",
  text: "A wall of logs.",
};
const question = {
  type: "addQuestion",
  number: 1,
  question: "Why build a dam?",
  options: [
    { text: "For deep water", correct: true, why: "It hides the door." },
    { text: "To catch fish", correct: false, why: "Beavers eat bark." },
  ],
};
const replies = (...changes: object[]) =>
  JSON.stringify({ changes, reason: "" });

async function open({
  reply = replies(shorter, question),
  mode = "maintain",
  problem = null,
  to,
}: {
  reply?: string | Error;
  mode?: EditSessionValue["mode"];
  problem?: string | null;
  to?: string;
} = {}) {
  const fillForm = vi.fn<AiModel["fillForm"]>(() =>
    reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply),
  );
  const answer = vi.fn<AiModel["answer"]>(() => Promise.resolve("An answer."));
  models.push({
    id: "a",
    name: "Model",
    about: "",
    place: to === undefined ? "device" : "online",
    ...(to === undefined ? {} : { to }),
    contextTokens: () => Promise.resolve(6000),
    status: () => Promise.resolve({ state: "ready" }),
    prepare: () => Promise.resolve(),
    answer,
    fillForm,
  });
  const onAdd =
    vi.fn<
      (kept: Change[], credits: string[], restoreChat: () => void) => void
    >();
  render(<Harness mode={mode} problem={problem} onAdd={onAdd} />);
  fireEvent.click(await screen.findByRole("button", { name: "Change" }));
  return { answer, fillForm, onAdd };
}

async function wish(text = "Shorten it"): Promise<void> {
  await waitFor(() => {
    fireEvent.change(screen.getByLabelText("Describe a change to this unit"), {
      target: { value: text },
    });
    expect(send().disabled).toBe(false);
  });
  fireEvent.click(send());
}
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const send = () => button("Send");
const log = () => document.querySelector(".chat-log")?.textContent;

beforeEach(() => {
  localStorage.clear();
  models.length = 0;
  saved.clear();
  sources.files = [];
  sources.unreadable = false;
});
afterEach(cleanup);

describe("asking for a change", () => {
  it("lists what is suggested, and changes nothing yet", async () => {
    const { fillForm, answer, onAdd } = await open();
    await wish();
    await screen.findByRole("heading", { name: "2 suggested changes" });
    expect(log()).toContain("I have 2 suggestions. Nothing has changed yet.");
    expect(log()).toContain("Definition: 7 words to 4");
    expect(log()).toContain("Why build a dam?");
    expect(answer).not.toHaveBeenCalled();
    expect(fillForm.mock.calls[0]?.[0].system).toContain(
      "definition: A long wall made of many logs.",
    );
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("says how many it had to leave out, and why", async () => {
    await open({ reply: replies(shorter, { ...shorter, number: 77 }) });
    await wish();
    await screen.findByRole("heading", { name: "1 suggested change" });
    expect(log()).toContain(
      "1 suggestion left out: it’s about something this Book doesn’t have.",
    );
  });

  it("passes on why there is no suggestion", async () => {
    await open({
      reply: JSON.stringify({ changes: [], reason: "I can’t delete cards." }),
    });
    await wish("Delete the card");
    await waitFor(() => expect(log()).toContain("I can’t delete cards."));
    expect(screen.queryByRole("button", { name: /Review/ })).toBeNull();
  });

  it.each([
    ["I would shorten it.", /couldn’t read the suggestions/],
    [new AiError("cut", "The model stopped."), /too long. Ask for fewer/],
  ])("gives the wish back when %s comes back", async (reply, message) => {
    await open({ reply });
    await wish("Shorten it");
    await screen.findByText(message);
    expect(
      screen.getByLabelText<HTMLInputElement>("Describe a change to this unit")
        .value,
    ).toBe("Shorten it");
    expect(saved.size).toBe(0);
  });

  it("shows the whole text a service got", async () => {
    await open({ to: "Some service" });
    await wish();
    fireEvent.click(await screen.findByText("What was sent to Some service"));
    expect(document.querySelector(".chat-sent pre")?.textContent).toContain(
      "definition: A long wall made of many logs.",
    );
  });

  it("remembers its suggestions when asked something next", async () => {
    const { answer } = await open();
    await wish();
    await screen.findByRole("heading", { name: "2 suggested changes" });
    fireEvent.click(button("Ask"));
    fireEvent.click(await screen.findByText("Quiz me on this"));
    await waitFor(() => expect(log()).toContain("An answer."));
    expect(answer.mock.calls[0]?.[0].messages[1]?.text).toContain(
      "Dam, definition: A wall of logs.",
    );
  });

  it("explains why the draft can't be changed", async () => {
    await open({ problem: "Not now." });
    await screen.findByText("Not now.");
    button("Open edit mode");
    expect(screen.queryByRole("button", { name: "Add a question" })).toBeNull();
  });
});

describe("reviewing", () => {
  async function review(options: Parameters<typeof open>[0] = {}) {
    const opened = await open(options);
    await wish();
    fireEvent.click(
      await screen.findByRole("button", { name: /^Review change/ }),
    );
    return opened;
  }
  const suggestion = (name: string) =>
    within(screen.getByRole("region", { name }));

  it("shows old and new, and adds only what is kept", async () => {
    const { onAdd } = await review();
    screen.getByRole("heading", { name: "Review 2 changes" });
    const dam = suggestion("Dam");
    dam.getByText("A long wall made of many logs.");
    dam.getByText("A wall of logs.");
    dam.getByText("4 words, fits as an answer option");
    suggestion("New question").getByText(
      "Has a right and a wrong option, each explained",
    );
    expect(button("Add 0 changes to the draft").disabled).toBe(true);
    screen.getByText("Learners see nothing until you publish.");

    fireEvent.click(dam.getByRole("button", { name: "Keep" }));
    const other = suggestion("New question");
    fireEvent.click(other.getByRole("button", { name: "Keep" }));
    fireEvent.click(other.getByRole("button", { name: "Skip" }));
    fireEvent.click(button("Add 1 change to the draft"));

    expect(onAdd).toHaveBeenCalledOnce();
    expect(onAdd.mock.calls[0]?.[0]).toMatchObject([
      { type: "reword", target: "b-dam", after: "A wall of logs." },
    ]);
    await waitFor(() => expect(log()).toContain("You added 1 change."));
    // Once is enough.
    expect(screen.queryByRole("button", { name: /^Review/ })).toBeNull();
  });

  it("lets them be reviewed again after an undo", async () => {
    const { onAdd } = await review();
    fireEvent.click(suggestion("Dam").getByRole("button", { name: "Keep" }));
    fireEvent.click(button("Add 1 change to the draft"));
    expect(saved.get("b/b-l/b-u")?.at(-1)?.added).toBe(1);
    onAdd.mock.calls[0]?.[2]();
    expect(saved.get("b/b-l/b-u")?.at(-1)?.added).toBeUndefined();
  });

  it("warns of a definition that is too long", async () => {
    await review({
      reply: replies({ ...shorter, text: "log ".repeat(26) }),
    });
    screen.getByText("26 words, too long as an answer option. Up to 25 fit.");
  });

  it("doesn't promise a draft to somebody whose Book saves at once", async () => {
    await review({ mode: "private" });
    button("Add 0 changes to the Book");
    screen.getByText("You can undo this right after.");
  });

  it("goes back without deciding anything", async () => {
    const { onAdd } = await review();
    fireEvent.click(button("Back"));
    await screen.findByRole("heading", { name: "2 suggested changes" });
    expect(onAdd).not.toHaveBeenCalled();
  });
});

describe("suggesting from the author's own files", () => {
  const copy = {
    ...shorter,
    text: "Here the family sleeps on a dry platform above the waterline.",
  };
  const toReview = async () =>
    fireEvent.click(
      await screen.findByRole("button", { name: /^Review change/ }),
    );

  it.each([
    ["public", "maintain", false],
    ["private", "private", true],
  ] as const)(
    "keeps a protected one out of a %s Book, or lets it in",
    async (_name, mode, goes) => {
      sources.files = [sourceFile()];
      const { fillForm } = await open({ mode });
      await wish();
      await screen.findByRole("heading", { name: "2 suggested changes" });
      const sent = fillForm.mock.calls[0]?.[0];
      expect(sent?.system.includes("dry platform")).toBe(goes);
      expect(sent?.files).toEqual(goes ? ["b/notes"] : []);
      expect(screen.queryByText(/^Not used for changes/) === null).toBe(goes);
    },
  );

  it("won't let a copied sentence in, only another try", async () => {
    // The model never got the file: it can know the same text by itself.
    sources.files = [sourceFile()];
    const { fillForm, onAdd } = await open({ reply: replies(copy, question) });
    await wish();
    await toReview();
    const dam = within(screen.getByRole("region", { name: "Dam" }));
    dam.getByText(
      "10 words in a row match “Field notes”: “the family sleeps on a dry platform above the waterline”",
    );
    expect(dam.queryByRole("button", { name: "Keep" })).toBeNull();

    // What was decided before is still there after the detour.
    fireEvent.click(button("Keep"));
    fillForm.mockResolvedValue(replies(shorter));
    fireEvent.click(dam.getByRole("button", { name: "Reword" }));
    await screen.findByRole("heading", { name: "1 suggested change" });
    const [again] = fillForm.mock.calls[1]!;
    expect(again.messages.at(-1)?.text).toMatch(/“Dam” again, in new words/);
    fireEvent.click(button("Review changes"));
    fireEvent.click(button("Add 1 change to the draft"));
    expect(onAdd.mock.calls[0]?.[0].map(({ type }) => type)).toEqual([
      "addQuestion",
    ]);
  });

  it("credits a CC BY text once, unless the author says no", async () => {
    sources.files = [sourceFile({ licence: "free", credit: "A, CC BY 4.0" })];
    const { onAdd } = await open();
    const line = "Source, reworded: A, CC BY 4.0";
    await wish();
    await toReview();
    const credit = () =>
      within(screen.getByRole("region", { name: "Name the source" }));
    credit().getByText(line);
    fireEvent.click(
      within(screen.getByRole("region", { name: "Dam" })).getByText("Keep"),
    );
    fireEvent.click(credit().getByRole("button", { name: "Skip" }));
    fireEvent.click(credit().getByRole("button", { name: "Keep" }));
    fireEvent.click(button("Add 1 change to the draft"));
    expect(onAdd.mock.calls[0]?.[1]).toEqual([line]);

    // It stands in the description now.
    await wish("Add a question");
    await toReview();
    expect(screen.queryByText(line)).toBeNull();
  });

  it("doesn't suggest anything it can't compare", async () => {
    sources.unreadable = true;
    await open();
    await screen.findByText(/source files couldn’t be read/);
    fireEvent.change(screen.getByLabelText("Describe a change to this unit"), {
      target: { value: "Shorten it" },
    });
    expect(send().disabled).toBe(true);
  });
});
