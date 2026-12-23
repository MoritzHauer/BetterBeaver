import type { SourceFile } from "./sourceRules.js";
import { plainText } from "./tutorContext.js";
import type { SourcePassage } from "./tutorContext.js";

/** About 150 words. Counted in characters, because some languages don't put
 * spaces between words. */
const USUAL = 900;
const MOST = 1300;

/** Cuts a text that is too long for one passage, between sentences if it has
 * any, else between words. */
function cut(text: string): string[] {
  if (text.length <= MOST) {
    return [text];
  }
  const pieces: string[] = [];
  // No lookbehind: a Safari that doesn't know it can't load the whole app.
  const sentences = (
    text.match(/.+?(?:[.!?…]+(?=\s|$)|[。！？]|$)\s*/gsu) ?? []
  ).flatMap((sentence) =>
    sentence.length <= MOST
      ? [sentence]
      : (sentence.match(
          new RegExp(`.{1,${USUAL}}(?=\\s|$)|.{1,${USUAL}}`, "gsu"),
        ) ?? []),
  );
  for (const sentence of sentences) {
    const last = pieces.at(-1);
    if (last !== undefined && last.length + sentence.length < USUAL) {
      pieces[pieces.length - 1] = `${last} ${sentence.trim()}`;
    } else {
      pieces.push(sentence.trim());
    }
  }
  return pieces.filter((piece) => piece !== "");
}

/** Without pictures, link targets and the numbers of footnotes, which would
 * look like the numbers the model cites. */
const readable = (line: string): string =>
  plainText(
    line
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/\s*\[\^?\d+(?:\s*,\s*\d+)*\]/g, ""),
  );

/** The file's paragraphs under their headings. A line break inside one is
 * only there because a line was full. */
function sections(text: string): { heading: string; paragraphs: string[] }[] {
  const found = [{ heading: "", paragraphs: [] as string[] }];
  let paragraph = "";
  const close = (): void => {
    const done = readable(paragraph);
    if (done !== "") {
      found.at(-1)?.paragraphs.push(done);
    }
    paragraph = "";
  };
  const lines = text
    .replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, "")
    .replace(/^\uFEFF/, "")
    .split(/\r\n|\r|\n/);
  for (const line of lines) {
    const heading = /^#{1,6}\s+(.+?)[\s#]*$/.exec(line)?.[1];
    if (heading !== undefined) {
      close();
      found.push({ heading: readable(heading), paragraphs: [] });
    } else if (line.trim() === "" || /^[\s=\-*_|:+]{3,}$/.test(line)) {
      close();
    } else {
      if (/^\s*(?:[-*+•]|\d+[.)])\s/.test(line)) {
        close();
      }
      // A word that was divided at the end of its line is one word again.
      const divided = /\p{L}-$/u.test(paragraph) && /^\s*\p{Ll}/u.test(line);
      paragraph = divided
        ? paragraph.slice(0, -1) + line.trim()
        : `${paragraph} ${line.trim()}`.trim();
    }
  }
  close();
  return found;
}

/** An added file as passages for the chat, in the order of the file. */
export function sourcePassages(
  file: Pick<SourceFile, "id" | "title" | "text">,
): SourcePassage[] {
  const passages: SourcePassage[] = [];
  for (const { heading, paragraphs } of sections(file.text)) {
    let text = "";
    const close = (): void => {
      if (text !== "") {
        passages.push({
          id: `${file.id}#${passages.length}`,
          kind: "source",
          fileId: file.id,
          fileTitle: file.title,
          section: heading,
          title: heading === "" ? file.title : `${file.title}: ${heading}`,
          text,
        });
      }
      text = "";
    };
    for (const piece of paragraphs.flatMap(cut)) {
      if (text !== "" && text.length + piece.length > USUAL) {
        close();
      }
      text = text === "" ? piece : `${text}\n${piece}`;
    }
    close();
  }
  return passages;
}
