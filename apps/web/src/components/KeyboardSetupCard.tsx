import { useState } from "react";
import { t } from "../i18n";
import { Sheet } from "./Sheet";

/**
 * The keyboard setup card (plan 0025 §10).
 *
 * A domain that declares `extraChars` is saying "this script needs
 * characters your keyboard may not have" — `ң ө ү` for Kyrgyz, whose
 * learners type on a Russian layout, which has the other 33 letters and not
 * those three. Typed answers are graded against the exact script and
 * normalization deliberately never folds ң onto н, so without one of the two
 * fixes below those answers are unanswerable rather than merely awkward.
 *
 * **The platform keyboard is the real fix**, which is why the walkthrough leads
 * with it and the in-app key row is offered underneath as the fallback. A
 * learner who adds the layout needs no row at all, and three extra keys
 * under every typed answer are clutter for them.
 *
 * The fallback is offered here rather than assumed, because the walkthrough
 * can fail invisibly: nothing lets the app detect whether a layout was
 * actually added, iOS may not offer one natively, and managed or Play-less
 * devices can block the path entirely.
 *
 * Data-driven, not Kyrgyz-specific: the characters come from the domain, and
 * the steps from the user agent. Turkish, German or a maths domain get the
 * same card with their own characters.
 */

/** Which walkthrough a viewer needs. */
export type KeyboardPlatform = "android" | "ios" | "desktop";

/** The platform whose keyboard settings the steps should describe. Exported
 * for its own test — `navigator.userAgent` is the only input, so this stays
 * a pure function of a string. */
export function keyboardPlatform(userAgent: string): KeyboardPlatform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return "ios";
  }
  if (/Android/i.test(userAgent)) {
    return "android";
  }
  return "desktop";
}

/** Per-platform steps. Deliberately named surfaces rather than screenshots:
 * a menu path a learner can follow survives an OS update, and an image of
 * one Android skin does not describe the next. */
const STEPS: Record<KeyboardPlatform, string[]> = {
  android: [
    t("Open Settings, then System · Languages & input · On-screen keyboard."),
    t(
      "Pick Gboard (it ships on most Android phones), then Languages · Add keyboard.",
    ),
    t("Search for the language you are learning and add it."),
    t("While typing, hold the globe or space bar to switch to it."),
  ],
  ios: [
    t("Open Settings, then General · Keyboard · Keyboards · Add New Keyboard."),
    t("If the language is listed, add it and you are done."),
    t(
      "If it is not, iOS does not ship it — installing Gboard or Keyman from the App Store adds it, which asks for “Allow Full Access”.",
    ),
    t("While typing, tap the globe to switch to it."),
  ],
  desktop: [
    t(
      "Windows: Settings · Time & language · Language & region · Add a language.",
    ),
    t("macOS: System Settings · Keyboard · Input Sources · Add."),
    t("Linux: add the layout in your desktop's keyboard settings."),
    t(
      "Then switch layouts while you type — usually the taskbar's language button.",
    ),
  ],
};

/** What the walkthrough needs to know and can change, wherever it is shown. */
interface KeyboardSetup {
  /** The domain's `extraChars` — non-empty, or the caller should not render this. */
  chars: readonly string[];
  platform: KeyboardPlatform;
  /** Whether the in-app key row is currently on. */
  extraKeys: boolean;
  onToggleExtraKeys: (next: boolean) => void;
}

function Walkthrough({
  chars,
  platform,
  extraKeys,
  onToggleExtraKeys,
}: KeyboardSetup) {
  return (
    <>
      <h2>{t("Typing {keys}", { keys: chars.join(" ") })}</h2>
      <p className="status">
        {chars.length === 1
          ? t(
              "This character is part of the script you are learning, and most keyboards do not have it.",
            )
          : t(
              "These characters are part of the script you are learning, and most keyboards do not have them.",
            )}{" "}
        {t(
          "Adding the language's own keyboard layout is the fix that works everywhere on your phone, not just here.",
        )}
      </p>
      <ol>
        {STEPS[platform].map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <label className="field">
        <input
          type="checkbox"
          checked={extraKeys}
          onChange={(event) => onToggleExtraKeys(event.target.checked)}
        />{" "}
        {t("Can’t add a layout? Show {keys} under typed answers instead.", {
          keys: chars.join(" "),
        })}
      </label>
    </>
  );
}

/** The walkthrough as a card: Settings, where it is opened deliberately. */
export function KeyboardSetupCard(setup: KeyboardSetup) {
  return (
    <section className="card keyboard-setup">
      <Walkthrough {...setup} />
    </section>
  );
}

/**
 * The walkthrough under a typed answer: one line, and the steps in a sheet
 * when it is tapped (owner decision 2026-12-23, option C). As a card above
 * the field it pushed the field itself off a phone's screen.
 *
 * Only "Got it" retires the line. Closing the sheet any other way leaves it,
 * since the steps mean leaving the app and coming back. The line also goes
 * once the key row is on: the letters are right there.
 */
export function KeyboardSetupHint({
  onDismiss,
  ...setup
}: KeyboardSetup & { onDismiss: () => void }) {
  const [open, setOpen] = useState(false);
  const keys = setup.chars.join(" ");
  return (
    <>
      {!setup.extraKeys && (
        <button
          type="button"
          className="plain keyboard-hint"
          onClick={() => setOpen(true)}
        >
          {t("No {keys} on your keyboard?", { keys })}{" "}
          <span className="link">{t("Set it up")}</span>
        </button>
      )}
      {open && (
        <Sheet
          label={t("Typing {keys}", { keys })}
          onDismiss={() => setOpen(false)}
        >
          <div className="keyboard-setup">
            <Walkthrough {...setup} />
          </div>
          <button className="primary" onClick={onDismiss}>
            {t("Got it")}
          </button>
        </Sheet>
      )}
    </>
  );
}
