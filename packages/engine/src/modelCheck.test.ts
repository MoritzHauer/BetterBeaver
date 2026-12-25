import { describe, expect, it } from "vitest";
import type { AiModel, AiRequest } from "./aiModel.js";
import { AiError, estimateTokens } from "./aiModel.js";
import { CHECK_QUESTION_COUNT, runModelCheck } from "./modelCheck.js";

const model = (answer: (request: AiRequest) => string): AiModel => ({
  id: "fake",
  name: "Fake",
  about: "",
  place: "device",
  contextTokens: () => Promise.resolve(6000),
  status: () => Promise.resolve({ state: "ready" }),
  prepare: () => Promise.resolve(),
  answer: async (request) => answer(request),
  fillForm: () => Promise.resolve(""),
});

/** Quotes every passage, so it holds every expected word and citation. */
function everything({ system }: AiRequest): string {
  return system
    .split("Passages:\n")[1]!
    .split("\n")
    .map((line, index, lines) =>
      index % 2 === 1
        ? `${line} ${/^\[\d+\]/.exec(lines[index - 1]!)?.[0]}`
        : "",
    )
    .join(" ");
}

/** A clock that moves one second per reading. */
function clock(): () => number {
  let seconds = 0;
  return () => (seconds += 1) * 1000;
}

const signal = new AbortController().signal;

describe("runModelCheck", () => {
  it("fails a model that always answers, because it never admits a gap", async () => {
    const result = await runModelCheck(model(everything), {
      signal,
      now: clock(),
    });
    // The 11 English answers it can quote. The 3 German ones need German.
    expect(result.right).toBe(11);
    expect(result.passed).toBe(false);
  });

  it("fails a model that always says the Book doesn't say", async () => {
    const result = await runModelCheck(
      model(() => "The Book doesn’t say."),
      { signal, now: clock() },
    );
    expect(result.right).toBe(6);
  });

  // Gemma 4 E2B's own words.
  it.each([
    "The text does not specify which tree a beaver likes best.",
    "The provided passages do not state how old a beaver can get.",
  ])("takes “%s” for the same", async (answer) => {
    const result = await runModelCheck(
      model(() => answer),
      { signal, now: clock() },
    );
    expect(result.right).toBe(6);
  });

  it("passes a model that does both, and measures its speed", async () => {
    const german = " Eisen. Rinde. Zwei Jahre.";
    const result = await runModelCheck(
      model((request) =>
        /swim|Canada|weigh|tree|old can|first person/.test(
          request.messages[0]!.text,
        )
          ? "The Book doesn't say that at all."
          : everything(request) + german,
      ),
      { signal, now: clock() },
    );
    expect(result).toMatchObject({
      right: CHECK_QUESTION_COUNT,
      cleanStarts: 3,
      passed: true,
    });
    expect(result.wordsPerSecond).toBeGreaterThan(5);
  });

  it("counts a failed start and carries on", async () => {
    let calls = 0;
    const result = await runModelCheck(
      model((request) => {
        calls += 1;
        if (calls === 1) {
          throw new Error("crashed");
        }
        return everything(request);
      }),
      { signal, now: clock() },
    );
    expect(calls).toBe(CHECK_QUESTION_COUNT);
    expect(result.cleanStarts).toBe(2);
    expect(result.passed).toBe(false);
  });

  it("ends at once when a service says no", async () => {
    let asked = 0;
    await expect(
      runModelCheck(
        model(() => {
          asked += 1;
          throw new AiError("failed", "The limit is reached.");
        }),
        { signal, now: clock() },
      ),
    ).rejects.toThrow("The limit is reached.");
    expect(asked).toBe(1);
  });

  it("stops when asked to", async () => {
    const controller = new AbortController();
    const running = runModelCheck(
      model(() => {
        controller.abort();
        return "";
      }),
      { signal: controller.signal },
    );
    await expect(running).rejects.toThrow();
  });
});

describe("estimateTokens", () => {
  it("counts Cyrillic higher than English", () => {
    expect(estimateTokens("beaver")).toBe(2);
    expect(estimateTokens("бобёр")).toBe(4);
  });
});
