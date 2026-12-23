/**
 * The online AI services the app can talk to (plan 0029 decision 8). **This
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
  /** Its terms rule out private use, so learners don't get it. */
  creatorsOnly: boolean;
}

export const SERVICES: Record<ServiceId, Service> = {
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    company: "OpenRouter",
    about: "Many models with one key, some of them free",
    base: "https://openrouter.ai/api/v1",
    keyPage: "https://openrouter.ai/settings/keys",
    terms: "https://openrouter.ai/terms",
    confirm: "I’m 18 or older. OpenRouter requires that.",
    creatorsOnly: false,
  },
  google: {
    id: "google",
    name: "Google (Gemini)",
    company: "Google",
    base: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyPage: "https://aistudio.google.com/apikey",
    keyHint:
      "Take the key from a project with billing turned on. In the EU, Google’s terms allow only that.",
    terms: "https://aistudio.google.com/docs/terms",
    confirm:
      "I’m 18 or older and use this key to make content, not for private learning. Google’s terms require that.",
    creatorsOnly: true,
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic (Claude)",
    company: "Anthropic",
    base: "https://api.anthropic.com",
    keyPage: "https://platform.claude.com/settings/keys",
    keyHint:
      "The Claude plans Max, Ultra and Team include monthly API credits. Claim them there, then make a key. Signing in with the plan itself isn’t possible in other apps.",
    terms: "https://www.anthropic.com/legal/commercial-terms",
    confirm:
      "I use this key to make content, not for private learning. Anthropic’s terms require that.",
    creatorsOnly: true,
  },
  custom: {
    id: "custom",
    name: "Another address",
    company: "",
    about: "Any service in the OpenAI format, also one on your own computer",
    base: "",
    keyHint: "Only needed if the service asks for one.",
    creatorsOnly: false,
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
 * Models of OpenRouter that only creators are offered: OpenRouter's terms pass
 * on those of a model's maker, and Google's and Anthropic's rule out private
 * use. Google also runs the free Gemma models itself. The routers go too,
 * because they may pick any of these.
 */
export function isForCreators(model: string): boolean {
  return (
    /^~?(anthropic\/|google\/gemini|google\/.*:free$)/.test(model) ||
    (model.startsWith("openrouter/") && model !== "openrouter/free")
  );
}
