import { AiError, mayUseSource } from "@betterbeaver/engine";
import {
  SECRETS_STORE,
  openContentDb,
  requestToPromise,
  writeStore,
} from "../content/idb";
import { isPrivateBookId } from "../content/private-store";
import { isOffline } from "../offline";
import { t } from "../i18n";
import { readSourceFile } from "../content/source-files";
import { audience, mayUse } from "./audience";
import type { ServiceId } from "./services";
import {
  SERVICES,
  isLocal,
  listedService,
  modelFor,
  recipient,
} from "./services";

/**
 * What the user agreed to and connected for online AI (plan 0030 decisions
 * 8–10), and the one check every request has to pass.
 *
 * Nothing under `ONLINE_KEYS` is exported or restored with the progress:
 * agreeing on one device must not turn it on on another one.
 */
export const ONLINE_KEYS = "bb.ai.online.";
const CONSENT_KEY = `${ONLINE_KEYS}consent`;
const CONNECTION_KEY = `${ONLINE_KEYS}connection`;
const BOOKS_KEY = `${ONLINE_KEYS}books`;

/** Raise it whenever the lists on the consent screen change: everybody is
 * asked again. */
const CONSENT_VERSION = "2";

export interface Connection {
  service: ServiceId;
  base: string;
  model: string;
  modelName: string;
  /** `null` when the service doesn't say. */
  contextTokens: number | null;
  /** The model can be told to think less before it answers. */
  lowEffort: boolean;
  /** Whether the model can be held to a JSON Schema. */
  forms: boolean;
}

function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}

export const hasConsent = (): boolean =>
  localStorage.getItem(CONSENT_KEY) === CONSENT_VERSION;
export const giveConsent = (): void =>
  localStorage.setItem(CONSENT_KEY, CONSENT_VERSION);

export const readConnection = (): Connection | null =>
  readJson<Connection>(CONNECTION_KEY);
export const saveConnection = (connection: Connection): void =>
  localStorage.setItem(CONNECTION_KEY, JSON.stringify(connection));

const allowedBooks = (): string[] => readJson<string[]>(BOOKS_KEY) ?? [];
/** Whether the user lets a private Book's content leave the device. */
export const isBookAllowed = (id: string): boolean =>
  allowedBooks().includes(id);
export function allowBook(id: string, allowed: boolean): void {
  const others = allowedBooks().filter((other) => other !== id);
  localStorage.setItem(
    BOOKS_KEY,
    JSON.stringify(allowed ? [...others, id] : others),
  );
}

interface SecretRecord {
  id: "key";
  /** The key belongs to this address and is never sent to another one. */
  base: string;
  key: string;
}
/** The key of an address, until the app is closed. */
const held = new Map<string, string>();

async function rememberedKey(base: string): Promise<string | undefined> {
  try {
    const db = await openContentDb();
    try {
      const record = (await requestToPromise(
        db.transaction(SECRETS_STORE).objectStore(SECRETS_STORE).get("key"),
      )) as SecretRecord | undefined;
      return record?.base === base ? record.key : undefined;
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}

export async function readKey(
  base: string,
): Promise<{ key: string; remembered: boolean } | null> {
  const remembered = await rememberedKey(base);
  const key = held.get(base) ?? remembered;
  return key === undefined ? null : { key, remembered: remembered === key };
}

/** Replaces whatever key there was, also with none. Rejects when that didn't
 * work: a key must not look forgotten, or remembered, when it isn't. */
export async function saveKey(
  base: string,
  key: string | undefined,
  remember: boolean,
): Promise<void> {
  held.clear();
  if (key !== undefined) {
    held.set(base, key);
  }
  await writeStore(SECRETS_STORE, (store) => {
    store.clear();
    if (key !== undefined && remember) {
      store.put({ id: "key", base, key } satisfies SecretRecord);
    }
  });
}

/** Takes the consent back and forgets the key. The key goes first: if that
 * fails, the switch must not look done. */
export async function turnOff(): Promise<void> {
  held.clear();
  await writeStore(SECRETS_STORE, (store) => store.clear());
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(ONLINE_KEYS)) {
      localStorage.removeItem(key);
    }
  }
}

const blocked = (message: string): AiError => new AiError("blocked", message);

/**
 * Whether something may be sent now, about this Book, to this service.
 * Rejects with the reason, else resolves to the key to send along. Screens
 * show the reason; they never repeat a check.
 */
export async function authorise(
  target: Pick<Connection, "service" | "base"> & { model?: string },
  bookId: string | null,
  /** A key the user is just trying out. */
  typedKey?: string,
  /** The user's own files that some of the text comes from. */
  files: readonly string[] = [],
): Promise<string | undefined> {
  const { service, base, model } = target;
  const to = recipient(service, base);
  if (isOffline()) {
    throw blocked(t("Offline mode is on, so nothing is sent."));
  }
  if (!hasConsent()) {
    throw blocked(t("Online AI is off."));
  }
  const listed = service === "custom" ? listedService(base) : undefined;
  const { for: needed, company } = listed ?? SERVICES[service];
  const who = await audience();
  if (!mayUse(who, needed)) {
    throw blocked(
      needed === "creator"
        ? t(
            "{service} is only for content creators. Sign in as one or connect another service.",
            { service: company },
          )
        : t("This app can’t use {service}. Connect another service.", {
            service: company,
          }),
    );
  }
  if (listed !== undefined) {
    throw blocked(
      t("Pick “{service}” instead of typing its address.", {
        service: listed.name,
      }),
    );
  }
  if (service === "openrouter" && model !== undefined) {
    const allowed = modelFor(model);
    if (!mayUse(who, allowed)) {
      throw blocked(
        allowed === "creator"
          ? t(
              "This model is only for content creators. Sign in as one or pick another model.",
            )
          : t("This app can’t use this model. Pick another one."),
      );
    }
  }
  if (
    bookId !== null &&
    !isBookAllowed(bookId) &&
    (await isPrivateBookId(bookId))
  ) {
    throw blocked(t("Online AI isn’t allowed for this private Book."));
  }
  // Read again here, whatever the screen that asks believed. A program on this
  // device counts as online as well: the app can't see where it sends things.
  for (const id of files) {
    const file = await readSourceFile(id);
    if (file === undefined || !mayUseSource(file, "online")) {
      throw blocked(
        t("This would send text from a source file that has to stay here."),
      );
    }
  }
  const key = typedKey ?? (await readKey(base))?.key;
  if (key === undefined && service !== "custom") {
    throw blocked(
      t(
        "Your {service} key is gone, because it was only kept until you closed the app. Enter it again.",
        { service: to },
      ),
    );
  }
  if (!navigator.onLine && !isLocal(base)) {
    throw new AiError("no-connection", t("Online AI needs internet."));
  }
  return key;
}
