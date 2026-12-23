import { useEffect, useState } from "react";
import type { BookSummary } from "@betterbeaver/engine";
import { GearIcon, Icon } from "../components/icons";
import { FooterLinks } from "../components/FooterLinks";
import { readPrivateBook } from "../content/private-store";
import { exportPrivateBook } from "../content/private-transfer";
import {
  type BookStudy,
  nextStep,
  NextStepCard,
  useToday,
  Week,
} from "./today";
import { t } from "../i18n";

/**
 * Home screen: Today (owner decision 2026-12-23) — the next step, this week's
 * days, and below them My Books (plan 0015): added Books only, one short row
 * each, no domain grouping. Which Book to go on with is the card's job, so
 * the rows carry no Play of their own.
 * Broken added Books (failed validation, or missing cached documents) get a
 * card here too, offering Remove instead of study.
 * Archived Books collapse into a section at the bottom with Restore/Remove.
 * The Library is the only way in — reachable via the footer link, hidden
 * when unconfigured.
 */
export function MyBooksScreen({
  books,
  study,
  loadDue,
  lastBookId,
  broken,
  archivedBooks,
  privateBookIds,
  unpublishedChanges,
  onSelectBook,
  onPlay,
  onArchive,
  onRestore,
  onRemove,
  onEdit,
  onLibrary,
  onAuthor,
  onOpenStats,
  onOpenSettings,
  onAbout,
  onImpressum,
  onPrivacy,
}: {
  books: BookSummary[];
  /** Per-Book progress, computed in `App.tsx` from full book content — not
   * derivable from the lightweight `BookSummary` alone. Empty while loading. */
  study: ReadonlyMap<string, BookStudy>;
  /** How many words are due in each Book, read fresh from the store. */
  loadDue: () => Promise<ReadonlyMap<string, number>>;
  /** The Book studied last, which the next step stays with. */
  lastBookId: string | null;
  /** Added Books that failed to load (plan 0015 decision 11a); `title`
   * falls back to the bare id when the cache has no doc to read one from. */
  broken: { bookId: string; errors: string[]; title: string }[];
  archivedBooks: {
    id: string;
    title: string;
    description: string;
    icon?: string;
  }[];
  /** Ids currently in the private store (plan 0017 §3) — drives the card's
   * `private` marker, its Export action, and Remove's branched confirm
   * (spec 0017-5). */
  privateBookIds: Set<string>;
  /** Book ids with authored work that has not left the device (spec 0021-5
   * §3) — read from the draft/proposal storage keys, not from any session,
   * so it shows precisely when no editor is open. */
  unpublishedChanges: Set<string>;
  onSelectBook: (bookId: string) => void;
  /** Resolves what to study next and navigates there (plan 0020 §2): due
   * review, else the next incomplete unit, else the Book's trophy state. */
  onPlay: (bookId: string) => void;
  onArchive: (bookId: string) => void;
  onRestore: (bookId: string) => void;
  onRemove: (bookId: string) => Promise<void>;
  /** Opens a private Book in the editor — the only way back into one whose
   * card is broken (there is no book screen to reach ✎ from). */
  onEdit?: (bookId: string) => void;
  /** The Library entry point; absent when the backend isn't configured (plan 0015 decision 15). */
  onLibrary?: () => void;
  /** Author entry (plan 0012). Always shown: it is also the way to create a
   * private Book, which needs no backend (plan 0017 §3) — `AuthorScreen`
   * itself degrades when the backend is missing or offline mode is on. */
  onAuthor: () => void;
  onOpenStats: () => void;
  onOpenSettings: () => void;
  onAbout: () => void;
  onImpressum: () => void;
  onPrivacy: () => void;
}) {
  function handleRemove(bookId: string, title: string) {
    // A private Book has nothing to re-download from (spec 0017-5 §5) — the
    // public copy's "restored if you add it again" promise is false for it.
    const message = privateBookIds.has(bookId)
      ? t(
          '"{title}" only exists on this device. Removing it deletes it permanently — it cannot be downloaded again. Its source files are deleted too, and an export has only those you chose to pass on. Your learning progress is kept. Export it first if you want a copy. Continue?',
          { title },
        )
      : t(
          "This removes the downloaded book from this device, and deletes the source files you added to it. Your learning progress is kept, and restored if you add it again. Continue?",
        );
    if (!window.confirm(message)) {
      return;
    }
    void onRemove(bookId);
  }

  async function handleExport(bookId: string) {
    // `readPrivateBook` returns undefined on a miss AND on any IndexedDB
    // failure (it swallows errors, like the rest of private-store.ts). The
    // card only renders Export for an id `privateBookIds` says exists, so
    // undefined here means the store went unreadable — silently doing
    // nothing rather than downloading a broken file.
    const record = await readPrivateBook(bookId);
    if (record !== undefined) {
      await exportPrivateBook(record);
    }
  }

  const empty = books.length === 0 && broken.length === 0;

  const today = useToday();
  const [due, setDue] = useState<ReadonlyMap<string, number> | null>(null);
  useEffect(() => {
    // Until the Books are in, "nothing due" would read as a finished day.
    if (study.size === 0) {
      return;
    }
    let cancelled = false;
    // Cannot reject: `dueUnits` only awaits `readJson`-backed reads.
    void loadDue().then((counts) => {
      if (!cancelled) {
        setDue(counts);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [study, today]);

  function bookStatus(bookId: string): string {
    const progress = study.get(bookId);
    if (progress === undefined) {
      return "…";
    }
    const count = due?.get(bookId) ?? 0;
    const state = !progress.started
      ? t("New")
      : progress.finished
        ? t("Finished")
        : t("{percent}% learned", { percent: Math.round(progress.percent) });
    return count > 0 ? `${t("{due} due", { due: count })} · ${state}` : state;
  }

  return (
    <main>
      <header className="home-bar">
        <h1>{t("Today")}</h1>
        <div className="home-bar-actions">
          <button
            type="button"
            className="plain icon-button"
            onClick={onOpenStats}
            aria-label={t("Stats")}
          >
            <Icon name="stats" />
          </button>
          <button
            type="button"
            className="plain icon-button"
            onClick={onOpenSettings}
            aria-label={t("Settings")}
          >
            <GearIcon />
          </button>
        </div>
      </header>
      {books.length > 0 &&
        (due === null ? (
          // Holds the card's place for the moment the Books take to load.
          <div className="next-step loading" aria-hidden="true" />
        ) : (
          <NextStepCard
            step={nextStep(books, study, due, lastBookId)}
            onPlay={onPlay}
          />
        ))}
      {books.length > 0 && <Week today={today} />}
      {!empty && <h2 className="rows-heading">{t("My Books")}</h2>}
      <ul className="rows">
        {books.map((book) => (
          <li key={book.id} className="row">
            <button
              type="button"
              className="plain row-main"
              onClick={() => onSelectBook(book.id)}
            >
              <span className="row-icon" aria-hidden="true">
                {book.icon ?? "📘"}
              </span>
              <span className="row-text">
                <strong>{book.title}</strong>
                <span className="status">
                  {bookStatus(book.id)}
                  {privateBookIds.has(book.id) && ` · ${t("private")}`}
                  {unpublishedChanges.has(book.id) &&
                    ` · ${t("unpublished changes")}`}
                </span>
              </span>
            </button>
            <details className="card-menu">
              <summary aria-label={t("More actions")}>⋯</summary>
              <div className="grade-buttons">
                {privateBookIds.has(book.id) && (
                  <button
                    className="plain"
                    onClick={() => void handleExport(book.id)}
                  >
                    {t("Export")}
                  </button>
                )}
                <button className="plain" onClick={() => onArchive(book.id)}>
                  {t("Archive")}
                </button>
                <button
                  className="plain danger"
                  onClick={() => handleRemove(book.id, book.title)}
                >
                  {t("Remove")}
                </button>
              </div>
            </details>
          </li>
        ))}
      </ul>
      <ul className="card-list">
        {broken.map(({ bookId, errors, title }) => {
          // A private Book still in the store failed validation, not loading:
          // its only copy is right here, so it gets Export (rescue the data)
          // and Edit (fix the errors) — otherwise Remove, which destroys it
          // permanently, would be the only offered action.
          const isPrivate = privateBookIds.has(bookId);
          const missingDocs = errors.some((e) =>
            e.includes(t("missing cached content")),
          );
          return (
            <li key={bookId} className="card">
              <div>
                <strong>{title}</strong>
                <p className="error-text">{t("This Book can't be loaded.")}</p>
                {errors.length > 0 && (
                  <p className="status">{errors.join("; ")}</p>
                )}
                {missingDocs && !isPrivate && (
                  <p className="status">
                    {t(
                      "Its lessons are re-downloaded the next time an update is found — or fetch them now with Settings → Refresh content.",
                    )}
                  </p>
                )}
                {isPrivate && (
                  <button
                    className="plain"
                    onClick={() => void handleExport(bookId)}
                  >
                    {t("Export")}
                  </button>
                )}
                {isPrivate && onEdit !== undefined && (
                  <button className="plain" onClick={() => onEdit(bookId)}>
                    {t("Edit")}
                  </button>
                )}
                <button
                  className="plain danger"
                  onClick={() => handleRemove(bookId, title)}
                >
                  {t("Remove")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {empty && onLibrary !== undefined && (
        <p className="empty-state">
          {t("Add a Book from the Library to get started.")}
        </p>
      )}

      {archivedBooks.length > 0 && (
        <details className="archive-section">
          <summary>{t("Archive ({n})", { n: archivedBooks.length })}</summary>
          <ul className="card-list">
            {archivedBooks.map((book) => (
              <li key={book.id} className="card">
                <div>
                  {book.icon !== undefined && (
                    <span className="topic-glyph" aria-hidden="true">
                      {book.icon}
                    </span>
                  )}
                  <strong>{book.title}</strong>
                  <p className="card-description">{book.description}</p>
                  <div className="grade-buttons">
                    <button
                      className="plain"
                      onClick={() => onRestore(book.id)}
                    >
                      {t("Restore")}
                    </button>
                    <button
                      className="plain danger"
                      onClick={() => handleRemove(book.id, book.title)}
                    >
                      {t("Remove")}
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Owner request: the two entry points are small icon links pinned to
          the bottom corners, not cards competing with the Books above them.
          Creating a Book now lives behind Edit content. */}
      <nav className="home-footer">
        {onLibrary !== undefined ? (
          <button className="plain" onClick={onLibrary}>
            <Icon name="library" /> {t("Library")}
          </button>
        ) : (
          <span />
        )}
        <button className="plain" onClick={onAuthor}>
          <Icon name="edit" /> {t("Edit content")}
        </button>
      </nav>
      <FooterLinks
        onAbout={onAbout}
        onImpressum={onImpressum}
        onPrivacy={onPrivacy}
      />
    </main>
  );
}
