import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import {
  currentUser,
  getSupabase,
  listCatalogSummaries,
  listMyDocuments,
  listMyProposals,
  signInWithEmail,
  signOut,
  withdrawProposal,
  type AuthorDocSummary,
  type CatalogSummary,
  type Proposal,
} from "../backend/supabase";
import { t, tx } from "../i18n";

/** The one line a row gets when it has no Book to open on. Its button stays
 * live and lands on the Library, which is where adding that Book happens. */
function Unreachable({ reason }: { reason: string | undefined }) {
  return reason === undefined ? null : <span className="status">{reason}</span>;
}

const PROPOSAL_STATUS: Record<Proposal["status"], string> = {
  open: t("open"),
  accepted: t("accepted"),
  rejected: t("rejected"),
};

/**
 * Author entry point (plan 0012 step 2, extended by §5): creating a private
 * Book, magic-link sign-in, the list of documents the account maintains,
 * every other published document as a "suggest edits" entry point, and the
 * account's own proposals. Reachable from the home footer whether or not the
 * backend is configured — creating a private Book (plan 0017 §3) needs no
 * account, so only the signed-in half hides when there is no backend.
 */
export function AuthorScreen({
  onCreateBook,
  onCreateHostedBook,
  onOpenDocument,
  noEditorReason = () => undefined,
  onPrivacy,
  onBack,
}: {
  /** Starts the private-Book naming flow, which lives on the home screen. */
  onCreateBook: () => void;
  /** Creates a hosted Book **and its lexicon** for the signed-in account
   * (spec 0021-10 §1), then opens it in edit mode. */
  onCreateHostedBook: (title: string) => Promise<void>;
  onOpenDocument: (docId: string) => void;
  /** Why this document cannot be edited from here, or `undefined` when it
   * can (spec 0021-10 §2, spec 0021-11 §3): editing happens on the Book, so
   * a lexicon whose Book is not on this device — or a Book that is not
   * itself added — has no screen to open. Both lists show the reason
   * instead of dead-ending. */
  noEditorReason?: (docId: string) => string | undefined;
  onPrivacy: () => void;
  onBack: () => void;
}) {
  // Null when unconfigured OR when offline mode is on, so this also retracts
  // the sign-in form the moment the learner goes offline.
  const backendReady = getSupabase() !== null;
  const [user, setUser] = useState<User | null | "loading">("loading");
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [docs, setDocs] = useState<AuthorDocSummary[] | null>(null);
  const [catalog, setCatalog] = useState<CatalogSummary[] | null>(null);
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // New Book: a title, nothing else. Ids have been generated since spec
  // 0018, so there is no slug to type.
  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    void currentUser().then(setUser);
  }, []);
  useEffect(() => {
    if (user === "loading" || user === null) {
      return;
    }
    const onError = (e: unknown) =>
      setError(e instanceof Error ? e.message : String(e));
    listMyDocuments().then(setDocs, onError);
    listCatalogSummaries().then(setCatalog, onError);
    listMyProposals().then(setProposals, onError);
  }, [user]);

  async function handleSignIn(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await signInWithEmail(email.trim());
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleWithdraw(proposal: Proposal) {
    await withdrawProposal(proposal.id);
    setProposals(await listMyProposals());
  }

  const maintainedIds = new Set((docs ?? []).map((doc) => doc.id));
  const suggestable = (catalog ?? []).filter(
    (row) => !maintainedIds.has(row.id),
  );

  return (
    <main>
      <header className="screen-header">
        <button className="plain" onClick={onBack}>
          <img
            className="icon-glyph"
            src={`${import.meta.env.BASE_URL}art/icons/arrow_W.png`}
            alt=""
          />{" "}
          {t("Home")}
        </button>
        <h1>{t("Authoring")}</h1>
      </header>

      {error !== null && <p className="error-text">{error}</p>}

      <ul className="card-list">
        <li className="card primary">
          <button onClick={onCreateBook}>
            <strong>
              <img
                className="card-art"
                src={`${import.meta.env.BASE_URL}art/icons/beaver_desk.png`}
                alt=""
              />{" "}
              {t("Create a Book")}
            </strong>
            <p className="status">
              {t("Write your own — stays on this device, no account needed")}
            </p>
          </button>
        </li>
      </ul>

      {!backendReady && (
        <p className="card">
          {t(
            "Signing in to maintain or suggest edits on published content needs a connection — turn offline mode off to reach it.",
          )}
        </p>
      )}

      {backendReady && user === "loading" && <p>{t("Loading…")}</p>}

      {backendReady && user === null && !sent && (
        <form onSubmit={(e) => void handleSignIn(e)} className="card">
          <p>
            {tx(
              "Sign in to edit content. Learners don't need an account — this is for authors only. See the {link}.",
              {
                link: (
                  <button
                    type="button"
                    className="plain link-button"
                    onClick={onPrivacy}
                  >
                    {t("privacy note")}
                  </button>
                ),
              },
            )}
          </p>
          <label>
            {t("Email")}
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
          </label>
          <button className="primary" type="submit">
            {t("Send sign-in link")}
          </button>
        </form>
      )}

      {user === null && sent && (
        <p className="card">
          {t("Check your email — the sign-in link brings you back here.")}
        </p>
      )}

      {user !== "loading" && user !== null && (
        <>
          <p className="status">
            {t("Signed in as {email}", { email: user.email ?? "" })}{" "}
            <button
              className="plain"
              onClick={() => {
                void signOut().then(() => {
                  setUser(null);
                  setDocs(null);
                  setCatalog(null);
                  setProposals(null);
                  setSent(false);
                });
              }}
            >
              {t("Sign out")}
            </button>
          </p>
          <form
            className="card"
            onSubmit={(event) => {
              event.preventDefault();
              setError(null);
              setCreating(true);
              void onCreateHostedBook(newTitle.trim()).catch((e: unknown) => {
                setCreating(false);
                setError(e instanceof Error ? e.message : String(e));
              });
            }}
          >
            <label className="field">
              {t("New Book")}
              <input
                type="text"
                value={newTitle}
                placeholder={t("What is it called?")}
                onChange={(e) => setNewTitle(e.target.value)}
              />
            </label>
            <button
              className="primary"
              type="submit"
              disabled={creating || newTitle.trim() === ""}
            >
              {creating ? t("Creating…") : t("Create")}
            </button>
            <span className="status">
              {t(
                "Published for everyone once an admin lists it. Its words live with it — you maintain both.",
              )}
            </span>
          </form>
          {docs === null && <p>{t("Loading your documents…")}</p>}
          {docs !== null && docs.length === 0 && (
            <p className="card">
              {t(
                "No documents yet. Maintainership is assigned by the admin for now — ask to be added, or wait for in-app book creation (coming later).",
              )}
            </p>
          )}
          {docs !== null && docs.length > 0 && (
            <ul className="card-list">
              {docs.map((doc) => (
                <li key={doc.id} className="card">
                  <button onClick={() => onOpenDocument(doc.id)}>
                    <strong>{doc.id}</strong>
                    <span className="status">
                      {[
                        doc.kind === "topic"
                          ? t("Book")
                          : t("The words a Book uses"),
                        t("version {published_version}", {
                          published_version: doc.published_version,
                        }),
                        ...(doc.listed ? [] : [t("not listed yet")]),
                      ].join(" · ")}
                    </span>
                  </button>
                  {/* Editing happens on the Book, so a document with no Book
                      on this device has no screen to open (spec 0021-10 §2).
                      Say so, rather than dead-ending on a screen with no
                      content in context — there is no form editor to fall
                      back to any more (spec 0021-11 §3). */}
                  <Unreachable reason={noEditorReason(doc.id)} />
                </li>
              ))}
            </ul>
          )}

          <h2>{t("All published content — suggest edits")}</h2>
          {catalog === null && <p>{t("Loading…")}</p>}
          {catalog !== null && suggestable.length === 0 && (
            <p className="card">{t("Nothing else to suggest edits on yet.")}</p>
          )}
          {catalog !== null && suggestable.length > 0 && (
            <ul className="card-list">
              {suggestable.map((row) => (
                <li key={row.id} className="card">
                  {/* No `mode` argument: the Book route carries only the
                      Book, and the session resolves propose vs maintain from
                      the document itself. */}
                  <button onClick={() => onOpenDocument(row.id)}>
                    <strong>{row.id}</strong>
                    <span className="status">
                      {[
                        row.kind === "topic"
                          ? t("Book")
                          : t("The words a Book uses"),
                        t("version {published_version}", {
                          published_version: row.published_version,
                        }),
                      ].join(" · ")}
                    </span>
                  </button>
                  <Unreachable reason={noEditorReason(row.id)} />
                </li>
              ))}
            </ul>
          )}

          <h2>{t("My proposals")}</h2>
          {proposals === null && <p>{t("Loading…")}</p>}
          {proposals !== null && proposals.length === 0 && (
            <p className="card">{t("You haven't proposed any edits yet.")}</p>
          )}
          {proposals !== null && proposals.length > 0 && (
            <ul className="card-list">
              {proposals.map((proposal) => (
                <li key={proposal.id} className="card">
                  <strong>{proposal.doc_id}</strong>
                  <span className="status">
                    {PROPOSAL_STATUS[proposal.status]}
                    {proposal.note !== null &&
                      proposal.note !== "" &&
                      ` · ${proposal.note}`}
                  </span>
                  {proposal.decision_note !== null && (
                    <p className="status">
                      {t("Maintainer: {decision_note}", {
                        decision_note: proposal.decision_note,
                      })}
                    </p>
                  )}
                  {proposal.status === "open" && (
                    <button
                      className="plain danger"
                      onClick={() => void handleWithdraw(proposal)}
                    >
                      {t("Withdraw")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </main>
  );
}
