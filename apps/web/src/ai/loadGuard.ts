import { forgetCheck } from "./check";

/**
 * Keeps two things in order that a model of this size can break: only one tab
 * may hold it, and when a browser closes the app over it, the next start has
 * to know (spec 0030-5).
 */
const LOCK = "bb-ai-model";
export const LOADING_KEY = "bb.ai.loading";

/** Takes the model for this tab until the returned function is called or the
 * tab is gone. `null` when another tab has it. */
export function holdModel(): Promise<(() => void) | null> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(LOCK, { ifAvailable: true }, (lock) => {
        if (lock === null) {
          resolve(null);
          return undefined;
        }
        return new Promise<void>((release) => {
          resolve(release);
        });
      })
      .catch(reject);
  });
}

/** Whether the marker is this tab's. Another one may be loading. */
let mine = false;

/** From here until `loadingEnded`, the tab dying counts as the model's doing.
 * Leaving the page doesn't: a browser announces that, and a crash it can't. */
export function loadingStarted(id: string): void {
  mine = true;
  localStorage.setItem(LOADING_KEY, id);
  addEventListener("pagehide", loadingEnded);
}

export function loadingEnded(): void {
  if (mine) {
    mine = false;
    localStorage.removeItem(LOADING_KEY);
    removeEventListener("pagehide", loadingEnded);
  }
}

const crashed = new Set<string>();

/** Whether the app died the last time it loaded this model. Its passed check
 * is void then. */
export async function diedLoading(id: string): Promise<boolean> {
  if (localStorage.getItem(LOADING_KEY) === id) {
    const { held = [] } = await navigator.locks.query();
    // Held means that it is being loaded right now, here or in another tab.
    if (!held.some(({ name }) => name === LOCK)) {
      localStorage.removeItem(LOADING_KEY);
      forgetCheck(id);
      crashed.add(id);
    }
  }
  return crashed.has(id);
}

/** It works after all. */
export const survived = (id: string): void => void crashed.delete(id);
