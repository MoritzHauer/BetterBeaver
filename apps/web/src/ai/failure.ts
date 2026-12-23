import { AiError } from "@betterbeaver/engine";

/**
 * What a service's error means, as one sentence. The service's own words are
 * only searched, never shown or logged: some of them repeat the key.
 */
export function failure(to: string, status: number, said: string): AiError {
  const failed = (message: string): AiError => new AiError("failed", message);
  const says = (pattern: RegExp): boolean => pattern.test(said);

  if (
    status === 402 ||
    says(
      /credit balance|insufficient_quota|insufficient credits|spend limit|usage limits/i,
    )
  ) {
    return failed(
      `Your ${to} account has no credit left, or your spending limit is reached.`,
    );
  }
  // Google answers a wrong key with a 400.
  if (status === 401 || (status === 400 && says(/api key/i))) {
    return says(/cors requests are not allowed/i)
      ? failed(`Your ${to} account doesn’t allow requests from web apps.`)
      : failed(`${to} doesn’t accept this key.`);
  }
  if (
    status === 413 ||
    says(
      /context_length|maximum context|context window|prompt is too long|too many tokens|request_too_large/i,
    )
  ) {
    return failed(
      "This got too long for the model. Start the chat over or pick another model.",
    );
  }
  if (says(/data policy|routing requirements|no endpoints found/i)) {
    return failed(
      "No provider of this model promises not to keep your text, so it wasn’t passed on. Pick another model.",
    );
  }
  if (says(/content_policy|content_filter|moderation|flagged|refusal/i)) {
    return refused(to);
  }
  if (status === 403) {
    return failed(`Your key isn’t allowed to use this model at ${to}.`);
  }
  if (status === 404) {
    return failed(`${to} doesn’t have this model any more. Pick another one.`);
  }
  if (status === 429) {
    return failed(
      `You’ve reached ${to}’s limit. Wait a little or pick another model.`,
    );
  }
  if (status === 408 || status >= 500) {
    return failed(`${to} has a problem right now. Try again later.`);
  }
  return failed(`${to} turned the request down (error ${status}).`);
}

export const notAService = (to: string): AiError =>
  new AiError(
    "failed",
    `${to} didn’t answer like an AI service. Check the address.`,
  );

export const refused = (to: string): AiError =>
  new AiError("failed", `${to} won’t answer this. Try asking it another way.`);

export const cut = (): AiError =>
  new AiError("cut", "The model stopped before it wrote an answer.");

export const unreachable = (to: string): AiError =>
  new AiError("no-connection", `The app couldn’t reach ${to}.`);

export const brokeOff = (to: string): AiError =>
  new AiError("failed", `The connection to ${to} broke off. Try again.`);
