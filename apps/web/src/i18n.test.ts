import { describe, expect, it } from "vitest";
import { de } from "./i18n.de";
import { formatNumber, resolveLocale, t, translate } from "./i18n";

const sources = Object.values(
  import.meta.glob<string>(["./**/*.{ts,tsx}", "!./**/*.test.*", "!./i18n*"], {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)
  .join("\n")
  .replaceAll("\\", "");

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("language", () => {
  it("follows the device until a language is chosen", () => {
    expect(resolveLocale("system", ["de-AT", "en"])).toBe("de");
    expect(resolveLocale("system", ["fr-FR", "en-GB", "de"])).toBe("en");
    expect(resolveLocale("system", ["fr"])).toBe("en");
    expect(resolveLocale("en", ["de"])).toBe("en");
    expect(resolveLocale("de", ["en"])).toBe("de");
  });

  it("fills placeholders and never shows a translator's note", () => {
    expect(t("Choose {count} answers", { count: 2 })).toBe("Choose 2 answers");
    expect(translate("Light|colour", "en")).toBe("Light");
    expect(translate("Light|colour", "de")).toBe("Hell");
    expect(translate("Light|workload", "de")).toBe("Locker");
    expect(formatNumber(12.34, 1)).toBe("12.3");
  });
});

describe("German catalogue", () => {
  it("keeps every message's placeholders", () => {
    for (const [message, german] of Object.entries(de)) {
      expect(placeholders(german), message).toEqual(placeholders(message));
    }
  });

  it("holds no message the app stopped using", () => {
    // A key missing from the catalogue does not compile; this is the other
    // direction, which nothing else would notice.
    const unused = Object.keys(de).filter(
      (message) => !sources.includes(message),
    );
    expect(unused).toEqual([]);
  });
});
