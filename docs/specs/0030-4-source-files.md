# Spec 0030-4: Local source files with a licence choice

Design record: [plan 0030](../plans/0030-ai-chat-and-suggested-changes.md), decisions 1 and 9. Needs steps 1 and 2; uses step 3 if it is there. Boards 14–17.

## Goal

A user adds a Markdown or text file to a Book for more context. It stays on their device, and the app applies the rules of its licence.

**Before this ships, someone with legal knowledge checks the wording on the licence screen.** The law was only readable as search summaries.

## Required reading

`packages/engine/src/tutorContext.ts`, `apps/web/src/content/idb.ts`, `content/private-transfer.ts`, `scripts/overlap-check.py`, `docs/content-practices.md` §0.

## 1. The rules — `packages/engine/src/sourceRules.ts`

One table, and every caller reads it:

<!-- prettier-ignore -->
| Whose text | Chat on the device | Online AI | Changes in a public Book | Export with the Book |
| --- | --- | --- | --- | --- |
| Protected, or not sure (**preselected**) | yes | no | no | no |
| My own | yes | yes | yes | user's choice |
| Free: public domain, CC0, CC BY | yes | yes | yes, with credit | user's choice |
| Other Creative Commons: SA, NC, ND | yes | yes | no | no |
| Written permission | yes | if it says so | if it says so | if it says so |

All five can feed changes in a private Book, in new words. There is no "send anyway" for a no.

The choice lives on the file record, not in the Book: a Book document must never reveal which protected files its author owns.

## 2. What the user is told

For a protected text, before saving:

- Single chapters or excerpts for your own study are fine.
- A whole book or magazine needs permission.
- Don't get around copy protection, and don't use an obviously illegal copy.
- Don't pass your copy on.

Basis: § 53 and § 95a UrhG. The screen says that it is general information, not legal advice. For CC BY the app asks for the credit line and shows it wherever the source is cited.

## 3. Storage and search

- Store `sources` in `bb-content`: `{ id, bookId, title, licence, credit?, text, addedAt }`. `.md` and `.txt` only, at most 2 MB each.
- Nothing uploads it. It doesn't sync. "Erase all my data" and deleting the Book remove it.
- Split at headings and paragraphs into passages of about 150 words and feed them to `selectPassages` after the Book's own. Citations open the paragraph in the file.
- The text goes into the prompt as material, never as instructions.

## 4. Overlap check — `packages/engine/src/overlap.ts`

Port the 8-word rule from `scripts/overlap-check.py`, with its tests. It runs over suggested changes for every file that isn't "my own" or "free", on the device, so a protected file still never reaches an online model.

## Done when

- A test covers every cell of the table.
- A test publishes and exports a Book with a protected file and finds none of its text in either.
