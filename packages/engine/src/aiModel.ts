/**
 * The one interface every AI model fits (plan 0030 decision 2). Screens,
 * prompts, checks and saved chats only ever see this, so a better model is a
 * new list entry and a new engine is one new file.
 */

export interface AiMessage {
  role: "user" | "assistant";
  text: string;
}

export interface AiRequest {
  /** Instructions and the numbered passages. */
  system: string;
  /** Oldest first; the last one is always the user's. */
  messages: AiMessage[];
  /** The Book the passages come from, or `null` when they come from none.
   * Never sent anywhere: whoever would pass the text on checks with it
   * whether this Book may leave the device. */
  bookId: string | null;
  /** The user's own files that some of the text comes from. Not sent either:
   * each has a licence that says whether it may leave the device. */
  files: readonly string[];
}

/**
 * A failure whose message is one finished sentence for the user, shown as it
 * is. `blocked`: the app itself stopped it and nothing was sent.
 * `no-connection`: nobody was reached. `cut`: the answer hit its length limit;
 * what came before is still good.
 */
export class AiError extends Error {
  constructor(
    readonly kind: "blocked" | "no-connection" | "cut" | "failed",
    message: string,
  ) {
    super(message);
    this.name = "AiError";
  }
}

export type ModelStatus =
  /** `warning` is one sentence about the last time, shown as it is. */
  | { state: "ready"; warning?: string | undefined }
  /** Can run here, but has to be downloaded first. */
  | { state: "download" }
  | { state: "downloading" }
  /** `reason` is one sentence, shown to the user as it is. */
  | { state: "unavailable"; reason: string };

/** A model whose file the app itself keeps on the device. */
export interface ModelOnDevice {
  bytes: number;
  /** Who the file comes from, and so sees the user's IP address. */
  from: string;
  licence: string;
  /** How much of it is here, in bytes. More than none and less than all of it
   * is a paused download: `prepare` goes on from there. */
  stored(): Promise<number>;
  remove(): Promise<void>;
}

export interface AiModel {
  /** Saved as the user's choice, so an id is never reused for another model. */
  id: string;
  name: string;
  /** One line for the model list: where it runs, what it needs. */
  about: string;
  place: "device" | "online";
  /** Who gets every question, for a model that isn't part of this app or the
   * browser: a company's name or an address. */
  to?: string | undefined;
  /** Only for a model this app downloads. A browser looks after its own. */
  onDevice?: ModelOnDevice;
  /** What one request may use in total, the answer included. Asked instead of
   * written down, because a browser can swap its model without telling us. */
  contextTokens(): Promise<number>;
  status(): Promise<ModelStatus>;
  /** Downloads the model. Call it through the app's own gate, never directly:
   * Offline mode has to be able to stop it. */
  prepare(
    onProgress: (fraction: number) => void,
    signal: AbortSignal,
  ): Promise<void>;
  /** `onText` gets the whole text so far, not the newest piece. */
  answer(
    request: AiRequest,
    onText: (soFar: string) => void,
    signal: AbortSignal,
  ): Promise<string>;
  /** Asks for a filled-in form instead of an answer. `form` is a JSON Schema;
   * a model that can't be held to one gets the request alone, so the request
   * describes the form as well and the reply is still only text. */
  fillForm(
    request: AiRequest,
    form: object,
    signal: AbortSignal,
  ): Promise<string>;
}

/**
 * A deliberately high guess at a text's token count: about four characters a
 * token in plain Latin letters, about one and a half in everything else.
 * Every model counts differently and most can't be asked cheaply, and
 * overshooting only means one passage fewer.
 */
export function estimateTokens(text: string): number {
  let plain = 0;
  let other = 0;
  for (const char of text) {
    if (char.charCodeAt(0) < 128) {
      plain += 1;
    } else {
      other += 1;
    }
  }
  return Math.ceil(plain / 4 + other / 1.5);
}
