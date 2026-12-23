import { useCallback, useEffect, useState } from "react";
import type { AiModel, CheckResult, ModelStatus } from "@betterbeaver/engine";
import { t } from "../i18n";
import { isOffline } from "../offline";
import type { Connection } from "./connection";
import { saveConnection } from "./connection";
import { MODELS } from "./models";
import { online } from "./online";

/** Which model the user picked, and how each did in the model check. */
const CHOICE_KEY = "bb.ai.model";
const checkKey = (id: string): string => `bb.ai.check.${id}`;

export interface ModelEntry {
  model: AiModel;
  status: ModelStatus;
}

export async function readModels(): Promise<ModelEntry[]> {
  return Promise.all(
    MODELS.map(async (model) => ({
      model,
      status: await model.status().catch((): ModelStatus => ({
        state: "unavailable",
        reason: t("This model didn’t respond."),
      })),
    })),
  );
}

/** The user's choice if it is still in the list, else the first model that
 * can run here, else the first one, so there is a reason to show. */
export function currentModel(
  entries: readonly ModelEntry[],
): ModelEntry | undefined {
  const saved = localStorage.getItem(CHOICE_KEY);
  return (
    entries.find(({ model }) => model.id === saved) ??
    entries.find(({ status }) => status.state !== "unavailable") ??
    entries[0]
  );
}

/** The models with their status, `null` while that is being found out. */
export function useModels(): {
  entries: ModelEntry[] | null;
  current: ModelEntry | undefined;
  refresh: () => void;
  /** `null` goes back to the app's own pick. */
  choose: (id: string | null) => void;
} {
  const [entries, setEntries] = useState<ModelEntry[] | null>(null);
  const [epoch, setEpoch] = useState(0);
  const refresh = useCallback(() => setEpoch((value) => value + 1), []);
  useEffect(() => {
    let live = true;
    void readModels().then((found) => {
      if (live) {
        setEntries(found);
      }
    });
    return () => {
      live = false;
    };
  }, [epoch]);
  return {
    entries,
    current: entries === null ? undefined : currentModel(entries),
    refresh,
    choose: (id) => {
      if (id === null) {
        localStorage.removeItem(CHOICE_KEY);
      } else {
        localStorage.setItem(CHOICE_KEY, id);
      }
      refresh();
    },
  };
}

/** Makes this online model the one that answers. The check's result was for
 * whatever was connected before. */
export function connect(connection: Connection): void {
  saveConnection(connection);
  localStorage.removeItem(checkKey(online.id));
  localStorage.setItem(CHOICE_KEY, online.id);
}

/**
 * The only way to start a model download (plan 0030 decision 8). Offline mode
 * promises that the app makes no network request at all, and a download that
 * a browser runs on the app's behalf is one.
 */
export async function prepareModel(
  model: AiModel,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<void> {
  if (isOffline()) {
    throw new Error(t("Offline mode is on, so nothing can be downloaded."));
  }
  await model.prepare(onProgress, signal);
}

export function readCheck(id: string): CheckResult | null {
  try {
    return JSON.parse(
      localStorage.getItem(checkKey(id)) ?? "null",
    ) as CheckResult | null;
  } catch {
    return null;
  }
}

export function saveCheck(id: string, result: CheckResult): void {
  localStorage.setItem(checkKey(id), JSON.stringify(result));
}
