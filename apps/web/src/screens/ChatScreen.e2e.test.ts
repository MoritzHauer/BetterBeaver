import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";

/**
 * The AI chat in a real browser (plan 0030): what jsdom has no version of, a
 * chat that survives a reload in IndexedDB and a Back that lands on the page
 * of the unit it was opened from. The model is a stand-in for the browser's
 * `LanguageModel`, so that the answer is the same on every machine.
 */

const root = fileURLToPath(new URL("../..", import.meta.url));
const unitPath =
  "#/books/demo/lessons/dx-lesson-intro/units/dx-unit-beaver-basics";

let server: ViteDevServer;
let browser: Browser;
let page: Page;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    // Vitest sets NODE_ENV=test, which would otherwise pick the test config.
    mode: "development",
    // Its own: a dev server that runs meanwhile rewrites the shared one, and
    // the page under test then can't load its packages.
    cacheDir: "node_modules/.vite-e2e",
    logLevel: "warn",
    server: { host: "127.0.0.1", port: 5201, strictPort: false },
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) {
    throw new Error("vite dev server reported no local URL");
  }
  baseUrl = url;
  browser = await chromium.launch();
  page = await browser.newPage({
    viewport: { width: 390, height: 780 },
    isMobile: true,
    hasTouch: true,
  });
  await page.addInitScript(() => {
    Object.assign(window, {
      LanguageModel: {
        availability: () => Promise.resolve("available"),
        create: () =>
          Promise.resolve({
            destroy: () => {},
            promptStreaming: () =>
              new ReadableStream({
                start(controller) {
                  controller.enqueue("They never stop growing [2].");
                  controller.close();
                },
              }),
          }),
      },
    });
  });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const activeDot = () =>
  page.locator(".trail .dot.active").getAttribute("aria-label");

describe("the AI chat", () => {
  it("keeps the chat over a reload and goes back to the unit's page", async () => {
    await page.goto(baseUrl + unitPath);
    await page.locator(".trail .dot").nth(1).click();
    const opened = await activeDot();
    await page.getByRole("button", { name: "Ask" }).click();

    await page.getByRole("button", { name: "Quiz me on this" }).click();
    const answer = page.locator(".chat-log .chat-answer .chat-source");
    await answer.waitFor();

    // Back in the app, and then the browser's: both leave the chat behind.
    await page.getByRole("button", { name: "Back" }).click();
    await page.locator(".trail").waitFor();
    expect(await activeDot()).toBe(opened);
    expect(page.url()).toBe(baseUrl + unitPath);
    await page.getByRole("button", { name: "Ask" }).click();
    await answer.waitFor();
    await page.goBack();
    await page.locator(".trail").waitFor();
    expect(await activeDot()).toBe(opened);

    await page.goto(`${baseUrl}${unitPath}/ask`);
    await page.reload();
    await answer.waitFor();
    expect(await page.locator(".chat-question").count()).toBe(1);

    await page.goto(`${baseUrl}#/settings`);
    page.on("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Delete all chats" }).click();
    await page.getByText("All chats are deleted.").waitFor();
    await page.goto(`${baseUrl}${unitPath}/ask`);
    await page.getByRole("button", { name: "Quiz me on this" }).waitFor();
    expect(await page.locator(".chat-question").count()).toBe(0);
  });
});
