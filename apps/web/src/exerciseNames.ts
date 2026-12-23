import type { Exercise } from "@betterbeaver/schema";
import { t } from "./i18n";

/** How an exercise is named on screen: a session's title, and everywhere an
 * author picks or reads one. */
const NAMES: Record<Exercise, string> = {
  matching: t("Matching"),
  recognize: t("Recognize"),
  listen: t("Listen"),
  "minimal-pair": t("Minimal pair"),
  "recognize-produce": t("Recognize the word"),
  picture: t("Picture"),
  scramble: t("Scramble"),
  build: t("Build"),
  cloze: t("Missing word"),
  recall: t("Recall"),
  write: t("Write"),
  dictation: t("Dictation"),
  shadowing: t("Shadowing"),
  choice: t("Choice"),
  assign: t("Assign"),
  order: t("Order"),
  connect: t("Connect"),
};

export function exerciseName(exercise: Exercise): string {
  return NAMES[exercise];
}
