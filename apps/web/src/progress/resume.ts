/** Where Today picks up: whether this device has been past the welcome cover,
 * and which Book was studied last. Both live under `bb.`, so a backup carries
 * them and "Erase all my data" brings the cover back. */
const STARTED_KEY = "bb.started";
const LAST_BOOK_KEY = "bb.lastBook";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage denied: the cover shows again, and Today picks by list order.
  }
}

export const hasStarted = (): boolean => read(STARTED_KEY) !== null;
export const rememberStarted = (): void => write(STARTED_KEY, "1");
export const readLastBook = (): string | null => read(LAST_BOOK_KEY);
export const rememberLastBook = (bookId: string): void =>
  write(LAST_BOOK_KEY, bookId);
