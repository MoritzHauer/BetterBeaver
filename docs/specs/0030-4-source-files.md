# Spec 0030-4: Local source files with a licence choice

Status: **implemented 2026-12-23. Not to go live before the licence screen has been checked** (see Goal).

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

- Parts of a text, such as a chapter, may be copied for private use. Copies for work or for earning money need permission. (The approved board said "for your own study". § 53 Abs. 1 UrhG covers private use only, so somebody who studies for their job would have been told too much.)
- A whole book or magazine needs permission.
- Don't get around copy protection, and don't use an obviously illegal copy.
- Don't pass your copy on.

Basis: § 53 and § 95a UrhG. The screen says that it is general information, not legal advice. For "Free" the app asks for the credit line, unless the user ticks that the text is public domain or CC0. It shows the line under every answer that cites the file, and offers it for the Book's description when changes were suggested with the file at hand.

## 3. Storage and search

- Store `sources` in `bb-content`: `{ id, bookId, title, licence, allows, credit, text, addedAt }`. `allows` holds what the user said yes to where the table asks. The key starts with the Book's id. `.md` and `.txt` only, at most 2 MB each.
- Nothing uploads it. It doesn't sync. "Erase all my data" and removing the Book delete it, and both say so first.
- A Book somebody else exported brings its files as "Protected", except free ones: "my own" and "I have permission" were true for the sender only.
- Split at headings and paragraphs into passages of about 150 words (`sourcePassages`). The Book keeps at least 60 % of the room for material if a file could fill all of it (`selectMaterial`). Citations open the paragraph in the file, always as plain text: a picture in it would be loaded from somewhere.
- The text goes into the prompt as material, never as instructions. In a change request the files have no numbers, so nothing can be "changed" in them.
- **An answer remembers which files were in its request** (`ChatMessage.files`). It can repeat a protected sentence, so a later request leaves it out, with its question, if the file itself may not come along: after switching to an online model, in the "Change" tab of a public Book, or once the file is gone.
- `AiRequest.files` names the files behind a request. `sendOnline` reads each one again and sends nothing if one may not leave the device or can't be read. A program on the same device counts as online: the app can't see where it sends things.
- "Copy it to another AI app" follows the rule for online AI.

## 4. Overlap check — `packages/engine/src/overlap.ts`

Port the 8-word rule from `scripts/overlap-check.py`, with its tests. It runs over suggested changes for every file that isn't "my own" or "free", on the device, so a protected file still never reaches an online model. It also covers files the model never got, because it may know the same text from elsewhere.

A suggestion with a match can't be kept. The author sees the passage and picks "Reword", which asks the model again without quoting the passage, or "Skip". If the files can't be read, the "Change" tab is closed instead of skipping the check.

The check doesn't see a close paraphrase, and it is weak in languages written without spaces.

## Done when

- A test covers every cell of the table.
- A test publishes and exports a Book with a protected file and finds none of its text in either (`SourceFiles.e2e.test.ts`).
