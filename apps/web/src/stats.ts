/**
 * Learner stats, gathered from on-device state only (no backend, nothing
 * synced — the Stats page is a private local view). The creator card is the
 * one exception and is fetched separately, live, by the Stats screen.
 */
import {
  activeDays,
  combinedStreak,
  localDay,
  type Streak,
} from "@betterbeaver/engine";
import {
  createLocalStorageVocabListStore,
  SAVED_LIST_ID,
  VOCAB_LISTS_PREFIX,
} from "./progress/vocab-lists";
import {
  DAYS_KEY,
  ITEM_STATE_PREFIX,
  REPS_KEY,
  STREAK_PREFIX,
  readJson,
} from "./progress/local-storage";

export interface DomainStreak {
  domainId: string;
  length: number;
}

export interface LearnerStats {
  /** Unified daily streak across all domains (interval-union of per-domain runs). */
  streak: number;
  /** Per-domain streaks that are non-zero, for the breakdown. */
  domainStreaks: DomainStreak[];
  /** Lifetime graded answers (climbs on every answer, repeats included). */
  reps: number;
  /** Distinct tasks ever attempted. */
  tasks: number;
  /** Items with SM-2 scheduling state (in the review system). */
  itemsInReview: number;
  /** Words in the "Saved words" lists across all domains. */
  wordsSaved: number;
}

/** `Object.keys(localStorage)`, but blocked storage (`SecurityError`) degrades
 * to `[]` instead of throwing — same "absent, not a crash" treatment as
 * `readJson`. */
function storageKeys(): string[] {
  try {
    return Object.keys(localStorage);
  } catch {
    return [];
  }
}

/** Read from the keys, not from the bundled domains: those are the demo's
 * alone, and a Library or private Book's streak lives under its own domain. */
function domainIdsUnder(prefix: string): string[] {
  return storageKeys()
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length));
}

async function gatherWordsSaved(): Promise<number> {
  const store = createLocalStorageVocabListStore();
  let total = 0;
  for (const domainId of domainIdsUnder(VOCAB_LISTS_PREFIX)) {
    const lists = await store.getLists(domainId);
    const saved = lists.find((l) => l.id === SAVED_LIST_ID);
    total += saved?.itemIds.length ?? 0;
  }
  return total;
}

/** Every recent day with a graded answer, in any domain. */
export function practicedDays(): ReadonlySet<string> {
  const streaks = domainIdsUnder(STREAK_PREFIX).flatMap(
    (id) => readJson<Streak>(`${STREAK_PREFIX}${id}`) ?? [],
  );
  return new Set([
    ...activeDays(streaks),
    ...(readJson<string[]>(DAYS_KEY) ?? []),
  ]);
}

export async function gatherStats(now: Date): Promise<LearnerStats> {
  const domainStreaks: DomainStreak[] = [];
  const streaks: Streak[] = [];
  for (const domainId of domainIdsUnder(STREAK_PREFIX)) {
    const streak = readJson<Streak>(`${STREAK_PREFIX}${domainId}`);
    if (streak !== null) {
      streaks.push(streak);
      domainStreaks.push({ domainId, length: streak.length });
    }
  }

  const itemsInReview = storageKeys().filter((k) =>
    k.startsWith(ITEM_STATE_PREFIX),
  ).length;

  return {
    streak: combinedStreak(streaks, localDay(now)),
    domainStreaks: domainStreaks.sort((a, b) => b.length - a.length),
    reps: readJson<number>(REPS_KEY) ?? 0,
    tasks: (readJson<string[]>("bb.attempted") ?? []).length,
    itemsInReview,
    wordsSaved: await gatherWordsSaved(),
  };
}
