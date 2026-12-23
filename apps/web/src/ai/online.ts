import type { AiModel, AiRequest, ModelStatus } from "@betterbeaver/engine";
import { AiError } from "@betterbeaver/engine";
import type { Connection } from "./connection";
import { authorise, readConnection } from "./connection";
import { t } from "../i18n";
import type { Audience } from "./audience";
import { audience, mayUse } from "./audience";
import * as openaiFormat from "./openaiFormat";
import type { ServiceId } from "./services";
import { isLocal, modelFor, recipient } from "./services";

/** One entry of a service's own model list. */
export interface OnlineModel {
  id: string;
  name: string;
  contextTokens: number | null;
  lowEffort: boolean;
  forms: boolean;
  free: boolean;
  /** One line about the price, if the service says. */
  price?: string;
}

/** Where a request goes. */
export interface Target {
  service: ServiceId;
  base: string;
  key: string | undefined;
  /** For messages to the user. */
  to: string;
  /** Decides which providers and models are left out. */
  who: Audience;
}

/** What a request needs to know about the model. */
export type Model = Pick<Connection, "model" | "lowEffort" | "forms">;

/** What each API format has to be able to do. */
interface Format {
  listModels(target: Target, signal: AbortSignal): Promise<OnlineModel[]>;
  answer(
    target: Target,
    model: Model,
    request: AiRequest,
    onText: (soFar: string) => void,
    signal: AbortSignal,
    /** A JSON Schema the reply has to fit. */
    form?: object,
  ): Promise<string>;
}

/** Anthropic's own package is only loaded by those who use it. */
const formatOf = async (service: ServiceId): Promise<Format> =>
  service === "anthropic" ? await import("./anthropic") : openaiFormat;

async function open(
  connection: Pick<Connection, "service" | "base"> & { model?: string },
  bookId: string | null,
  typedKey: string | undefined,
  files: readonly string[] = [],
): Promise<{ target: Target; format: Format }> {
  const { service, base } = connection;
  const key = await authorise(connection, bookId, typedKey, files);
  return {
    target: {
      service,
      base,
      key,
      to: recipient(service, base),
      who: await audience(),
    },
    format: await formatOf(service),
  };
}

/**
 * The only way a question leaves this device. It is sent once: a failed
 * request is never tried again by itself.
 */
export async function sendOnline(
  connection: Connection,
  request: AiRequest,
  onText: (soFar: string) => void,
  signal: AbortSignal,
  { typedKey, form }: { typedKey?: string | undefined; form?: object } = {},
): Promise<string> {
  const { target, format } = await open(
    connection,
    request.bookId,
    typedKey,
    request.files,
  );
  return format.answer(
    target,
    connection,
    request,
    onText,
    signal,
    connection.forms ? form : undefined,
  );
}

/** The models a key can use, which is also what tests the key. */
export async function listOnlineModels(
  connection: Pick<Connection, "service" | "base">,
  signal: AbortSignal,
  typedKey?: string,
): Promise<OnlineModel[]> {
  const { target, format } = await open(connection, null, typedKey);
  const models = await format.listModels(target, signal);
  const usable =
    target.service === "openrouter"
      ? models.filter(({ id }) => mayUse(target.who, modelFor(id)))
      : models;
  if (usable.length === 0) {
    throw new AiError(
      "failed",
      t("{service} has no model for this key.", { service: target.to }),
    );
  }
  return usable;
}

/** Enough for a unit or a lesson. More would cost the user more and make the
 * answers slower, not better. */
const MOST_TOKENS = 12_000;
/** Programs for the user's own computer often cut longer texts off without
 * saying so. */
const FALLBACK_TOKENS = 4000;

/** Whatever the user has connected, as one entry of the model list. */
export const online: AiModel = {
  id: "online",
  get name() {
    return readConnection()?.modelName ?? t("Online AI");
  },
  get about() {
    return this.to === undefined
      ? ""
      : t("From {company}.", { company: this.to });
  },
  get place() {
    const connection = readConnection();
    return connection !== null && isLocal(connection.base)
      ? "device"
      : "online";
  },
  get to() {
    const connection = readConnection();
    return connection === null
      ? undefined
      : recipient(connection.service, connection.base);
  },

  contextTokens() {
    const connection = readConnection();
    return Promise.resolve(
      Math.min(
        connection?.contextTokens ??
          (connection?.service === "custom" ? FALLBACK_TOKENS : MOST_TOKENS),
        MOST_TOKENS,
      ),
    );
  },

  async status(): Promise<ModelStatus> {
    const connection = readConnection();
    if (connection === null) {
      return { state: "unavailable", reason: t("Online AI is off.") };
    }
    try {
      await authorise(connection, null);
    } catch (reason) {
      if (!(reason instanceof AiError) || reason.kind !== "no-connection") {
        return {
          state: "unavailable",
          reason: reason instanceof Error ? reason.message : String(reason),
        };
      }
      // Being without internet passes, and the chat says so itself.
    }
    return { state: "ready" };
  },

  prepare: () => Promise.resolve(),

  answer(request, onText, signal) {
    const connection = readConnection();
    if (connection === null) {
      return Promise.reject(new AiError("blocked", t("Online AI is off.")));
    }
    return sendOnline(connection, request, onText, signal);
  },

  fillForm(request, form, signal) {
    const connection = readConnection();
    if (connection === null) {
      return Promise.reject(new AiError("blocked", t("Online AI is off.")));
    }
    return sendOnline(connection, request, () => {}, signal, { form });
  },
};
