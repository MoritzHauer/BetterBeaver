import type { AiRequest } from "@betterbeaver/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { litertModel } from "./litert";
import { LOADING_KEY } from "./loadGuard";
import { deleteFile, openFile, storedBytes } from "./partFile";

/** What only a stand-in can show. The real engine, the download and a second
 * tab are in `DownloadedModel.e2e.test.ts`. */

const engine = vi.hoisted(() => ({
  create: vi.fn(),
  createConversation: vi.fn(),
  closed: 0,
}));
vi.mock("@litert-lm/core", () => ({
  Backend: { CPU: "cpu" },
  Engine: { create: engine.create },
  getOrLoadGlobalLiteRtLm: () => Promise.resolve(),
}));
vi.mock("./engineFiles", () => ({
  loaderUrl: () => "https://app.test/loader.js",
  storeEngine: () => Promise.resolve(),
  deleteEngine: () => Promise.resolve(),
}));
vi.mock("./partFile", () => ({
  storedBytes: vi.fn(),
  openFile: vi.fn(),
  deleteFile: vi.fn(),
}));

const FILE = new Blob(["model"]);
const model = litertModel({
  id: "small",
  name: "Small",
  about: "",
  from: "Host",
  licence: "Apache 2.0",
  contextTokens: 4096,
  file: { id: "small", url: "", bytes: 2e9, partBytes: 1e9, sha256: [] },
});
const request: AiRequest = {
  system: "Be brief.",
  messages: [
    { role: "user", text: "One?" },
    { role: "assistant", text: "Two." },
    { role: "user", text: "Three?" },
  ],
  bookId: null,
  files: [],
};
const ask = (onText?: (soFar: string) => void, signal?: AbortSignal) =>
  model.answer(
    request,
    onText ?? (() => {}),
    signal ?? new AbortController().signal,
  );

type Piece = { content?: unknown; finish_reason?: string };
const words = (text: string, more: Piece = {}): Piece => ({
  content: [{ type: "text", text }],
  ...more,
});
const says = (...pieces: Piece[]) =>
  engine.createConversation.mockImplementation(() =>
    Promise.resolve({
      sendMessageStream: () =>
        new ReadableStream({
          start(controller) {
            pieces.forEach((piece) => controller.enqueue(piece));
            controller.close();
          },
        }),
      close: () => Promise.resolve(),
    }),
  );

let adapter: object | null;
let space: { quota: number; usage: number };
let held: boolean;

beforeEach(() => {
  adapter = {};
  space = { quota: 9e9, usage: 0 };
  held = false;
  engine.closed = 0;
  engine.create.mockReset().mockImplementation(() =>
    Promise.resolve({
      createConversation: engine.createConversation,
      close: () => {
        engine.closed += 1;
        return Promise.resolve();
      },
    }),
  );
  vi.mocked(storedBytes).mockResolvedValue(2e9);
  vi.mocked(openFile).mockResolvedValue(FILE);
  vi.stubGlobal("WebAssembly", { Suspending: class {} });
  vi.stubGlobal("navigator", {
    gpu: { requestAdapter: () => Promise.resolve(adapter) },
    storage: {
      getDirectory: () => Promise.resolve({}),
      estimate: () => Promise.resolve(space),
    },
    locks: {
      query: () =>
        Promise.resolve({ held: held ? [{ name: "bb-ai-model" }] : [] }),
      request: async (
        _name: string,
        _options: object,
        run: (lock: object | null) => unknown,
      ) => {
        if (held) {
          return run(null);
        }
        held = true;
        await run({});
        held = false;
        return undefined;
      },
    },
  });
});

afterEach(async () => {
  await model.onDevice?.remove();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("status", () => {
  const reason = async (): Promise<string> => {
    const status = await model.status();
    return status.state === "unavailable" ? status.reason : status.state;
  };

  it("names what is missing", async () => {
    adapter = null;
    expect(await reason()).toMatch(/graphics chip/);
    vi.stubGlobal("WebAssembly", {});
    expect(await reason()).toMatch(/This browser can’t run it/);
  });

  it("asks for space only before the download has begun", async () => {
    space = { quota: 3e9, usage: 1e9 };
    vi.mocked(storedBytes).mockResolvedValue(0);
    expect(await reason()).toBe(
      "It needs 2.3 GB of free space, and the browser has 2.0 GB for this app.",
    );
    vi.mocked(storedBytes).mockResolvedValue(1e9);
    expect(await reason()).toBe("download");
    vi.mocked(storedBytes).mockResolvedValue(2e9);
    expect(await reason()).toBe("ready");
  });

  it("takes a load in another tab for what it is, not for a crash", async () => {
    localStorage.setItem(LOADING_KEY, "small");
    held = true;
    expect(await model.status()).toEqual({ state: "ready" });
    held = false;
    expect(await model.status()).toMatchObject({
      warning: expect.stringMatching(/closed the last time/) as string,
    });
  });
});

describe("answer", () => {
  it("hands over the whole talk, without pictures and without thinking", async () => {
    says(words("Fo"), words("ur."), { finish_reason: "stop" });
    const seen: string[] = [];
    expect(await ask((text) => seen.push(text))).toBe("Four.");
    expect(seen.at(-1)).toBe("Four.");
    expect(engine.create).toHaveBeenCalledWith({
      model: FILE,
      maxNumTokens: 4096,
      maxNumImages: 0,
    });
    expect(engine.createConversation).toHaveBeenCalledWith({
      initialMessages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "One?" },
        { role: "assistant", content: "Two." },
      ],
      thinkingConfig: { enableThinking: false },
    });
  });

  it("loads once for two questions", async () => {
    says(words("Yes."));
    await ask();
    await ask();
    expect(engine.create).toHaveBeenCalledTimes(1);
  });

  it("says when the answer is not complete", async () => {
    says(words("Fo", { finish_reason: "max_tokens" }));
    await expect(ask()).rejects.toMatchObject({ kind: "cut" });
  });

  it("starts afresh after a failure and lets go of the model", async () => {
    engine.createConversation.mockRejectedValue(new Error("device lost"));
    await expect(ask()).rejects.toThrow(/It stopped working/);
    expect(engine.closed).toBe(1);
    expect(held).toBe(false);
    expect(localStorage.getItem(LOADING_KEY)).toBeNull();
    says(words("Yes."));
    expect(await ask()).toBe("Yes.");
  });

  it("leaves another tab’s model and its marker alone", async () => {
    held = true;
    localStorage.setItem(LOADING_KEY, "small");
    await expect(ask()).rejects.toThrow(/Another tab/);
    expect(localStorage.getItem(LOADING_KEY)).toBe("small");
    held = false;
  });

  it("stops at once, even while the model is loading", async () => {
    let loaded: (value: unknown) => void = () => {};
    engine.create.mockReturnValue(
      new Promise((resolve) => {
        loaded = resolve;
      }),
    );
    const stop = new AbortController();
    const answer = ask(undefined, stop.signal);
    await vi.waitFor(() => expect(engine.create).toHaveBeenCalled());
    stop.abort(new Error("Stopped"));
    await expect(answer).rejects.toThrow("Stopped");
    loaded({
      createConversation: engine.createConversation,
      close: () => Promise.resolve(),
    });
    // The next question uses what was loaded meanwhile.
    says(words("Yes."));
    expect(await ask()).toBe("Yes.");
    expect(engine.create).toHaveBeenCalledTimes(1);
  });

  it("is gone after removing it", async () => {
    says(words("Yes."));
    await ask();
    await model.onDevice?.remove();
    expect(engine.closed).toBe(1);
    expect(deleteFile).toHaveBeenCalled();
    vi.mocked(openFile).mockResolvedValue(undefined);
    await expect(ask()).rejects.toThrow("The model isn’t downloaded yet.");
  });
});
