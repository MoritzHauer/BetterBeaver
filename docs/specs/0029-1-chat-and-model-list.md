# Spec 0029-1: Chat with a swappable model

Design record: [plan 0029](../plans/0029-ai-chat-and-suggested-changes.md). Do not reopen its decisions.

## Goal

On a computer with Chrome's built-in model, a learner asks about a unit, a lesson or a Book, offline, and opens the card behind the answer. Everywhere else they get a clear reason and can copy the question with the unit's content. A second model can be added without touching a screen.

## Required reading

<!-- prettier-ignore -->
| File | Region |
| --- | --- |
| `packages/schema/src/entities.ts` | item payloads, `parseClozeMarkup`/`stripClozeMarkup`, `examSchema` |
| `packages/engine/src/noteBlocks.ts` | `NoteBlock`, `parseNoteBlocks` |
| `apps/web/src/content/idb.ts`, `content/private-store.ts` | whole files |
| `apps/web/src/route.ts` | whole file |
| `apps/web/src/App.tsx` | the content-loading effect, the book-family branch, the `book`/`lesson`/`unit` branches |
| `apps/web/src/offline.ts`, `progress/backup.ts` | whole files |

## 1. The model interface — `packages/engine/src/aiModel.ts`

```ts
export type ModelStatus =
  | { state: "ready" }
  | { state: "download" } // can run here, needs a download first
  | { state: "downloading" }
  | { state: "unavailable"; reason: string }; // one sentence for the user

export interface AiModel {
  id: string; // stored as the user's choice; never reuse one
  name: string;
  about: string; // one line: size, where it runs
  place: "device" | "online";
  contextTokens(): Promise<number>; // what a request may use, answer included; asked, never assumed
  status(): Promise<ModelStatus>;
  prepare(
    onProgress: (fraction: number) => void,
    signal: AbortSignal,
  ): Promise<void>;
  answer(
    request: AiRequest,
    onText: (soFar: string) => void,
    signal: AbortSignal,
  ): Promise<string>;
}
```

`AiRequest` is `{ system: string; messages: { role: "user" | "assistant"; text: string }[] }`, and the last message is always the user's. `onText` receives the whole text so far, not a delta. Step 3 adds a third method for filling in a form.

## 2. Passages, prompt and answer — `packages/engine/src/tutorContext.ts`

- `buildPassages(content, scope, noteMarkdown)`: one passage per card, sentence, pair and question, one per note section, and one for each unit's title and goal. Every passage carries `lessonId`, `unitId` and the trail `page` that shows it. An item used by two units appears once. **Every item that an exam's task uses is left out**, also when a unit owns it too.
- `selectPassages(passages, query, budget)`: all of them if they fit; otherwise the best by keyword, in reading order. Words match when equal or when one starts with the other and the shorter has at least four letters, so `incisor` finds `incisors` and a Kyrgyz stem finds its suffixed form. With no match at all, the unit titles and goals go in.
- `buildAnswerRequest(...)`: the instructions, the numbered passages, then the newest messages that fit. Citation markers are removed from earlier answers, because the numbers change with every question.
- `readAnswer(raw, passages, words)`: returns the shown text, the cited passages in order of first use, and how many words were replaced.
- `bookWords(content, noteMarkdown)`: the words a language Book contains, or `null` when the app can't tell the languages apart (a `general` domain, or glosses in the same script). `null` turns the replacement off.

## 3. The model check — `packages/engine/src/modelCheck.ts`

Twenty fixed questions over a small fixed text in our own words: 11 in English and 3 in German that the text answers, and 6 that it doesn't. An answer counts as right when it holds an expected word **and** cites an expected passage, or, for the last 6, when it says the Book doesn't cover it. Each of the first three that answers without an error is a clean start. Pass: 16 right, 5 words a second, 3 clean starts.

## 4. Web layer — `apps/web/src/ai/`

- `models.ts`: `MODELS`, the saved choice (`bb.ai.model`), saved check results (`bb.ai.check.<id>`), and `prepareModel`, which refuses in Offline mode. **It is the only way to start a download.**
- `chromeBuiltIn.ts`: `LanguageModel` from the Prompt API. One session per answer, destroyed afterwards. `answer` refuses unless Chrome reports `available`, because creating a session in any other state starts a download.
- `chat-store.ts`: object store `chats` in `bb-content`, which moves to version 3. Read failures give an empty chat; write failures reject, and the screen says the chat isn't saved.

`eraseAllData` clears the chats. Deleting a private Book deletes its chats too. The progress export leaves them out.

## 5. Screens

- **Ask** button in the header of the Book, lesson and unit screens. Hidden while editing.
- Routes `#/books/<b>/ask`, `…/lessons/<l>/ask`, `…/units/<u>/ask`. Back returns to the page the user came from, including the trail page of a unit.
- `ChatScreen` shows one of three things: the chat, the download offer, or the reason why no model runs here with the copy route.
- Tapping a source opens a sheet with the passage as it is in the Book and a button to its page.
- Copying warns that the text goes to the other app, and says more for a private Book.
- Settings gets an "AI model" card: the list with status, the check, and "Delete all chats".
- The Datenschutz page gains "AI on this device".

Leave out everything of steps 2–5. No button may point at a feature that isn't there.

## Done when

- With a model on the device and no network, the chat answers and the source opens its card.
- A test adds a second model through `MODELS` alone and both screens use it.
- No request goes out in Offline mode, and `prepareModel` refuses there.
- Exam questions never appear in a request (tested).
- `corepack pnpm check` passes.
