# Spec 0030-5: Gemma as a download, experimental

Status: **implemented 2026-12-25, hidden on phones until the owner's phone has passed the model check** (see Open).

Design record: [plan 0030](../plans/0030-ai-chat-and-suggested-changes.md), decisions 2, 8 and 12. Needs step 1. **Nothing waits for this step.**

## Goal

A user downloads an open model once and then asks offline, on a phone if the phone can take it.

## Required reading

`packages/engine/src/aiModel.ts`, `modelCheck.ts`, `apps/web/src/ai/*`, `apps/web/vite.config.ts` (the offline bundle's file list). Read the current [LiteRT-LM web documentation](https://developers.google.com/edge/litert-lm/js) before writing against it.

## What had to be found out first

<!-- prettier-ignore -->
| Question | Answer |
| --- | --- |
| Does Gemma 4 E2B run through LiteRT-LM in Chrome on Android, and does the tab survive ten questions? | **Open.** It needs the owner's phone. No report of it was found, and Google's figures for the web are from a MacBook only |
| Can the file be downloaded without an account? | Yes. [Hugging Face](https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm) asks for none, and lets a browser fetch it in parts. 2.4 GB |
| May we use it? | Yes, [Apache 2.0](https://huggingface.co/google/gemma-4-E2B-it) for the model and [for the engine](https://github.com/google-ai-edge/LiteRT-LM). The Gemini API's terms (step 2) don't apply: nothing goes to Google |
| Does the browser keep the file after a restart? | Yes in Chromium on a computer. Open for the phone |

## The pieces

<!-- prettier-ignore -->
| File in `apps/web/src/ai/` | Does |
| --- | --- |
| `gemma.ts` | The model as data: address, size and the hash of each part. **Swapping the model means changing this file only** |
| `litert.ts` | `litertModel(entry)` makes an `AiModel` of such an entry |
| `partFile.ts` | Downloads and keeps a big file in parts. Knows nothing about AI |
| `engineFiles.ts` | Keeps the engine's WebAssembly for offline use |
| `loadGuard.ts` | One tab at a time, and the crash marker |
| `check.ts` | The results of the model check, moved out of `choice.ts` |

`AiModel` got `onDevice` (size, host, licence, `stored()`, `remove()`) instead of the `remove()` that this spec asked for first: the download card needs the rest as well.

## Rules

1. **The app hosts the engine itself.** The package would fetch it from a public server. `vite.config.ts` puts it under `ai-engine/<version>/` with its licence. It is 25 MB, left out of what every user downloads, and fetched when a user downloads a model.
2. **The address names one version of the model for good**, and each part of 32 MB is checked against a hash that comes with the app before it is saved. So a download can stop anywhere, and nobody can swap the file later.
3. **The download goes through `prepareModel`**, so Offline mode blocks it. The host sees the user's IP address and the app's web address, which a browser always sends along, and gets no cookie. The screen and the privacy page say so.
4. **A model is offered only where it can run.** Otherwise the card names what is missing: the browser, the graphics chip or the space.
5. **One tab holds the model**, and lets go of it after five minutes without a question. It takes gigabytes of memory.
6. **A marker is written before loading and cleared with the first words of the answer.** Found at the next start while no tab holds the model, it means that the browser closed the app. The result of the model check is void then, and the app says so. Leaving the page is not a crash.
7. **The marker and the check results stay out of an export.** They are about one device.
8. **On phones the model is hidden**, except for those who run the app from its source.

## Exchanging the model

1. `node scripts/ai-model-parts.ts <new id> <address>` prints the `file` entry. The address holds the commit, not `main`. Compare the hash of the whole file with the one on its page.
2. Put it into `gemma.ts` with the new id. The app deletes the old file by itself.
3. Check the licence, and the model with the check in Settings.

The engine is a separate update (`@litert-lm/core`, pinned). The app fetches the matching files by itself after an update.

## Trying it on a phone

1. The quick way needs nothing of ours: open [Google's chat demo](https://google-ai-edge.github.io/LiteRT-LM/web_demos/chat/index.html) in Chrome on the phone, take Gemma 4 E2B and ask ten questions. If the tab closes itself, stop here.
2. Then the app: connect the phone by USB with USB debugging on. On the computer, run `corepack pnpm dev` and `adb reverse tcp:5173 tcp:5173`. On the phone, open `http://localhost:5173`, download the model under "Ask" in any Book, and start the check under Settings → AI model.
3. Close Chrome completely, open the app again and see whether the model is still there.

## What Gemma can do

Tried on a computer's processor with the texts the app writes, not in the browser: 18 of 20 in the model check, right card numbers, and usable suggestions in the "Change" tab. It is weak at translating, so a question should be in the Book's language. Details are in the [changelog](../CHANGELOG.md#0030-ai-chat-suggested-changes).

## Open

- **The model check on the owner's phone, with its result in the plan.** Passed: `gemmaHere` in `models.ts` goes, and phones get the model. Failed: it stays, until a better model takes its place.
