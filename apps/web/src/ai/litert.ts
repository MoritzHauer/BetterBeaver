import type { AiModel, AiRequest, ModelStatus } from "@betterbeaver/engine";
import type { Engine } from "@litert-lm/core";
import { formatNumber, t } from "../i18n";
import { deleteEngine, loaderUrl, storeEngine } from "./engineFiles";
import { cut } from "./failure";
import {
  diedLoading,
  holdModel,
  loadingEnded,
  loadingStarted,
  survived,
} from "./loadGuard";
import type { PartFile } from "./partFile";
import {
  brokeOff,
  deleteFile,
  downloadFile,
  openFile,
  storedBytes,
} from "./partFile";

/**
 * Models that the app downloads itself and runs with LiteRT-LM, Google's
 * engine for `.litertlm` files (spec 0030-5). Another such model is one more
 * call of `litertModel` in `models.ts`.
 */
export interface LitertModel {
  id: string;
  name: string;
  about: string;
  file: PartFile;
  /** Who hosts the file. */
  from: string;
  licence: string;
  /** What one request may use, the answer included. More takes more memory. */
  contextTokens: number;
  /** `cpu` is for the tests: a real model is too big for it. */
  runsOn?: "gpu" | "cpu";
}

/** The model takes some gigabytes of memory, so it isn't kept for longer than
 * somebody thinks about the next question. */
const IDLE_MS = 5 * 60_000;

interface Running {
  id: string;
  engine: Promise<Engine>;
  release: () => void;
}
let running: Running | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;

/** Says in its own words what is wrong. Everything else is the engine's and
 * means nothing to a user. */
class NotNow extends Error {}

async function stop(): Promise<void> {
  clearTimeout(idle);
  const last = running;
  running = null;
  if (last !== null) {
    // An engine that never came up or lost its graphics chip has nothing to
    // close.
    await last.engine.then((engine) => engine.close()).catch(() => {});
    last.release();
  }
}

async function load(model: LitertModel): Promise<Engine> {
  const file = await openFile(model.file);
  if (file === undefined) {
    throw new NotNow(t("The model isn’t downloaded yet."));
  }
  // Already here, unless the app was updated to a newer one a moment ago.
  await storeEngine().catch((reason: unknown) => {
    throw new NotNow(
      t(
        "The app was updated and needs internet once before the model runs again.",
      ),
      { cause: reason },
    );
  });
  const { Backend, Engine, getOrLoadGlobalLiteRtLm } =
    await import("@litert-lm/core");
  await getOrLoadGlobalLiteRtLm(loaderUrl());
  return Engine.create({
    model: file,
    maxNumTokens: model.contextTokens,
    ...(model.runsOn === "cpu"
      ? { backend: Backend.CPU }
      : // Without this it keeps memory for pictures.
        { maxNumImages: 0 }),
  });
}

async function start(model: LitertModel): Promise<Engine> {
  clearTimeout(idle);
  if (running !== null && running.id !== model.id) {
    await stop();
  }
  if (running === null) {
    const release = await holdModel();
    if (release === null) {
      throw new NotNow(
        t("Another tab of this app is using the model. Close it first."),
      );
    }
    loadingStarted(model.id);
    running = { id: model.id, engine: load(model), release };
  }
  return running.engine;
}

/** Why this device can't run it, or `null`. */
async function missing(model: LitertModel): Promise<string | null> {
  const gpu = (
    navigator as { gpu?: { requestAdapter(): Promise<object | null> } }
  ).gpu;
  if (
    gpu === undefined ||
    !("Suspending" in WebAssembly) ||
    navigator.storage?.getDirectory === undefined ||
    navigator.locks === undefined
  ) {
    return t(
      "This browser can’t run it. The newest Chrome or Edge on a computer can.",
    );
  }
  if (model.runsOn !== "cpu" && (await gpu.requestAdapter()) === null) {
    return t(
      "It needs this device’s graphics chip, and the browser can’t use that.",
    );
  }
  return null;
}

/** Whole parts are written next to the old ones, and a browser wants some
 * room of its own. */
const SPARE_BYTES = 300_000_000;

async function status(model: LitertModel): Promise<ModelStatus> {
  const reason = await missing(model);
  if (reason !== null) {
    return { state: "unavailable", reason };
  }
  const stored = await storedBytes(model.file);
  if (stored === model.file.bytes) {
    return {
      state: "ready",
      ...((await diedLoading(model.id))
        ? {
            warning: t(
              "The app closed the last time this model was loaded. This device may not have enough memory for it.",
            ),
          }
        : {}),
    };
  }
  // Somebody who has started already finds out from the download itself.
  if (stored === 0) {
    const { quota = 0, usage = 0 } = await navigator.storage.estimate();
    const needed = model.file.bytes + SPARE_BYTES;
    if (quota - usage < needed) {
      return {
        state: "unavailable",
        reason: t(
          "It needs {needed} GB of free space, and the browser has {free} GB for this app.",
          {
            needed: gigabytes(needed),
            free: gigabytes(Math.max(0, quota - usage)),
          },
        ),
      };
    }
  }
  return { state: "download" };
}

export const gigabytes = (bytes: number): string =>
  formatNumber(bytes / 1e9, 1);

const stopped = (signal: AbortSignal): Promise<never> =>
  new Promise((_, reject) => {
    signal.throwIfAborted();
    signal.addEventListener("abort", () => reject(signal.reason as Error), {
      once: true,
    });
  });

async function answer(
  model: LitertModel,
  request: AiRequest,
  onText: (soFar: string) => void,
  signal: AbortSignal,
): Promise<string> {
  let text = "";
  let full = false;
  try {
    // Loading takes some seconds and can't be stopped. "Stop" doesn't wait for
    // it, and the next question finds it done.
    const engine = await Promise.race([start(model), stopped(signal)]);
    const chat = await engine.createConversation({
      initialMessages: [
        { role: "system", content: request.system },
        ...request.messages
          .slice(0, -1)
          .map(({ role, text: content }) => ({ role, content })),
      ],
      // It would think for longer than a phone's user waits.
      thinkingConfig: { enableThinking: false },
    });
    try {
      const reader = chat
        .sendMessageStream(request.messages.at(-1)?.text ?? "")
        .getReader();
      // Also ends the reading: the stream closes with it.
      const onAbort = (): void => void reader.cancel().catch(() => {});
      signal.addEventListener("abort", onAbort);
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          full = value.finish_reason === "max_tokens";
          for (const part of typeof value.content === "string"
            ? [{ type: "text" as const, text: value.content }]
            : (value.content ?? [])) {
            if (part.type === "text") {
              text += part.text;
            }
          }
          if (text !== "") {
            loadingEnded();
            onText(text);
          }
        }
      } finally {
        signal.removeEventListener("abort", onAbort);
      }
    } finally {
      await chat.close();
    }
  } catch (reason) {
    if (!signal.aborted) {
      // Whatever it was, the next question gets a fresh start.
      await stop();
      throw reason instanceof NotNow
        ? reason
        : new Error(
            t(
              "It stopped working. The device may be short of memory: close other tabs and apps, then try again.",
            ),
            { cause: reason },
          );
    }
  } finally {
    loadingEnded();
    clearTimeout(idle);
    idle = setTimeout(() => void stop(), IDLE_MS);
  }
  signal.throwIfAborted();
  survived(model.id);
  if (full) {
    throw cut();
  }
  return text;
}

export function litertModel(model: LitertModel): AiModel {
  const { id, name, about, file, from, licence, contextTokens } = model;
  return {
    id,
    name,
    about,
    place: "device",
    contextTokens: () => Promise.resolve(contextTokens),
    status: () => status(model),
    onDevice: {
      bytes: file.bytes,
      from,
      licence,
      stored: () => storedBytes(file),
      remove: async () => {
        await stop();
        await deleteFile(file);
        await deleteEngine();
      },
    },
    prepare: async (onProgress, signal) => {
      // Small and from our own server, so whoever has the big file has both.
      await storeEngine(signal).catch((reason: unknown) => {
        signal.throwIfAborted();
        throw brokeOff(reason);
      });
      await downloadFile(
        file,
        (stored) => onProgress(stored / file.bytes),
        signal,
      );
    },
    answer: (request, onText, signal) => answer(model, request, onText, signal),
    // It can't be held to a form. The request describes it.
    fillForm: (request, _form, signal) =>
      answer(model, request, () => {}, signal),
  };
}
