# Spec 0030-3: Suggested changes

Status: **implemented 2026-12-23**. Where building it showed a better way, the text below says what was built.

Design record: [plan 0030](../plans/0030-ai-chat-and-suggested-changes.md), decision 11. Needs step 1. Boards 11–13.

## Goal

Someone who can edit a Book asks for a change in the chat, reviews each suggestion next to the old text, and keeps or skips it. Kept ones land in the normal draft.

## Required reading

`packages/engine/src/aiModel.ts`, `tutorContext.ts`, `documentEdit.ts`, `documentProblems.ts`, `diffContent.ts`; `apps/web/src/screens/edit/EditSession.tsx`, `diffView.ts`; `docs/content-practices.md` §0.

## 1. The form

`AiModel` has:

```ts
fillForm(request: AiRequest, form: object, signal: AbortSignal): Promise<string>;
```

`form` is a JSON Schema with `additionalProperties: false`. Chrome takes it as `responseConstraint`, Anthropic as `output_config.format`, the OpenAI format as `response_format`. A model that can't be held to a form (`forms: false` in the saved connection) only gets it described in the request, so the reply is text, and `readChanges` takes nothing in it for granted.

`packages/engine/src/changeList.ts` defines the only changes there are:

<!-- prettier-ignore -->
| Change | Fields |
| --- | --- |
| `reword` | number, field (`definition`, `example`, `translation`, `goal`, `text`), new text |
| `addCard` | the unit's number, term, definition, example |
| `addQuestion` | the unit's number, question, options with `correct` and `why` |
| `addNoteSection` | the number of a note's part, heading, text |

There is no delete, move or reorder, and none for exams, settings, audio or images. The model gets numbered entries and never an id. A number that isn't there drops that one change and says so.

A note is offered in parts, split at its headings and around every picture, table and diagram. Those are never inside a part, so rewriting one can't lose them.

In a language Book the words and sentences themselves can't be changed, and no word can be added; only explanations and translations can.

## 2. Checks before the user sees a change

1. Apply it to a copy of the draft and run the existing validation. A change that adds a problem is dropped and counted.
2. A definition over 25 words gets a warning.
3. In a language Book, apply `bookWords` as in the chat. Words the author wrote in the chat are fine.
4. A card or question that is there already is dropped.
5. All of it runs again when the review opens: a text that has changed since is not overwritten.

New cards and questions carry `generated: true`. Questions had the field; concepts got it, optional, so there is no schema version bump. A new card joins the unit's flashcards, a new question gets its own exercise: a Book without generated exercises would never ask them otherwise.

## 3. Review and undo

- One change at a time: old text, new text, keep or skip. Reuse the diff rendering.
- "Add 3 changes to the draft" applies the kept ones as **one** edit, so one Undo restores the exact draft from before. It is offered for 30 seconds, and only while the draft is still what the changes made of it. After it the suggestions can be reviewed again.
- Publishing and submitting a suggestion stay where they are. The review screen has no publish button.
- A private Book saves straight away, so its undo restores the copy taken before the change.

The "Change" tab shows only where the Book can be edited today.

## Done when

- A kept change shows up in Diff, a skipped one leaves no trace, and Undo restores the draft byte for byte (tested).
- A made-up id, an exam id and a delete request each change nothing (tested).
