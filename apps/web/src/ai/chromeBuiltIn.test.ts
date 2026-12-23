import { afterEach, describe, expect, it, vi } from "vitest";
import { chromeBuiltIn } from "./chromeBuiltIn";

const request = {
  system: "Passages",
  bookId: null,
  files: [],
  messages: [
    { role: "user" as const, text: "Hi" },
    { role: "assistant" as const, text: "Hello." },
    { role: "user" as const, text: "What is a dam?" },
  ],
};

/** `availability` gets the languages Chrome is asked for. */
function fakeChrome(
  availability: (languages: string[]) => string,
  pieces: string[] = ["A ", "wall."],
) {
  const session = {
    contextWindow: 1000,
    prompt: vi.fn(() => Promise.resolve(pieces.join(""))),
    promptStreaming: vi.fn(
      () =>
        new ReadableStream<string>({
          start(controller) {
            pieces.forEach((piece) => controller.enqueue(piece));
            controller.close();
          },
        }),
    ),
    destroy: vi.fn(),
  };
  const create = vi.fn<(options: unknown) => Promise<typeof session>>(() =>
    Promise.resolve(session),
  );
  vi.stubGlobal("LanguageModel", {
    availability: (options: { expectedInputs: { languages: string[] }[] }) =>
      Promise.resolve(availability(options.expectedInputs[0]!.languages)),
    create,
  });
  return { session, create };
}

const signal = new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

describe("chromeBuiltIn", () => {
  it("is unavailable, with a reason, where the browser has no model", async () => {
    expect(await chromeBuiltIn.status()).toMatchObject({
      state: "unavailable",
      reason: expect.stringContaining("Chrome on a computer") as string,
    });
  });

  it.each([
    ["available", "ready"],
    ["downloadable", "download"],
    ["downloading", "downloading"],
    ["unavailable", "unavailable"],
  ])("reads %s as %s", async (theirs, ours) => {
    fakeChrome(() => theirs);
    expect((await chromeBuiltIn.status()).state).toBe(ours);
  });

  it("falls back to English when Chrome lacks German", async () => {
    const { create } = fakeChrome((languages) =>
      languages.includes("de") ? "unavailable" : "available",
    );
    await chromeBuiltIn.answer(request, () => {}, signal);
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      expectedInputs: [{ type: "text", languages: ["en"] }],
    });
  });

  it("sends the instructions and history, streams, and frees the session", async () => {
    const { create, session } = fakeChrome(() => "available");
    const seen: string[] = [];
    expect(
      await chromeBuiltIn.answer(request, (text) => seen.push(text), signal),
    ).toBe("A wall.");
    expect(seen).toEqual(["A ", "A wall."]);
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      initialPrompts: [
        { role: "system", content: "Passages" },
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello." },
      ],
    });
    expect(session.promptStreaming).toHaveBeenCalledWith("What is a dam?", {
      signal,
    });
    expect(session.destroy).toHaveBeenCalledOnce();
  });

  it("fills in a form", async () => {
    const { create, session } = fakeChrome(() => "available", ["{}"]);
    const form = { type: "object" };
    expect(await chromeBuiltIn.fillForm(request, form, signal)).toBe("{}");
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      initialPrompts: [{ role: "system" }, { role: "user" }, {}],
    });
    expect(session.prompt).toHaveBeenCalledWith("What is a dam?", {
      signal,
      responseConstraint: form,
      omitResponseConstraintInput: true,
    });
    expect(session.destroy).toHaveBeenCalledOnce();
  });

  it("asks the model how much it can read", async () => {
    const { session } = fakeChrome(() => "available");
    expect(await chromeBuiltIn.contextTokens()).toBe(1000);
    expect(session.destroy).toHaveBeenCalledOnce();
  });

  it("never starts a download by answering", async () => {
    const { create } = fakeChrome(() => "downloadable");
    await expect(
      chromeBuiltIn.answer(request, () => {}, signal),
    ).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });
});
