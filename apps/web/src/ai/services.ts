import { t } from "../i18n";
import type { Audience } from "./audience";

/**
 * The online AI services the app can talk to (plan 0030 decision 8). **This
 * list is the only place that knows them.** A service in the OpenAI format is
 * one more entry here; another format is one more file like `anthropic.ts`.
 */
export type ServiceId = "openrouter" | "google" | "anthropic" | "custom";

export interface Service {
  id: ServiceId;
  name: string;
  /** Who gets the questions; "" for an address the user types in. */
  company: string;
  about?: string;
  /** Where its API lives; "" for an address the user types in. */
  base: string;
  keyPage?: string;
  keyHint?: string;
  terms?: string;
  /** What its terms ask of the user, as a sentence to agree to. */
  confirm?: string;
  /** Who its terms let use it. Anthropic's rule out private use. Google's also
   * rule out any app that people under 18 are likely to use, so the published
   * app doesn't have it at all (owner decision 2026-12-23). */
  for: Audience;
}

export const SERVICES: Record<ServiceId, Service> = {
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    company: "OpenRouter",
    about: t("Many models with one key, some of them free"),
    base: "https://openrouter.ai/api/v1",
    keyPage: "https://openrouter.ai/settings/keys",
    terms: "https://openrouter.ai/terms",
    confirm: t("I’m 18 or older. OpenRouter requires that."),
    for: "learner",
  },
  google: {
    id: "google",
    name: "Google (Gemini)",
    company: "Google",
    base: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyPage: "https://aistudio.google.com/apikey",
    keyHint: t(
      "Take the key from a project with billing turned on. In the EU, Google’s terms allow only that.",
    ),
    terms: "https://aistudio.google.com/docs/terms",
    confirm: t(
      "I’m 18 or older and use this key to develop this app, not for private learning. Google’s terms require that.",
    ),
    for: "developer",
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic (Claude)",
    company: "Anthropic",
    base: "https://api.anthropic.com",
    keyPage: "https://platform.claude.com/settings/keys",
    keyHint: t(
      "The Claude plans Max, Ultra and Team include monthly API credits. Claim them there, then make a key. Signing in with the plan itself isn’t possible in other apps.",
    ),
    terms: "https://www.anthropic.com/legal/commercial-terms",
    confirm: t(
      "I use this key to make content, not for private learning. Anthropic’s terms require that.",
    ),
    for: "creator",
  },
  custom: {
    id: "custom",
    name: t("Another address"),
    company: "",
    about: t("Any service in the OpenAI format, also one on your own computer"),
    base: "",
    keyHint: t("Only needed if the service asks for one."),
    for: "learner",
  },
};

/** An address on the machine the app itself runs on. */
export function isLocal(base: string): boolean {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname);
  } catch {
    return false;
  }
}

/** The typed address, tidied up, or `null` when the app can't use it. Plain
 * `http` would send the key and the questions unencrypted. */
export function readAddress(typed: string): string | null {
  try {
    const url = new URL(typed.trim());
    if (
      url.protocol !== "https:" &&
      !(url.protocol === "http:" && isLocal(url.href))
    ) {
      return null;
    }
    // A name and password in an address would be shown wherever it is.
    if (url.username !== "" || url.password !== "") {
      return null;
    }
    return (url.origin + url.pathname)
      .replace(/\/+$/, "")
      .replace(/\/chat\/completions$/, "");
  } catch {
    return null;
  }
}

/** The listed service a typed address belongs to. Typing it would get around
 * that service's own rules. */
export function listedService(base: string): Service | undefined {
  const { hostname } = new URL(base);
  return Object.values(SERVICES).find(
    (service) =>
      service.base !== "" && new URL(service.base).hostname === hostname,
  );
}

/** Who gets the questions, as the user reads it. */
export function recipient(id: ServiceId, base: string): string {
  return id === "custom" ? new URL(base).host : SERVICES[id].company;
}

/**
 * Who may use a model of OpenRouter's. Its terms pass on those of a model's
 * maker, so the same rules hold as for the maker itself. Google also runs the
 * free Gemma models, and the routers may pick any of these.
 */
export function modelFor(model: string): Audience {
  if (
    /^~?google\/(gemini|.*:free$)/.test(model) ||
    (model.startsWith("openrouter/") && model !== "openrouter/free")
  ) {
    return "developer";
  }
  return /^~?anthropic\//.test(model) ? "creator" : "learner";
}
