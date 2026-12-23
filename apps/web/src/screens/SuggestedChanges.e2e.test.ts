import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";

/**
 * From a wish in the chat to the stored Book and back again (plan 0030 step
 * 3), in a real browser: the edit session's autosave, the Undo that puts back
 * exactly what was there, and what hardware back does on the way. A private
 * Book, because it is the kind anybody can edit without signing in.
 */

const root = fileURLToPath(new URL("../..", import.meta.url));

const NOTE = "# Building\n\nA dam starts with *one* log.\n";
const record = {
  id: "mine",
  assets: {},
  book: {
    topic: {
      id: "mine",
      code: "mine",
      title: "My beavers",
      description: "",
      lessonIds: ["mine-l"],
      domainId: "mine-d",
    },
    lessons: [
      {
        id: "mine-l",
        topicId: "mine",
        title: "Lesson",
        goal: "g",
        unitIds: ["mine-u"],
      },
    ],
    units: [
      {
        id: "mine-u",
        lessonId: "mine-l",
        title: "Dams",
        goal: "Say what a dam is.",
        itemIds: ["mind-dam"],
        taskIds: ["mine-t"],
        noteIds: ["mine-note-building"],
      },
    ],
    items: [],
    tasks: [{ id: "mine-t", type: "recall", itemIds: ["mind-dam"] }],
    resources: [{ id: "mine-r", title: "R", path: "" }],
    notes: [{ stem: "building", markdown: NOTE }],
  },
  domain: {
    domain: {
      id: "mine-d",
      code: "mind",
      kind: "general",
      title: "My beavers",
      glossLanguage: "en",
    },
    entries: [
      {
        id: "mind-dam",
        kind: "concept",
        sourceRef: "mine-r",
        payload: { term: "Dam", definition: "A long wall of many logs." },
      },
    ],
    families: [],
  },
};
// [1] the unit, [2] its note, [3] the card.
const reply = JSON.stringify({
  reason: "",
  changes: [
    { type: "reword", number: 3, field: "definition", text: "A log wall." },
    {
      type: "addQuestion",
      number: 1,
      question: "Why build a dam?",
      options: [
        { text: "For deep water", correct: true, why: "It hides the door." },
        { text: "To catch fish", correct: false, why: "Beavers eat bark." },
      ],
    },
    { type: "reword", number: 2, field: "text", text: "Not this one." },
  ],
});
const chatPath = "#/books/mine/lessons/mine-l/units/mine-u/ask";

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
    cacheDir: "node_modules/.vite-e2e-changes",
    logLevel: "warn",
    server: { host: "127.0.0.1", port: 5203, strictPort: false },
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) {
    throw new Error("vite dev server reported no local URL");
  }
  baseUrl = url;
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 390, height: 780 } });
  page.setDefaultTimeout(8000);
  await page.addInitScript((form) => {
    Object.assign(window, {
      LanguageModel: {
        availability: () => Promise.resolve("available"),
        create: () =>
          Promise.resolve({
            destroy: () => {},
            prompt: () => Promise.resolve(form),
          }),
      },
    });
  }, reply);
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const tap = (name: string | RegExp) =>
  page.getByRole("button", { name }).click();
/** The stored Book, read past the app. */
const stored = () =>
  page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const opening = indexedDB.open("bb-content");
        opening.onerror = () => reject(new Error("open"));
        opening.onsuccess = () => {
          const reading = opening.result
            .transaction("private")
            .objectStore("private")
            .get("mine");
          reading.onsuccess = () => {
            opening.result.close();
            const { book, domain } = reading.result as {
              book: unknown;
              domain: unknown;
            };
            resolve(JSON.stringify({ book, domain }));
          };
        };
      }),
  );
const keep = (name: string) =>
  page
    .getByRole("region", { name })
    .getByRole("button", { name: "Keep" })
    .click();

describe("suggested changes", () => {
  it("get into the Book when kept, and out of it again with Undo", async () => {
    const appIsUp = () =>
      page.getByRole("button", { name: "Get Started" }).waitFor();
    await page.goto(baseUrl);
    // Its first start writes the list of Books, over one added before that.
    await appIsUp();
    // As the app does when it creates one.
    await page.evaluate<void>(`
      (async () => {
        const { putPrivateBook } = await import("/src/content/private-store.ts");
        const { addToMyBooks } = await import("/src/content/myBooks.ts");
        await putPrivateBook(${JSON.stringify(record)});
        addToMyBooks("mine");
      })()
    `);
    // The app looks for private Books when it starts.
    await page.reload();
    await appIsUp();
    await page.goto(baseUrl + chatPath);
    await page.getByRole("button", { name: "Change" }).waitFor();
    // The address alone is enough to come back to the chat.
    await page.reload();
    const before = JSON.stringify({
      book: record.book,
      domain: record.domain,
    });
    expect(await stored()).toBe(before);

    await tap("Change");
    await page.getByLabel("Describe a change to this unit").fill("Improve it");
    await tap("Send");
    await tap("Review changes");
    await page.getByRole("heading", { name: "Review 3 changes" }).waitFor();
    // Back closes the review, not the chat.
    await page.goBack();
    await tap("Review changes");
    await keep("Dam");
    await keep("New question");
    expect(await stored()).toBe(before);
    await tap("Add 2 changes to the Book");

    // Where the first of them is, in edit mode.
    await page.getByText("2 changes added").waitFor();
    await expect
      .poll(() => page.getByLabel("Definition").inputValue())
      .toBe("A log wall.");
    await expect.poll(stored).toContain("Why build a dam?");
    const after = await stored();
    expect(after).toContain("A log wall.");
    expect(after).toContain("one* log.");
    expect(after).not.toContain("Not this one.");

    await tap("Undo");
    await expect.poll(stored).toBe(before);
    expect(await page.getByText("2 changes added").count()).toBe(0);

    // The suggestions can be picked again, and "Ask" from edit mode opens
    // the tab they are on.
    await tap("Ask");
    await tap("Review changes");
    await keep("Dam");
    await tap("Add 1 change to the Book");
    await page.getByText("1 change added").waitFor();
    // An Undo now would take this along, so there is none any more.
    await page.getByLabel("Definition").fill("A log wall, mostly.");
    await expect.poll(stored).toContain("mostly.");
    expect(await page.getByText("1 change added").count()).toBe(0);
    await tap("Ask");
    await page.getByText("You added 1 change.").first().waitFor();
  }, 60_000);
});
