import type { FormEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { Audience } from "../ai/audience";
import { audience, mayUse } from "../ai/audience";
import { connect } from "../ai/choice";
import {
  giveConsent,
  hasConsent,
  readConnection,
  readKey,
  saveKey,
} from "../ai/connection";
import type { OnlineModel } from "../ai/online";
import { listOnlineModels, sendOnline } from "../ai/online";
import type { ServiceId } from "../ai/services";
import { SERVICES, isLocal, readAddress } from "../ai/services";
import { t } from "../i18n";

/** More than anybody reads; the search field finds the rest. */
const MOST_SHOWN = 40;

/**
 * Turning on online AI and connecting a service (plan 0030 decisions 8–10).
 * Nothing is sent from here before the first step is agreed to.
 */
export function OnlineAiScreen({
  onDone,
  onSignIn,
  onPrivacy,
  onBack,
}: {
  onDone: () => void;
  onSignIn: () => void;
  onPrivacy: () => void;
  onBack: () => void;
}) {
  const [agreed, setAgreed] = useState(hasConsent);
  return (
    <main className="online-ai">
      <header className="screen-header">
        <button className="plain exit" aria-label={t("Back")} onClick={onBack}>
          <img
            className="icon-glyph"
            src={`${import.meta.env.BASE_URL}art/icons/arrow_W.png`}
            alt=""
          />
        </button>
      </header>
      {agreed ? (
        <Connect onDone={onDone} onSignIn={onSignIn} />
      ) : (
        <Consent
          onPrivacy={onPrivacy}
          onCancel={onBack}
          onAgree={() => {
            giveConsent();
            setAgreed(true);
          }}
        />
      )}
    </main>
  );
}

/** Change one of these lists, and `CONSENT_VERSION` has to go up. */
const LEAVES = [
  t("Your question and this chat"),
  t("The cards and notes picked to answer it"),
  t("Parts of your source files, if their licence allows it"),
  t("Your IP address, as with any website"),
];
const NEVER_SENT = [
  t("Your name, email or learning progress"),
  t("Exams, or Books you didn’t ask about"),
  t("Private Books, unless you allow it for that Book"),
  t("Source files you may only use yourself"),
];

function Consent({
  onPrivacy,
  onCancel,
  onAgree,
}: {
  onPrivacy: () => void;
  onCancel: () => void;
  onAgree: () => void;
}) {
  const [understood, setUnderstood] = useState(false);
  return (
    <>
      <h1>{t("Turn on online AI?")}</h1>
      <p>
        {t(
          "Answers then come from the servers of a company you choose, not from this device.",
        )}
      </p>
      <h2>{t("Leaves this device")}</h2>
      <ul className="consent-list leaves">
        {LEAVES.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      <h2>{t("The app never sends")}</h2>
      <ul className="consent-list stays">
        {NEVER_SENT.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      <h2>{t("You need internet")}</h2>
      <p className="status">
        {t("Without it, only a model on this device can answer.")}
      </p>
      <h2>{t("The company’s terms apply")}</h2>
      <p className="status">
        {t(
          "They decide how long it keeps your text and what it costs you. You can turn online AI off in Settings at any time.",
        )}{" "}
        <button className="plain link-button" onClick={onPrivacy}>
          Datenschutz
        </button>
      </p>
      <label className="ai-model consent-check">
        <input
          type="checkbox"
          checked={understood}
          onChange={(event) => setUnderstood(event.target.checked)}
        />
        <strong>{t("I understand that my questions leave this device")}</strong>
      </label>
      <div className="grade-buttons">
        <button className="plain" onClick={onCancel}>
          {t("Cancel")}
        </button>
        <button className="primary" disabled={!understood} onClick={onAgree}>
          {t("Choose service")}
        </button>
      </div>
    </>
  );
}

function Connect({
  onDone,
  onSignIn,
}: {
  onDone: () => void;
  onSignIn: () => void;
}) {
  const [before] = useState(readConnection);
  const [who, setWho] = useState<Audience | null>(null);
  const [id, setId] = useState<ServiceId>(before?.service ?? "openrouter");
  const [address, setAddress] = useState(
    before?.service === "custom" ? before.base : "",
  );
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState<{ remembered: boolean } | null>(null);
  // `null` until the user decides. Looking up the saved key can take a while,
  // and what it finds must not undo a tick made meanwhile.
  const [wanted, setWanted] = useState<boolean | null>(null);
  const remember = wanted ?? saved?.remembered ?? false;
  const [confirmed, setConfirmed] = useState(false);
  const [models, setModels] = useState<OnlineModel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const service = SERVICES[id];
  const base = id === "custom" ? readAddress(address) : service.base;
  const typedKey = key.trim() === "" ? undefined : key.trim();

  useEffect(() => {
    let live = true;
    void audience().then((found) => live && setWho(found));
    return () => {
      live = false;
      controller.current?.abort();
    };
  }, []);
  // Changing only the model shouldn't need the key again.
  useEffect(() => {
    let live = true;
    void (base === null ? Promise.resolve(null) : readKey(base)).then(
      (found) => {
        if (live) {
          setSaved(found);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [base]);

  /** One request at a time, with its failure on the screen. */
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    const mine = new AbortController();
    controller.current = mine;
    setBusy(true);
    setError(null);
    try {
      await work(mine.signal);
    } catch (reason) {
      if (!mine.signal.aborted) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    }
    if (!mine.signal.aborted) {
      setBusy(false);
    }
  }

  function findModels(event: FormEvent): void {
    event.preventDefault();
    if (base === null) {
      setError(
        t(
          "Enter the whole address. It has to start with https://, or with http:// if the model runs on this computer.",
        ),
      );
      return;
    }
    void run(async (signal) => {
      setModels(
        await listOnlineModels({ service: id, base }, signal, typedKey),
      );
    });
  }

  function use(model: OnlineModel): void {
    if (base === null) {
      return;
    }
    const connection = {
      service: id,
      base,
      model: model.id,
      modelName: model.name,
      contextTokens: model.contextTokens,
      lowEffort: model.lowEffort,
      forms: model.forms,
    };
    void run(async (signal) => {
      // A key can be right and the model still out of reach, and that should
      // show here and not at the first question.
      const reply = await sendOnline(
        connection,
        {
          system: "You are being tested. Reply with the word OK.",
          messages: [{ role: "user", text: "Reply with the word OK." }],
          bookId: null,
          files: [],
        },
        () => {},
        signal,
        { typedKey },
      );
      if (reply.trim() === "") {
        throw new Error(t("This model gave no answer. Pick another one."));
      }
      const held = typedKey ?? (await readKey(base))?.key;
      await saveKey(base, held, remember);
      connect(connection);
      onDone();
    });
  }

  if (models !== null) {
    return (
      <PickModel
        service={id}
        models={models}
        busy={busy}
        error={error}
        onUse={use}
        onOther={() => {
          controller.current?.abort();
          setBusy(false);
          setError(null);
          setModels(null);
        }}
      />
    );
  }

  const offered = Object.values(SERVICES).filter((entry) =>
    mayUse(who ?? "learner", entry.for),
  );
  return (
    <form onSubmit={findModels}>
      <h1>{t("Choose a service")}</h1>
      {offered.map((entry) => (
        <label key={entry.id} className="ai-model">
          <input
            type="radio"
            name="ai-service"
            checked={entry.id === id}
            onChange={() => {
              setId(entry.id);
              setKey("");
              setSaved(null);
              setWanted(null);
              setConfirmed(false);
              setError(null);
            }}
          />
          <span>
            <strong>{entry.name}</strong>
            {entry.about !== undefined && (
              <span className="status">{entry.about}</span>
            )}
          </span>
        </label>
      ))}
      {who === "learner" && (
        <p className="status">
          {t(
            "{service} is only for content creators, because its terms rule out private use.",
            { service: SERVICES.anthropic.name },
          )}{" "}
          <button
            type="button"
            className="plain link-button"
            onClick={onSignIn}
          >
            {t("Sign in as a creator")}
          </button>
        </p>
      )}

      {id === "custom" && (
        <Field
          label={t("Address")}
          hint={t(
            "A program like Ollama on your own computer has one too. Then your questions go no further than that program.",
          )}
        >
          <input
            type="url"
            inputMode="url"
            autoComplete="off"
            placeholder="http://localhost:11434/v1"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
          />
        </Field>
      )}
      <Field
        label={
          id === "custom"
            ? t("Your key")
            : t("Your {service} key", { service: service.company })
        }
        hint={
          <>
            {service.keyHint}{" "}
            {service.keyPage !== undefined && (
              <>
                {t(
                  "Make a key only for this app and give it a spending limit.",
                )}{" "}
                <a href={service.keyPage} target="_blank" rel="noreferrer">
                  {t("Get a key")}
                </a>
              </>
            )}
          </>
        }
      >
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={
            saved !== null
              ? t("Saved. Paste a new one to replace it")
              : t("Paste your key")
          }
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
      </Field>
      <label className="ai-model">
        <input
          type="checkbox"
          checked={remember}
          onChange={(event) => setWanted(event.target.checked)}
        />
        <span>
          {t("Remember it on this device")}{" "}
          <span className="status">
            {t(
              "Otherwise it’s gone when you close the app. It’s never part of an export.",
            )}
          </span>
        </span>
      </label>
      {service.confirm !== undefined && (
        <label className="ai-model">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <span>
            {service.confirm}{" "}
            <a href={service.terms} target="_blank" rel="noreferrer">
              {t("Its terms")}
            </a>
          </span>
        </label>
      )}
      {!(id === "custom" && base !== null && isLocal(base)) && (
        <p className="card">
          <strong>{t("Your account, your bill.")}</strong>{" "}
          {t(
            "The app talks to the service directly. BetterBeaver never sees your key or your questions.",
          )}
        </p>
      )}
      {error !== null && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="grade-buttons">
        <button
          className="primary"
          disabled={
            busy ||
            (id === "custom"
              ? address.trim() === ""
              : typedKey === undefined && saved === null) ||
            (service.confirm !== undefined && !confirmed)
          }
        >
          {busy ? t("Testing…") : t("Test and pick a model")}
        </button>
      </div>
      <p className="setting-hint">
        {t("The list of models comes from the service.")}
      </p>
    </form>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="online-field">
      <label>
        <strong>{label}</strong>
        {children}
      </label>
      <p className="status">{hint}</p>
    </div>
  );
}

function PickModel({
  service,
  models,
  busy,
  error,
  onUse,
  onOther,
}: {
  service: ServiceId;
  models: OnlineModel[];
  busy: boolean;
  error: string | null;
  onUse: (model: OnlineModel) => void;
  onOther: () => void;
}) {
  const hasFree = models.some(({ free }) => free);
  const [freeOnly, setFreeOnly] = useState(hasFree);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<OnlineModel | null>(null);
  const wanted = search.trim().toLowerCase();
  const found = models.filter(
    ({ id, name, free }) =>
      (!freeOnly || free) && `${name} ${id}`.toLowerCase().includes(wanted),
  );
  const shown = found.slice(0, MOST_SHOWN);
  const choice = picked !== null && shown.includes(picked) ? picked : null;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (choice !== null) {
          onUse(choice);
        }
      }}
    >
      <h1>{t("Pick a model")}</h1>
      {hasFree && (
        <label className="ai-model">
          <input
            type="checkbox"
            checked={freeOnly}
            onChange={(event) => setFreeOnly(event.target.checked)}
          />
          <span>
            {t("Free models only")}{" "}
            <span className="status">
              {t(
                "OpenRouter allows 50 free requests a day, or 1,000 once you have bought 10 credits. Each question is one request.",
              )}
            </span>
          </span>
        </label>
      )}
      {models.length > 8 && (
        <div className="online-field">
          <label>
            <strong>{t("Search")}</strong>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
      )}
      {shown.map((model) => (
        <label key={model.id} className="ai-model">
          <input
            type="radio"
            name="online-model"
            checked={model === choice}
            onChange={() => setPicked(model)}
          />
          <span>
            <strong>{model.name}</strong>
            {model.price !== undefined && (
              <span className="status">{model.price}</span>
            )}
          </span>
        </label>
      ))}
      <p className="status" role="status">
        {found.length === 0
          ? t("No model matches.")
          : found.length > shown.length
            ? t("{n} more. Search to find them.", {
                n: found.length - shown.length,
              })
            : null}
      </p>
      {error !== null && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="grade-buttons online-pick">
        <button type="button" className="plain" onClick={onOther}>
          {t("Other service")}
        </button>
        <button className="primary" disabled={busy || choice === null}>
          {busy ? t("Testing…") : t("Test and use")}
        </button>
      </div>
      <p className="setting-hint">
        {t("The test sends one short sentence and nothing from a Book.")}
        {service === "openrouter" &&
          ` ${t("OpenRouter is told to use only providers that don’t keep your text to train on, so some models may not answer.")}`}
      </p>
    </form>
  );
}
