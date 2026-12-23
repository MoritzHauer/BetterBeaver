# Spec 0030-2: Online AI with the user's own key

Design record: [plan 0030](../plans/0030-ai-chat-and-suggested-changes.md), decisions 8–10 and 13. Needs step 1. Boards 6–10.

**Implemented 2026-12-23**, against a stand-in service. Still open under "Done when": a chat with a real key. Where the code went another way than this spec, the text below says what was built.

## Goal

A user turns on online AI in Settings after reading what leaves the device, connects their own account, and chats on any device with internet, phones included.

## Required reading

`packages/engine/src/aiModel.ts`, `apps/web/src/ai/*`, `apps/web/src/screens/ChatScreen.tsx`, `apps/web/src/offline.ts`, `apps/web/src/progress/backup.ts`, `apps/web/src/screens/PrivacyScreen.tsx`.

## 1. Two connection types

<!-- prettier-ignore -->
| File | Services | How |
| --- | --- | --- |
| `ai/anthropic.ts` | Anthropic | Official SDK `@anthropic-ai/sdk` with `dangerouslyAllowBrowser: true`, loaded by dynamic import so it stays out of the start-up bundle, and left out of the offline cache |
| `ai/openaiFormat.ts` | Google, OpenRouter, any other address | `fetch` to `<base>/chat/completions` with `stream: true` |

The services are listed in `ai/services.ts`, with who may use them (plan 0030 decision 14). Google, OpenRouter and Anthropic answered the finished app's call with "wrong key" on 2026-12-23. **A real answer with a key is untested; test OpenRouter first**, since it is free and covers the shared connection type.

Rules for Anthropic: list models with `client.models.list()` and never hard-code one. Send no `temperature`, `top_p` or `top_k`: they return a 400. Set `output_config.effort` to `low`. Check `stop_reason` before reading the text; `refusal` and `max_tokens` need their own message.

Rules for OpenRouter: always send `provider: { data_collection: "deny" }`. Offer a "Free models only" filter that keeps ids ending in `:free` and `openrouter/free`. Show the limit of 50 requests a day next to it.

Google is only there for developers who run the app from its source (decision 14). Its key field says "from a project with billing", because Google's terms allow only paid use in apps offered in the EEA. Link the terms.

## 2. Consent

Nothing is sent before the user has ticked "I understand that my questions leave this device". The screen lists:

- **Leaves the device:** the question and the current chat, the passages picked for it, the IP address.
- **Never sent by the app:** name, email, learning progress, exams, other Books, protected source files.
- It needs internet, and the service's own terms and prices apply.

Store the consent with a version number (`bb.ai.online.consent`). Ask again when the lists change. Nothing under `bb.ai.online.` is exported or restored: a yes on one device is not a yes on another.

**Private Books are off by default**, one switch per Book, because content-practices §0 keeps unlicensed material on the device. The switch says that.

## 3. The gate

Every request goes through one function, `sendOnline`, which throws a typed error unless all hold: Offline mode is off, consent is current, a key exists where the service needs one, and the Book is public or allowed. Screens show the reason; they don't repeat the checks. The checks themselves are `authorise` in `ai/connection.ts`. The request carries its Book's id (`AiRequest.bookId`), so the gate looks up itself whether the Book is private, and it stops when it can't tell.

A failed request is never retried later by itself. The question stays in the box.

## 4. The key

- In memory only, unless "Remember it on this device" is ticked. Then IndexedDB, store `secrets`, never `localStorage`: the export copies every `bb.*` key.
- Never in an error message, a log or the nav diary.
- "Erase all my data" and "Forget key" delete it.

## 5. Chat

- A strip names the service: "Online: OpenRouter".
- "What was sent" under each question shows the exact text of the request.
- Errors, one sentence each: wrong key (401), no credit (402), limit reached (429), too long, service down (5xx), no internet, refused.

## 6. Datenschutz

New section: which data goes to which service, that it is sent directly and not through us, that it happens only after consent (Art. 6(1)(a) GDPR), how to withdraw it, and that services may be outside the EU.

## Done when

- Chat works on a phone with at least two services and a real key.
- Tests prove that nothing is sent without consent, in Offline mode, or for a private Book that isn't allowed.
- A test exports the progress with a remembered key and doesn't find the key in the file.
- The two pages named under "Free models" in the plan have been checked live, including any minimum age.
