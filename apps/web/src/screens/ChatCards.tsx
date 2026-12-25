import { useEffect, useRef, useState } from "react";
import type { AiModel } from "@betterbeaver/engine";
import { readCheck } from "../ai/check";
import { prepareModel } from "../ai/choice";
import { gigabytes } from "../ai/litert";
import { ProgressBar } from "../components/ProgressBar";
import { formatPercent, t } from "../i18n";
import { isOffline } from "../offline";

/** The cards of the AI chat that stand where nothing can be asked yet. */

export function DownloadCard({
  model,
  started,
  onReady,
}: {
  model: AiModel;
  /** The browser is already downloading it, from an earlier visit. */
  started: boolean;
  onReady: () => void;
}) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** How much of the file an earlier try left here, from 0 to 1. */
  const [kept, setKept] = useState(0);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const { onDevice } = model;
  const running = progress !== null;
  useEffect(() => {
    let live = true;
    if (onDevice !== undefined && !running) {
      void onDevice.stored().then((bytes) => {
        if (live) {
          setKept(bytes / onDevice.bytes);
        }
      });
    }
    return () => {
      live = false;
    };
  }, [onDevice, running]);

  async function download(): Promise<void> {
    const mine = new AbortController();
    controller.current = mine;
    setError(null);
    setProgress(0);
    try {
      await prepareModel(model, setProgress, mine.signal);
      onReady();
    } catch (reason) {
      setProgress(null);
      if (!mine.signal.aborted) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    }
  }

  const offline = isOffline();
  const shown = progress ?? (kept > 0 ? kept : null);
  return (
    <section className="card chat-card">
      <h2>
        {t("On this device")} <ExperimentalBadge id={model.id} />
      </h2>
      <p>
        {t(
          "Nothing you ask leaves this device, and it works offline. Small models make more mistakes.",
        )}
      </p>
      <p className="status">
        {onDevice !== undefined && <b>{model.name}. </b>}
        {model.about}
      </p>
      {onDevice !== undefined && (
        <p className="status">
          {t(
            "{size} GB from {host}, licence {licence}. Use Wi-Fi and keep this page open: the download pauses when you leave it.",
            {
              size: gigabytes(onDevice.bytes),
              host: onDevice.from,
              licence: onDevice.licence,
            },
          )}
        </p>
      )}
      {shown !== null && (
        <>
          <ProgressBar value={shown} max={1} />
          <p className="status">
            {shown < 1
              ? t("{percent} downloaded", {
                  percent: formatPercent(Math.floor(shown * 100)),
                })
              : t("Getting ready…")}
          </p>
        </>
      )}
      {!running && (
        <button
          className="primary"
          disabled={offline}
          onClick={() => void download()}
        >
          {started || kept > 0 ? t("Continue the download") : t("Download")}
        </button>
      )}
      {running && onDevice !== undefined && (
        <div className="grade-buttons">
          <button onClick={() => controller.current?.abort()}>
            {t("Pause")}
          </button>
        </div>
      )}
      {offline && (
        <p className="setting-hint">
          {t(
            "Offline mode is on. Turn it off in Settings to download the model.",
          )}
        </p>
      )}
      {error !== null && <p className="error-text">{error}</p>}
    </section>
  );
}

/** The way to an answer that works everywhere, phones included. */
export function OnlineCard({
  to,
  onUse,
}: {
  /** Who is connected already, if anybody. */
  to: string | undefined;
  onUse: () => void;
}) {
  const offline = isOffline();
  return (
    <section className="card chat-card">
      <h2>{t("Online")}</h2>
      <p>
        {to === undefined
          ? t(
              "Questions leave this device and go to a company you choose. You need internet and an account there.",
            )
          : t(
              "Questions leave this device and go to {service}. You need internet and an account there.",
              { service: to },
            )}
      </p>
      <div className="grade-buttons">
        <button disabled={offline} onClick={onUse}>
          {to === undefined
            ? t("Use online AI")
            : t("Ask {service}", { service: to })}
        </button>
      </div>
      {offline && (
        <p className="setting-hint">
          {t("Offline mode is on. Turn it off in Settings to use online AI.")}
        </p>
      )}
    </section>
  );
}

/** Nothing from a private Book leaves the device before this is on (plan 0030
 * decision 10): it may hold material that was never meant to be passed on. */
export function PrivateBookSwitch({
  to,
  allowed,
  onChange,
}: {
  to: string;
  allowed: boolean;
  onChange: (allowed: boolean) => void;
}) {
  return (
    <section className="card chat-card">
      <label className="ai-model">
        <input
          type="checkbox"
          checked={allowed}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>
          <strong>
            {t("Send parts of this private Book to {service}", { service: to })}
          </strong>
          <span className="status">
            {t(
              "Turn this on only if you’re allowed to pass its content on. A copy you may use yourself, like a scanned textbook, usually isn’t yours to pass on.",
            )}
          </span>
        </span>
      </label>
    </section>
  );
}

/** The way to ask on a device that has no model: the user takes the question
 * and the material to an app of their own. */
export function CopyCard({
  isPrivate,
  notCopied,
  onSources,
  textFor,
}: {
  isPrivate: boolean;
  /** Titles of the user's files that have to stay here. */
  notCopied: readonly string[];
  onSources: () => void;
  textFor: (question: string) => string;
}) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<string | null>(null);
  return (
    <section className="card chat-card">
      <h2>{t("Copy it to another AI app")}</h2>
      <p>
        {t(
          "We add the cards and notes to your question. The other app gets all of it, and its own rules apply.",
        )}
      </p>
      {isPrivate && (
        <p>
          <strong>{t("This is a private Book.")}</strong>{" "}
          {t("Only pass its content on if you’re allowed to.")}
        </p>
      )}
      {notCopied.length > 0 && (
        <p>
          {t("Not copied, because of the licence: {titles}", {
            titles: notCopied.join(", "),
          })}
        </p>
      )}
      <textarea
        aria-label={t("Your question")}
        placeholder={t("Your question")}
        rows={2}
        value={question}
        onChange={(event) => {
          setQuestion(event.target.value);
          setResult(null);
        }}
      />
      <div className="grade-buttons">
        <button
          disabled={question.trim() === ""}
          onClick={() =>
            void navigator.clipboard
              .writeText(textFor(question.trim()))
              .then(() => setResult(t("Copied. Paste it into the other app.")))
              .catch(() => setResult(t("Your browser didn’t allow copying.")))
          }
        >
          {t("Copy question and material")}
        </button>
        <button className="plain" onClick={onSources}>
          {t("Source files")}
        </button>
      </div>
      <p className="status" role="status">
        {result}
      </p>
    </section>
  );
}

/** Shown until the model has passed the check on this device. */
export function ExperimentalBadge({ id }: { id: string }) {
  return readCheck(id)?.passed === true ? null : (
    <span className="chat-badge">{t("Experimental")}</span>
  );
}
