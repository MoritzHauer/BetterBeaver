import { version } from "@litert-lm/core/package.json";

/**
 * The part of LiteRT-LM that isn't JavaScript we bundle: 25 MB of WebAssembly
 * and its loader. `vite.config.ts` puts them next to the app, because the
 * package would otherwise fetch them from a public server, and the app loads
 * nothing from others. They are left out of what every user gets for offline
 * use, and stored here for those who download a model.
 */
export const ENGINE_CACHE = "ai-engine";

const FOLDER = `${import.meta.env.BASE_URL}ai-engine/${version}/`;
/** There are four builds of it. This one needs JSPI and relaxed SIMD, which
 * is what `canRun` asks for. */
const LOADER = "litertlm_wasm_internal.js";
const FILES = [LOADER, "litertlm_wasm_internal.wasm"];

const urls = (): string[] =>
  FILES.map((name) => new URL(FOLDER + name, document.baseURI).href);

export const loaderUrl = (): string =>
  new URL(FOLDER + LOADER, document.baseURI).href;

/** Gets it for offline use, unless it is here, and drops the one an older app
 * needed. */
export async function storeEngine(signal?: AbortSignal): Promise<void> {
  const cache = await caches.open(ENGINE_CACHE);
  const wanted = urls();
  for (const { url } of await cache.keys()) {
    if (!wanted.includes(url)) {
      await cache.delete(url, { ignoreVary: true });
    }
  }
  for (const url of wanted) {
    // The browser loads the script with other headers than this page would,
    // and a server that says `Vary: Origin` makes that count.
    if ((await cache.match(url, { ignoreVary: true })) === undefined) {
      await cache.add(new Request(url, signal === undefined ? {} : { signal }));
    }
  }
}

export async function deleteEngine(): Promise<void> {
  if ("caches" in globalThis) {
    await caches.delete(ENGINE_CACHE);
  }
}
