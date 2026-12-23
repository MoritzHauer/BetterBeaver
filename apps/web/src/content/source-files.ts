import type { SourceFile } from "@betterbeaver/engine";
import {
  SOURCE_LICENCES,
  SOURCE_USES,
  mayUseSource,
} from "@betterbeaver/engine";
import {
  SOURCES_STORE,
  keysOfBook,
  openContentDb,
  requestToPromise,
  writeStore,
} from "./idb";

/**
 * The texts a user added to a Book for more context (plan 0030 step 4). They
 * stay in this store: no Book names them, nothing uploads them, and an export
 * takes one along only where its licence and its owner allow it.
 *
 * Reading rejects when it fails. "There are no files" would switch off the
 * check that a suggested change doesn't copy from one.
 */

/** Starts with the Book's id, like a chat's, so a Book's files are one range. */
export const newSourceId = (bookId: string): string =>
  `${bookId}/${crypto.randomUUID()}`;

async function read<T>(
  request: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openContentDb();
  try {
    return await requestToPromise(
      request(db.transaction(SOURCES_STORE).objectStore(SOURCES_STORE)),
    );
  } finally {
    db.close();
  }
}

/** A Book's files, oldest first. */
export async function readSourceFiles(bookId: string): Promise<SourceFile[]> {
  const files = await read(
    (store) => store.getAll(keysOfBook(bookId)) as IDBRequest<SourceFile[]>,
  );
  return files.sort((a, b) => a.addedAt - b.addedAt);
}

export const readSourceFile = (id: string): Promise<SourceFile | undefined> =>
  read((store) => store.get(id) as IDBRequest<SourceFile | undefined>);

export const saveSourceFile = (file: SourceFile): Promise<void> =>
  writeStore(SOURCES_STORE, (store) => store.put(file));

export const deleteSourceFile = (id: string): Promise<void> =>
  writeStore(SOURCES_STORE, (store) => store.delete(id));

export const deleteBookSources = (bookId: string): Promise<void> =>
  writeStore(SOURCES_STORE, (store) => store.delete(keysOfBook(bookId)));

export const clearSources = (): Promise<void> =>
  writeStore(SOURCES_STORE, (store) => store.clear());

/** What goes into the export of a Book. */
export const exportedSources = async (bookId: string): Promise<SourceFile[]> =>
  (await readSourceFiles(bookId)).filter((file) =>
    mayUseSource(file, "export"),
  );

/** The files in an exported Book. They come from outside, so nothing in them
 * is taken for granted. */
export function readExportedSources(
  exported: unknown,
  bookId: string,
): SourceFile[] {
  return (Array.isArray(exported) ? (exported as unknown[]) : []).flatMap(
    (entry) => {
      const file = (entry ?? {}) as Partial<Record<keyof SourceFile, unknown>>;
      const { id, title, text, licence, allows, credit, addedAt } = file;
      if (typeof title !== "string" || typeof text !== "string") {
        return [];
      }
      return {
        id:
          typeof id === "string" && id.startsWith(`${bookId}/`)
            ? id
            : newSourceId(bookId),
        bookId,
        title,
        text,
        licence:
          SOURCE_LICENCES.find((name) => name === licence) ?? "protected",
        allows: SOURCE_USES.filter(
          (use) => Array.isArray(allows) && allows.includes(use),
        ),
        credit: typeof credit === "string" ? credit : "",
        addedAt: typeof addedAt === "number" ? addedAt : Date.now(),
      };
    },
  );
}

/** Adds the files of an imported Book. One that is here already stays as it
 * is: its text can't have changed, and what its owner said about it here
 * counts more. */
export async function addSourceFiles(
  files: readonly SourceFile[],
): Promise<void> {
  for (const file of files) {
    if ((await readSourceFile(file.id)) === undefined) {
      await saveSourceFile(file);
    }
  }
}

/** The most the app takes at once. */
export const MOST_BYTES = 2 * 1024 * 1024;

/** The text of a file, or `null` when it isn't one. Older German text files
 * are often not UTF-8. */
export function decodeText(bytes: Uint8Array): string | null {
  const [first, second] = bytes;
  const utf16 =
    first === 0xff && second === 0xfe
      ? "utf-16le"
      : first === 0xfe && second === 0xff
        ? "utf-16be"
        : undefined;
  if (utf16 !== undefined) {
    return new TextDecoder(utf16).decode(bytes);
  }
  if (bytes.includes(0)) {
    return null;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
