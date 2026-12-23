/**
 * Whether a text repeats a source word for word: the 8-word rule of
 * `scripts/overlap-check.py`, for suggested changes (plan 0030 step 4). 8 and
 * not fewer, because technical terms recur legitimately. It says nothing
 * about a close paraphrase, and nothing about languages written without
 * spaces, where a "word" here is half a sentence.
 */
export const COPIED_WORDS = 8;

interface Word {
  text: string;
  from: number;
  to: number;
}

/** Without case, punctuation, hyphens at a line's end and the digits of a
 * footnote. `from` and `to` are the word's place in the original. */
function wordsIn(text: string): Word[] {
  const pattern =
    /[\p{L}\p{M}\p{N}]+(?:-\r?\n\s*(?=\p{Ll})[\p{L}\p{M}\p{N}]+)*/gu;
  return [...text.matchAll(pattern)].map((match) => {
    const word = match[0]
      .replace(/-\r?\n\s*/g, "")
      .normalize("NFKC")
      .toLowerCase()
      .replaceAll("ß", "ss");
    return {
      text: /\p{L}/u.test(word) ? word.replace(/\d+$/, "") : word,
      from: match.index,
      to: match.index + match[0].length,
    };
  });
}

/** Every run of that many words, as one string each. */
const runsOf = (words: readonly Word[]): string[] =>
  words.slice(0, Math.max(0, words.length - COPIED_WORDS + 1)).map((_, at) =>
    words
      .slice(at, at + COPIED_WORDS)
      .map(({ text }) => text)
      .join(" "),
  );

export interface Copied {
  /** How many words in a row. */
  words: number;
  /** The passage as it stands in the checked text. */
  passage: string;
}

/** For each text the longest passage it shares with the source, or `null`. */
export function findCopied(
  texts: readonly string[],
  source: string,
): (Copied | null)[] {
  const checked = texts.map((text) => {
    const words = wordsIn(text);
    return { text, words, runs: runsOf(words) };
  });
  const wanted = new Set(checked.flatMap(({ runs }) => runs));
  // The source is walked once and never indexed: it can be a whole book, and
  // an index of it wouldn't fit into a phone's memory.
  const found = new Set<string>();
  if (wanted.size > 0) {
    const last: string[] = [];
    for (const { text } of wordsIn(source)) {
      last.push(text);
      if (last.length > COPIED_WORDS) {
        last.shift();
      }
      const run = last.join(" ");
      if (last.length === COPIED_WORDS && wanted.has(run)) {
        found.add(run);
      }
    }
  }
  return checked.map(({ text, words, runs }) => {
    let best: Copied | null = null;
    let start = -1;
    runs.forEach((run, at) => {
      if (!found.has(run)) {
        start = -1;
        return;
      }
      start = start === -1 ? at : start;
      const end = at + COPIED_WORDS - 1;
      const length = end - start + 1;
      if (best === null || length > best.words) {
        best = {
          words: length,
          passage: text.slice(words[start]?.from, words[end]?.to),
        };
      }
    });
    return best;
  });
}
