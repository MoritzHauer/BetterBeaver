import { Fragment, useEffect, useRef, useState } from "react";
import type {
  AiModel,
  CheckResult,
  ModelOnDevice,
  ModelStatus,
} from "@betterbeaver/engine";
import {
  CHECK_PASS,
  CHECK_QUESTION_COUNT,
  runModelCheck,
} from "@betterbeaver/engine";
import { clearChats } from "../ai/chat-store";
import { readCheck, saveCheck } from "../ai/check";
import { useModels } from "../ai/choice";
import { hasConsent, readConnection, turnOff } from "../ai/connection";
import { gigabytes } from "../ai/litert";
import { online } from "../ai/online";
import { formatNumber, t } from "../i18n";
import { ExperimentalBadge } from "../screens/ChatCards";

function statusText(status: ModelStatus): string {
  switch (status.state) {
    case "ready":
      return [t("Ready. Works offline."), status.warning]
        .filter((part) => part !== undefined)
        .join(" ");
    case "download":
      return t("Not downloaded yet. Open “Ask” in a Book to get it.");
    case "downloading":
      return t("Still downloading.");
    case "unavailable":
      return status.reason;
  }
}

const checkText = (result: CheckResult): string =>
  `${result.passed ? t("Passed") : t("Not passed")}: ${t(
    "{right} of {questions} right, {words} words a second, {clean} of {starts} clean starts.",
    {
      right: result.right,
      questions: CHECK_QUESTION_COUNT,
      words: formatNumber(result.wordsPerSecond),
      clean: result.cleanStarts,
      starts: CHECK_PASS.cleanStarts,
    },
  )}`;

/** Settings' "AI model" card (specs 0030-1 §5 and 0030-2). */
export function AiSettingsCard({ onOnlineAi }: { onOnlineAi: () => void }) {
  const { entries, current, choose, refresh } = useModels();
  const [deleted, setDeleted] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const isOnline = (id: string): boolean => id === online.id;
  const radio = (id: string, name: string, badge: boolean, text: string) => (
    <label key={id} className="ai-model">
      <input
        type="radio"
        name="ai-model"
        checked={id === current?.model.id}
        onChange={() => choose(id)}
      />
      <span>
        <strong>{name}</strong> {badge && <ExperimentalBadge id={id} />}
        <span className="status">{text}</span>
      </span>
    </label>
  );
  const connection = hasConsent() ? readConnection() : null;
  const connected = entries?.find(({ model }) => isOnline(model.id));
  return (
    <section className="card">
      <h2>{t("AI model")}</h2>
      <p className="status">{t("Answers your questions about a Book.")}</p>
      <h3>{t("On this device")}</h3>
      <p className="status">{t("Nothing you ask leaves this device.")}</p>
      {entries
        ?.filter(({ model }) => !isOnline(model.id))
        .map(({ model, status }) => (
          <Fragment key={model.id}>
            {radio(
              model.id,
              model.name,
              true,
              `${model.about} ${statusText(status)}`,
            )}
            {model.onDevice !== undefined && (
              <RemoveModel onDevice={model.onDevice} onRemoved={refresh} />
            )}
          </Fragment>
        ))}
      <h3>{t("Online")}</h3>
      {connection === null || connected === undefined ? (
        <>
          <p className="status">
            {t(
              "Online AI is off. If you turn it on, questions leave this device and you need internet.",
            )}
          </p>
          <div className="grade-buttons">
            <button onClick={onOnlineAi}>{t("Turn on")}</button>
          </div>
        </>
      ) : (
        <>
          {radio(
            connected.model.id,
            connected.model.name,
            false,
            connected.status.state === "unavailable"
              ? connected.status.reason
              : connected.model.place === "device"
                ? `${connected.model.about} ${t("It runs on this device.")}`
                : `${connected.model.about} ${t("Questions leave this device.")}`,
          )}
          <div className="grade-buttons">
            <button onClick={onOnlineAi}>{t("Change service or model")}</button>
            <button
              onClick={() => {
                setFailed(false);
                turnOff().then(
                  () => choose(null),
                  () => setFailed(true),
                );
              }}
            >
              {t("Turn off and forget key")}
            </button>
          </div>
          {failed && (
            <p className="error-text" role="alert">
              {t("The key couldn’t be deleted. Try again.")}
            </p>
          )}
        </>
      )}
      {current?.status.state === "ready" && (
        <>
          <h3>{t("The picked model")}</h3>
          <ModelCheck
            key={`${current.model.id} ${current.model.name}`}
            model={current.model}
          />
        </>
      )}
      <h3>{t("Chats")}</h3>
      <div className="grade-buttons">
        <button
          onClick={() => {
            if (
              window.confirm(
                t("Delete every AI chat on this device? Your progress stays."),
              )
            ) {
              clearChats().then(
                () => setDeleted(t("All chats are deleted.")),
                () => setDeleted(t("The chats couldn’t be deleted.")),
              );
            }
          }}
        >
          {t("Delete all chats")}
        </button>
      </div>
      <p className="status" role="status">
        {deleted}
      </p>
    </section>
  );
}

/** There as soon as a part of the file is, so that a download somebody gave
 * up on can go as well. */
function RemoveModel({
  onDevice,
  onRemoved,
}: {
  onDevice: ModelOnDevice;
  onRemoved: () => void;
}) {
  const [stored, setStored] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void onDevice.stored().then((bytes) => {
      if (live) {
        setStored(bytes);
      }
    });
    return () => {
      live = false;
    };
  }, [onDevice]);
  if (stored === 0) {
    return null;
  }
  const size = gigabytes(stored);
  return (
    <>
      <div className="grade-buttons">
        <button
          onClick={() => {
            if (
              stored < onDevice.bytes ||
              window.confirm(
                t(
                  "Remove the AI model from this device? You can download it again.",
                ),
              )
            ) {
              setFailed(false);
              onDevice.remove().then(
                () => {
                  setStored(0);
                  onRemoved();
                },
                () => setFailed(true),
              );
            }
          }}
        >
          {stored < onDevice.bytes
            ? t("Delete the unfinished download ({size} GB)", { size })
            : t("Remove model ({size} GB)", { size })}
        </button>
      </div>
      {failed && (
        <p className="error-text" role="alert">
          {t("The model couldn’t be removed. Try again.")}
        </p>
      )}
    </>
  );
}

function ModelCheck({ model }: { model: AiModel }) {
  const [result, setResult] = useState(() => readCheck(model.id));
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function check(): Promise<void> {
    const mine = new AbortController();
    controller.current = mine;
    setDone(0);
    setError(null);
    try {
      const found = await runModelCheck(model, {
        signal: mine.signal,
        onProgress: setDone,
      });
      saveCheck(model.id, found);
      setResult(found);
    } catch (reason) {
      // Stopped, by the button or by leaving, or the service said no: the
      // last result stays.
      if (!mine.signal.aborted && reason instanceof Error) {
        setError(reason.message);
      }
    }
    if (controller.current === mine) {
      setDone(null);
    }
  }

  return (
    <>
      <div className="grade-buttons">
        {done === null ? (
          <button onClick={() => void check()}>{t("Check model")}</button>
        ) : (
          <button onClick={() => controller.current?.abort()}>
            {t("Stop the check")}
          </button>
        )}
      </div>
      <p className="status" role="status">
        {done !== null
          ? t("Question {n} of {total}", {
              n: Math.min(done + 1, CHECK_QUESTION_COUNT),
              total: CHECK_QUESTION_COUNT,
            })
          : result !== null
            ? checkText(result)
            : [
                t("Asks {n} fixed questions, so you can compare models.", {
                  n: CHECK_QUESTION_COUNT,
                }),
                ...(model.place === "online"
                  ? [
                      t("That’s {n} requests on your account.", {
                        n: CHECK_QUESTION_COUNT,
                      }),
                    ]
                  : []),
              ].join(" ")}
      </p>
      {error !== null && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
