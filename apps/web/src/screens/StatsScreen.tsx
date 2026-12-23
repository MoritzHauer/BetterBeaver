import { useEffect, useState } from "react";
import type { DomainSummary } from "@betterbeaver/engine";
import { gatherStats, type LearnerStats } from "../stats";
import {
  currentUser,
  getSupabase,
  listMyDocuments,
  type AuthorDocSummary,
} from "../backend/supabase";
import { t } from "../i18n";

interface CreatorStats {
  booksMaintained: number;
  listed: number;
  versionsPublished: number;
  docs: AuthorDocSummary[];
}

export function StatsScreen({
  onBack,
  domains,
}: {
  onBack: () => void;
  domains: DomainSummary[]; // for mapping domainId -> title in the streak breakdown
}) {
  const [stats, setStats] = useState<LearnerStats | null>(null);
  const [creator, setCreator] = useState<CreatorStats | null>(null);

  useEffect(() => {
    // Cannot reject: every read `gatherStats` does is `readJson`- or
    // `storageKeys()`-backed, both of which degrade to absent/empty rather
    // than throwing (spec 0019 §1).
    void gatherStats(new Date()).then(setStats);
  }, []);

  // Separate effect/state: the creator card is a live backend read and must
  // never block the on-device stats above (which render immediately).
  useEffect(() => {
    if (getSupabase() === null) {
      return;
    }
    currentUser()
      .then((user) => {
        if (user === null) {
          return null;
        }
        return listMyDocuments();
      })
      .then((docs) => {
        if (docs === null || docs === undefined) {
          return;
        }
        setCreator({
          booksMaintained: docs.length,
          listed: docs.filter((d) => d.listed).length,
          versionsPublished: docs.reduce(
            (sum, d) => sum + d.published_version,
            0,
          ),
          docs,
        });
      })
      .catch(() => {
        // signed in but the read failed — omit the card silently
      });
  }, []);

  if (stats === null) {
    return (
      <main>
        <header className="screen-header">
          <button className="plain" onClick={onBack}>
            <img
              className="icon-glyph"
              src={`${import.meta.env.BASE_URL}art/icons/arrow_W.png`}
              alt={t("Back")}
            />
          </button>
          <h1>{t("Stats")}</h1>
        </header>
        <p>{t("Loading…")}</p>
      </main>
    );
  }

  return (
    <main>
      <header className="screen-header">
        <button className="plain" onClick={onBack}>
          <img
            className="icon-glyph"
            src={`${import.meta.env.BASE_URL}art/icons/arrow_W.png`}
            alt={t("Back")}
          />
        </button>
        <h1>{t("Stats")}</h1>
      </header>

      <section className="card">
        <h2>{t("Streak")}</h2>
        {stats.streak === 0 ? (
          <p>{t("No active streak")}</p>
        ) : (
          <p>
            <img
              className="icon-glyph"
              src={`${import.meta.env.BASE_URL}art/icons/fire.png`}
              alt=""
            />{" "}
            {t("{streak}-day streak", { streak: stats.streak })}
          </p>
        )}
        {stats.domainStreaks.length > 1 && (
          <ul className="stat-list">
            {stats.domainStreaks.map((ds) => (
              <li key={ds.domainId}>
                {domains.find((d) => d.id === ds.domainId)?.title ??
                  ds.domainId}{" "}
                <img
                  className="icon-glyph"
                  src={`${import.meta.env.BASE_URL}art/icons/fire.png`}
                  alt=""
                />{" "}
                {ds.length}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>{t("Activity")}</h2>
        <ul className="stat-list">
          <li>
            <span aria-hidden="true">🎯</span>{" "}
            {t("Answers given: {reps}", { reps: stats.reps })}
          </li>
          <li>
            <img
              className="icon-glyph"
              src={`${import.meta.env.BASE_URL}art/icons/checkmark.png`}
              alt=""
            />{" "}
            {t("Tasks completed: {tasks}", { tasks: stats.tasks })}
          </li>
          <li>
            <img
              className="icon-glyph"
              src={`${import.meta.env.BASE_URL}art/icons/repeat.png`}
              alt=""
            />{" "}
            {t("Items in review: {itemsInReview}", {
              itemsInReview: stats.itemsInReview,
            })}
          </li>
          <li>
            <img
              className="icon-glyph"
              src={`${import.meta.env.BASE_URL}art/icons/book_front.png`}
              alt=""
            />{" "}
            {t("Words saved: {wordsSaved}", { wordsSaved: stats.wordsSaved })}
          </li>
        </ul>
      </section>

      {creator !== null && (
        <section className="card">
          <h2>{t("Creator")}</h2>
          <p>{t("Live — signed-in authors only")}</p>
          <ul className="stat-list">
            <li>
              {t("{booksMaintained} books maintained", {
                booksMaintained: creator.booksMaintained,
              })}
            </li>
            <li>{t("{listed} listed", { listed: creator.listed })}</li>
            <li>
              <img
                className="icon-glyph"
                src={`${import.meta.env.BASE_URL}art/icons/rocket.png`}
                alt=""
              />{" "}
              {t("{versionsPublished} versions published", {
                versionsPublished: creator.versionsPublished,
              })}
            </li>
          </ul>
        </section>
      )}

      <section className="card">
        <h2>{t("Badges")}</h2>
        <ul className="stat-list">
          {[
            {
              icon: "fire",
              name: t("Week streak"),
              have: stats.streak,
              need: 7,
              unit: t("days in a row"),
            },
            {
              icon: "target",
              name: t("Century"),
              have: stats.reps,
              need: 100,
              unit: t("answers"),
            },
            {
              icon: "book_front",
              name: t("Wordsmith"),
              have: stats.wordsSaved,
              need: 10,
              unit: t("saved words"),
            },
            {
              icon: "checkmark",
              name: t("Getting started"),
              have: stats.tasks,
              need: 10,
              unit: t("finished tasks"),
            },
            ...(creator === null
              ? []
              : [
                  {
                    icon: "beaver_pencil",
                    name: t("First book published"),
                    have: creator.docs.filter((d) => d.published_version >= 1)
                      .length,
                    need: 1,
                    unit: t("published books"),
                  },
                ]),
          ].map(({ icon, name, have, need, unit }) => (
            <li key={icon} className={have >= need ? "award earned" : "award"}>
              <img
                src={`${import.meta.env.BASE_URL}art/icons/${icon}.png`}
                alt=""
              />
              <strong>{name}</strong>
              <span className="status">
                {have >= need
                  ? t("Earned")
                  : t("{have} of {need} {unit}", { have, need, unit })}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
