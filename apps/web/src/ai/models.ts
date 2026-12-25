import type { AiModel } from "@betterbeaver/engine";
import { chromeBuiltIn } from "./chromeBuiltIn";
import { storeEngine } from "./engineFiles";
import { GEMMA } from "./gemma";
import { litertModel } from "./litert";
import { online } from "./online";
import { deleteOtherFiles, storedBytes } from "./partFile";

const isPhone = (): boolean =>
  (navigator as { userAgentData?: { mobile: boolean } }).userAgentData
    ?.mobile ?? /Android|iPhone|iPad/.test(navigator.userAgent);

/** On phones only for those who run the app from its source, until a phone has
 * passed the model check with it (spec 0030-5). A model that closes the app
 * is worse than none. */
const gemmaHere = !isPhone() || import.meta.env.DEV;

/**
 * Every AI model the app can use, best first (plan 0030 decision 2). **This
 * list is the only place that knows them**: add an entry and it shows up in
 * Settings and in the chat. A model that LiteRT-LM can run is one more
 * `litertModel`; one that needs another engine is one more file next to
 * `chromeBuiltIn.ts`.
 *
 * On-device models come first: with no choice made, a question must not leave
 * the device when it doesn't have to.
 */
export const MODELS: readonly AiModel[] = [
  chromeBuiltIn,
  ...(gemmaHere ? [litertModel(GEMMA)] : []),
  online,
];

/** After an update of the app: frees the space of a model that it no longer
 * has, and gets the engine that the downloaded one needs now. */
export async function tidyModels(): Promise<void> {
  await deleteOtherFiles([GEMMA.file.id]);
  if ((await storedBytes(GEMMA.file)) === GEMMA.file.bytes) {
    await storeEngine();
  }
}
