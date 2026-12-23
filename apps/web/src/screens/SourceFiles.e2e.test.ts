import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page, type Route } from "playwright";
import { createServer, type ViteDevServer } from "vite";

/**
 * The promise of plan 0030 step 4, with the real screens, the real database
 * and a stand-in for the backend: a text somebody may only read themselves is
 * in nothing that leaves the device. The rules are in `sourceRules.test.ts`.
 */

const root = fileURLToPath(new URL("../..", import.meta.url));
const BACKEND = "https://backend.example";
const TITLE = "Zebra field notes";
const SECRET = "Quagga herds sleep near the river in the dry season.";

const mine = {
  id: "mine",
  assets: {},
  book: {
    topic: {
      id: "mine",
      code: "mine",
      title: "My beavers",
      description: "",
      lessonIds: [],
      domainId: "mine-d",
    },
    lessons: [],
    units: [],
    items: [],
    tasks: [],
    resources: [{ id: "mine-r", title: "A paper on dams", path: "" }],
    notes: [],
  },
  domain: {
    domain: {
      id: "mine-d",
      code: "mind",
      kind: "general",
      title: "My beavers",
      glossLanguage: "en",
    },
    entries: [],
    families: [],
  },
};

let server: ViteDevServer;
let browser: Browser;
let page: Page;
let baseUrl: string;
/** What the backend was sent, and the documents it answers with. */
const sent: { url: string; body: string }[] = [];
const documents = new Map<string, { kind: string; doc: unknown }>();

async function answer(route: Route): Promise<void> {
  const request = route.request();
  const { pathname, searchParams } = new URL(request.url());
  sent.push({ url: request.url(), body: request.postData() ?? "" });
  const reply = (body: unknown) =>
    route.fulfill({
      json: body,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "*",
      },
    });
  const rows = [...documents].map(([id, { kind, doc }]) => ({
    id,
    kind,
    published_version: 1,
    schema_version: 1,
    listed: true,
    draft: null,
    published: doc,
  }));
  if (request.method() !== "GET" || !pathname.startsWith("/rest/")) {
    await reply([]);
  } else if (/\/(documents|catalog)$/.test(pathname)) {
    const id = searchParams.get("id")?.replace("eq.", "");
    const found = rows.filter((row) => id === undefined || row.id === id);
    const single = request.headers().accept?.includes("pgrst.object");
    await reply(single === true ? found[0] : found);
  } else {
    await reply([]);
  }
}

beforeAll(async () => {
  server = await createServer({
    root,
    mode: "development",
    cacheDir: "node_modules/.vite-e2e-sources",
    logLevel: "warn",
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(BACKEND),
      "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("anon"),
    },
    server: { host: "127.0.0.1", port: 5204, strictPort: false },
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
  page.on("dialog", (dialog) => void dialog.accept());
  await page.route(`${BACKEND}/**`, answer);
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const button = (name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const tap = (name: string | RegExp) => button(name).click();
const appIsUp = () => button("Get Started").waitFor();
async function open(path: string): Promise<void> {
  await page.goto(baseUrl);
  await page.goto(`${baseUrl}#${path}`);
}
/** The app starts again by itself after a Book came or went. */
async function reloading(change: () => Promise<void>): Promise<void> {
  await Promise.all([page.waitForEvent("load"), change()]);
}
const storedFiles = (bookId: string) =>
  page.evaluate<{ title: string; licence: string; allows: string[] }[]>(`
    import("/src/content/source-files.ts")
      .then(({ readSourceFiles }) => readSourceFiles("${bookId}"))
  `);

/** Adds a pasted text the way a user does, and leaves the licence alone
 * unless told otherwise. */
async function addFile(
  title: string,
  text: string,
  choose = async () => {},
): Promise<void> {
  await tap("+ source file");
  await page.getByLabel("Or paste text").fill(text);
  await page.getByLabel("Name", { exact: true }).fill(title);
  await tap("Next: licence");
  await choose();
  expect(await button("Add file").isDisabled()).toBe(true);
  await page.getByLabel("I got this text legally").check();
  await tap("Add file");
  await button(`Open “${title}”`).waitFor();
}

describe("a file for the user's own study", () => {
  it("is in nothing the app publishes or exports", async () => {
    await page.goto(baseUrl);
    await appIsUp();
    // A signed-in author with one public Book, and a private one next to it.
    Object.entries(
      await page.evaluate<Record<string, { kind: string; doc: unknown }>>(`
        (async () => {
          const { bundledBookDocuments, bundledDomainDocuments } =
            await import("/src/content/bundled.ts");
          const { putPrivateBook } =
            await import("/src/content/private-store.ts");
          const { addToMyBooks } = await import("/src/content/myBooks.ts");
          await putPrivateBook(${JSON.stringify(mine)});
          addToMyBooks("mine");
          localStorage.setItem("sb-backend-auth-token", JSON.stringify({
            access_token: "token",
            refresh_token: "refresh",
            token_type: "bearer",
            expires_in: 1e6,
            expires_at: Math.floor(Date.now() / 1000) + 1e6,
            user: { id: "author", email: "author@example.org" },
          }));
          const rows = {};
          for (const doc of bundledBookDocuments().values()) {
            rows["topic:" + doc.topic.id] = { kind: "topic", doc };
          }
          for (const doc of bundledDomainDocuments().values()) {
            rows["domain:" + doc.domain.id] = { kind: "domain", doc };
          }
          return rows;
        })()
      `),
    ).forEach(([id, row]) => documents.set(id, row));
    await page.reload();
    await appIsUp();

    // --- the public Book
    await open("/books/demo/sources");
    await addFile(TITLE, `# Sleep\n\n${SECRET}`);
    await page.getByText("Protected · never sent to online AI").waitFor();
    // It survives a restart, and can be read.
    await page.reload();
    await tap(`Open “${TITLE}”`);
    await page.getByText(SECRET).waitFor();

    await open("/books/demo?edit=1");
    await page.getByLabel("Description").first().fill("Changed by the test.");
    await tap("Editing menu");
    await tap("Publish");
    await expect
      .poll(() => sent.some(({ url }) => url.includes("publish_document")))
      .toBe(true);
    const published = sent
      .filter(({ url }) => url.includes("publish_document"))
      .map(({ body }) => body)
      .join();
    expect(published).toContain("Changed by the test.");
    for (const { url, body } of sent) {
      expect(url + body).not.toMatch(/Quagga|Zebra/);
    }

    // --- the private Book
    await open("/books/mine/sources");
    // An author sees what the Book names and has no text for.
    await tap("Add a file for “A paper on dams”");
    const picker = page.getByLabel("Choose a file");
    await picker.setInputFiles({
      name: "picture.txt",
      mimeType: "text/plain",
      buffer: Buffer.from([0x89, 0x50, 0, 0x1a]),
    });
    await page.getByText("This isn’t a text file.").waitFor();
    await picker.setInputFiles({
      name: "dams.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("Größe zählt.", "latin1"),
    });
    await page.getByText("dams.md").waitFor();
    await tap("Next: licence");
    // One step back, and the picked file is still there.
    await tap("Back");
    await page.getByText("dams.md").waitFor();
    expect(await page.getByLabel("Name", { exact: true }).inputValue()).toBe(
      "A paper on dams",
    );
    await tap("Next: licence");
    await page.getByLabel("I got this text legally").check();
    await tap("Add file");
    await tap("Open “A paper on dams”");
    await page.getByText("Größe zählt.").waitFor();
    await tap("Delete");
    await page.getByRole("dialog").getByText("Delete", { exact: true }).click();
    await button("Add a file for “A paper on dams”").waitFor();
    await addFile(TITLE, SECRET);
    await addFile("My own list", "Otters dive.", async () => {
      await page.getByLabel("I wrote it myself").check();
      await page.getByLabel("Put it into the file").check();
    });
    await open("/books");
    const row = page.locator("li", { hasText: "My beavers" }).first();
    await row.getByLabel("More actions").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      row.getByRole("button", { name: "Export" }).click(),
    ]);
    const exported = await download.path();
    const text = await readFile(exported, "utf8");
    expect(text).not.toMatch(/Quagga|Zebra/);
    expect(text).toContain("Otters dive.");

    // Removing the Book takes its files along, and only its own.
    await reloading(() => row.getByRole("button", { name: "Remove" }).click());
    expect(await storedFiles("mine")).toEqual([]);
    expect(await storedFiles("demo")).toHaveLength(1);

    // Whoever gets the export didn't write the list themselves.
    await open("/settings");
    await reloading(() =>
      page.locator('input[accept=".bbbook"]').setInputFiles({
        name: "mine.bbbook",
        mimeType: "application/json",
        buffer: Buffer.from(text),
      }),
    );
    expect(await storedFiles("mine")).toMatchObject([
      { title: "My own list", licence: "protected", allows: [] },
    ]);
  }, 60_000);
});
