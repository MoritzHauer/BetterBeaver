import { AiError } from "@betterbeaver/engine";
import { t } from "../i18n";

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
      t(
        "Your {service} account has no credit left, or your spending limit is reached.",
        { service: to },
      ),
    );
  }
  // Google answers a wrong key with a 400.
  if (status === 401 || (status === 400 && says(/api key/i))) {
    return says(/cors requests are not allowed/i)
      ? failed(
          t("Your {service} account doesn’t allow requests from web apps.", {
            service: to,
          }),
        )
      : failed(t("{service} doesn’t accept this key.", { service: to }));
  }
  if (
    status === 413 ||
    says(
      /context_length|maximum context|context window|prompt is too long|too many tokens|request_too_large/i,
    )
  ) {
    return failed(
      t(
        "This got too long for the model. Start the chat over or pick another model.",
      ),
    );
  }
  if (says(/data policy|routing requirements|no endpoints found/i)) {
    return failed(
      t(
        "No provider of this model promises not to keep your text, so it wasn’t passed on. Pick another model.",
      ),
    );
  }
  if (says(/content_policy|content_filter|moderation|flagged|refusal/i)) {
    return refused(to);
  }
  if (status === 403) {
    return failed(
      t("Your key isn’t allowed to use this model at {service}.", {
        service: to,
      }),
    );
  }
  if (status === 404) {
    return failed(
      t("{service} doesn’t have this model any more. Pick another one.", {
        service: to,
      }),
    );
  }
  if (status === 429) {
    return failed(
      t(
        "You’ve reached {service}’s limit. Wait a little or pick another model.",
        { service: to },
      ),
    );
  }
  if (status === 408 || status >= 500) {
    return failed(
      t("{service} has a problem right now. Try again later.", { service: to }),
    );
  }
  return failed(
    t("{service} turned the request down (error {status}).", {
      service: to,
      status,
    }),
  );
}

export const notAService = (to: string): AiError =>
  new AiError(
    "failed",
    t("{service} didn’t answer like an AI service. Check the address.", {
      service: to,
    }),
  );

export const refused = (to: string): AiError =>
  new AiError(
    "failed",
    t("{service} won’t answer this. Try asking it another way.", {
      service: to,
    }),
  );

export const cut = (): AiError =>
  new AiError("cut", t("The model stopped before it wrote an answer."));

export const unreachable = (to: string): AiError =>
  new AiError(
    "no-connection",
    t("The app couldn’t reach {service}.", { service: to }),
  );

export const brokeOff = (to: string): AiError =>
  new AiError(
    "failed",
    t("The connection to {service} broke off. Try again.", { service: to }),
  );
