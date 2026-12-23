import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiRequest, SourceFile } from "@betterbeaver/engine";
import { AiError } from "@betterbeaver/engine";
import { OFFLINE_KEY } from "../offline";
import type { Connection } from "./connection";
import {
  allowBook,
  giveConsent,
  saveConnection,
  saveKey,
  turnOff,
} from "./connection";
import { listOnlineModels, online, sendOnline } from "./online";
import { readAddress } from "./services";

/**
 * What may leave the device and how it leaves (spec 0030-2 §1 and §3), against
 * a stand-in for `fetch`. The key's storage and the screens are covered in
 * `OnlineAi.e2e.test.ts`, where there is a real database.
 */

const { user, isPrivate, file, sent } = vi.hoisted(() => ({
  user: { is: "learner" },
  isPrivate: vi.fn<(id: string) => Promise<boolean>>(),
  file: vi.fn<(id: string) => Promise<Partial<SourceFile> | undefined>>(),
  sent: vi.fn<typeof fetch>(),
}));
vi.mock("./audience", async (original) => ({
  ...(await original<typeof import("./audience")>()),
  audience: () => Promise.resolve(user.is),
}));
vi.mock("../content/private-store", () => ({ isPrivateBookId: isPrivate }));
vi.mock("../content/source-files", () => ({ readSourceFile: file }));
vi.mock("../content/idb", () => ({
  SECRETS_STORE: "secrets",
  writeStore: () => Promise.resolve(),
  openContentDb: () => Promise.reject(new Error("no database here")),
  requestToPromise: () => Promise.reject(new Error("no database here")),
}));

const KEY = "sk-very-secret";
const connection: Connection = {
  service: "openrouter",
  base: "https://openrouter.ai/api/v1",
  model: "some/model:free",
  modelName: "Some model",
  contextTokens: 100_000,
  lowEffort: false,
  forms: true,
};
const google: Connection = {
  ...connection,
  service: "google",
  base: "https://generativelanguage.googleapis.com/v1beta/openai",
  model: "gemini-1",
};
const anthropic: Connection = {
  ...connection,
  service: "anthropic",
  base: "https://api.anthropic.com",
  model: "claude-1",
  lowEffort: true,
};
const custom = (base: string): Connection => ({
  ...connection,
  service: "custom",
  base,
  model: "local",
});
const request: AiRequest = {
  system: "Passages",
  messages: [{ role: "user", text: "What is a dam?" }],
  bookId: "my-book",
  files: [],
};

/** A response that arrives in exactly these pieces. */
function streamed(...pieces: (string | Uint8Array)[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const piece of pieces) {
          controller.enqueue(
            typeof piece === "string" ? encoder.encode(piece) : piece,
          );
        }
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}
const chunk = (content: string, finish: string | null = null): string =>
  `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish }] })}\n\n`;
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const send = (
  to: Connection = connection,
  what: AiRequest = request,
  onText: (soFar: string) => void = () => {},
  signal = new AbortController().signal,
): Promise<string> => sendOnline(to, what, onText, signal);
const failureOf = async (work: Promise<unknown>): Promise<AiError> => {
  const reason: unknown = await work.then(
    () => undefined,
    (error: unknown) => error,
  );
  if (!(reason instanceof AiError)) {
    throw new Error(`expected an AiError, got ${String(reason)}`);
  }
  return reason;
};
const call = (index: number) => {
  const [url, init] = sent.mock.calls[index]!;
  const { href } = new URL(url instanceof Request ? url.url : url);
  return {
    url: href,
    headers: new Headers(init?.headers),
    body:
      typeof init?.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined,
  };
};

beforeEach(async () => {
  localStorage.clear();
  user.is = "learner";
  isPrivate.mockReset().mockResolvedValue(false);
  file.mockReset().mockResolvedValue(undefined);
  sent
    .mockReset()
    .mockImplementation(() =>
      Promise.resolve(streamed(chunk("OK"), "data: [DONE]\n\n")),
    );
  vi.stubGlobal("fetch", sent);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  giveConsent();
  await saveKey(connection.base, KEY, false);
});

describe("what stops a request before anything is sent", () => {
  const cases: [string, () => unknown, Connection, RegExp][] = [
    ["no consent", () => localStorage.clear(), connection, /is off/],
    [
      "a consent to older lists",
      () => localStorage.setItem("bb.ai.online.consent", "0"),
      connection,
      /is off/,
    ],
    [
      "Offline mode",
      () => localStorage.setItem(OFFLINE_KEY, "on"),
      connection,
      /Offline mode/,
    ],
    [
      "a private Book that isn't allowed",
      () => isPrivate.mockResolvedValue(true),
      connection,
      /private Book/,
    ],
    [
      "no key",
      () => saveKey(connection.base, undefined, false),
      connection,
      /key is gone/,
    ],
    [
      "no internet",
      () => vi.spyOn(navigator, "onLine", "get").mockReturnValue(false),
      connection,
      /needs internet/,
    ],
    [
      "Google in the published app, for a creator too",
      () => {
        user.is = "creator";
      },
      google,
      /can’t use Google/,
    ],
    [
      "Google typed in as an address",
      () => {
        user.is = "creator";
      },
      custom(google.base),
      /can’t use Google/,
    ],
    [
      "Google through OpenRouter",
      () => {
        user.is = "creator";
      },
      { ...connection, model: "google/gemini-1" },
      /can’t use this model/,
    ],
    ["Claude for a learner", () => {}, anthropic, /only for content creators/],
    [
      "Claude through OpenRouter for a learner",
      () => {},
      { ...connection, model: "anthropic/claude-1" },
      /only for content creators/,
    ],
    [
      "a listed service typed in as an address",
      () => {
        user.is = "creator";
      },
      custom("https://api.anthropic.com/v1"),
      /Pick “Anthropic/,
    ],
  ];
  it.each(cases)("%s", async (_name, arrange, to, message) => {
    await arrange();
    expect((await failureOf(send(to))).message).toMatch(message);
    expect(sent).not.toHaveBeenCalled();
  });

  it("not knowing whether the Book is private", async () => {
    isPrivate.mockRejectedValue(new Error("the database did not respond"));
    await expect(send()).rejects.toThrow("did not respond");
    expect(sent).not.toHaveBeenCalled();
  });

  it("turning it off", async () => {
    await turnOff();
    giveConsent();
    expect((await failureOf(send())).message).toMatch(/key is gone/);
    expect(sent).not.toHaveBeenCalled();
  });

  // Every licence has its own row in `sourceRules.test.ts`.
  it.each<[string, () => unknown]>([
    [
      "a protected source file",
      () => file.mockResolvedValue({ licence: "protected", allows: [] }),
    ],
    [
      "a protected one that says it is allowed",
      () =>
        file.mockResolvedValue({ licence: "protected", allows: ["online"] }),
    ],
    ["one that is gone", () => file.mockResolvedValue(undefined)],
    ["files that can't be read", () => file.mockRejectedValue(new Error("no"))],
  ])("%s stops it, for a program on this device too", async (_name, set) => {
    set();
    const what = { ...request, files: ["my-book/1"] };
    await expect(send(connection, what)).rejects.toThrow();
    await expect(
      send(custom("http://localhost:11434/v1"), what),
    ).rejects.toThrow();
    expect(sent).not.toHaveBeenCalled();
  });

  it("looks at every file in the request", async () => {
    file.mockImplementation((id) =>
      Promise.resolve({ licence: id.endsWith("1") ? "own" : "protected" }),
    );
    await send(connection, { ...request, files: ["b/1"] });
    expect(sent).toHaveBeenCalledTimes(1);
    // The service has no use for the ids, so they stay here.
    expect(JSON.stringify(call(0).body)).not.toContain("b/1");
    const reason = await failureOf(
      send(connection, { ...request, files: ["b/1", "b/2"] }),
    );
    expect(reason.message).toMatch(/has to stay here/);
    expect(sent).toHaveBeenCalledTimes(1);
  });
});

describe("what is sent", () => {
  it("the request, once, and nothing about the Book itself", async () => {
    expect(await send()).toBe("OK");
    expect(sent).toHaveBeenCalledOnce();
    const { url, headers, body } = call(0);
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(body).toEqual({
      model: "some/model:free",
      messages: [
        { role: "system", content: "Passages" },
        { role: "user", content: "What is a dam?" },
      ],
      stream: true,
      max_tokens: 8000,
      provider: {
        data_collection: "deny",
        ignore: ["google-ai-studio", "google-vertex", "anthropic"],
      },
    });
  });

  it("a private Book's passages once that Book is allowed", async () => {
    isPrivate.mockResolvedValue(true);
    allowBook("my-book", true);
    expect(await send()).toBe("OK");
    allowBook("my-book", false);
    expect((await failureOf(send())).kind).toBe("blocked");
    expect(sent).toHaveBeenCalledOnce();
  });

  it("the key only to the address it belongs to", async () => {
    await send(custom("https://other.example/v1"));
    expect(call(0).headers.get("authorization")).toBeNull();
    expect(call(0).body).not.toHaveProperty("provider");
  });

  it("to a program on this computer, also without internet", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(await send(custom("http://localhost:11434/v1"))).toBe("OK");
  });

  it("Anthropic's models for a creator, but not by way of Google", async () => {
    user.is = "creator";
    await send({ ...connection, model: "anthropic/claude-1" });
    expect(call(0).body?.provider).toEqual({
      data_collection: "deny",
      ignore: ["google-ai-studio", "google-vertex"],
    });
  });

  it("Google's models for a developer", async () => {
    user.is = "developer";
    await send({ ...connection, model: "google/gemini-1" });
    expect(call(0).body?.provider).toEqual({
      data_collection: "deny",
      ignore: [],
    });
    await saveKey(google.base, KEY, false);
    await send({ ...google, lowEffort: true });
    expect(call(1).body).toMatchObject({ reasoning_effort: "low" });
  });

  it("a form to fill in, except to a model that can't", async () => {
    const form = { type: "object" };
    const { signal } = new AbortController();
    saveConnection(connection);
    expect(await online.fillForm(request, form, signal)).toBe("OK");
    expect(call(0).body?.response_format).toEqual({
      type: "json_schema",
      json_schema: { name: "form", strict: true, schema: form },
    });
    saveConnection({ ...connection, forms: false });
    expect(await online.fillForm(request, form, signal)).toBe("OK");
    expect(call(1).body).not.toHaveProperty("response_format");
  });
});

describe("reading the stream", () => {
  it("puts lines and letters back together that arrive in pieces", async () => {
    const bytes = new TextEncoder().encode(chunk("Дамба"));
    sent.mockResolvedValue(
      streamed(
        ": OPENROUTER PROCESSING\n\n",
        bytes.slice(0, 45),
        bytes.slice(45, 46),
        bytes.slice(46),
        // The last one has neither text nor an end.
        chunk(" [1].", "stop") + 'data: {"choices":[],"usage":{}}\r\n\r\n',
        "data: [DONE]\n\n",
      ),
    );
    const seen: string[] = [];
    expect(
      await send(connection, request, (soFar) => void seen.push(soFar)),
    ).toBe("Дамба [1].");
    expect(seen).toEqual(["Дамба", "Дамба [1]."]);
  });

  const ends: [string, () => Response, AiError["kind"], RegExp][] = [
    ["cut at the limit", () => streamed(chunk("Half", "length")), "cut", /./],
    [
      "filtered",
      () => streamed(chunk("", "content_filter")),
      "failed",
      /won’t answer this/,
    ],
    [
      "an error in the middle",
      () =>
        streamed(
          chunk("Half"),
          'data: {"error":{"code":429,"message":"slow down"},"choices":[{"delta":{"content":""},"finish_reason":"error"}]}\n\n',
        ),
      "failed",
      /limit/,
    ],
    [
      "half a line",
      () => streamed(chunk("Half"), 'data: {"choi'),
      "failed",
      /broke off/,
    ],
  ];
  it.each(ends)("%s", async (_name, response, kind, message) => {
    sent.mockResolvedValue(response());
    const failure = await failureOf(send());
    expect(failure.kind).toBe(kind);
    expect(failure.message).toMatch(message);
  });
});

describe("errors", () => {
  // The bodies are the services' own, read or provoked on 2026-12-23.
  const cases: [string, number, unknown, RegExp][] = [
    [
      "OpenAI, wrong key",
      401,
      { error: { message: `Incorrect API key provided: ${KEY}.` } },
      /doesn’t accept this key/,
    ],
    [
      "Google, wrong key",
      400,
      [{ error: { code: 400, message: "Please pass a valid API key" } }],
      /doesn’t accept this key/,
    ],
    ["Mistral, wrong key", 401, { detail: "Invalid API Key" }, /this key/],
    ["no credit", 402, { error: { code: 402 } }, /no credit/],
    [
      "too long",
      400,
      { error: { metadata: { error_type: "context_length_exceeded" } } },
      /too long/,
    ],
    ["limit", 429, {}, /limit/],
    ["OpenAI, quota", 429, { error: { code: "insufficient_quota" } }, /credit/],
    [
      "no provider",
      503,
      { error: { message: "… that meets your routing requirements" } },
      /promises not to keep your text/,
    ],
    ["down", 503, {}, /has a problem right now/],
    ["gone", 404, {}, /doesn’t have this model/],
    ["anything else", 422, {}, /error 422/],
  ];
  it.each(cases)("%s", async (_name, status, body, message) => {
    sent.mockResolvedValue(json(body, status));
    const failure = await failureOf(send());
    expect(failure.message).toMatch(message);
    expect(failure.message).not.toContain(KEY);
    // Never again by itself.
    expect(sent).toHaveBeenCalledOnce();
  });

  it("tells an address nobody answers at from a failed answer", async () => {
    sent.mockRejectedValue(new TypeError("Failed to fetch"));
    expect((await failureOf(send())).kind).toBe("no-connection");
  });

  it("passes a stop on as it is", async () => {
    const stopped = AbortSignal.abort();
    sent.mockRejectedValue(new DOMException("stopped", "AbortError"));
    await expect(
      send(connection, request, () => {}, stopped),
    ).rejects.not.toBeInstanceOf(AiError);
  });
});

describe("Claude, through its own package", () => {
  const event = (type: string, data: object): string =>
    `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const said = (text: string, stop: string): Response =>
    streamed(
      event("message_start", {
        message: {
          id: "m",
          type: "message",
          role: "assistant",
          model: "claude-1",
          content: [],
          stop_reason: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      }),
      event("content_block_start", {
        index: 0,
        content_block: { type: "text", text: "" },
      }),
      event("content_block_delta", {
        index: 0,
        delta: { type: "text_delta", text },
      }),
      event("content_block_stop", { index: 0 }),
      event("message_delta", {
        delta: { stop_reason: stop },
        usage: { output_tokens: 2 },
      }),
      event("message_stop", {}),
    );
  beforeEach(async () => {
    user.is = "creator";
    await saveKey(anthropic.base, KEY, false);
  });

  it("asks and reads the answer", async () => {
    sent.mockResolvedValue(said("A wall [1].", "end_turn"));
    const seen: string[] = [];
    expect(
      await send(anthropic, request, (soFar) => void seen.push(soFar)),
    ).toBe("A wall [1].");
    expect(seen).toEqual(["A wall [1]."]);
    const { url, headers, body } = call(0);
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(body).toEqual({
      model: "claude-1",
      max_tokens: 8000,
      system: "Passages",
      messages: [{ role: "user", content: "What is a dam?" }],
      output_config: { effort: "low" },
      stream: true,
    });
  });

  it("fills in a form, and throws away one that doesn't fit it", async () => {
    saveConnection({ ...anthropic });
    const { signal } = new AbortController();
    const form = { type: "object" };
    sent.mockResolvedValue(said("{}", "end_turn"));
    expect(await online.fillForm(request, form, signal)).toBe("{}");
    expect(call(0).body?.output_config).toEqual({
      effort: "low",
      format: { type: "json_schema", schema: form },
    });
    sent.mockResolvedValue(said('{"chan', "schema_enforcement_failed"));
    expect(await online.fillForm(request, form, signal)).toBe("");
  });

  it.each([
    ["refusal", /won’t answer this/],
    ["max_tokens", /stopped before/],
    ["model_context_window_exceeded", /too long/],
  ])("explains the stop %s", async (stop, message) => {
    sent.mockResolvedValue(said("", stop));
    expect((await failureOf(send(anthropic))).message).toMatch(message);
  });

  it.each([
    [401, "authentication_error", `bad key ${KEY}`, /doesn’t accept this key/],
    [
      400,
      "invalid_request_error",
      "Your credit balance is too low",
      /no credit/,
    ],
    [429, "rate_limit_error", "slow down", /limit/],
    [529, "overloaded_error", "busy", /has a problem/],
  ])("explains error %s once", async (status, type, message, expected) => {
    sent.mockResolvedValue(
      json({ type: "error", error: { type, message } }, status),
    );
    const failure = await failureOf(send(anthropic));
    expect(failure.message).toMatch(expected);
    expect(failure.message).not.toContain(KEY);
    expect(sent).toHaveBeenCalledOnce();
  });

  it("says when nobody was reached", async () => {
    sent.mockRejectedValue(new TypeError("Failed to fetch"));
    expect((await failureOf(send(anthropic))).kind).toBe("no-connection");
  });

  it("lists the active models only", async () => {
    const model = (id: string, lifecycle: string) => ({
      type: "model",
      id,
      display_name: `Name ${id}`,
      lifecycle,
      max_input_tokens: 1000,
      capabilities: {
        effort: { low: { supported: true } },
        structured_outputs: { supported: true },
      },
    });
    sent.mockResolvedValue(
      json({
        data: [model("a", "active"), model("b", "retired")],
        has_more: false,
        first_id: "a",
        last_id: "b",
      }),
    );
    expect(
      await listOnlineModels(anthropic, new AbortController().signal),
    ).toEqual([
      {
        id: "a",
        name: "Name a",
        contextTokens: 1000,
        lowEffort: true,
        forms: true,
        free: false,
      },
    ]);
  });
});

describe("the list of models", () => {
  const routerModels = {
    data: [
      { id: "x/y:free", name: "Y (free)", context_length: 9000 },
      {
        id: "x/y",
        name: "Y",
        pricing: { prompt: "0.000001", completion: "0.0000025" },
      },
      { id: "x/y:batch" },
      { id: "x/draw", architecture: { output_modalities: ["image", "text"] } },
      { id: "anthropic/claude-1" },
      { id: "google/gemini-1" },
      { id: "google/gemma-1:free" },
      { id: "openrouter/free" },
      { id: "openrouter/auto", pricing: { prompt: "-1", completion: "-1" } },
    ],
  };
  const ids = async (to: Connection): Promise<string[]> =>
    (await listOnlineModels(to, new AbortController().signal)).map(
      ({ id }) => id,
    );
  beforeEach(() => {
    sent.mockImplementation((url) =>
      Promise.resolve(
        json(
          new URL(url instanceof Request ? url.url : url).pathname.endsWith(
            "/key",
          )
            ? { data: {} }
            : routerModels,
        ),
      ),
    );
  });

  it("leaves out what the user may not use", async () => {
    expect(await ids(connection)).toEqual([
      "x/y:free",
      "x/y",
      "openrouter/free",
    ]);
    user.is = "creator";
    expect(await ids(connection)).toEqual([
      "x/y:free",
      "x/y",
      "anthropic/claude-1",
      "openrouter/free",
    ]);
    user.is = "developer";
    expect(await ids(connection)).toEqual([
      "x/y:free",
      "x/y",
      "anthropic/claude-1",
      "google/gemini-1",
      "google/gemma-1:free",
      "openrouter/free",
      "openrouter/auto",
    ]);
  });

  it("says what a model costs", async () => {
    const [free, paid] = await listOnlineModels(
      connection,
      new AbortController().signal,
    );
    expect(free).toMatchObject({ free: true, price: "Free" });
    expect(paid?.price).toBe("$1.00 per million tokens read, $2.50 written");
  });

  it("tests the key first, because OpenRouter's list is public", async () => {
    sent.mockResolvedValue(json({ error: { code: 401 } }, 401));
    expect((await failureOf(ids(connection))).message).toMatch(/this key/);
    expect(call(0).url).toMatch(/\/key$/);
    expect(sent).toHaveBeenCalledOnce();
  });

  it("keeps only Google's chat models", async () => {
    user.is = "developer";
    await saveKey(google.base, KEY, false);
    sent.mockResolvedValue(
      json({
        data: [
          { id: "models/gemini-4-neon" },
          { id: "models/gemini-3.8-flash-tts" },
          { id: "models/gemini-embedding-2" },
          { id: "models/imagen-9" },
        ],
      }),
    );
    expect(await ids(google)).toEqual(["gemini-4-neon"]);
  });

  it("notices an address that is a website", async () => {
    sent.mockResolvedValue(new Response("<html></html>"));
    expect(
      (await failureOf(ids(custom("https://example.com/v1")))).message,
    ).toMatch(/didn’t answer like an AI service/);
  });
});

describe("the entry in the model list", () => {
  it("follows what is connected", async () => {
    expect(await online.status()).toMatchObject({ state: "unavailable" });
    expect(online.to).toBeUndefined();
    saveConnection(connection);
    expect(await online.status()).toEqual({ state: "ready" });
    expect(online).toMatchObject({
      name: "Some model",
      to: "OpenRouter",
      place: "online",
    });
    // Not more than is useful, however much the model could take.
    expect(await online.contextTokens()).toBe(12_000);
    saveConnection({
      ...custom("http://localhost:11434/v1"),
      contextTokens: null,
    });
    expect(online).toMatchObject({ to: "localhost:11434", place: "device" });
    expect(await online.contextTokens()).toBe(4000);
  });

  it("stays usable without internet, so the chat can say what's wrong", async () => {
    saveConnection(connection);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(await online.status()).toEqual({ state: "ready" });
  });
});

describe("a typed address", () => {
  it.each([
    [" https://ai.example/v1/ ", "https://ai.example/v1"],
    ["https://ai.example/v1/chat/completions", "https://ai.example/v1"],
    ["http://localhost:11434/v1", "http://localhost:11434/v1"],
    ["http://127.0.0.1:1234/v1", "http://127.0.0.1:1234/v1"],
    // Unencrypted, or with a password in it.
    ["http://ai.example/v1", null],
    ["https://me:secret@ai.example/v1", null],
    ["localhost:11434/v1", null],
    ["", null],
  ])("reads %s", (typed, address) => {
    expect(readAddress(typed)).toBe(address);
  });
});
