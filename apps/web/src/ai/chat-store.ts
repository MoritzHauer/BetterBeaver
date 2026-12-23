import type { Change, ChatScope, DropReason } from "@betterbeaver/engine";
import {
  CHATS_STORE,
  keysOfBook,
  openContentDb,
  requestToPromise,
  writeStore,
} from "../content/idb";

/**
 * Saved chats, one per unit, lesson or Book (plan 0030 decision 7). They hold
 * whatever the user typed, so they stay out of the progress export and never
 * leave this database.
 */

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  /** Ids of the passages the answer named. */
  sourceIds?: string[];
  /** The user's own files that this answer may repeat something of: all that
   * were in its request, cited or not. */
  files?: string[];
  /** Words left out because the Book doesn't have them. */
  replaced?: number;
  /** The user stopped the answer. */
  stopped?: boolean;
  /** The answer hit its length limit. */
  cut?: boolean;
  /** On a question that left the device: to whom, what in short, and the
   * whole text. */
  sent?: { to: string; what: string[]; text: string };
  /** On an answer to a wish: the changes the AI suggests, why others were
   * left out, and how many the author has added to the draft. `text` then is
   * what the AI says when it suggests nothing. */
  changes?: Change[];
  dropped?: DropReason[];
  added?: number;
}

interface ChatRecord {
  id: string;
  messages: ChatMessage[];
  updatedAt: number;
}

export function chatId(bookId: string, scope: ChatScope): string {
  return [bookId, scope.lessonId ?? "", scope.unitId ?? ""].join("/");
}

const write = (change: (store: IDBObjectStore) => void): Promise<void> =>
  writeStore(CHATS_STORE, change);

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
  return write((store) => store.delete(keysOfBook(bookId)));
}

export function clearChats(): Promise<void> {
  return write((store) => store.clear());
}
