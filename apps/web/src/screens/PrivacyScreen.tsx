/**
 * Datenschutzerklärung — the Art. 13 GDPR information duty, not a summary.
 * Every claim here is checked against the code: `content/source.ts` (catalog
 * fetch on launch), `backend/storage.ts` (assets), `backend/feedback.ts` +
 * `identity.ts` (device id, display name), `backend/supabase.ts`
 * (magic-link author accounts), `ai/` (the chat and its models), `offline.ts`
 * (what offline mode does and does not cover). Change any of those and this
 * page has to change with them.
 *
 * Controller identity lives in the Impressum and is not duplicated here.
 */
export function PrivacyScreen({ onBack }: { onBack: () => void }) {
  return (
    <main>
      <header className="screen-header">
        <button className="plain" onClick={onBack}>
          <img
            className="icon-glyph"
            src={`${import.meta.env.BASE_URL}art/icons/arrow_W.png`}
            alt="Back"
          />
        </button>
        <h1>Datenschutz</h1>
      </header>
      <section className="card">
        <h2>Who is responsible</h2>
        <p>
          The controller for this app is the person named in the Impressum.
          Contact:{" "}
          <a href="mailto:info@betterbeaver.de">info@betterbeaver.de</a>.
        </p>

        <h2>What stays on your device</h2>
        <p>
          Everything you study — progress, streaks, word lists, your own Books
          and drafts, settings — is stored only on this device, in your
          browser's local storage. It is never sent to us, and we could not read
          it if we wanted to. Use Export in Vocabulary for backups: clearing
          your browser's data for this site deletes it with no copy anywhere
          else.
        </p>

        <h2>AI on this device</h2>
        <p>
          Ask answers questions about a Book with an AI model that runs on your
          device. Your questions, the answers and the Book&rsquo;s content are
          not sent anywhere. Chats are saved in your browser until you delete
          them in the chat or in Settings, and they are not part of an export.
        </p>
        <p>
          The model comes from the maker of your browser: Chrome downloads it
          from Google when you tap Download, and Google sees your IP address
          while it does. We get no data from this. If you copy a question to
          another AI app instead, what you paste there goes to that app&rsquo;s
          provider under its own rules.
        </p>

        <h2>Online AI</h2>
        <p>
          Online AI is off until you turn it on in Settings or in a chat. You
          then choose a service and use your own account there. Your browser
          talks to that service directly, not through us, and we never see your
          questions, the answers or your key.
        </p>
        <p>
          With every question the service gets the question, earlier messages of
          the same chat, the parts of the Book picked to answer it, and the
          model&rsquo;s name. Like any website it also gets your IP address, the
          address of this app and the usual technical data about your browser.
          &ldquo;What was sent&rdquo; under each question shows the text. The
          app never adds your name, email address, learning progress, exams or
          other Books, and it sends parts of a private Book only if you allow it
          for that Book.
        </p>
        <p>
          The services are{" "}
          <a
            href="https://openrouter.ai/privacy"
            target="_blank"
            rel="noreferrer"
          >
            OpenRouter
          </a>{" "}
          (OpenRouter, Inc., USA), which passes the text on to the provider of
          the model you picked, and any other service whose address you enter.
          Content creators can also choose{" "}
          <a
            href="https://policies.google.com/privacy"
            target="_blank"
            rel="noreferrer"
          >
            Google
          </a>{" "}
          and{" "}
          <a
            href="https://www.anthropic.com/legal/privacy"
            target="_blank"
            rel="noreferrer"
          >
            Anthropic
          </a>
          . Your data may be processed outside the EU, for example in the USA.
          How long it is kept and what it is used for is up to the service you
          choose.
        </p>
        <p>
          Legal basis: your consent, Art. 6(1)(a) GDPR. You can withdraw it at
          any time with &ldquo;Turn off and forget key&rdquo; in Settings, or
          pause it with Offline mode. That doesn&rsquo;t undo what was already
          sent. Your key stays in your browser: until you close the app, or
          until you delete it if you chose to remember it. It is never part of
          an export.
        </p>

        <h2>Hosting</h2>
        <p>
          The app is served by GitHub Pages (GitHub, Inc., USA). Opening any
          page sends your IP address and the usual request data (time, page,
          browser) to GitHub, which logs it to deliver and secure the site. We
          have no access to those logs. Legal basis: Art. 6(1)(f) GDPR — our
          legitimate interest in making the app available. This involves a
          transfer to the USA; see{" "}
          <a
            href="https://docs.github.com/site-policy/privacy-policies/github-privacy-statement"
            target="_blank"
            rel="noreferrer"
          >
            GitHub's privacy statement
          </a>
          .
        </p>

        <h2>Content updates</h2>
        <p>
          When the app starts, and again when you tap "Update now", it asks our
          backend whether newer content exists and downloads the content and
          media you accept. Your IP address reaches that server for these
          requests. The backend is Supabase (Supabase, Inc., EU region), acting
          for us as a processor under Art. 28 GDPR. Legal basis: Art. 6(1)(f)
          GDPR — delivering the content you asked for. Offline mode in Settings
          stops every content and database request in the app; your browser may
          still refresh the app itself from GitHub.
        </p>

        <h2>Feedback and reports</h2>
        <p>
          These are optional and only happen when you use them. Voting on
          content or reporting content sends to the backend: a random id
          generated on this device, your display name (auto-generated as
          "AnonymBeaver…", changeable in Settings), and what you wrote. There is
          no account behind any of it.
        </p>
        <p>
          Votes and reports are visible only to the maintainers of that Book.
          Legal basis: Art. 6(1)(f) GDPR — our legitimate interest in improving
          the content, acted on only when you submit something.
        </p>
        <p>
          Because the device id has no account behind it, we cannot tell which
          entries are yours. Clearing your browser's data for this site gives
          this device a new id, but anything already sent stays. To get a report
          removed, email us with the text and roughly when you sent it.
        </p>

        <h2>Author accounts</h2>
        <p>
          If you sign in to edit content, we store your email address (with
          Supabase Auth, EU region) and link it to the content versions and
          proposals you author. It is used to send you sign-in links and to
          attribute content. Legal basis: Art. 6(1)(b) GDPR — providing the
          authoring service you signed up for. We keep it until you ask us to
          stop: email{" "}
          <a href="mailto:info@betterbeaver.de">info@betterbeaver.de</a> and we
          delete the account and anonymize your authorship records.
        </p>

        <h2>No tracking, and no cookie banner</h2>
        <p>
          No analytics, no telemetry, no advertising, no third-party trackers,
          in any mode. The app stores data on your device only to work offline
          and to keep you signed in if you are an author — strictly necessary
          for a service you explicitly requested (§ 25 Abs. 2 TDDDG), which is
          why there is nothing here to consent to.
        </p>

        <h2>Your rights</h2>
        <p>
          You have the right to access (Art. 15), rectification (Art. 16),
          erasure (Art. 17), restriction (Art. 18), data portability (Art. 20)
          and to object to processing based on legitimate interests (Art. 21).
          Email <a href="mailto:info@betterbeaver.de">info@betterbeaver.de</a>.
          You may also complain to a data protection supervisory authority —
          normally the one for the German Bundesland you live in (Art. 77).
        </p>
      </section>
    </main>
  );
}
