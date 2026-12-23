import type { AiModel } from "@betterbeaver/engine";
import { chromeBuiltIn } from "./chromeBuiltIn";
import { online } from "./online";

/**
 * Every AI model the app can use, best first (plan 0030 decision 2). **This
 * list is the only place that knows them**: add an entry and it shows up in
 * Settings and in the chat. A model that needs another engine is one more
 * file next to `chromeBuiltIn.ts`.
 *
 * On-device models come first: with no choice made, a question must not leave
 * the device when it doesn't have to.
 */
export const MODELS: readonly AiModel[] = [chromeBuiltIn, online];
