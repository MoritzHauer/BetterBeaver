import Anthropic from "@anthropic-ai/sdk";
import type { AiRequest } from "@betterbeaver/engine";
import { brokeOff, cut, failure, refused, unreachable } from "./failure";
import type { Model, OnlineModel, Target } from "./online";

/** Claude, through Anthropic's own package (spec 0030-2 §1). Loaded with a
 * dynamic import, so only those who connect it download it. */

/** Room for the answer and for what the model thinks before it. */
const ANSWER_TOKENS = 8000;

const client = ({ base, key }: Target): Anthropic =>
  new Anthropic({
    apiKey: key ?? "",
    baseURL: base,
    // The key is the user's own and never leaves their browser for anywhere
    // but Anthropic, which is what this switch is about.
    dangerouslyAllowBrowser: true,
    // A question is sent once and never again without the user.
    maxRetries: 0,
    fetchOptions: { credentials: "omit", referrerPolicy: "no-referrer" },
  });

/** The package's errors as ours. `begun`: part of the answer was there. */
function explain(
  reason: unknown,
  { to }: Target,
  signal: AbortSignal,
  begun: boolean,
): unknown {
  if (signal.aborted || !(reason instanceof Anthropic.APIError)) {
    return reason;
  }
  if (reason instanceof Anthropic.APIConnectionError) {
    return begun ? brokeOff(to) : unreachable(to);
  }
  // An error in the middle of an answer comes without a status.
  const status = (reason as { status?: number }).status ?? 500;
  return failure(to, status, `${reason.type ?? ""} ${reason.apiMessage ?? ""}`);
}

export async function listModels(
  target: Target,
  signal: AbortSignal,
): Promise<OnlineModel[]> {
  try {
    const found: OnlineModel[] = [];
    for await (const model of client(target).models.list({}, { signal })) {
      if (model.lifecycle === "active") {
        found.push({
          id: model.id,
          name: model.display_name,
          contextTokens: model.max_input_tokens,
          lowEffort: model.capabilities?.effort.low.supported === true,
          forms: model.capabilities?.structured_outputs.supported === true,
          free: false,
        });
      }
    }
    return found;
  } catch (reason) {
    throw explain(reason, target, signal, false);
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
  let text = "";
  let stop: string | null;
  try {
    const stream = client(target).messages.stream(
      {
        model,
        max_tokens: ANSWER_TOKENS,
        system: request.system,
        messages: request.messages.map(({ role, text: content }) => ({
          role,
          content,
        })),
        ...(lowEffort || form !== undefined
          ? {
              output_config: {
                ...(lowEffort ? { effort: "low" as const } : {}),
                ...(form === undefined
                  ? {}
                  : {
                      format: {
                        type: "json_schema" as const,
                        schema: form as Record<string, unknown>,
                      },
                    }),
              },
            }
          : {}),
      },
      { signal },
    );
    stream.on("text", (delta) => {
      text += delta;
      onText(text);
    });
    stop = (await stream.finalMessage()).stop_reason;
  } catch (reason) {
    throw explain(reason, target, signal, text !== "");
  }
  if (stop === "refusal") {
    throw refused(target.to);
  }
  if (stop === "model_context_window_exceeded") {
    throw failure(target.to, 413, "");
  }
  if (stop === "max_tokens") {
    throw cut();
  }
  // It can fail to fit the form even though it was held to it, and then none
  // of it is any good.
  return stop === "schema_enforcement_failed" ? "" : text;
}
