import { Icon } from "../components/icons";
import { t, tx } from "../i18n";
const MAIL = <a href="mailto:info@betterbeaver.de">info@betterbeaver.de</a>;

/**
 * Datenschutzerklärung — the Art. 13 GDPR information duty, not a summary.
 * Every claim here is checked against the code: `content/source.ts` (catalog
 * fetch on launch), `backend/storage.ts` (assets), `backend/feedback.ts` +
 * `identity.ts` (device id, display name), `backend/supabase.ts`
 * (magic-link author accounts), `ai/` (the chat and its models), `offline.ts`
 * (what offline mode does and does not cover), `content/source-files.ts` (the
 * user's own files). Change any of those and this
 * page has to change with them.
 *
 * Controller identity lives in the Impressum and is not duplicated here.
 */
export function PrivacyScreen({ onBack }: { onBack: () => void }) {
  return (
    <main>
      <header className="screen-header">
        <button className="plain" onClick={onBack}>
          <Icon name="back" label={t("Back")} />
        </button>
        <h1>Datenschutz</h1>
      </header>
      <section className="card">
        <h2>{t("Who is responsible")}</h2>
        <p>
          {tx(
            "The controller for this app is the person named in the Impressum. Contact: {mail}.",
            { mail: MAIL },
          )}
        </p>

        <h2>{t("What stays on your device")}</h2>
        <p>
          {t(
            "Everything you study — progress, streaks, word lists, your own Books and drafts, settings — is stored only on this device, in your browser's local storage. It is never sent to us, and we could not read it if we wanted to. Use “Export my progress” in Settings for backups: clearing your browser's data for this site deletes it with no copy anywhere else.",
          )}
        </p>

        <h2>{t("AI on this device")}</h2>
        <p>
          {t(
            "“Ask” answers questions about a Book with an AI model that runs on your device. Your questions, the answers and the Book’s content are not sent anywhere. Chats are saved in your browser until you delete them in the chat or in Settings, and they are not part of an export.",
          )}
        </p>
        <p>
          {t(
            "Nothing is downloaded before you tap Download. The model built into Chrome then comes from Google. A model that this app keeps itself comes from Hugging Face, a company in the USA. Hugging Face sees your IP address and that you use this app, and Google sees your IP address. We get no data from this. You can remove the model in Settings. If you copy a question to another AI app instead, what you paste there goes to that app’s provider under its own rules.",
          )}
        </p>

        <h2>{t("Source files")}</h2>
        <p>
          {t(
            "Texts you add to a Book are saved in your browser until you delete them or remove the Book. We never get them, and they are never published with the Book. An export has only those you chose to pass on.",
          )}
        </p>

        <h2>{t("Online AI")}</h2>
        <p>
          {t(
            "Online AI is off until you turn it on in Settings or in a chat. You then choose a service and use your own account there. Your browser talks to that service directly, not through us, and we never see your questions, the answers or your key.",
          )}
        </p>
        <p>
          {t(
            "With every question the service gets the question, earlier messages of the same chat, the parts of the Book picked to answer it, and the model’s name. Like any website it also gets your IP address, the address of this app and the usual technical data about your browser. “What was sent” under each question shows the text. The app never adds your name, email address, learning progress, exams or other Books, and it sends parts of a private Book only if you allow it for that Book. Parts of a source file you added are sent only if the licence you picked for it allows that.",
          )}
        </p>
        <p>
          {tx(
            "The services are {openrouter} (OpenRouter, Inc., USA), which passes the text on to the provider of the model you picked, and any other service whose address you enter. Content creators can also choose {anthropic} (Anthropic, PBC, USA). Your data may be processed outside the EU, for example in the USA. How long it is kept and what it is used for is up to the service you choose.",
            {
              openrouter: (
                <a
                  href="https://openrouter.ai/privacy"
                  target="_blank"
                  rel="noreferrer"
                >
                  OpenRouter
                </a>
              ),
              anthropic: (
                <a
                  href="https://www.anthropic.com/legal/privacy"
                  target="_blank"
                  rel="noreferrer"
                >
                  Anthropic
                </a>
              ),
            },
          )}
        </p>
        <p>
          {t(
            "Legal basis: your consent, Art. 6(1)(a) GDPR. You can withdraw it at any time with “Turn off and forget key” in Settings, or pause it with Offline mode. That doesn’t undo what was already sent. Your key stays in your browser: until you close the app, or until you delete it if you chose to remember it. It is never part of an export.",
          )}
        </p>

        <h2>{t("Hosting")}</h2>
        <p>
          {tx(
            "The app is served by GitHub Pages (GitHub, Inc., USA). Opening any page sends your IP address and the usual request data (time, page, browser) to GitHub, which logs it to deliver and secure the site. We have no access to those logs. Legal basis: Art. 6(1)(f) GDPR — our legitimate interest in making the app available. This involves a transfer to the USA; see {link}.",
            {
              link: (
                <a
                  href="https://docs.github.com/site-policy/privacy-policies/github-privacy-statement"
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("GitHub's privacy statement")}
                </a>
              ),
            },
          )}
        </p>

        <h2>{t("Content updates")}</h2>
        <p>
          {t(
            'When the app starts, and again when you tap "Update now", it asks our backend whether newer content exists and downloads the content and media you accept. Your IP address reaches that server for these requests. The backend is Supabase (Supabase, Inc., EU region), acting for us as a processor under Art. 28 GDPR. Legal basis: Art. 6(1)(f) GDPR — delivering the content you asked for. Offline mode in Settings stops every content and database request in the app; your browser may still refresh the app itself from GitHub.',
          )}
        </p>

        <h2>{t("Feedback and reports")}</h2>
        <p>
          {t(
            'These are optional and only happen when you use them. Voting on content or reporting content sends to the backend: a random id generated on this device, your display name (auto-generated as "AnonymBeaver…", changeable in Settings), and what you wrote. There is no account behind any of it.',
          )}
        </p>
        <p>
          {t(
            "Votes and reports are visible only to the maintainers of that Book. Legal basis: Art. 6(1)(f) GDPR — our legitimate interest in improving the content, acted on only when you submit something.",
          )}
        </p>
        <p>
          {t(
            "Because the device id has no account behind it, we cannot tell which entries are yours. Clearing your browser's data for this site gives this device a new id, but anything already sent stays. To get a report removed, email us with the text and roughly when you sent it.",
          )}
        </p>

        <h2>{t("Author accounts")}</h2>
        <p>
          {tx(
            "If you sign in to edit content, we store your email address (with Supabase Auth, EU region) and link it to the content versions and proposals you author. It is used to send you sign-in links and to attribute content. Legal basis: Art. 6(1)(b) GDPR — providing the authoring service you signed up for. We keep it until you ask us to stop: email {mail} and we delete the account and anonymize your authorship records.",
            { mail: MAIL },
          )}
        </p>

        <h2>{t("No tracking, and no cookie banner")}</h2>
        <p>
          {t(
            "No analytics, no telemetry, no advertising, no third-party trackers, in any mode. The app stores data on your device only to work offline and to keep you signed in if you are an author — strictly necessary for a service you explicitly requested (§ 25 Abs. 2 TDDDG), which is why there is nothing here to consent to.",
          )}
        </p>

        <h2>{t("Your rights")}</h2>
        <p>
          {tx(
            "You have the right to access (Art. 15), rectification (Art. 16), erasure (Art. 17), restriction (Art. 18), data portability (Art. 20) and to object to processing based on legitimate interests (Art. 21). Email {mail}. You may also complain to a data protection supervisory authority — normally the one for the German Bundesland you live in (Art. 77).",
            { mail: MAIL },
          )}
        </p>
      </section>
    </main>
  );
}
