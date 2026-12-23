import type { AiModel, AiRequest, ModelStatus } from "@betterbeaver/engine";
import { t } from "../i18n";

/**
 * The model a browser brings along, through the Prompt API
 * (https://github.com/webmachinelearning/prompt-api): Gemini Nano in Chrome on
 * computers. Typed here by hand because TypeScript's DOM library doesn't have
 * it yet; only what is used.
 */
interface Session {
  contextWindow?: number;
  prompt(
    input: string,
    options: {
      signal: AbortSignal;
      responseConstraint: object;
      omitResponseConstraintInput: boolean;
    },
  ): Promise<string>;
  promptStreaming(
    input: string,
    options: { signal: AbortSignal },
  ): ReadableStream<string>;
  destroy(): void;
}
interface Languages {
  expectedInputs: { type: "text"; languages: string[] }[];
  expectedOutputs: { type: "text"; languages: string[] }[];
}
interface PromptApi {
  availability(
    options: Languages,
  ): Promise<"unavailable" | "downloadable" | "downloading" | "available">;
  create(
    options: Languages & {
      signal: AbortSignal;
      initialPrompts?: { role: string; content: string }[];
      monitor?: (monitor: EventTarget) => void;
    },
  ): Promise<Session>;
}

const promptApi = (): PromptApi | undefined =>
  (globalThis as { LanguageModel?: PromptApi }).LanguageModel;

const speaking = (...languages: string[]): Languages => ({
  expectedInputs: [{ type: "text", languages }],
  expectedOutputs: [{ type: "text", languages }],
});

/** Chrome has to be told the languages up front and turns the whole model
 * down when it lacks one of them. English is the one every version has. */
const LANGUAGES = [speaking("en", "de"), speaking("en")];

async function best(api: PromptApi): Promise<{
  languages: Languages;
  availability: Awaited<ReturnType<PromptApi["availability"]>>;
}> {
  for (const languages of LANGUAGES) {
    const availability = await api.availability(languages);
    if (availability !== "unavailable") {
      return { languages, availability };
    }
  }
  return { languages: speaking("en"), availability: "unavailable" };
}

/** More would only make a model this small slower. */
const MOST_TOKENS = 6000;
/** For a browser that doesn't say. */
const FALLBACK_TOKENS = 4000;
let windowSize: number | undefined;

/** A session for `answer`'s use, and never the start of a download: that is
 * `prepare`'s job alone, because Offline mode has to be able to stop it. */
async function openSession(
  initialPrompts: { role: string; content: string }[],
  signal: AbortSignal,
): Promise<Session> {
  const api = promptApi();
  const found = api === undefined ? undefined : await best(api);
  if (api === undefined || found?.availability !== "available") {
    throw new Error(t("The browser’s AI model isn’t ready."));
  }
  return api.create({ ...found.languages, signal, initialPrompts });
}

/** Everything a session starts with: all but the last message. */
const before = (request: AiRequest): { role: string; content: string }[] => [
  { role: "system", content: request.system },
  ...request.messages
    .slice(0, -1)
    .map(({ role, text }) => ({ role, content: text })),
];

async function status(): Promise<ModelStatus> {
  const api = promptApi();
  if (api === undefined) {
    return {
      state: "unavailable",
      reason: t(
        "This browser has no AI model of its own. Chrome on a computer has one.",
      ),
    };
  }
  switch ((await best(api)).availability) {
    case "available":
      return { state: "ready" };
    case "downloadable":
      return { state: "download" };
    case "downloading":
      return { state: "downloading" };
    case "unavailable":
      return {
        state: "unavailable",
        reason: t(
          "This browser can’t run its AI model on this device. Chrome needs a computer with 22 GB of free disk space and either more than 4 GB of graphics memory or 16 GB of RAM.",
        ),
      };
  }
}

export const chromeBuiltIn: AiModel = {
  id: "chrome-built-in",
  name: t("Built into the browser"),
  about: t("In Chrome on a computer, this is Google’s Gemini Nano."),
  place: "device",
  status,

  async contextTokens() {
    if (windowSize === undefined) {
      const session = await openSession([], new AbortController().signal);
      windowSize = session.contextWindow ?? FALLBACK_TOKENS;
      session.destroy();
    }
    return Math.min(windowSize, MOST_TOKENS);
  },

  async prepare(onProgress, signal) {
    const api = promptApi();
    if (api === undefined) {
      throw new Error(t("This browser has no AI model of its own."));
    }
    const { languages } = await best(api);
    const session = await api.create({
      ...languages,
      signal,
      monitor: (monitor) => {
        monitor.addEventListener("downloadprogress", (event) => {
          onProgress((event as ProgressEvent).loaded);
        });
      },
    });
    session.destroy();
  },

  async fillForm(request, form, signal) {
    const session = await openSession(before(request), signal);
    try {
      return await session.prompt(request.messages.at(-1)?.text ?? "", {
        signal,
        responseConstraint: form,
        // The request describes the form already, and room is short.
        omitResponseConstraintInput: true,
      });
    } finally {
      session.destroy();
    }
  },

  async answer(request, onText, signal) {
    const session = await openSession(before(request), signal);
    try {
      const reader = session
        .promptStreaming(request.messages.at(-1)?.text ?? "", { signal })
        .getReader();
      let text = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          return text;
        }
        text += value;
        onText(text);
      }
    } finally {
      session.destroy();
    }
  },
};
