import type { AiRequest } from "@betterbeaver/engine";
import { locale, t } from "../i18n";
import { mayUse } from "./audience";
import {
  brokeOff,
  cut,
  failure,
  notAService,
  refused,
  unreachable,
} from "./failure";
import type { Model, OnlineModel, Target } from "./online";

/**
 * The OpenAI format, which most services and the programs for one's own
 * computer speak (spec 0030-2 §1). Written by hand: it is one request and one
 * stream.
 */

/** Room for the answer and for what a model thinks before it. */
const ANSWER_TOKENS = 8000;

async function call(
  target: Target,
  path: string,
  signal: AbortSignal,
  body?: object,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(target.base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(target.key === undefined
          ? {}
          : { authorization: `Bearer ${target.key}` }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch (reason) {
    // The browser gives no reason: no internet, a wrong address and a server
    // that doesn't allow web pages all look the same.
    throw signal.aborted ? reason : unreachable(target.to);
  }
  if (!response.ok) {
    throw failure(
      target.to,
      response.status,
      await response.text().catch(() => ""),
    );
  }
  return response;
}

interface ListedModel {
  id: string;
  name?: string;
  context_length?: number;
  max_context_length?: number;
  supported_parameters?: string[];
  pricing?: { prompt: string; completion: string };
  architecture?: { output_modalities?: string[] };
}

/** Google lists its other models too, and only the name tells them apart. */
const NOT_FOR_CHAT =
  /embedding|image|banana|tts|audio|live|transcribe|translate|robotics|computer-use|omni|decision/;

const perMillion = (price: string): string =>
  (Number(price) * 1e6).toLocaleString(locale, {
    style: "currency",
    currency: "USD",
  });

export async function listModels(
  target: Target,
  signal: AbortSignal,
): Promise<OnlineModel[]> {
  if (target.service === "openrouter") {
    // Its model list is public, so the list alone says nothing about the key.
    await call(target, "/key", signal);
  }
  const answer = (await (
    await call(target, "/models", signal)
  )
    .json()
    .catch(() => null)) as { data?: ListedModel[] } | null;
  if (!Array.isArray(answer?.data)) {
    throw notAService(target.to);
  }
  return answer.data.flatMap((model): OnlineModel[] => {
    const id = model.id.replace(/^models\//, "");
    if (
      (target.service === "google" &&
        (!id.startsWith("gemini") || NOT_FOR_CHAT.test(id))) ||
      // Only for requests that wait for hours.
      (target.service === "openrouter" && id.endsWith(":batch")) ||
      (model.architecture?.output_modalities ?? ["text"]).join() !== "text"
    ) {
      return [];
    }
    const { pricing } = model;
    const free =
      target.service === "openrouter" &&
      (id.endsWith(":free") || id === "openrouter/free");
    return [
      {
        id,
        name: model.name ?? id,
        contextTokens: model.context_length ?? model.max_context_length ?? null,
        lowEffort:
          target.service === "google" ||
          model.supported_parameters?.includes("reasoning_effort") === true,
        // OpenRouter turns the request down when the model can't.
        forms:
          target.service !== "openrouter" ||
          model.supported_parameters?.includes("structured_outputs") === true,
        free,
        ...(free
          ? { price: t("Free") }
          : pricing !== undefined && Number(pricing.prompt) >= 0
            ? {
                price: t("{read} per million tokens read, {written} written", {
                  read: perMillion(pricing.prompt),
                  written: perMillion(pricing.completion),
                }),
              }
            : {}),
      },
    ];
  });
}

interface Chunk {
  choices?: {
    delta?: { content?: string | null };
    finish_reason?: string | null;
  }[];
  error?: { code?: number | string; message?: string };
}

/** The `data:` lines of a stream, one by one. Other lines are comments that
 * only keep the connection open. */
async function* events(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    rest += done
      ? `${decoder.decode()}\n`
      : decoder.decode(value, { stream: true });
    const lines = rest.split(/\r?\n/);
    rest = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data:")) {
        yield line.slice("data:".length).trim();
      }
    }
    if (done) {
      return;
    }
  }
}

export async function answer(
  target: Target,
  { model, lowEffort }: Model,
  request: AiRequest,
  onText: (soFar: string) => void,
  signal: AbortSignal,
  form?: object,
): Promise<string> {
  const response = await call(target, "/chat/completions", signal, {
    model,
    messages: [
      { role: "system", content: request.system },
      ...request.messages.map(({ role, text }) => ({ role, content: text })),
    ],
    stream: true,
    ...(lowEffort ? { reasoning_effort: "low" } : {}),
    ...(form === undefined
      ? {}
      : {
          response_format: {
            type: "json_schema",
            json_schema: { name: "form", strict: true, schema: form },
          },
        }),
    ...(target.service === "openrouter"
      ? {
          max_tokens: ANSWER_TOKENS,
          provider: {
            // Without it, OpenRouter may pick a provider that keeps the text
            // and trains on it.
            data_collection: "deny",
            // Companies whose own terms rule this user out (`SERVICES`).
            ignore: [
              ...(mayUse(target.who, "developer")
                ? []
                : ["google-ai-studio", "google-vertex"]),
              ...(mayUse(target.who, "creator") ? [] : ["anthropic"]),
            ],
          },
        }
      : {}),
  });

  let text = "";
  let finish: string | null | undefined;
  try {
    if (response.body === null) {
      throw new TypeError("no body");
    }
    for await (const data of events(response.body)) {
      if (data === "[DONE]") {
        break;
      }
      const chunk = JSON.parse(data) as Chunk;
      if (chunk.error !== undefined) {
        throw failure(
          target.to,
          Number(chunk.error.code) || 500,
          JSON.stringify(chunk.error),
        );
      }
      const choice = chunk.choices?.[0];
      finish = choice?.finish_reason ?? finish;
      if (choice?.delta?.content) {
        text += choice.delta.content;
        onText(text);
      }
    }
  } catch (reason) {
    // The browser's words for a lost connection, or half a line of JSON.
    throw reason instanceof TypeError || reason instanceof SyntaxError
      ? brokeOff(target.to)
      : reason;
  }
  if (finish === "content_filter") {
    throw refused(target.to);
  }
  if (finish === "length") {
    throw cut();
  }
  return text;
}
