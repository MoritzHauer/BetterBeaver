import { Fragment, createElement, type ReactNode } from "react";
import { de } from "./i18n.de";

/**
 * The app's own texts, in the learner's language (Settings › Language;
 * owner decision 2026-12-23). Books keep the language they are written in.
 *
 * English is written where it is used, `t("Next lesson")`, and is itself the
 * key into the German catalogue. `Message` is that catalogue's keys, so a
 * text without a translation does not compile, and `i18n.test.ts` fails on a
 * translation nothing uses any more.
 *
 * - `{name}` is filled from the second argument.
 * - `|` starts a note for the translator that is never shown, for one English
 *   word with two German ones: `t("Light|colour")`, `t("Light|workload")`.
 * - A count needs both its forms: `n === 1 ? t("1 word") : t("{n} words", { n })`.
 *
 * The language is fixed for the life of the page and changing it reloads.
 * That is what lets any module call `t()` at import time, without a context
 * or a re-render of everything.
 */
export type Message = keyof typeof de;
export type Locale = "en" | "de";
export type LanguagePref = "system" | Locale;

export const LANGUAGE_KEY = "bb.language";

const isLocale = (value: string | null | undefined): value is Locale =>
  value === "en" || value === "de";

export function getLanguagePref(): LanguagePref {
  const value = localStorage.getItem(LANGUAGE_KEY);
  return isLocale(value) ? value : "system";
}

/** Like the theme, "system" is the absence of the key. */
export function setLanguagePref(pref: LanguagePref): void {
  if (pref === "system") {
    localStorage.removeItem(LANGUAGE_KEY);
  } else {
    localStorage.setItem(LANGUAGE_KEY, pref);
  }
  location.reload();
}

/** The first language the device asks for that the app speaks. */
export function resolveLocale(
  pref: LanguagePref,
  languages: readonly string[],
): Locale {
  if (pref !== "system") {
    return pref;
  }
  return (
    languages.map((tag) => tag.toLowerCase().split("-")[0]).find(isLocale) ??
    "en"
  );
}

export const locale = resolveLocale(getLanguagePref(), navigator.languages);
document.documentElement.lang = locale;

type Param<M extends string> = M extends `${string}{${infer P}}${infer Rest}`
  ? P | Param<Rest>
  : never;
type Args<M extends string, V> = [Param<M>] extends [never]
  ? []
  : [params: Record<Param<M>, V>];

export function translate(message: Message, to: Locale): string {
  return (to === "de" ? de[message] : message).split("|")[0]!;
}

const PLACEHOLDER = /\{(\w+)\}/;

export function t<M extends Message>(
  message: M,
  ...[params]: Args<M, string | number>
): string {
  return translate(message, locale)
    .split(PLACEHOLDER)
    .map((part, i) =>
      i % 2 === 0 ? part : String((params as Record<string, unknown>)[part]),
    )
    .join("");
}

/** `t` for a sentence with a link or other markup inside it. */
export function tx<M extends Message>(
  message: M,
  ...[params]: Args<M, ReactNode>
): ReactNode {
  return translate(message, locale)
    .split(PLACEHOLDER)
    .map((part, i) =>
      createElement(
        Fragment,
        { key: i },
        i % 2 === 0 ? part : (params as Record<string, ReactNode>)[part],
      ),
    );
}

/** "12.3%" or "12,3 %"; `percent` runs 0-100. */
export function formatPercent(percent: number, digits = 0): string {
  return (percent / 100).toLocaleString(locale, {
    style: "percent",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatNumber(value: number, digits = 0): string {
  return value.toLocaleString(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}
