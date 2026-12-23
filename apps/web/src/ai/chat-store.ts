import type { ChatScope } from "@betterbeaver/engine";
import { CHATS_STORE, openContentDb, requestToPromise } from "../content/idb";

/**
 * Saved chats, one per unit, lesson or Book (plan 0029 decision 7). They hold
 * whatever the user typed, so they stay out of the progress export and never
 * leave this database.
 */

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  /** Ids of the passages the answer named. */
  sourceIds?: string[];
  /** Words left out because the Book doesn't have them. */
  replaced?: number;
  /** The user stopped the answer. */
  stopped?: boolean;
}

interface ChatRecord {
  id: string;
  messages: ChatMessage[];
  updatedAt: number;
}

export function chatId(bookId: string, scope: ChatScope): string {
  return [bookId, scope.lessonId ?? "", scope.unitId ?? ""].join("/");
}

/** Runs one write and waits until it is really stored. */
async function write(change: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openContentDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CHATS_STORE, "readwrite");
      change(tx.objectStore(CHATS_STORE));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("indexedDB"));
      tx.onabort = () => reject(tx.error ?? new Error("indexedDB"));
    });
  } finally {
    db.close();
  }
}

/** An empty chat when there is none, and also when it can't be read: a chat
 * that opens empty is better than a screen that doesn't open. */
export async function readChat(id: string): Promise<ChatMessage[]> {
  try {
    const db = await openContentDb();
    try {
      const store = db
        .transaction(CHATS_STORE, "readonly")
        .objectStore(CHATS_STORE);
      const record = (await requestToPromise(store.get(id))) as
        ChatRecord | undefined;
      return record?.messages ?? [];
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

/** Rejects on failure: a chat that wasn't saved must not look saved. */
export function saveChat(id: string, messages: ChatMessage[]): Promise<void> {
  const record: ChatRecord = { id, messages, updatedAt: Date.now() };
  return write((store) => store.put(record));
}

export function deleteChat(id: string): Promise<void> {
  return write((store) => store.delete(id));
}

/** Every chat about one Book, for when the Book itself is deleted. */
export function deleteBookChats(bookId: string): Promise<void> {
  // "/" ends the Book's id in the key, and "0" is the next character.
  const all = IDBKeyRange.bound(`${bookId}/`, `${bookId}0`, false, true);
  return write((store) => store.delete(all));
}

export function clearChats(): Promise<void> {
  return write((store) => store.clear());
}
