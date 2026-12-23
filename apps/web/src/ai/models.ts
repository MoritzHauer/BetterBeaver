import type { AiModel } from "@betterbeaver/engine";
import { chromeBuiltIn } from "./chromeBuiltIn";

/**
 * Every AI model the app can use, best first (plan 0029 decision 2). **This
 * list is the only place that knows them**: add an entry and it shows up in
 * Settings and in the chat. A model that needs another engine is one more
 * file next to `chromeBuiltIn.ts`.
 */
export const MODELS: readonly AiModel[] = [chromeBuiltIn];
