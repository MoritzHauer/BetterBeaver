# Spec 0030-5: Gemma as a download, experimental

Design record: [plan 0030](../plans/0030-ai-chat-and-suggested-changes.md), decisions 2, 8 and 12. Needs step 1. **Nothing waits for this step.**

## Goal

A user downloads an open model once and then asks offline, on a phone if the phone can take it.

## Find out first

Half a day of testing on a real phone comes before any screen work. Stop and report if one answer is no:

1. Does Gemma 4 E2B run through LiteRT-LM in Chrome on Android, and does the tab survive ten questions?
2. Can the 2.3 GB file be downloaded without an account? The host sees the user's IP address, so name it on the screen.
3. Does the browser keep the file after a restart (`navigator.storage.persist()`)?

## Required reading

`packages/engine/src/aiModel.ts`, `modelCheck.ts`, `apps/web/src/ai/*`, `apps/web/vite.config.ts` (the offline bundle's file list). Read the current LiteRT-LM web documentation before writing against it.

## What to build

- `apps/web/src/ai/litert.ts` implements `AiModel`. The engine (about 25 MB) loads by dynamic import after the user opts in, and is excluded from the app's offline bundle.
- Download with progress, pause and resume, into the browser's private file system, through `prepareModel` so Offline mode blocks it. Check the file's hash before the first use.
- Check for free space and WebGPU before offering it, and name what is missing.
- Add an optional `remove()` to `AiModel` and a "Remove model" button in Settings for models that have it.
- Count crashes: write a marker before loading and clear it after the first answer. A marker found at start-up means the last load failed, and it resets the clean starts in the model check.

## Done when

- The model check has run on the owner's phone, and its result is written into the plan.
- If it fails, the entry stays hidden on phones until a better model takes its place in the list.
