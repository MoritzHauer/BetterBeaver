import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "playwright";
import { createServer, type ViteDevServer } from "vite";
import type { AiModel } from "@betterbeaver/engine";

/**
 * A model the app downloads itself, in a real browser and with the real
 * engine (spec 0030-5). Only the model is another one: 1 MB, on the processor
 * instead of the graphics chip, and it writes nonsense.
 */

const root = fileURLToPath(new URL("../..", import.meta.url));
const chatPath =
  "#/books/demo/lessons/dx-lesson-intro/units/dx-unit-beaver-basics/ask";
const ID = "test-model";
const PART_BYTES = 200_000;

let server: ViteDevServer;
let browser: Browser;
let context: BrowserContext;
let page: Page;
let baseUrl: string;
let model: Buffer;
/** The parts somebody asked for, in order. */
let asked: number[] = [];
/** What the host does with a part instead of sending it. */
const trouble = new Map<number, "break" | "damage" | "refuse">();

beforeAll(async () => {
  model = await readFile(
    new URL(
      "../../../../third_party/litert-lm/test-model.litertlm",
      import.meta.url,
    ),
  );
  const sha256: string[] = [];
  for (let at = 0; at < model.length; at += PART_BYTES) {
    sha256.push(
      createHash("sha256")
        .update(model.subarray(at, at + PART_BYTES))
        .digest("hex"),
    );
  }
  server = await createServer({
    root,
    mode: "development",
    cacheDir: "node_modules/.vite-e2e-model",
    logLevel: "warn",
    server: { host: "127.0.0.1", port: 5206, strictPort: false },
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) {
    throw new Error("vite dev server reported no local URL");
  }
  baseUrl = url;
  browser = await chromium.launch();
  context = await browser.newContext({ viewport: { width: 390, height: 780 } });
  await context.route("**/src/ai/gemma.ts*", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `export const GEMMA = ${JSON.stringify({
        id: ID,
        name: "Test model",
        about: "Writes nonsense.",
        from: "models.test",
        licence: "Apache 2.0",
        contextTokens: 64,
        runsOn: "cpu",
        file: {
          id: ID,
          url: "https://models.test/model",
          bytes: model.length,
          partBytes: PART_BYTES,
          sha256,
        },
      })};`,
    }),
  );
  await context.route("https://models.test/**", async (route) => {
    const range = /^bytes=(\d+)-(\d+)$/.exec(
      route.request().headers().range ?? "",
    );
    const from = Number(range?.[1]);
    const part = from / PART_BYTES;
    asked.push(part);
    const problem = trouble.get(part);
    trouble.delete(part);
    if (problem === "break") {
      await route.abort("connectionreset");
      return;
    }
    const body = Buffer.from(model.subarray(from, Number(range?.[2]) + 1));
    if (problem === "damage") {
      body[0] = (body[0] ?? 0) ^ 1;
    }
    await route.fulfill({
      status: problem === "refuse" ? 403 : 206,
      headers: { "access-control-allow-origin": "*" },
      body,
    });
  });
  context.setDefaultTimeout(8000);
  // Picked in Settings: the test browser has a model of its own.
  await context.addInitScript((id) => {
    localStorage.setItem("bb.ai.model", id);
  }, ID);
  page = await context.newPage();
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const text = (words: string | RegExp) => page.getByText(words).first();
const tap = (name: string | RegExp) =>
  page.getByRole("button", { name }).click();
/** The model's files, without asking the code under test. */
const filesHere = (): Promise<string[]> =>
  page.evaluate(async () => {
    const names: string[] = [];
    const all = await (
      await navigator.storage.getDirectory()
    )
      .getDirectoryHandle("ai-models")
      .catch(() => null);
    const list = async (folder: FileSystemDirectoryHandle, path: string) => {
      for await (const [name, entry] of folder.entries()) {
        if (entry.kind === "directory") {
          await list(entry, `${path}${name}/`);
        } else {
          names.push(path + name);
        }
      }
    };
    if (all !== null) {
      await list(all, "");
    }
    return names.sort();
  });

const stored = (key: string): Promise<string | null> =>
  page.evaluate((name) => localStorage.getItem(name), key);

/** One short question to the model itself, stopped after some pieces. */
async function ask(
  on: Page,
  stopAfter = Infinity,
): Promise<{ error: string | null; pieces: string[] }> {
  // As text: Vitest would turn an `import()` in a function into its own.
  await on.evaluate(`import("/src/ai/models.ts").then(({ MODELS }) => {
    globalThis.testModel = MODELS.find(({ id }) => id === "${ID}");
  })`);
  return on.evaluate(async (most) => {
    const { testModel } = globalThis as unknown as { testModel: AiModel };
    const controller = new AbortController();
    const pieces: string[] = [];
    const error = await testModel
      .answer(
        {
          system: "Hi",
          messages: [{ role: "user", text: "Hi" }],
          bookId: null,
          files: [],
        },
        (soFar) => {
          pieces.push(soFar);
          if (pieces.length === most) {
            controller.abort(new Error("Stopped by the test"));
          }
        },
        controller.signal,
      )
      .then(
        () => null,
        (reason: unknown) => (reason as Error).message,
      );
    return { error, pieces };
  }, stopAfter);
}

describe("a model the app downloads", () => {
  it("goes on after every kind of trouble, without a part twice", async () => {
    await page.goto(baseUrl + chatPath);
    await text(/0\.0 GB from models\.test, licence Apache 2\.0/).waitFor();
    expect(asked).toEqual([]);

    trouble.set(2, "break");
    await tap("Download");
    await text(/The connection broke off/).waitFor();
    expect(await filesHere()).toEqual([`${ID}/0`, `${ID}/1`]);
    expect(asked).toEqual([0, 1, 2]);

    // The app is closed and opened again.
    asked = [];
    await page.reload();
    await text("41% downloaded").waitFor();
    trouble.set(2, "damage");
    await tap("Continue the download");
    await text(/arrived damaged/).waitFor();
    expect(await filesHere()).toEqual([`${ID}/0`, `${ID}/1`]);

    trouble.set(3, "refuse");
    await tap("Continue the download");
    await text(/said no \(error 403\)/).waitFor();
    expect(asked).toEqual([2, 2, 3]);

    asked = [];
    await tap("Continue the download");
    await text("Ask the beaver").waitFor();
    expect(asked).toEqual([3, 4]);
  }, 60_000);

  it("gives the question back when the engine gives up", async () => {
    // Nothing the chat sends fits into this model: it has room for 64 tokens.
    await page.getByRole("textbox").fill("What do beavers eat?");
    await tap("Send");
    await text(/It stopped working/).waitFor();
    expect(await page.getByRole("textbox").inputValue()).toBe(
      "What do beavers eat?",
    );
    expect(await stored("bb.ai.loading")).toBeNull();
  }, 60_000);

  it("answers, stops, and runs in one tab only", async () => {
    const whole = await ask(page);
    // Nonsense until its room is full.
    expect(whole.error).toBe("The model stopped before it wrote an answer.");
    expect(whole.pieces.length).toBeGreaterThan(10);
    expect(await stored("bb.ai.loading")).toBeNull();

    // An update of the app came with another engine, so this one is gone.
    await page.evaluate(() => caches.delete("ai-engine"));

    const second = await context.newPage();
    await second.goto(baseUrl + chatPath);
    expect(await ask(second)).toEqual({
      error: "Another tab of this app is using the model. Close it first.",
      pieces: [],
    });
    await expect
      .poll(() =>
        second.evaluate(async () =>
          (await (await caches.open("ai-engine")).keys()).map(({ url }) =>
            url.replace(/.*\//, ""),
          ),
        ),
      )
      .toEqual(["litertlm_wasm_internal.js", "litertlm_wasm_internal.wasm"]);
    await second.close();

    const stopped = await ask(page, 3);
    expect(stopped.error).toBe("Stopped by the test");
    expect(stopped.pieces.length).toBeLessThan(whole.pieces.length);
    // The same model once more, and not a new start.
    expect((await ask(page)).pieces.length).toBeGreaterThan(10);
  }, 60_000);

  it("says so when it closed the app, and has to pass the check again", async () => {
    await page.evaluate((id) => {
      localStorage.setItem("bb.ai.loading", id);
      localStorage.setItem(
        `bb.ai.check.${id}`,
        JSON.stringify({
          right: 20,
          wordsPerSecond: 9,
          cleanStarts: 3,
          passed: true,
        }),
      );
    }, ID);
    await page.goto(`${baseUrl}#/settings`);
    await page.reload();
    await text(/The app closed the last time this model was loaded/).waitFor();
    expect(await stored(`bb.ai.check.${ID}`)).toBeNull();
    // It works after all, so nothing has to be said any more.
    expect((await ask(page)).pieces.length).toBeGreaterThan(10);
    await tap("Back");
    await page.goto(`${baseUrl}#/settings`);
    await text("Test model").waitFor();
    expect(await page.getByText(/The app closed the last time/).count()).toBe(
      0,
    );
  }, 60_000);

  it("leaves nothing behind", async () => {
    page.once("dialog", (dialog) => void dialog.accept());
    await tap(/Remove model/);
    // It goes when everything is gone.
    await page
      .getByRole("button", { name: /Remove model/ })
      .waitFor({ state: "detached" });
    expect(await filesHere()).toEqual([]);
    expect(await page.evaluate(() => caches.has("ai-engine"))).toBe(false);
  }, 60_000);
});
