# Plan 0029: AI chat and suggested changes, with a swappable model

Status: **designed, step 1 implemented 2026-12-23**, steps 2–5 not started · Owner: Moe · Date: 2026-12-23 · Direction approved by the owner over a plan page and 17 screen boards (2026-12-23)

## Purpose

A learner can ask about the unit they are reading and get an answer built from the Book's own content. Later steps let the same model suggest changes to the content, which the owner of the content keeps or skips.

The model is a replaceable part. On-device models are a proof of concept today and are expected to get better soon, so nothing in the app may depend on which one answers.

## The owner's three rules

1. **Stay on the licence-safe side.** The app ships no source files. A user may add one locally for more context, and is told first what its licence allows.
2. **Online AI is allowed and off by default.** Before the first request the user is told what leaves the device and that it needs internet.
3. **On-device AI is a proof of concept.** The app is ready for it, and the model is easy to exchange.

## Non-goals

- No AI paid for by BetterBeaver, no server of ours in between, no shared key.
- No AI grading, no change to review dates, no access to exams.
- No publishing by a model. Ever.
- No voice, no whole units written by a model, no outside agents driving the app.

## Decisions

<!-- prettier-ignore -->
| # | Decision | Why |
| --- | --- | --- |
| 1 | **Book content is the knowledge base.** Source files are optional, private extras (step 4) | The Book is already in our own words and licence-checked (content-practices §0); a source usually is not |
| 2 | **One interface, `AiModel`, and one list, `MODELS`.** Screens, prompts, checks and saved chats never name a model | Swapping the model is the owner's rule 3. A new model is a list entry; a new engine is one file |
| 3 | **The app picks the passages and numbers them; the model may only cite numbers.** A citation that matches no passage is dropped | A model can invent a source name, but it can't invent a link the app draws |
| 4 | **An answer with no valid citation says so on screen** | Silence would look like an answer from the Book |
| 5 | **Foreign words are checked by the app, not by the prompt.** In a language Book whose script differs from its glosses, a word that is not in the Book is replaced before it is shown | Leading models fail on Kyrgyz word forms, and a learner can't spot a wrong one. Where both use the same script the app can't tell the languages apart, so the chat says it can't check |
| 6 | **Exam questions never enter a prompt** | The chat would give the exam away |
| 7 | **Chats live in IndexedDB, one per unit, lesson or Book**, outside the progress export and inside "Erase all my data" | They can hold anything the user typed. `localStorage` is exported whole and has a small quota |
| 8 | **Offline mode also blocks model downloads and online AI.** A model already on the device keeps working | Offline mode promises no network at all |
| 9 | **Protected source files are blocked from online AI**, with no "send anyway" | Whether such an upload is allowed is disputed in Germany; blocking is the safe side of rule 1 |
| 10 | **Every user brings their own key, stored outside the `bb.` prefix**, and only for the session unless they tick "Remember" | The export copies every `bb.*` key. A shared key could be read from the page |
| 11 | **AI changes come as a filled-in form that existing edit functions apply** | Small models are unreliable at running tools, and `documentEdit.ts` already strips references correctly |
| 12 | **A model is "Experimental" until it passes the built-in check** of 20 questions: 16 right, 5 words a second, three clean starts in a row | The same yardstick for every model, run on the user's own device |
| 13 | **Free models are offered through OpenRouter only**, always with `data_collection: "deny"` | See "Free models" below |

## Free models

Researched 2026-12-23, after the owner asked whether free tiers are an option.

<!-- prettier-ignore -->
| Service | Free use | Can the app offer it? |
| --- | --- | --- |
| OpenRouter | Models marked `:free` and the router `openrouter/free`. 50 requests a day, or 1,000 after buying at least 10 credits ([FAQ](https://openrouter.ai/docs/faq)) | **Yes.** By default OpenRouter may route to providers that store and train on the text. `provider.data_collection: "deny"` limits it to providers that don't ([routing docs](https://openrouter.ai/docs/guides/routing/provider-selection)). The app always sends it, so some free models will answer "no provider" |
| Google Gemini | Unpaid quota with a key from AI Studio | **Not advertised.** The [terms](https://ai.google.dev/gemini-api/terms) allow only Paid Services in apps made available to users in the EEA, Switzerland or the UK. Google also calls for no personal data in unpaid use. The Google entry therefore asks for a key from a project with billing |
| Anthropic Claude | None. The API has no free tier, and a Claude subscription is a separate product | With a key. The cheapest current model costs $0.10 per million input tokens, so a question about one unit costs well below a cent |

Read directly: both OpenRouter pages. Read only as search summaries, because the hosts are blocked in the build environment: Google's terms and Anthropic's free-tier status. **Check both against the live pages before step 2 ships.** Google's terms may also set a minimum age, which could not be read.

## How it works

1. The user opens the chat from a unit, a lesson or a Book. That is the chat's **scope**.
2. `buildPassages` turns the scope's cards, sentences, questions and note sections into passages, without exam questions.
3. `selectPassages` keeps them all if they fit the model's budget, and otherwise ranks them by keyword against the question.
4. `buildAnswerRequest` writes the instructions, the numbered passages and as much of the chat as fits.
5. The chosen `AiModel` streams an answer.
6. `readAnswer` strips the citation markers, resolves them to passages and, in a language Book, replaces words the Book doesn't have.
7. The chat is saved on the device.

Steps 2–4 and 6 are pure functions in `packages/engine`. Only step 5 differs between models.

## Steps

Each step ships on its own. Steps 2 and 3 don't depend on each other; step 4 needs step 2's consent rules; step 5 can come any time after step 1.

<!-- prettier-ignore -->
| Step | What | Spec | Status |
| --- | --- | --- | --- |
| 1 | Chat with a swappable model; Chrome's built-in model is the first entry | [0029-1](../specs/0029-1-chat-and-model-list.md) | done 2026-12-23 |
| 2 | Online AI with consent and the user's own key; brings chat to phones | [0029-2](../specs/0029-2-online-ai.md) | open |
| 3 | Suggested changes with review and undo | [0029-3](../specs/0029-3-suggested-changes.md) | open |
| 4 | Local source files with a licence choice | [0029-4](../specs/0029-4-source-files.md) | open |
| 5 | Gemma as a download on phones, experimental | [0029-5](../specs/0029-5-gemma-on-device.md) | open |

## Risks

- **Wrong answers sound right.** Every answer shows the cards it used, and the screen says it can be wrong.
- **A key in a browser can be stolen** by any script running in the page. The app loads no outside scripts, forgets the key by default and advises a separate key with a spending limit.
- **A user picks the wrong licence.** The app can't check it. The strictest option is preselected.
- **A source file hides instructions.** No model can publish, delete or open other data. The worst case is a bad suggestion the user skips.
- **Chrome changes or removes its model.** The status check then reports it as unavailable and the copy route remains.

## Open questions

1. Who checks the licence wording before step 4 ships? § 53 and § 95a UrhG were only readable as search summaries.
2. Does Google's paid-only clause also apply when every user brings their own key? The plan assumes yes.
3. Does Gemma 4 download without an account (step 5)?
