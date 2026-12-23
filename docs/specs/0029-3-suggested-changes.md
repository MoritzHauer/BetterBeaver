# Spec 0029-3: Suggested changes

Design record: [plan 0029](../plans/0029-ai-chat-and-suggested-changes.md), decision 11. Needs step 1. Boards 11–13.

## Goal

Someone who can edit a Book asks for a change in the chat, reviews each suggestion next to the old text, and keeps or skips it. Kept ones land in the normal draft.

## Required reading

`packages/engine/src/aiModel.ts`, `tutorContext.ts`, `documentEdit.ts`, `documentProblems.ts`, `diffContent.ts`; `apps/web/src/screens/edit/EditSession.tsx`, `diffView.ts`; `docs/content-practices.md` §0.

## 1. The form

Add to `AiModel`:

```ts
fillForm(request: AiRequest, schema: object, signal: AbortSignal): Promise<unknown>;
```

`schema` is a JSON Schema with `additionalProperties: false`. Chrome takes it as `responseConstraint`, Anthropic as `output_config.format`, the OpenAI format as `response_format`.

`packages/engine/src/changeList.ts` defines the only changes there are:

<!-- prettier-ignore -->
| Change | Fields |
| --- | --- |
| `reword` | target id, field (`definition`, `example`, `goal`, note section), new text |
| `addCard` | unit id, term, definition, example |
| `addQuestion` | unit id, stem, options with `correct` and `why` |
| `addNoteSection` | note id, heading, text |

There is no delete, move or reorder, and none for exams, settings, audio or images. Parse with zod. An unknown target id drops that one change and says so.

In a language Book, the script of a word and of its example sentence can't be changed; only explanations and translations can.

## 2. Checks before the user sees a change

1. Apply it to a copy of the draft with `documentEdit.ts` and run the existing validation. A change that adds an error is dropped and counted.
2. Flag a definition over 25 words.
3. In a language Book, apply `bookWords` as in the chat.

New cards and questions carry `generated: true`. Questions have the field; concepts get a new optional one, which older versions ignore, so there is no schema version bump.

## 3. Review and undo

- One change at a time: old text, new text, keep or skip. Reuse the diff rendering.
- "Add 3 to my draft" applies the kept ones as **one** edit, so one Undo restores the exact draft from before.
- Publishing and submitting a suggestion stay where they are. The review screen has no publish button.
- A private Book saves straight away, so its undo restores the copy taken before the change.

The "Change" tab shows only where the Book can be edited today.

## Done when

- A kept change shows up in Diff, a skipped one leaves no trace, and Undo restores the draft byte for byte (tested).
- A made-up id, an exam id and a delete request each change nothing (tested).
