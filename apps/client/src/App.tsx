import { useEffect, useMemo, useState } from "react";
import { Countdown } from "@horizon/ui";
import { DAY, HOUR, MINUTE, computePriority, type TimedItem } from "@horizon/core";

type Theme = "dark" | "light";

export function App() {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return (localStorage.getItem("hz-theme") as Theme) ?? "dark";
    } catch {
      return "dark";
    }
  });
  const [size, setSize] = useState<"compact" | "large">("large");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("hz-theme", theme);
    } catch {
      /* storage unavailable: theme still applies for this session */
    }
  }, [theme]);

  // Demo items anchored to page-load time; real data arrives in Phase 2.
  const samples = useMemo(() => {
    const t = Math.floor(Date.now() / 1000) * 1000;
    const items: { label: string; item: TimedItem }[] = [
      { label: "EEE assignment", item: { kind: "deadline", endAt: t + 2 * DAY + 5 * HOUR + 34 * MINUTE + 18_000 } },
      { label: "Lecture starts", item: { kind: "event", startAt: t + 45_000, endAt: t + 45_000 + HOUR } },
      { label: "Project work", item: { kind: "event", startAt: t - 40 * MINUTE, endAt: t + 50 * MINUTE } },
      { label: "Lab report", item: { kind: "deadline", endAt: t - 3 * HOUR - 12 * MINUTE } },
      { label: "Read chapter 4", item: { kind: "deadline", endAt: t + DAY, completedAt: t - 20 * MINUTE } },
    ];
    return items;
  }, []);

  const priority = computePriority(
    { importance: 2, deadlineAt: Date.now() + 20 * HOUR, estimateMin: 180, deadlineCriticality: "high" },
    Date.now(),
  );

  return (
    <div className="shell">
      <div className="aura" aria-hidden />
      <header className="top">
        <div>
          <p className="eyebrow">Horizon · Design system</p>
          <h1 className="display">Time, made visible.</h1>
        </div>
        <div className="controls">
          <button className="chip" onClick={() => setSize(size === "large" ? "compact" : "large")}>
            {size === "large" ? "Compact countdowns" : "Large countdowns"}
          </button>
          <button className="chip" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? "Light theme" : "Dark theme"}
          </button>
        </div>
      </header>

      <section className="hero card">
        <Countdown item={samples[0]!.item} size={size} label={samples[0]!.label} />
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
      </section>

      <section>
        <h2 className="section">Priority explanation</h2>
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
          {["bg", "surface", "surface-2", "text", "text-muted", "accent", "sage", "mist", "lilac", "sand", "rose"].map((n) => (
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
