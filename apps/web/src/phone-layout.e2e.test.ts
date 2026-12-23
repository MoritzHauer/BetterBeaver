import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";

/**
 * Phone layout that only a real browser can get wrong (UI review,
 * docs/ui-review-2026-12-23.md) — jsdom has no layout, no scroller and no
 * fixed positioning, so none of these can live beside the component tests.
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const UNIT = "#/books/demo/lessons/dx-lesson-intro/units/dx-unit-beaver-basics";

let server: ViteDevServer;
let browser: Browser;
let page: Page;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    // Vitest sets NODE_ENV=test, which would otherwise pick the test config.
    mode: "development",
    logLevel: "warn",
    server: { host: "127.0.0.1", port: 5199, strictPort: false },
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) {
    throw new Error("vite dev server reported no local URL");
  }
  baseUrl = url;

  browser = await chromium.launch();
  page = await browser.newPage({
    viewport: { width: 360, height: 560 },
    isMobile: true,
    hasTouch: true,
  });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe("phone layout", () => {
  it("breaks a word longer than the screen instead of widening the page", async () => {
    await page.goto(`${baseUrl}${UNIT}`);
    const heading = page.locator("main.unit-screen h1");
    await heading.waitFor();
    const width = await heading.evaluate((h1) => {
      h1.textContent = "Softwarearchitekturdokumentationspraxis";
      return document.documentElement.scrollWidth;
    });
    expect(width).toBe(360);
  });

  it("opens the unit's next page at its top", async () => {
    await page.goto(`${baseUrl}${UNIT}`);
    const next = page.locator(".unit-practice-button");
    await next.click(); // Overview -> Theory, taller than the screen
    await page.locator("section.note").waitFor();
    await page.evaluate(() => window.scrollTo(0, 300));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);

    await next.click();
    await page.locator(".concept-list").waitFor();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  it("keeps the action bar at the bottom while the next card slides in", async () => {
    await page.goto(`${baseUrl}${UNIT}/tasks/dx-task-recall-basics`);
    await page.getByRole("button", { name: "Show answer" }).click();
    await page.getByRole("button", { name: /^Good/ }).waitFor();
    const highest = await page.evaluate(async () => {
      [...document.querySelectorAll<HTMLElement>(".action-bar button")]
        .find((button) => button.textContent?.startsWith("Good"))
        ?.click();
      let top = Infinity;
      for (let frame = 0; frame < 20; frame++) {
        await new Promise(requestAnimationFrame);
        const bar = document.querySelector(".action-bar");
        top = Math.min(top, bar?.getBoundingClientRect().top ?? Infinity);
      }
      return top;
    });
    // The bar is well under half the screen; mid-screen means it was laid
    // out against the sliding question instead of the viewport.
    expect(highest).toBeGreaterThan(560 / 2);
  });

  it("slides both pages while one replaces the other, then leaves no trace", async () => {
    await page.goto(`${baseUrl}${UNIT}`);
    await page.locator(".unit-practice-button").waitFor();
    const during = await page.evaluate(async () => {
      document.querySelector<HTMLElement>(".unit-practice-button")?.click();
      const left = (selector: string) =>
        document.querySelector(selector)?.getBoundingClientRect().left ?? NaN;
      const seen = { old: 16, next: 16, width: 0 };
      do {
        await new Promise(requestAnimationFrame);
        seen.old = Math.min(seen.old, left(".page-leaving > *") || 16);
        seen.next = Math.max(seen.next, left(".unit-page"));
        seen.width = Math.max(seen.width, document.documentElement.scrollWidth);
      } while (document.querySelector(".page-leaving") !== null);
      return seen;
    });
    expect(during.old).toBeLessThan(-100);
    expect(during.next).toBeGreaterThan(100);
    expect(during.width).toBe(360);

    const rest = page.locator(".unit-page");
    expect(await rest.evaluate((el) => el.style.transform)).toBe("");
  });

  it("speaks the device's language, and the chosen one instead", async () => {
    const german = await browser.newPage({ locale: "de-AT" });
    try {
      await german.goto(`${baseUrl}#/settings`);
      await german.getByRole("heading", { name: "Einstellungen" }).waitFor();
      expect(await german.locator("html").getAttribute("lang")).toBe("de");

      await german.getByRole("button", { name: "English" }).click();
      await german.getByRole("heading", { name: "Settings" }).waitFor();
      expect(await german.locator("html").getAttribute("lang")).toBe("en");
    } finally {
      await german.close();
    }
  });
});
