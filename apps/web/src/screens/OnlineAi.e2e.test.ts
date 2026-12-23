import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";

/**
 * Online AI in a real browser, from Settings to an answer (spec 0030-2): the
 * parts that need a real database, a real `fetch` and a real download. The
 * service is a stand-in on its real address, so nothing leaves the machine.
 */

const root = fileURLToPath(new URL("../..", import.meta.url));
const chatPath =
  "#/books/demo/lessons/dx-lesson-intro/units/dx-unit-beaver-basics/ask";
const KEY = "sk-or-very-secret";

let server: ViteDevServer;
let browser: Browser;
let page: Page;
let baseUrl: string;
/** Every request that reached the stand-in: its path and its body. */
const reached: { path: string; body: string }[] = [];

beforeAll(async () => {
  server = await createServer({
    root,
    // Vitest sets NODE_ENV=test, which would otherwise pick the test config.
    mode: "development",
    // Its own: a dev server that runs meanwhile rewrites the shared one, and
    // the page under test then can't load its packages.
    cacheDir: "node_modules/.vite-e2e",
    logLevel: "warn",
    server: { host: "127.0.0.1", port: 5202, strictPort: false },
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) {
    throw new Error("vite dev server reported no local URL");
  }
  baseUrl = url;
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 780 },
    acceptDownloads: true,
  });
  page = await context.newPage();
  await context.route("https://openrouter.ai/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    reached.push({ path, body: request.postData() ?? "" });
    const headers = { "access-control-allow-origin": "*" };
    if (request.headers().authorization !== `Bearer ${KEY}`) {
      await route.fulfill({
        status: 401,
        headers,
        json: { error: { message: `bad key` } },
      });
    } else if (path === "/chat/completions") {
      await route.fulfill({
        headers: { ...headers, "content-type": "text/event-stream" },
        body: `: OPENROUTER PROCESSING\n\ndata: {"choices":[{"delta":{"content":"They never stop growing [2]."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
      });
    } else {
      await route.fulfill({
        headers,
        json: {
          data: [{ id: "x/y:free", name: "Y (free)", context_length: 64000 }],
        },
      });
    }
  });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const tap = (name: string | RegExp) =>
  page.getByRole("button", { name }).click();
const questions = () =>
  reached.filter(({ path }) => path === "/chat/completions").length;
/** What the database holds, read past the app. */
const secrets = () =>
  page.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const opening = indexedDB.open("bb-content");
        opening.onerror = () => reject(new Error("open"));
        opening.onsuccess = () => {
          const all = opening.result
            .transaction("secrets")
            .objectStore("secrets")
            .getAll();
          all.onsuccess = () => {
            opening.result.close();
            resolve(all.result as unknown[]);
          };
        };
      }),
  );

describe("online AI", () => {
  it("is turned on, answers, and is turned off again", async () => {
    await page.goto(`${baseUrl}#/settings`);
    await tap("Turn on");
    await page.getByLabel(/my questions leave this device/).check();
    await tap("Choose service");
    await page.getByLabel(/Your OpenRouter key/).fill("wrong");
    await page.getByLabel(/18 or older/).check();
    await tap("Test and pick a model");
    await page.getByText("OpenRouter doesn’t accept this key.").waitFor();

    await page.getByLabel(/Your OpenRouter key/).fill(KEY);
    await page.getByLabel(/Remember it on this device/).check();
    await tap("Test and pick a model");
    await page.getByLabel(/Y \(free\)/).check();
    await tap("Test and use");
    // Only Settings has it, and only once the key is saved.
    await page
      .getByRole("button", { name: "Turn off and forget key" })
      .waitFor();
    expect(questions()).toBe(1);
    expect(await secrets()).toEqual([
      { id: "key", base: "https://openrouter.ai/api/v1", key: KEY },
    ]);

    // The remembered key outlives a reload, and the question carries the
    // Book's cards but not its id.
    await page.goto(baseUrl + chatPath);
    await page.reload();
    await page.getByText("Online: OpenRouter").waitFor();
    expect(questions()).toBe(1);
    await tap("Quiz me on this");
    await page.locator(".chat-source").waitFor();
    expect(questions()).toBe(2);
    expect(reached.at(-1)?.body).toContain("Incisors");
    expect(reached.at(-1)?.body).not.toContain("demo");
    await page.getByText("What was sent to OpenRouter").click();
    await page.getByText("The exact text").click();
    expect(await page.locator(".chat-sent pre").innerText()).toContain(
      "Passages:",
    );

    // Without internet the question waits, and is not sent by itself later.
    await page.context().setOffline(true);
    await page.getByText("No internet connection").waitFor();
    await page.getByLabel("Ask about this unit").fill("What is a dam?");
    await tap("Send");
    await page.getByText("Not sent: no connection").waitFor();
    await page.context().setOffline(false);
    await page.getByText("Questions leave this device").waitFor();
    expect(questions()).toBe(2);
    await tap("Try again");
    await page.locator(".chat-source").nth(1).waitFor();
    expect(questions()).toBe(3);

    // The export has everything of the app but the key and the agreement.
    await page.goto(`${baseUrl}#/settings`);
    const downloading = page.waitForEvent("download");
    await tap("Export my progress");
    const file = await readFile(await (await downloading).path(), "utf8");
    expect(file).toContain("bb.ai.model");
    expect(file).not.toContain(KEY);
    expect(file).not.toContain("bb.ai.online");

    await page.getByLabel("Never go online").check();
    await page.goto(baseUrl + chatPath);
    await page.getByText("Offline mode is on, so nothing is sent.").waitFor();
    await page.goto(`${baseUrl}#/settings`);
    await page.getByLabel("Never go online").uncheck();

    await tap("Turn off and forget key");
    await page.getByText(/Online AI is off/).waitFor();
    expect(await secrets()).toEqual([]);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(
      /bb\.ai\.online|bb\.ai\.model/,
    );
    expect(questions()).toBe(3);
  }, 60_000);

  it("sends nothing about a private Book before that Book is allowed", async () => {
    // Connected as above, but for the key, which only the gate looks at.
    await page.evaluate(() => {
      localStorage.setItem("bb.ai.online.consent", "2");
      localStorage.setItem("bb.ai.model", "online");
      localStorage.setItem(
        "bb.ai.online.connection",
        JSON.stringify({
          service: "openrouter",
          base: "https://openrouter.ai/api/v1",
          model: "x/y:free",
          modelName: "Y",
          contextTokens: 9000,
          lowEffort: false,
          forms: true,
        }),
      );
    });
    // Straight at the gate, as a screen that forgot the switch would. As text,
    // because vitest rewrites an `import()` it can see.
    const outcome = await page.evaluate<{ before: string; after: string }>(`
      (async () => {
        const { putPrivateBook } = await import("/src/content/private-store.ts");
        const { online } = await import("/src/ai/online.ts");
        const { allowBook, saveKey } = await import("/src/ai/connection.ts");
        await saveKey("https://openrouter.ai/api/v1", "${KEY}", false);
        await putPrivateBook({ id: "mine", book: {}, domain: {}, assets: {} });
        const request = {
          system: "Passages",
          messages: [{ role: "user", text: "Hi" }],
          bookId: "mine",
        };
        const ask = () =>
          online
            .answer(request, () => {}, new AbortController().signal)
            .catch((reason) => reason.message);
        const before = await ask();
        allowBook("mine", true);
        return { before, after: await ask() };
      })()
    `);
    expect(outcome.before).toBe(
      "Online AI isn’t allowed for this private Book.",
    );
    expect(outcome.after).toBe("They never stop growing [2].");
    expect(questions()).toBe(4);
  });
});
