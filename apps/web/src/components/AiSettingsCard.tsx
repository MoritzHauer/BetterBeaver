import { useEffect, useRef, useState } from "react";
import type { AiModel, CheckResult, ModelStatus } from "@betterbeaver/engine";
import {
  CHECK_PASS,
  CHECK_QUESTION_COUNT,
  runModelCheck,
} from "@betterbeaver/engine";
import { clearChats } from "../ai/chat-store";
import { readCheck, saveCheck, useModels } from "../ai/choice";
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

/** Settings' "AI model" card (spec 0029-1 §5). */
export function AiSettingsCard() {
  const { entries, current, choose } = useModels();
  const [deleted, setDeleted] = useState<string | null>(null);
  return (
    <section className="card">
      <h2>AI model</h2>
      <p className="status">
        Answers your questions about a Book. Nothing you ask leaves this device.
      </p>
      {entries?.map(({ model, status }) => (
        <label key={model.id} className="ai-model">
          <input
            type="radio"
            name="ai-model"
            checked={model.id === current?.model.id}
            onChange={() => choose(model.id)}
          />
          <span>
            <strong>{model.name}</strong> <ExperimentalBadge id={model.id} />
            <span className="status">
              {model.about} {statusText(status)}
            </span>
          </span>
        </label>
      ))}
      {current?.status.state === "ready" && (
        <ModelCheck key={current.model.id} model={current.model} />
      )}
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
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function check(): Promise<void> {
    const mine = new AbortController();
    controller.current = mine;
    setDone(0);
    try {
      const found = await runModelCheck(model, {
        signal: mine.signal,
        onProgress: setDone,
      });
      saveCheck(model.id, found);
      setResult(found);
    } catch {
      // Stopped, by the button or by leaving: the last result stays.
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
            : `Asks ${CHECK_QUESTION_COUNT} fixed questions, so you can compare models.`}
      </p>
    </>
  );
}
