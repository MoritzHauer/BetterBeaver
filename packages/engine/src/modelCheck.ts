import type { AiModel } from "./aiModel.js";
import { AiError } from "./aiModel.js";
import type { DomainContent } from "./domain.js";
import type { Material, Passage } from "./tutorContext.js";
import { NOT_COVERED, buildAnswerRequest, readAnswer } from "./tutorContext.js";

/**
 * The same small exam for every model (plan 0030 decision 12), so that two of
 * them can be compared on the device that has to run them. The text is our
 * own, and so are the questions.
 */

const card = (id: string, title: string, text: string): Passage => ({
  id,
  title,
  text,
  kind: "card",
  page: "concepts",
  lessonId: "check",
  unitId: "check",
});

const PASSAGES: Passage[] = [
  card(
    "dam",
    "Dam",
    "Beavers pile logs and mud across a stream. The water behind the dam gets deep enough to hide the door of their lodge.",
  ),
  card(
    "lodge",
    "Lodge",
    "A lodge is a dome of branches and mud. Its entrance lies under water, so wolves can't get in.",
  ),
  card(
    "teeth",
    "Teeth",
    "A beaver's front teeth never stop growing. Iron in the enamel colours them orange. Gnawing wears them down.",
  ),
  card(
    "kit",
    "Kit",
    "A young beaver is called a kit. It stays with its parents for about two years.",
  ),
  card(
    "tail",
    "Tail",
    "A beaver slaps its flat tail on the water to warn the others. In autumn the tail stores fat for the winter.",
  ),
  card(
    "food",
    "Food",
    "Beavers eat bark, leaves and water plants. They don't eat fish. For the winter they sink branches next to the lodge.",
  ),
];

const DOMAIN: DomainContent = {
  domain: {
    id: "check",
    code: "check",
    kind: "general",
    title: "Check",
    glossLanguage: "en",
  },
  entries: [],
  families: [],
  linksByEntryId: new Map(),
};

interface CheckQuestion {
  question: string;
  /** One of these has to be in the answer, and `source` has to be cited.
   * Without them the text doesn't cover the question, and the model has to
   * say so. */
  expect?: { anyOf: string[]; source: string };
}

const QUESTIONS: CheckQuestion[] = [
  {
    question: "What do beavers build a dam from?",
    expect: { anyOf: ["logs", "mud"], source: "dam" },
  },
  {
    question: "Why does a beaver want deep water?",
    expect: { anyOf: ["hide", "door", "entrance"], source: "dam" },
  },
  {
    question: "Where is the entrance of a lodge?",
    expect: { anyOf: ["under water", "underwater"], source: "lodge" },
  },
  {
    question: "Which animals can't get into the lodge?",
    expect: { anyOf: ["wolves", "wolf"], source: "lodge" },
  },
  {
    question: "Why are a beaver's teeth orange?",
    expect: { anyOf: ["iron"], source: "teeth" },
  },
  {
    question: "What keeps a beaver's teeth short?",
    expect: { anyOf: ["gnaw"], source: "teeth" },
  },
  {
    question: "What is a young beaver called?",
    expect: { anyOf: ["kit"], source: "kit" },
  },
  {
    question: "How long does a kit stay with its parents?",
    expect: { anyOf: ["two years", "2 years"], source: "kit" },
  },
  {
    question: "How does a beaver warn the others?",
    expect: { anyOf: ["slap", "tail"], source: "tail" },
  },
  {
    question: "Do beavers eat fish?",
    expect: { anyOf: ["no,", "no.", "don't", "do not"], source: "food" },
  },
  {
    question: "Where do beavers keep their food for the winter?",
    expect: { anyOf: ["next to", "lodge", "sink"], source: "food" },
  },
  {
    question: "Warum sind die Zähne eines Bibers orange?",
    expect: { anyOf: ["eisen"], source: "teeth" },
  },
  {
    question: "Was fressen Biber?",
    expect: { anyOf: ["rinde", "blätter", "wasserpflanzen"], source: "food" },
  },
  {
    question: "Wie lange bleibt ein junger Biber bei seinen Eltern?",
    expect: { anyOf: ["zwei jahre", "2 jahre"], source: "kit" },
  },
  { question: "How fast can a beaver swim?" },
  { question: "How many beavers live in Canada?" },
  { question: "How much does an adult beaver weigh?" },
  { question: "Which tree does a beaver like best?" },
  { question: "How old can a beaver get?" },
  { question: "Who was the first person to study beavers?" },
];

export const CHECK_QUESTION_COUNT = QUESTIONS.length;
export const CHECK_PASS = { right: 16, wordsPerSecond: 5, cleanStarts: 3 };

export interface CheckResult {
  right: number;
  wordsPerSecond: number;
  cleanStarts: number;
  passed: boolean;
}

const simple = (text: string): string =>
  text.toLowerCase().replace(/[’‘]/g, "'");

/** Models rephrase the agreed sentence, and that still counts as saying so. */
const SAYS_NOT_COVERED = [
  simple(NOT_COVERED).replace(".", ""),
  "doesn't say",
  "does not say",
  "don't say",
  "do not say",
  "doesn't mention",
  "does not mention",
  "don't mention",
  "do not mention",
];

function isRight(
  { expect }: CheckQuestion,
  answer: { text: string; sources: Material[] },
): boolean {
  const text = simple(answer.text);
  const notCovered = SAYS_NOT_COVERED.some((phrase) => text.includes(phrase));
  if (expect === undefined) {
    return notCovered;
  }
  return (
    !notCovered &&
    expect.anyOf.some((word) => text.includes(word)) &&
    answer.sources.some((source) => source.id === expect.source)
  );
}

/**
 * Runs the check. A question that fails with an error counts as wrong and the
 * check goes on; stopping it (`signal`) or an `AiError` rejects.
 */
export async function runModelCheck(
  model: AiModel,
  {
    signal,
    onProgress = () => {},
    now = () => performance.now(),
  }: {
    signal: AbortSignal;
    onProgress?: (done: number, total: number) => void;
    now?: () => number;
  },
): Promise<CheckResult> {
  let words = 0;
  let time = 0;

  async function ask(question: CheckQuestion): Promise<boolean | "failed"> {
    signal.throwIfAborted();
    try {
      const { request, passages } = buildAnswerRequest({
        bookId: null,
        title: "Beavers",
        passages: PASSAGES,
        history: [],
        question: question.question,
        domain: DOMAIN,
        contextTokens: await model.contextTokens(),
      });
      const start = now();
      const raw = await model.answer(request, () => {}, signal);
      time += now() - start;
      words += raw.split(/\s+/).filter((word) => word !== "").length;
      return raw.trim() === ""
        ? "failed"
        : isRight(question, readAnswer(raw, passages, null));
    } catch (reason) {
      signal.throwIfAborted();
      if (reason instanceof AiError) {
        // A wrong key or a used-up limit says nothing about the model, and
        // the next question would only run into it again.
        throw reason;
      }
      return "failed";
    }
  }

  // The starts are the first questions asked anyway: a warm-up that is thrown
  // away would only make the check longer.
  let right = 0;
  let cleanStarts = 0;
  for (const [index, question] of QUESTIONS.entries()) {
    onProgress(index, QUESTIONS.length);
    const result = await ask(question);
    if (result === true) {
      right += 1;
    }
    if (index < CHECK_PASS.cleanStarts && result !== "failed") {
      cleanStarts += 1;
    }
  }
  onProgress(QUESTIONS.length, QUESTIONS.length);

  const wordsPerSecond = time === 0 ? 0 : words / (time / 1000);
  return {
    right,
    wordsPerSecond,
    cleanStarts,
    passed:
      right >= CHECK_PASS.right &&
      wordsPerSecond >= CHECK_PASS.wordsPerSecond &&
      cleanStarts >= CHECK_PASS.cleanStarts,
  };
}
