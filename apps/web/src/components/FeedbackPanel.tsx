import { useEffect, useState } from "react";
import {
  listReports,
  setReportResolved,
  type FeedbackReport,
} from "../backend/feedback";
import { t } from "../i18n";

/** Maintainer-facing feedback view (plan 0014): reports for one document,
 * reached from the editor's root view (the existing per-document
 * maintainer check already scopes `docId`, no new routing needed). Capture is anon-writable; review/moderation happens
 * only here. */
export function FeedbackPanel({ docId }: { docId: string }) {
  const [reports, setReports] = useState<FeedbackReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onError = (e: unknown) =>
      setError(e instanceof Error ? e.message : String(e));
    void listReports(docId).then(setReports, onError);
  }, [docId]);

  async function handleResolve(report: FeedbackReport) {
    await setReportResolved(report.id, !report.resolved);
    setReports(await listReports(docId));
  }

  return (
    <section className="card">
      <h2>{t("Feedback")}</h2>
      {error !== null && <p className="error-text">{error}</p>}
      {reports === null ? (
        <p className="status">{error === null ? t("Loading…") : "—"}</p>
      ) : reports.length === 0 ? (
        <p className="status">{t("No reports yet.")}</p>
      ) : (
        <ul className="card-list">
          {reports.map((report) => (
            <li key={report.id} className="card">
              <p>
                <strong>{report.category}</strong> · {report.content_kind}:
                {report.content_id} · {report.display_name}
              </p>
              {report.message !== null && <p>{report.message}</p>}
              <button
                className="plain"
                onClick={() => void handleResolve(report)}
              >
                {report.resolved ? t("Mark unresolved") : t("Mark resolved")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
