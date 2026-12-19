import { useMemo, useState } from "react";
import {
  addLocalDays,
  dailyActivity,
  dateKey,
  estimateAccuracy,
  formatMinutes,
  habitStats,
  parseDateKey,
  periodSummary,
  postponementInsights,
  fromZoned,
  timeByCategory,
} from "@horizon/core";
import { useNow } from "@horizon/ui";
import { BarChart } from "../components/BarChart.js";
import { tz } from "../lib/format.js";
import { todayKey, useFocusSessions, useHabitLogs, useHabits } from "../lib/insights.js";
import { useCategories, useTasks } from "../lib/store.js";

const RANGES = [7, 14, 30] as const;

export function AnalyticsPage({ onOpen }: { onOpen: (id: string) => void }) {
  const now = useNow();
  const tasks = useTasks();
  const cats = useCategories();
  const sessions = useFocusSessions();
  const habits = useHabits();
  const logs = useHabitLogs();
  const [days, setDays] = useState<(typeof RANGES)[number]>(14);
  const today = todayKey(now);
  const minuteKey = Math.floor(now / 60000);

  const v = useMemo(() => {
    const keys = Array.from({ length: days }, (_, i) => dateKey(addLocalDays({ ...parseDateKey(today), hour: 0, minute: 0 }, i - days + 1)));
    const from = fromZoned({ ...parseDateKey(keys[0]!), hour: 0, minute: 0, second: 0 }, tz);
    const to = now + 1;
    const act = dailyActivity(tasks, sessions, keys, tz);
    const short = new Intl.DateTimeFormat(undefined, { weekday: days <= 7 ? "short" : undefined, day: "numeric" });
    const long = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" });
    const asDate = (k: string) => new Date(`${k}T12:00:00`);
    return {
      summary: periodSummary(tasks, sessions, from, to, now, tz),
      completed: act.map((d) => ({ key: d.date, label: short.format(asDate(d.date)), note: long.format(asDate(d.date)), value: d.completed })),
      focus: act.map((d) => ({ key: d.date, label: short.format(asDate(d.date)), note: long.format(asDate(d.date)), value: d.focusMin })),
      byCat: timeByCategory(tasks, sessions, from, to),
      accuracy: estimateAccuracy(tasks),
      stuck: postponementInsights(tasks),
      habits: habits.filter((h) => !h.archived).map((h) => ({ h, s: habitStats(h, logs, today) })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, sessions, habits, logs, days, today, minuteKey]);

  const catName = (id: string | null) => (id == null ? "No category" : cats.find((c) => c.id === id)?.name ?? "Deleted category");
  const s = v.summary;
  const catMax = Math.max(1, ...v.byCat.map((c) => c.minutes));
  const empty = tasks.every((t) => t.completedAt == null) && sessions.length === 0;

  return (
    <div className="page analytics">
      <header className="page-head">
        <h1 className="page-title">Analytics</h1>
        <div className="seg" role="radiogroup" aria-label="Time range">
          {RANGES.map((r) => <button key={r} role="radio" aria-checked={days === r} aria-pressed={days === r} onClick={() => setDays(r)}>Last {r} days</button>)}
        </div>
        <p className="muted">Everything here is worked out on this device from your own tasks and focus sessions.</p>
      </header>

      {empty && <div className="empty"><p>Nothing to show yet. Finish a task or run a focus session and your trends will appear here.</p></div>}

      <dl className="stats stats--wide" aria-label={`Summary for the last ${days} days`}>
        <div><dt>Tasks done</dt><dd>{s.completed}</dd></div>
        <div><dt>On time</dt><dd>{s.withDeadline ? `${Math.round((s.onTime / s.withDeadline) * 100)}%` : "–"}</dd>{s.withDeadline > 0 && <span className="muted small">{s.onTime} of {s.withDeadline} with deadlines</span>}</div>
        <div><dt>Focus time</dt><dd>{s.focusMin ? formatMinutes(s.focusMin) : "0m"}</dd></div>
        <div><dt>Active days</dt><dd>{s.activeDays}<small>/{days}</small></dd></div>
        <div className={s.overdueNow ? "is-alert" : ""}><dt>Overdue now</dt><dd>{s.overdueNow}</dd></div>
      </dl>

      <div className="charts">
        <section className="card"><BarChart title="Tasks completed per day" bars={v.completed} unit="tasks" /></section>
        <section className="card"><BarChart title="Focus minutes per day" bars={v.focus} unit="minutes" format={(m) => (m >= 60 ? formatMinutes(m) : `${m}m`)} /></section>
      </div>

      <div className="charts">
        <section className="card">
          <h2 className="h4">Where your focus time went</h2>
          {v.byCat.length === 0 ? (
            <p className="muted small">No focus sessions or completions in this range.</p>
          ) : (
            <ul className="hbars">
              {v.byCat.map((c) => (
                <li key={c.categoryId ?? "none"}>
                  <span className="hbars__name">
                    <i className="dot" style={{ background: cats.find((x) => x.id === c.categoryId)?.color ?? "var(--text-faint)" }} aria-hidden />
                    {catName(c.categoryId)}
                  </span>
                  <span className="hbars__track" aria-hidden><span style={{ width: `${(c.minutes / catMax) * 100}%` }} /></span>
                  <span className="hbars__val">{c.minutes ? formatMinutes(c.minutes) : "0m"} · {c.completed} done</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <h2 className="h4">Planned versus actual time</h2>
          {v.accuracy.length === 0 ? (
            <p className="muted small">Needs at least 3 finished tasks in a category with both an estimate and tracked time. Time is tracked when you use Focus on a task.</p>
          ) : (
            <ul className="acc">
              {v.accuracy.map((a) => {
                const pct = Math.round((a.factor - 1) * 100);
                return (
                  <li key={a.categoryId ?? "none"}>
                    <b>{catName(a.categoryId)}</b>
                    <span>{Math.abs(pct) < 10 ? "Your estimates are about right." : pct > 0 ? `Takes about ${pct}% longer than you plan.` : `Takes about ${-pct}% less time than you plan.`}</span>
                    <span className="muted small">{a.tasks} tasks · planned {formatMinutes(a.estimatedMin)}, took {formatMinutes(a.actualMin)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <div className="charts">
        <section className="card">
          <h2 className="h4">Habits</h2>
          {v.habits.length === 0 ? (
            <p className="muted small">No habits yet. Add some on <a href="#habits">Habits & goals</a>.</p>
          ) : (
            <table className="chart__table">
              <thead><tr><th scope="col">Habit</th><th scope="col">Streak</th><th scope="col">Best</th><th scope="col">Last 30 days</th></tr></thead>
              <tbody>
                {v.habits.map(({ h, s: hs }) => (
                  <tr key={h.id}><th scope="row">{h.name}</th><td>{hs.current} {hs.unit}{hs.current === 1 ? "" : "s"}</td><td>{hs.best}</td><td>{hs.rate30 == null ? "–" : `${Math.round(hs.rate30 * 100)}%`}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="card">
          <h2 className="h4">Often postponed</h2>
          {v.stuck.length === 0 ? (
            <p className="muted small">Nothing has been put off 3 or more times. Good.</p>
          ) : (
            <ul className="acc">
              {v.stuck.slice(0, 5).map((p) => (
                <li key={p.task.id}>
                  <button className="linklike" onClick={() => onOpen(p.task.id)}><b>{p.task.title}</b></button>
                  <span className="muted small">Postponed {p.count} times. {p.advice}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <p className="muted small">Days follow your device's time zone ({tz}). Today counts so far.</p>
    </div>
  );
}
