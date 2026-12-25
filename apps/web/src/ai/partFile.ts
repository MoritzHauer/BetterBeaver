import { t } from "../i18n";

/**
 * A file of some gigabytes, kept in the browser's private file system in
 * parts (spec 0030-5). A part is here completely or not at all, so a download
 * can stop at any point and goes on with the first part that is missing.
 *
 * Nothing in here knows what the file is for. `scripts/ai-model-parts.ts`
 * writes the entry for a new one.
 */
export interface PartFile {
  /** The folder it is kept in. Never reused for another file. */
  id: string;
  /** Has to name one version for good, not "the newest". */
  url: string;
  bytes: number;
  partBytes: number;
  /** One per part, as lowercase hex. They come with the app, so whoever hosts
   * the file can't change it afterwards without being noticed. */
  sha256: readonly string[];
}

const FOLDER = "ai-models";

const allFolders = async (create: boolean) =>
  (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, {
    create,
  });

const start = (file: PartFile, part: number): number => part * file.partBytes;
const sizeOf = (file: PartFile, part: number): number =>
  Math.min(file.partBytes, file.bytes - start(file, part));

async function partsHere(file: PartFile): Promise<(File | undefined)[]> {
  const folder = await allFolders(false)
    .then((all) => all.getDirectoryHandle(file.id))
    .catch(() => undefined);
  return Promise.all(
    file.sha256.map(async (_, part) => {
      try {
        const found = await (
          await folder?.getFileHandle(String(part))
        )?.getFile();
        return found?.size === sizeOf(file, part) ? found : undefined;
      } catch {
        return undefined;
      }
    }),
  );
}

const bytesOf = (parts: readonly (File | undefined)[]): number =>
  parts.reduce((sum, part) => sum + (part?.size ?? 0), 0);

/** How much of the file is here, in bytes. */
export const storedBytes = async (file: PartFile): Promise<number> =>
  bytesOf(await partsHere(file));

/** The whole file, or `undefined` while a part is missing. Its bytes stay on
 * the disk until somebody reads them. */
export async function openFile(file: PartFile): Promise<Blob | undefined> {
  const parts = await partsHere(file);
  const here = parts.filter((part) => part !== undefined);
  return here.length === parts.length ? new Blob(here) : undefined;
}

export async function deleteFile(file: PartFile): Promise<void> {
  const all = await allFolders(false).catch(() => undefined);
  if ((await storedFolders(all)).includes(file.id)) {
    await all?.removeEntry(file.id, { recursive: true });
  }
}

/** Deletes every file but these: a model that was replaced in the list would
 * otherwise fill gigabytes that nobody can find. */
export async function deleteOtherFiles(keep: readonly string[]): Promise<void> {
  const all = await allFolders(false).catch(() => undefined);
  for (const name of await storedFolders(all)) {
    if (!keep.includes(name)) {
      await all?.removeEntry(name, { recursive: true });
    }
  }
}

async function storedFolders(
  all: FileSystemDirectoryHandle | undefined,
): Promise<string[]> {
  const names: string[] = [];
  if (all !== undefined) {
    for await (const name of all.keys()) {
      names.push(name);
    }
  }
  return names;
}

const hex = (bytes: ArrayBuffer): string =>
  [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

/** Downloads what is missing. Call it through `prepareModel` only: Offline
 * mode has to be able to stop it. */
export async function downloadFile(
  file: PartFile,
  onBytes: (stored: number) => void,
  signal: AbortSignal,
): Promise<void> {
  const here = await partsHere(file);
  const folder = await (
    await allFolders(true)
  ).getDirectoryHandle(file.id, { create: true });
  let stored = bytesOf(here);
  onBytes(stored);
  for (const [part, sha256] of file.sha256.entries()) {
    if (here[part] === undefined) {
      const done = stored;
      const bytes = await downloadPart(
        file,
        part,
        (more) => onBytes(done + more),
        signal,
      );
      if (hex(await crypto.subtle.digest("SHA-256", bytes)) !== sha256) {
        throw new Error(t("A part of the file arrived damaged. Try again."));
      }
      signal.throwIfAborted();
      await writePart(folder, part, bytes);
      stored += bytes.length;
    }
  }
}

async function downloadPart(
  file: PartFile,
  part: number,
  onBytes: (received: number) => void,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const from = start(file, part);
  const bytes = new Uint8Array(sizeOf(file, part));
  let received = 0;
  try {
    const response = await fetch(file.url, {
      headers: { Range: `bytes=${from}-${from + bytes.length - 1}` },
      signal,
      // The host sees the IP address and, in `Origin`, this app's address.
      // Neither can be helped, and it gets nothing else. The file has its own
      // place here and doesn't need the browser's cache as a second one.
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
    if (response.status !== 206 || response.body === null) {
      await response.body?.cancel();
      throw new Refused(response.status);
    }
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      // Too long is as wrong as too short, and the hash finds both.
      bytes.set(value.subarray(0, bytes.length - received), received);
      received = Math.min(received + value.length, bytes.length);
      onBytes(received);
    }
  } catch (reason) {
    signal.throwIfAborted();
    throw reason instanceof Refused
      ? new Error(
          t("The host of the file said no (error {status}). Try again later.", {
            status: reason.status,
          }),
          { cause: reason },
        )
      : brokeOff(reason);
  }
  return bytes;
}

export const brokeOff = (cause: unknown): Error =>
  new Error(
    t(
      "The connection broke off. What you have so far is kept, so you can go on later.",
    ),
    { cause },
  );

class Refused extends Error {
  constructor(readonly status: number) {
    super(String(status));
  }
}

async function writePart(
  folder: FileSystemDirectoryHandle,
  part: number,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<void> {
  try {
    // Written next to the real file, which only appears when it is closed.
    const file = await folder.getFileHandle(String(part), { create: true });
    const writer = await file.createWritable();
    await writer.write(bytes);
    await writer.close();
  } catch (reason) {
    throw new Error(
      reason instanceof DOMException && reason.name === "QuotaExceededError"
        ? t("There isn’t enough free space on this device.")
        : t("The file couldn’t be saved on this device."),
      { cause: reason },
    );
  }
}
