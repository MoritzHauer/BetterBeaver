import { useEffect, useRef, useState } from "react";
import type { AiModel, CheckResult, ModelStatus } from "@betterbeaver/engine";
import {
  CHECK_PASS,
  CHECK_QUESTION_COUNT,
  runModelCheck,
} from "@betterbeaver/engine";
import { clearChats } from "../ai/chat-store";
import { readCheck, saveCheck, useModels } from "../ai/choice";
import { hasConsent, readConnection, turnOff } from "../ai/connection";
import { online } from "../ai/online";
import { ExperimentalBadge } from "../screens/ChatScreen";

function statusText(status: ModelStatus): string {
  switch (status.state) {
    case "ready":
      return "Ready. Works offline.";
    case "download":
      return "Not downloaded yet. Open “Ask” in a Book to get it.";
    case "downloading":
      return "Still downloading.";
    case "unavailable":
      return status.reason;
  }
}

const checkText = (result: CheckResult): string =>
  `${result.passed ? "Passed" : "Not passed"}: ${result.right} of ${CHECK_QUESTION_COUNT} right, ${Math.round(result.wordsPerSecond)} words a second, ${result.cleanStarts} of ${CHECK_PASS.cleanStarts} clean starts.`;

/** Settings' "AI model" card (specs 0030-1 §5 and 0030-2). */
export function AiSettingsCard({ onOnlineAi }: { onOnlineAi: () => void }) {
  const { entries, current, choose } = useModels();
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
      <h2>AI model</h2>
      <p className="status">Answers your questions about a Book.</p>
      <h3>On this device</h3>
      <p className="status">Nothing you ask leaves this device.</p>
      {entries
        ?.filter(({ model }) => !isOnline(model.id))
        .map(({ model, status }) =>
          radio(
            model.id,
            model.name,
            true,
            `${model.about} ${statusText(status)}`,
          ),
        )}
      <h3>Online</h3>
      {connection === null || connected === undefined ? (
        <>
          <p className="status">
            Online AI is off. If you turn it on, questions leave this device and
            you need internet.
          </p>
          <div className="grade-buttons">
            <button onClick={onOnlineAi}>Turn on</button>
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
                ? `${connected.model.about} It runs on this device.`
                : `${connected.model.about} Questions leave this device.`,
          )}
          <div className="grade-buttons">
            <button onClick={onOnlineAi}>Change service or model</button>
            <button
              onClick={() => {
                setFailed(false);
                turnOff().then(
                  () => choose(null),
                  () => setFailed(true),
                );
              }}
            >
              Turn off and forget key
            </button>
          </div>
          {failed && (
            <p className="error-text" role="alert">
              The key couldn&rsquo;t be deleted. Try again.
            </p>
          )}
        </>
      )}
      {current?.status.state === "ready" && (
        <>
          <h3>The picked model</h3>
          <ModelCheck
            key={`${current.model.id} ${current.model.name}`}
            model={current.model}
          />
        </>
      )}
      <h3>Chats</h3>
      <div className="grade-buttons">
        <button
          onClick={() => {
            if (
              window.confirm(
                "Delete every AI chat on this device? Your progress stays.",
              )
            ) {
              clearChats().then(
                () => setDeleted("All chats are deleted."),
                () => setDeleted("The chats couldn’t be deleted."),
              );
            }
          }}
        >
          Delete all chats
        </button>
      </div>
      <p className="status" role="status">
        {deleted}
      </p>
    </section>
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
          <button onClick={() => void check()}>Check model</button>
        ) : (
          <button onClick={() => controller.current?.abort()}>
            Stop the check
          </button>
        )}
      </div>
      <p className="status" role="status">
        {done !== null
          ? `Question ${Math.min(done + 1, CHECK_QUESTION_COUNT)} of ${CHECK_QUESTION_COUNT}`
          : result !== null
            ? checkText(result)
            : `Asks ${CHECK_QUESTION_COUNT} fixed questions, so you can compare models.${model.place === "online" ? ` That’s ${CHECK_QUESTION_COUNT} requests on your account.` : ""}`}
      </p>
      {error !== null && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
