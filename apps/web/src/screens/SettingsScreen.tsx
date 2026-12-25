import { Icon } from "../components/icons";
import { useEffect, useRef, useState } from "react";
import {
  currentUser,
  getSupabase,
  listMyDocuments,
  loadDocument,
  signOut,
} from "../backend/supabase";
import type { User } from "@supabase/supabase-js";
import type { SourceFile } from "@betterbeaver/engine";
import type { BookDocument, DomainDocument } from "@betterbeaver/schema";
import { readPrivateBook } from "../content/private-store";
import { parsePrivateBookImport } from "../content/private-transfer";
import { eraseAllData, exportBackup, importBackup } from "../progress/backup";
import { SOUND_KEY } from "../sounds";
import { AUTO_UPDATE_KEY } from "../autoUpdate";
import { OFFLINE_KEY, isOffline } from "../offline";
import { getThemePref, setThemePref, type ThemePref } from "../theme";
import { getDisplayName, setDisplayName } from "../identity";
import { AiSettingsCard } from "../components/AiSettingsCard";
import { REPO_URL, versionLine } from "../version";
import {
  REPETITIONS_PER_WORD,
  getLearning,
  setLearning,
  type LearningSettings,
  type Progression,
  type SkipLength,
} from "../learning";
import { REVIEW_PACES, type ReviewPace } from "@betterbeaver/srs";
import {
  KeyboardSetupCard,
  keyboardPlatform,
} from "../components/KeyboardSetupCard";
import {
  getLanguagePref,
  setLanguagePref,
  t,
  type LanguagePref,
} from "../i18n";

/** Each language names itself, so it can be found from any other. */
const LANGUAGE_OPTIONS: { pref: LanguagePref; label: string }[] = [
  { pref: "system", label: t("System") },
  { pref: "en", label: "English" },
  { pref: "de", label: "Deutsch" },
];

const THEME_OPTIONS: { pref: ThemePref; label: string }[] = [
  { pref: "system", label: t("System") },
  { pref: "light", label: t("Light|colour") },
  { pref: "dark", label: t("Dark") },
];

/** Named presets, never typed intervals (plan 0022 §8): a learner looking at
 * `5, 15, 30, 90` has no basis on which to change one number — what they know
 * is "too much" or "too little", which is what these three express. */
const PACE_OPTIONS: { pace: ReviewPace; label: string }[] = [
  { pace: "thorough", label: t("Thorough") },
  { pace: "balanced", label: t("Balanced") },
  { pace: "light", label: t("Light|workload") },
];

/** Plan 0025 §12: how many correct answers a word is owed per session.
 * Named, never typed — the same argument as the pace presets. "Book's
 * choice" (plan 0027 §11) is first and is the default. */
const PROGRESSION_OPTIONS: { progression: Progression; label: string }[] = [
  { progression: "book", label: t("Book's choice") },
  { progression: "careful", label: t("Careful") },
  { progression: "normal", label: t("Normal") },
  { progression: "fast", label: t("Fast") },
];

const SKIP_OPTIONS: { skip: SkipLength; label: string }[] = [
  { skip: "week", label: t("1 week") },
  { skip: "month", label: t("1 month") },
  { skip: "year", label: t("1 year") },
];

export function SettingsScreen({
  onBack,
  onAbout,
  onSignIn,
  onOnlineAi,
  onImportBook,
  importPrivateBook,
  refreshContent,
  extraChars,
}: {
  onBack: () => void;
  /** The current domain's `extraChars` (plan 0025 §10). The keyboard rows
   * below render only when a domain declares some: a learner whose script
   * has no missing characters has nothing to set up and no row to want. */
  extraChars?: readonly string[] | undefined;
  onAbout: () => void;
  onSignIn: () => void;
  onOnlineAi: () => void;
  /** Re-downloads every member Book's documents and assets, then reloads
   * (`content/source.ts`). Rejects with a human-readable message; the cached
   * documents are untouched unless a validated download replaces them. */
  refreshContent: () => Promise<void>;
  /** Hands the parsed documents to the app, which stores each one under the
   * key its own editor reads — a maintained document becomes a draft, an
   * unmaintained one becomes a proposal — and opens the first. The mode
   * lives there because only `App` knows what this account maintains. */
  onImportBook: (entries: { id: string; doc: unknown }[]) => Promise<void>;
  /** Validates + commits an imported private Book (spec 0017-5 §3 rules
   * 3+5) — the cross-Book validation and replace-existing dry run need live
   * membership state, which lives in `content/source.ts`. */
  importPrivateBook: (
    bookId: string,
    book: BookDocument,
    domain: DomainDocument,
    assets: Record<string, Blob>,
    sources: readonly SourceFile[],
  ) => Promise<void>;
}) {
  const [themePref, setThemePrefState] = useState<ThemePref>(getThemePref);
  const [displayName, setDisplayNameState] = useState(getDisplayName);
  const [soundOn, setSoundOn] = useState(
    () => localStorage.getItem(SOUND_KEY) !== "off",
  );
  const [autoUpdateOn, setAutoUpdateOn] = useState(
    () => localStorage.getItem(AUTO_UPDATE_KEY) === "on",
  );
  const [offlineOn, setOfflineOn] = useState(isOffline);
  const [learning, setLearningState] = useState<LearningSettings>(getLearning);
  // The setup walkthrough, re-openable here after it was dismissed in a
  // session (plan 0025 §10).
  const [keyboardHelpOpen, setKeyboardHelpOpen] = useState(false);
  const [user, setUser] = useState<User | null | "loading">(
    getSupabase() === null ? null : "loading",
  );
  const [bookImportError, setBookImportError] = useState<string | null>(null);
  const [domainImportError, setDomainImportError] = useState<string | null>(
    null,
  );
  const [exportError, setExportError] = useState<string | null>(null);
  const [privateImportError, setPrivateImportError] = useState<string | null>(
    null,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [refreshDone, setRefreshDone] = useState(false);
  const progressFileRef = useRef<HTMLInputElement>(null);
  const bookFileRef = useRef<HTMLInputElement>(null);
  const domainFileRef = useRef<HTMLInputElement>(null);
  const privateBookFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (getSupabase() === null) {
      return;
    }
    void currentUser().then(setUser);
  }, []);

  function selectTheme(pref: ThemePref): void {
    setThemePref(pref);
    setThemePrefState(pref);
  }

  function toggleSound(on: boolean): void {
    if (on) {
      localStorage.removeItem(SOUND_KEY);
    } else {
      localStorage.setItem(SOUND_KEY, "off");
    }
    setSoundOn(on);
  }

  function toggleAutoUpdate(on: boolean): void {
    if (on) {
      localStorage.setItem(AUTO_UPDATE_KEY, "on");
    } else {
      localStorage.removeItem(AUTO_UPDATE_KEY);
    }
    setAutoUpdateOn(on);
  }

  function toggleOffline(on: boolean): void {
    if (on) {
      localStorage.setItem(OFFLINE_KEY, "on");
    } else {
      localStorage.removeItem(OFFLINE_KEY);
    }
    setOfflineOn(on);
  }

  function updateLearning(patch: Partial<LearningSettings>): void {
    setLearning(patch);
    // Re-read rather than merging locally, so the screen shows what actually
    // stuck if the write was swallowed.
    setLearningState(getLearning());
  }

  async function handleImportProgress(file: File): Promise<void> {
    if (
      !window.confirm(t("Importing replaces all current progress. Continue?"))
    ) {
      return;
    }
    const skipped = await importBackup(file);
    if (skipped > 0) {
      // Alert rather than an inline error: the reload below wipes this screen.
      window.alert(
        t(
          "{skipped} Book(s) in this backup need a newer app and were not restored. Everything else was.",
          { skipped },
        ),
      );
    }
    location.reload();
  }

  /** Shared by the Books and Domains export sections — same document shape,
   * filtered to one `kind` and named after it. JSON entry shape is
   * unchanged either way (`{ id, kind, doc }`); only the filter and the
   * filename are section-specific. */
  async function exportDocsOfKind(
    kind: "topic" | "domain",
    filenamePrefix: string,
  ): Promise<void> {
    const docs = await listMyDocuments();
    const full = await Promise.all(
      docs.filter((d) => d.kind === kind).map((d) => loadDocument(d.id)),
    );
    const out = full.map((d) => ({
      id: d.id,
      kind: d.kind,
      doc: d.published ?? d.draft,
    }));
    const blob = new Blob([JSON.stringify(out, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `betterbeaver-${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const handleExportBooks = () => exportDocsOfKind("topic", "books");
  const handleExportDomains = () => exportDocsOfKind("domain", "domains");

  /** Shared by the Books and Domains import sections — same file shape,
   * checked against one expected `kind`. */
  async function importFileOfKind(
    file: File,
    kind: "topic" | "domain",
    setError: (error: string | null) => void,
  ): Promise<void> {
    setError(null);
    const notAnExport =
      kind === "topic"
        ? t("This is not a file with exported Books.")
        : t("This is not a file with exported domains.");
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const all = Array.isArray(parsed) ? parsed : [parsed];
      // Old exports mixed both kinds in one file — filter, don't reject.
      const entries = (all as { kind?: unknown }[]).filter(
        (e) => e?.kind === kind,
      );
      if (entries.length === 0) {
        throw new Error(notAnExport);
      }
      const checked = (entries as unknown[]).map((entry) => {
        // Light structural check only — full schema validation happens at
        // publish/propose time in the editor, not here.
        const e = entry as { id?: unknown; doc?: unknown };
        if (
          typeof e?.id !== "string" ||
          typeof e?.doc !== "object" ||
          e.doc === null
        ) {
          throw new Error(notAnExport);
        }
        return { id: e.id, doc: e.doc };
      });
      await onImportBook(checked);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Import failed"));
    }
  }

  const handleImportBook = (file: File) =>
    importFileOfKind(file, "topic", setBookImportError);
  const handleImportDomain = (file: File) =>
    importFileOfKind(file, "domain", setDomainImportError);

  /** Import a private Book export (spec 0017-5 §3): parses + shape-checks
   * the file (rules 1-2), confirms a replace on a matching id already on
   * this device (rule 4), then hands off to `importPrivateBook` for the
   * cross-Book validation and commit (rules 3+5). */
  async function handleImportPrivateBook(file: File): Promise<void> {
    setPrivateImportError(null);
    try {
      const parsed = await parsePrivateBookImport(file);
      if (!parsed.ok) {
        setPrivateImportError(parsed.error);
        return;
      }
      const existing = await readPrivateBook(parsed.bookId);
      if (
        existing !== undefined &&
        !window.confirm(
          t(
            "A Book with this id already exists on this device. Importing replaces it. Continue?",
          ),
        )
      ) {
        return;
      }
      await importPrivateBook(
        parsed.bookId,
        parsed.book,
        parsed.domain,
        parsed.assets,
        parsed.sources,
      );
    } catch (err) {
      setPrivateImportError(
        err instanceof Error ? err.message : t("Import failed"),
      );
    }
  }

  async function handleErase(): Promise<void> {
    if (
      !window.confirm(
        t(
          "This erases all your progress, settings, drafts, AI chats, source files, a downloaded AI model and your AI key on this device, including any Books you created here — those can't be downloaded again. Export first if you want a backup. Continue?",
        ),
      )
    ) {
      return;
    }
    await eraseAllData();
    location.reload();
  }

  return (
    <main>
      <header className="screen-header">
        <button className="plain" onClick={onBack}>
          <Icon name="back" label={t("Back")} />
        </button>
        <h1>{t("Settings")}</h1>
      </header>

      <section className="card">
        <h2>{t("Language")}</h2>
        <div className="grade-buttons choices">
          {LANGUAGE_OPTIONS.map(({ pref, label }) => (
            <button
              key={pref}
              className={getLanguagePref() === pref ? "primary" : undefined}
              aria-pressed={getLanguagePref() === pref}
              onClick={() => setLanguagePref(pref)}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="status">
          {t(
            "The language of the app itself. Books keep the language they are written in.",
          )}
        </p>
      </section>

      <section className="card">
        <h2>{t("Appearance")}</h2>
        <div className="grade-buttons choices">
          {THEME_OPTIONS.map(({ pref, label }) => (
            <button
              key={pref}
              className={themePref === pref ? "primary" : undefined}
              aria-pressed={themePref === pref}
              onClick={() => selectTheme(pref)}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <h2>{t("Learning")}</h2>
        <label className="field">
          {t("Review pace")}
          <select
            value={learning.pace}
            onChange={(event) =>
              updateLearning({ pace: event.target.value as ReviewPace })
            }
          >
            {PACE_OPTIONS.map(({ pace, label }) => (
              <option key={pace} value={pace}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <p className="status">
          {t("Each right answer sends a word further off: {days} days.", {
            // The table's first rungs repeat the one-day gap.
            days: [...new Set(REVIEW_PACES[learning.pace])].join(", "),
          })}
        </p>
        <details className="explainer">
          <summary>{t("How this works")}</summary>
          <p className="status">
            {t(
              "Every word has a level, which decides how hard its next question is and when you see it again. A right answer moves it up one level, a wrong one moves it back two, never to the start. Once you have to produce the word yourself it climbs at most once a day, and by two levels if the practice depth is Fast. Cards you already have keep their due dates.",
            )}
          </p>
        </details>
        <label className="field">
          {t("Practice depth")}
          <select
            value={learning.progression}
            onChange={(event) =>
              updateLearning({
                progression: event.target.value as Progression,
              })
            }
          >
            {PROGRESSION_OPTIONS.map(({ progression, label }) => (
              <option key={progression} value={progression}>
                {progression === "book"
                  ? label
                  : t("{label} — {times}× per word", {
                      label,
                      times: REPETITIONS_PER_WORD[progression],
                    })}
              </option>
            ))}
          </select>
        </label>
        <p className="status">
          {t(
            "How often you have to get a word right before a practice session lets it go. More takes longer but sticks better.",
          )}
        </p>
        <details className="explainer">
          <summary>{t("How this works")}</summary>
          <p className="status">
            {t(
              "At one time per word, every question is a step harder. Fast also climbs two levels at a time once you produce a word yourself. Book’s choice uses the depth each Book recommends, or Normal if it recommends none; choosing one yourself applies it to every Book.",
            )}
          </p>
        </details>
        {extraChars !== undefined && extraChars.length > 0 && (
          <>
            <label className="field">
              <input
                type="checkbox"
                checked={learning.extraKeys}
                onChange={(event) =>
                  updateLearning({ extraKeys: event.target.checked })
                }
              />{" "}
              {t("Show {keys} under typed answers", {
                keys: extraChars.join(" "),
              })}
            </label>
            <p className="status">
              {t(
                "Off by default: adding the language’s own keyboard layout works everywhere on your phone, not just here. These keys are the fallback if you cannot.",
              )}
            </p>
            <button onClick={() => setKeyboardHelpOpen((open) => !open)}>
              {keyboardHelpOpen ? t("Hide") : t("How to add the keyboard")}
            </button>
            {keyboardHelpOpen && (
              <KeyboardSetupCard
                chars={extraChars}
                platform={keyboardPlatform(navigator.userAgent)}
                extraKeys={learning.extraKeys}
                onToggleExtraKeys={(next) =>
                  updateLearning({ extraKeys: next })
                }
              />
            )}
          </>
        )}
        <label className="field">
          {t("Skip for")}
          <select
            value={learning.skip}
            onChange={(event) =>
              updateLearning({ skip: event.target.value as SkipLength })
            }
          >
            {SKIP_OPTIONS.map(({ skip, label }) => (
              <option key={skip} value={skip}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <p className="status">
          {t(
            "How long Skip hides a card in Daily Review. Long-press Skip to pick a different length for one card.",
          )}
        </p>
      </section>

      <section className="card">
        <h2>{t("Sound")}</h2>
        <label>
          <input
            type="checkbox"
            checked={soundOn}
            onChange={(event) => toggleSound(event.target.checked)}
          />{" "}
          {t("Sound effects")}
        </label>
        <p className="status">
          {t(
            "Chirps on right/wrong answers (word pronunciation always plays).",
          )}
        </p>
      </section>

      <AiSettingsCard onOnlineAi={onOnlineAi} />

      <section className="card">
        <h2>{t("Offline mode")}</h2>
        <label>
          <input
            type="checkbox"
            checked={offlineOn}
            onChange={(event) => toggleOffline(event.target.checked)}
          />{" "}
          {t("Never go online")}
        </label>
        <p className="status">
          {t(
            "No content updates, no connection to the database, no online AI and no AI model downloads. Your downloaded Books, vocabulary and progress all keep working, and so does an AI model that is already on this device; the Library, content editing and feedback are hidden while this is on.",
          )}
        </p>
      </section>

      {getSupabase() !== null ? (
        <section className="card">
          <h2>{t("Feedback name")}</h2>
          <p className="status">
            {t("Shown next to your votes and reports — no account needed.")}
          </p>
          <input
            type="text"
            value={displayName}
            onChange={(event) => setDisplayNameState(event.target.value)}
            onBlur={() => {
              setDisplayName(displayName);
              setDisplayNameState(getDisplayName());
            }}
          />
        </section>
      ) : null}

      {getSupabase() !== null ? (
        <section className="card">
          <h2>{t("Account")}</h2>
          {user === "loading" ? (
            <p className="status">{t("Loading…")}</p>
          ) : user === null ? (
            <button className="plain" onClick={onSignIn}>
              {t("Sign in to create content")}
            </button>
          ) : (
            <>
              <p>{t("Signed in as {email}", { email: user.email ?? "" })}</p>
              <button
                className="plain"
                onClick={() => {
                  void signOut().then(() => setUser(null));
                }}
              >
                {t("Sign out")}
              </button>
            </>
          )}
        </section>
      ) : null}

      <section className="card">
        <h2>{t("Content")}</h2>
        {/* Both controls need the network: a refresh is a re-download, and
            offline there is nothing to download from. */}
        <button
          className="plain"
          disabled={offlineOn || refreshing}
          onClick={() => {
            setRefreshError(null);
            setRefreshDone(false);
            setRefreshing(true);
            // Resolving without a reload means every member Book was already
            // at the version the backend serves (or is local-only): nothing
            // was committed, so nothing navigates and the status line is the
            // only sign the button did anything.
            refreshContent().then(
              () => {
                setRefreshing(false);
                setRefreshDone(true);
              },
              (error: unknown) => {
                setRefreshing(false);
                setRefreshError(
                  error instanceof Error ? error.message : String(error),
                );
              },
            );
          }}
        >
          {refreshing ? t("Refreshing…") : t("Refresh content")}
        </button>
        <p className="status">
          {t(
            "Re-downloads your Books' lessons from the server, and repairs a Book that stopped loading. Your progress is not affected.",
          )}
        </p>
        {refreshError !== null && <p className="error-text">{refreshError}</p>}
        {refreshDone && (
          <p className="status">{t("Your Books are up to date.")}</p>
        )}
        <label>
          <input
            type="checkbox"
            checked={autoUpdateOn}
            disabled={offlineOn}
            onChange={(event) => toggleAutoUpdate(event.target.checked)}
          />{" "}
          {t("Auto-update content")}
        </label>
        <p className="status">
          {t(
            "Apply a found content update right away instead of showing the update banner. Applies when the app starts and when you come back to Today.",
          )}
        </p>
        {offlineOn ? (
          <p className="setting-hint">
            {t("Unavailable while offline mode is on.")}
          </p>
        ) : null}
      </section>

      <section className="card">
        <h2>{t("Data")}</h2>
        <div className="grade-buttons">
          <button
            className="plain"
            onClick={() => {
              setExportError(null);
              // Reading the private Books' assets can fail (FileReader). A
              // silent no-download is the worst outcome for the one action
              // whose job is "don't lose my data".
              exportBackup().catch(() =>
                setExportError(
                  t("Export failed — your Books' files could not be read."),
                ),
              );
            }}
          >
            {t("Export my progress")}
          </button>
          <button
            className="plain"
            onClick={() => progressFileRef.current?.click()}
          >
            {t("Import progress…")}
          </button>
          <input
            ref={progressFileRef}
            type="file"
            accept="application/json"
            style={{ display: "none" }}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file !== undefined) {
                void handleImportProgress(file);
              }
            }}
          />
        </div>
        <p className="status">
          {t(
            "The export includes any Books you created on this device. Importing restores your progress and adds those Books back; it never deletes a Book you created since. AI chats and your AI key are never part of it.",
          )}
        </p>
        {exportError !== null ? (
          <p className="error-text">{exportError}</p>
        ) : null}
      </section>

      <section className="card">
        <h2>{t("Your Books")}</h2>
        <div className="grade-buttons">
          <button
            className="plain"
            onClick={() => privateBookFileRef.current?.click()}
          >
            {t("Import a Book…")}
          </button>
          <input
            ref={privateBookFileRef}
            type="file"
            accept=".bbbook"
            style={{ display: "none" }}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file !== undefined) {
                void handleImportPrivateBook(file);
              }
            }}
          />
        </div>
        <p className="status">
          {t(
            "Loads a Book someone exported from another device. No account needed. A Book already on this device with the same id gets replaced.",
          )}
        </p>
        {privateImportError !== null ? (
          <p className="error-text">{privateImportError}</p>
        ) : null}
      </section>

      {getSupabase() !== null && user !== "loading" && user !== null ? (
        <section className="card">
          <h2>{t("Books")}</h2>
          <div className="grade-buttons">
            <button className="plain" onClick={() => void handleExportBooks()}>
              {t("Export my books")}
            </button>
            <button
              className="plain"
              onClick={() => bookFileRef.current?.click()}
            >
              {t("Import book…")}
            </button>
            <input
              ref={bookFileRef}
              type="file"
              accept="application/json"
              style={{ display: "none" }}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file !== undefined) {
                  void handleImportBook(file);
                }
              }}
            />
          </div>
          <p className="status">
            {t(
              "Import loads a book into your draft; open it to review and publish. You can only publish books you maintain.",
            )}
          </p>
          {bookImportError !== null ? (
            <p className="error-text">{bookImportError}</p>
          ) : null}
        </section>
      ) : null}

      {getSupabase() !== null && user !== "loading" && user !== null ? (
        <section className="card">
          <h2>{t("Domains")}</h2>
          <div className="grade-buttons">
            <button
              className="plain"
              onClick={() => void handleExportDomains()}
            >
              {t("Export my domains")}
            </button>
            <button
              className="plain"
              onClick={() => domainFileRef.current?.click()}
            >
              {t("Import domain…")}
            </button>
            <input
              ref={domainFileRef}
              type="file"
              accept="application/json"
              style={{ display: "none" }}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file !== undefined) {
                  void handleImportDomain(file);
                }
              }}
            />
          </div>
          <p className="status">
            {t(
              "Import loads a domain into your draft; open it to review and publish. You can only publish domains you maintain.",
            )}
          </p>
          {domainImportError !== null ? (
            <p className="error-text">{domainImportError}</p>
          ) : null}
        </section>
      ) : null}

      {/* Above Danger on purpose: it is the last thing anyone should reach
          by scrolling, and "which version am I on" is the first thing a bug
          report needs. */}
      <section className="card">
        <h2>{t("About")}</h2>
        <button className="plain" onClick={onAbout}>
          {t("About BetterBeaver")}
        </button>
        <p className="status">
          {versionLine()} —{" "}
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            {t("Source code on GitHub")}
          </a>
        </p>
      </section>

      <section className="card">
        <h2>{t("Danger")}</h2>
        <button className="plain danger" onClick={() => void handleErase()}>
          {t("Erase all my data")}
        </button>
      </section>
    </main>
  );
}
