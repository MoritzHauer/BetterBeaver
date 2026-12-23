import { useState } from "react";
import { Sheet } from "../../components/Sheet";
import type {
  EditMode,
  EditView,
  PublishState,
  SaveState,
} from "./EditSessionContext";
import { t } from "../../i18n";

/** Which full-screen editing panel is open over the learner screen, if any.
 * Everything editable lives on the screens themselves now; these are the
 * surfaces that have no in-place home. */
export type EditPanel =
  | null
  | "assets"
  | "proposals"
  | "feedback"
  // The What-changed index (spec 0021-9 §4). A panel, not a tab: it has to
  // be reachable from a screen with no Diff tab, which is exactly where you
  // most need to find the changes.
  | "changed";

/**
 * The `[⋮]` menu (spec 0021-5 §1c): everything edit mode needs that has no
 * in-place home yet — Publish / Suggest changes, Sync, Discard draft,
 * Assets, open proposals, Feedback — plus the way out of edit mode.
 * Available from all three screens, because it is rendered by `EditSession`
 * rather than by any one of them.
 *
 * Per mode: propose shows "Suggest changes" and no Sync/Assets/proposals;
 * private shows none of Publish/Sync/Discard/proposals — a private Book has
 * no such moment, every keystroke is already saved.
 */
export function EditMenu({
  mode,
  panel,
  onPanel,
  onExit,
  save,
  readOnly,
  loading,
  publishState,
  onPublish,
  note,
  onNote,
  syncState,
  onSync,
  onDiscardDraft,
  proposalCount,
  problemCount,
  view,
  onView,
  canDiff,
  diffHere,
  changedCount,
  onOpenError,
}: {
  mode: EditMode;
  panel: EditPanel;
  onPanel: (panel: EditPanel) => void;
  onExit: () => void;
  save: SaveState;
  readOnly: boolean;
  loading: boolean;
  publishState: PublishState;
  onPublish: () => void;
  note: string;
  onNote: (note: string) => void;
  syncState: "synced" | "unsynced" | "syncing" | "error";
  onSync: (() => Promise<void>) | null;
  onDiscardDraft: (() => Promise<void>) | null;
  proposalCount: number;
  problemCount: number;
  view: EditView;
  onView: (view: EditView) => void;
  /** False for a private Book (spec 0021-9 §3b): no published "before", so
   * no Diff at all. */
  canDiff: boolean;
  /** Whether *this* screen has anything to diff (§3a). The slot keeps its
   * width either way, or the bar jumps as you walk between a changed and an
   * unchanged screen. */
  diffHere: boolean;
  changedCount: number;
  /** A handler that navigates to whatever this publish error names, or
   * `null` when nothing owns it (spec 0021-10 §3). */
  onOpenError: (error: string) => (() => void) | null;
}) {
  const [open, setOpen] = useState(false);
  const busy = publishState.s === "checking" || publishState.s === "publishing";

  /** The bar has room for a word or two; the menu says it in full. */
  const shortStatus =
    view === "preview"
      ? t("Nothing here is recorded")
      : view === "diff"
        ? t("Not published yet")
        : loading
          ? t("opening…")
          : readOnly
            ? t("read-only")
            : save === "saving"
              ? t("saving…")
              : save === "error"
                ? t("not saved!")
                : problemCount > 0
                  ? `${t("saved")} · ${t("{problemCount} to fix", { problemCount })}`
                  : t("saved");
  const status = loading
    ? t("opening…")
    : readOnly
      ? t("read-only: this document needs a newer app")
      : save === "saving"
        ? t("saving…")
        : save === "error"
          ? t("local save failed — storage may be full")
          : t("saved on this device");

  const choose = (next: EditPanel) => {
    setOpen(false);
    onPanel(next);
  };

  return (
    <>
      <div className="edit-bar">
        {panel !== null && (
          <button
            className="plain"
            onClick={() => onPanel(null)}
            title={t("Back")}
          >
            <img
              className="icon-glyph"
              src={`${import.meta.env.BASE_URL}art/icons/arrow_W.png`}
              alt={t("Back")}
            />
          </button>
        )}
        {panel === null && (
          <span className="edit-view-tabs">
            <button
              type="button"
              className={view === "edit" ? "active" : undefined}
              onClick={() => onView("edit")}
            >
              {t("Edit")}
            </button>
            <button
              type="button"
              className={view === "preview" ? "active" : undefined}
              onClick={() => onView("preview")}
            >
              {t("Preview")}
            </button>
            {/* The slot stays where a diff can appear at all; only its
                contents come and go. */}
            {canDiff && (
              <span className="edit-view-diff-slot">
                {diffHere && (
                  <button
                    type="button"
                    className={view === "diff" ? "active" : undefined}
                    onClick={() => onView("diff")}
                  >
                    {t("Diff")}
                  </button>
                )}
              </span>
            )}
          </span>
        )}
        <span className="status">{shortStatus}</span>
        <button
          className="plain edit-bar-menu"
          onClick={() => setOpen(true)}
          aria-label={t("Editing menu")}
        >
          ⋮
        </button>
      </div>
      {open && (
        <Sheet label={t("Editing menu")} onDismiss={() => setOpen(false)}>
          <h2>{t("Editing")}</h2>
          <p className="status">{status}</p>
          {publishState.s === "errors" && (
            <ul className="error-text">
              {publishState.errors.slice(0, 20).map((error) => (
                <li key={error}>
                  {/* Every error is one tap from the thing that caused it
                      (spec 0021-10 §3). Ids are hidden everywhere by now, so
                      an error nobody can locate would make hiding them a net
                      loss. An id that resolves to nothing — a reference to
                      something already deleted — stays plain text with the
                      id showing, which is the one place an id may still
                      appear: there is nothing else to name it by. */}
                  {onOpenError(error) === null ? (
                    error
                  ) : (
                    <button
                      className="plain"
                      onClick={() => {
                        setOpen(false);
                        onOpenError(error)?.();
                      }}
                    >
                      {error}
                    </button>
                  )}
                </li>
              ))}
              {publishState.errors.length > 20 && (
                <li>
                  {t("…and {n} more", { n: publishState.errors.length - 20 })}
                </li>
              )}
            </ul>
          )}
          {publishState.s === "done" && (
            <p className="status">{publishState.message}</p>
          )}
          {mode === "propose" && (
            <label className="field">
              {t("Note (optional)")}
              <textarea
                rows={3}
                value={note}
                onChange={(e) => onNote(e.target.value)}
              />
            </label>
          )}
          {mode !== "private" && (
            <button
              className="primary"
              disabled={readOnly || busy || loading}
              onClick={onPublish}
            >
              {publishState.s === "checking"
                ? t("Validating…")
                : publishState.s === "publishing"
                  ? mode === "propose"
                    ? t("Sending…")
                    : t("Publishing…")
                  : mode === "propose"
                    ? t("Suggest changes")
                    : t("Publish")}
            </button>
          )}
          <ul className="card-list">
            {canDiff && (
              <li className="card">
                <button className="plain" onClick={() => choose("changed")}>
                  {t("What changed")}
                  {changedCount > 0 && (
                    <span className="badge">{changedCount}</span>
                  )}
                  <span className="status">
                    {changedCount === 0
                      ? t("nothing yet")
                      : t("everything publishing would change")}
                  </span>
                </button>
              </li>
            )}
            {mode === "maintain" &&
              onSync !== null &&
              syncState !== "synced" && (
                <li className="card">
                  <button
                    className="plain"
                    disabled={syncState === "syncing"}
                    onClick={() => {
                      setOpen(false);
                      void onSync();
                    }}
                  >
                    {syncState === "syncing"
                      ? t("Syncing…")
                      : syncState === "error"
                        ? t("Sync failed — try again")
                        : t("Sync to server")}
                    <span className="status">
                      {t("local changes are not on the server yet")}
                    </span>
                  </button>
                </li>
              )}
            {(mode === "maintain" || mode === "private") && (
              <li className="card">
                <button className="plain" onClick={() => choose("assets")}>
                  {t("Assets")}
                </button>
              </li>
            )}
            {mode === "maintain" && proposalCount > 0 && (
              <li className="card">
                <button className="plain" onClick={() => choose("proposals")}>
                  {proposalCount === 1
                    ? t("1 open proposal")
                    : t("{proposalCount} open proposals", { proposalCount })}
                </button>
              </li>
            )}
            {mode === "maintain" && (
              <li className="card">
                <button className="plain" onClick={() => choose("feedback")}>
                  {t("Feedback")}
                </button>
              </li>
            )}
            {mode === "maintain" && onDiscardDraft !== null && (
              <li className="card">
                <button
                  className="plain danger"
                  onClick={() => {
                    setOpen(false);
                    void onDiscardDraft();
                  }}
                >
                  {t("Discard draft")}
                </button>
              </li>
            )}
          </ul>
          <button
            onClick={() => {
              setOpen(false);
              onExit();
            }}
          >
            {t("Done editing")}
          </button>
        </Sheet>
      )}
    </>
  );
}
