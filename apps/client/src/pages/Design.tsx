import { useMemo } from "react";
import { usePrefs } from "../lib/prefs.js";
import { Countdown, Orbit, useNow } from "@horizon/ui";
import { DAY, HOUR, MINUTE, computePriority, type TimedItem } from "@horizon/core";


const PALETTE = ["bg", "surface", "text", "text-muted", "wine", "burgundy", "rust", "terracotta", "amber", "gold"];

export function DesignPage() {
  const { countdownSize: size } = usePrefs();
  const now = useNow();

  // Demo items anchored to page-load time (whole second); real data arrives in Phase 2.
  const { samples, windowStart } = useMemo(() => {
    const t = Math.floor(Date.now() / 1000) * 1000;
    const items: { label: string; item: TimedItem }[] = [
      { label: "EEE assignment", item: { kind: "deadline", endAt: t + 2 * DAY + 5 * HOUR + 34 * MINUTE + 18_000 } },
      { label: "Lecture starts", item: { kind: "event", startAt: t + 45_000, endAt: t + 45_000 + HOUR } },
      { label: "Project work", item: { kind: "event", startAt: t - 40 * MINUTE, endAt: t + 50 * MINUTE } },
      { label: "Lab report", item: { kind: "deadline", endAt: t - 3 * HOUR - 12 * MINUTE } },
      { label: "Read chapter 4", item: { kind: "deadline", endAt: t + DAY, completedAt: t - 20 * MINUTE } },
    ];
    // Pretend the assignment was set 5 days ago, so the ring shows the share of time left.
    return { samples: items, windowStart: t - 5 * DAY };
  }, []);

  const hero = samples[0]!;
  const end = hero.item.endAt!;
  const remainingFrac = (end - now) / (end - windowStart);

  const priority = computePriority(
    { importance: 2, deadlineAt: Date.now() + 20 * HOUR, estimateMin: 180, deadlineCriticality: "high" },
    Date.now(),
  );

  return (
    <div className="page">
      <header className="page-head"><h1 className="page-title">Design system</h1><p className="muted">The Solstice palette, countdown states and priority explanations, using sample data.</p></header>

      <section className="hero">
        <div className="hero__text">
          <h1 className="display">Next deadline</h1>
          <p className="lede">{hero.label} · due {new Date(end).toLocaleString(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" })}</p>
          <div className="hero__cd">
            <Countdown item={hero.item} size={size} />
          </div>
          <p className="note">The outer arc is the share of time left since the task was set.</p>
        </div>
        <div className="hero__art">
          <Orbit remaining={remainingFrac} />
        </div>
      </section>

      <section>
        <h2 className="section">Countdown states</h2>
        <div className="grid">
          {samples.map((s) => (
            <article className="card" key={s.label}>
              <Countdown item={s.item} size="compact" label={s.label} />
            </article>
          ))}
        </div>
        <p className="note">Sample tasks for the design preview.</p>
      </section>

      <section>
        <h2 className="section">Why this priority</h2>
        <article className="card">
          <p className="prio">
            <span className={`pill pill--${priority.level}`}>{priority.level}</span>
            {priority.explanation}
          </p>
        </article>
      </section>

      <section>
        <h2 className="section">Palette</h2>
        <div className="swatches">
          {PALETTE.map((n) => (
            <div className="swatch" key={n}>
              <span style={{ background: `var(--${n})` }} />
              <code>--{n}</code>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
