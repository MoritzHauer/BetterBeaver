# Plan 0029: Diagrams in notes and diagram tasks

Status: **designed + implemented 2026-12-23** (owner steps at the end are open) · Owner: Moe · Direction pinned by the owner after trying a clickable prototype on a phone: "Keep all of them". · Builds on [0027](0027-authored-questions-and-exam-mode.md) (authored questions, the Check, exams).

## Purpose

A knowledge Book about software architecture has no pictures. Its notes describe boxes and arrows in sentences, and its questions ask about them in sentences. The subject itself is drawn: layers, dependencies, message flows. Learning it from text alone trains reading, not the thing an architect does with a diagram.

This plan adds diagrams as **data** in two places, notes and questions, and eight ways to work with one. Nothing in it knows about software architecture: a grammar Book can order the steps of a dialogue, a biology Book can sort organisms.

## Goals

- A note can contain a diagram. Tapping a box says what it is.
- A question can show, or be answered on, a diagram:

  | # | Task | The learner |
  | --- | --- | --- |
  | 1 | Missing box | picks the box that belongs in the gap |
  | 2 | Name the pattern | picks what the diagram shows |
  | 3 | Pick the correct diagram | picks one of several small diagrams |
  | 4 | Find the mistake | taps the arrow that breaks a rule |
  | 5 | What is affected? | taps every box a change reaches |
  | 6 | Sort into layers | puts each part into its zone |
  | 7 | Put in order | rebuilds a sequence diagram message by message |
  | 8 | Draw the connections | draws the arrows between the boxes |

- They are ordinary questions: asked once on the unit's Check page, then spaced by Daily Review, and allowed in exams.
- Every task works by touch at 320 px, by mouse and by keyboard.

## Non-goals

- **No graphical diagram editor.** In the app a note's diagram is edited as text with a live picture; questions still have no editor at all (0027 Non-goals).
- **No Mermaid library** and no Mermaid beyond the subset in §1.
- **No drill.** Diagram questions, like all questions, never enter unit practice.
- **No plain "put these lines in order"** (steps of a method, with no participants). Same interaction, different picture; worth adding once a Book wants it.
- **No new content.** Drawing the diagrams of the software-architecture Book is content work under `/ingest` and needs the backend.

## Design

### 1. A diagram is text, in a small subset of Mermaid

Authors and models already write Mermaid, any Mermaid viewer previews it, and a diff of it is readable. The app parses the subset itself (`packages/schema/src/diagram.ts`) and draws it itself (§2). The real library is about 940 KB gzipped and gives no control over tapping a box.

```
flowchart TD
  subgraph pages [Pages]
    shop[Shop page]
  end
  subgraph services [Services]
    cart[Cart] -->|asks for prices| price[Price service]:::given
  end
  shop --> cart
  price -.-> db[(Price database)]
  %% cart: Adds up what the customer wants to buy.
  %% shop-->cart: Goes down exactly one layer.
```

- **Head**: `flowchart TD` (or `TB`), `flowchart LR`, or `sequenceDiagram`.
- **Boxes**: `id[Label]`, `id[(Label)]` for a store, or a bare `id`. Ids are letters, digits and `_`. A label with brackets, braces or pipes goes in double quotes. `<br>` breaks a line.
- **Arrows**: `a --> b`, `a -.-> b` (dashed), `a -->|label| b`, chains `a --> b --> c`. At most one arrow from one box to another; one each way is fine.
- **Groups**: `subgraph id [Label]` … `end`, not nested, no arrows to a group.
- **`:::given`** highlights a box and takes it out of the possible answers ("this one changes").
- **`%% part: text`** says something about a box or an arrow. To Mermaid it is a comment, so the source stays valid everywhere else. It is the text shown when a note's box is tapped, and the reason shown once a question is graded. An arrow named here need not be in the diagram: that is how a "draw the connections" question explains a wrong arrow.
- **Sequence**: `participant id as Label`, `a->>b: text`, `a-->>b: text` (dashed).

**Anything outside the subset is an error naming its line, never skipped.** A line that silently disappeared would leave a diagram that teaches something its author did not write.

Everywhere a part is named, a box is its id and an arrow is `from-->to`, dashed or not.

### 2. Drawing

`apps/web/src/components/diagramLayout.ts` computes positions with no React and no DOM. Its rules are few enough for an author to predict the picture:

- Groups are full-width bands, stacked in written order (`LR`: side by side).
- Boxes outside a group sit above or below a band depending on whether they are written before or after it.
- Inside a block an arrow leads to a later row; boxes in a row keep their written order; a row wider than a phone is folded.
- An arrow is straight, bent only as far as it must be to miss a box.

Dagre was tried first and rejected: it reorders boxes, runs arrows behind them, and grows sideways.

The picture is never enlarged, and never shrunk below three quarters: past that it scrolls. `DiagramView.tsx` renders it as SVG with the app's colour tokens, so both themes come for free. A diagram that cannot be tapped is one image with its content in words as the accessible name (`describeDiagram`); one that can is a group of buttons.

### 3. The question payload

Four additions to `questionPayloadSchema`. The payload alone still decides the task type (0027 §1), through one function, `questionTaskType`.

```ts
diagram?: string;                       // shown with the question
options: { text; correct; why?; diagram?: string }[];   // may now be absent
marks?: string[];                       // the answer is parts of `diagram`
ask?: "sort" | "connect" | "order";     // the answer is `diagram` itself
```

| Task | Payload | Task type | Engine question |
| --- | --- | --- | --- |
| Missing box | `diagram` with one box labelled `?`, `options` | `choice` | `choice` |
| Name the pattern | `diagram`, `options` | `choice` | `choice` |
| Pick the correct diagram | `options`, each with a `diagram` (`text` names it) | `choice` | `choice` |
| Find the mistake / What is affected? | `diagram`, `marks` | `choice` | `choice` |
| Sort into layers | `diagram` with groups, `ask: "sort"` | `assign` | `assign` |
| Put in order | a `sequenceDiagram`, `ask: "order"` | **`order`** | **`order`** |
| Draw the connections | `diagram` with arrows, `ask: "connect"` | **`connect`** | **`connect`** |

**The author draws the finished diagram; the task hides one aspect of it.** `sort` hides the groups, `connect` the arrows, `order` the sequence. So the solution is never written twice, and there is nothing that could disagree with the picture.

`marks` works the same way: every arrow (or every box that is not `given`) is a candidate, and `marks` lists the right ones. All marks are of one kind. The engine turns them into an ordinary `choice` question whose options are the parts, so the derived pick count ("Choose 2"), grading, exam scoring and stored answers are 0027's, unchanged. `sort` becomes an ordinary `assign` question with as many labels as there are groups.

Only `order` and `connect` are new task types. Levels: `order` 5 (it is `scramble`'s act), `connect` 6 (`build`'s). As for all question types the level is only ever read by Review and never climbed by drilling.

### 4. Grading

`countMarks` (`exam.ts`) already counts right, wrong and required marks for `choice` and `assign`. It now covers all four kinds and is the single grader: practice, the Check and Review ask for `right === required && wrong === 0`, exams run its counts through the ruleset.

- `order`: one mark per position. Two identical messages are interchangeable.
- `connect`: one mark per arrow of the diagram, direction included. Dashes and arrow labels are not asked for.

Over-selection stays unreachable (0027 §4): the board takes as many arrows as the diagram has and shows the count.

**Partly right.** A wrong answer with at least one right mark says so: an amber bar, "Partly right: 2 of 3." It is display only. The scheduler still sees a wrong answer, and there is no third grade.

### 5. Validation

- **(ai)** Every diagram parses: a question's, an option's, and every ` ```mermaid ` block of a note.
- **(aj)** The payload is answerable:
  - `marks`: a flowchart; every mark exists, is not `given`, and all are boxes or all arrows; at least one candidate is not marked; no duplicates.
  - `sort`: a flowchart with at least two groups, every box in a group, no two boxes with the same label.
  - `connect`: a flowchart with at least one arrow and no pair connected both ways (the board turns an arrow around instead of drawing a second one).
  - `order`: a sequence diagram with at least three messages.
  - `ask` and `marks` need `diagram` and exclude each other, `options` and `labels`.
  - One gap at most, and only in a `choice` with exactly one correct text option.
  - Option diagrams: all options or none; not together with `labels` or a gap.
- **(ae)**, 0027's payload class, keeps its rules for questions answered by options.
- **(af)** compares the task's type with `questionTaskType`. **(ag)** admits all four question types in exams.

Class (aj) lives in `questionProblems(payload)`, which the engine's construction gate also asks, so a half-finished draft is never built into a question.

### 6. Notes

A fenced ` ```mermaid ` block is a new `NoteBlock` kind, `diagram`, with the same `raw` partition guarantee as every other kind. An unclosed fence is ordinary text. In the reader it draws the diagram; boxes that have a `%%` text can be tapped and show it underneath. A block that does not parse shows its source, since only a draft can hold one.

In the note editor the block is a text field with the live picture, or the parser's message, under it. "+ Diagram" inserts a small one to start from.

### 7. The boards

All four live beside 0027's two (`questionInputs.tsx`, `diagramBoards.tsx`) as presentational components, and `QuestionBoard` picks one, so practice, the exam runner and the exam report stop choosing for themselves.

- **Options**: as today, with the diagram above. The gap shows the chosen option. Option diagrams sit side by side, two to a row on a phone. Where one option is asked for, another tap moves the choice.
- **Marks**: the diagram is the input. For arrows, the arrow nearest to the finger wins, because where two cross the upper one would always win.
- **Sort**: parts in one scrolling row above the zones; the next part is selected by itself, so sorting is one tap per part. A placed part can be tapped and moved.
- **Order**: messages below, the growing sequence diagram above. A tap fills the first free row; tapping a row takes its message out and leaves the hole.
- **Connect**: drag from box to box, or tap one and then the other. Tapping an arrow removes it; drawing it the other way round turns it. The layout ignores the arrows and shuffles the boxes, since a layout that follows the arrows gives them away.

Once graded, right parts are green, wrong ones red, and missed ones dashed green, each with a symbol, never by colour alone. The `%%` reasons of the parts involved are listed below.

### 8. Schema version

Two new task types, and `options` may be absent: an older client rejects both. `CONTENT_SCHEMA_VERSION` goes from 3 to **4**, with 0012 §8's procedure: bump, republish every listed document, re-export the seed. The last two are owner steps, and the order matters: **deploy the app first**. Nothing changes for private Books, which contain none of this.

A diagram in a note alone needs no bump: an older client shows the source as text.

## Verification

- Unit tests per layer: parser, layout, validator, engine, note blocks, boards.
- A synthetic Book with all eight tasks and a note, packed as `.bbbook`, imported into a fresh browser profile and played through at 375 px and 320 px, in both themes, with right, wrong and partly right answers, plus an exam over all of them.

## Owner steps after merge

1. Deploy.
2. Republish the listed documents at schema 4 and re-export the seed.
3. Add diagrams to the software-architecture Book through `/ingest`.
