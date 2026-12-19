import { useMemo, useState } from "react";
import { addLocalDays, dayRange, formatMinutes, timerView, toZoned, weekDates, weekPlan, weekReview, type DayPlanSummary } from "@horizon/core";
import { useNow } from "@horizon/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useBusy } from "../lib/calendar.js";
import { tz } from "../lib/format.js";
import { dayWindow } from "../lib/planning.js";
import { usePrefs } from "../lib/prefs.js";
import { go } from "../lib/router.js";
import { useCategories, useStore, useTasks } from "../lib/store.js";

const STATUS: Record<DayPlanSummary["status"], string> = { light: "Light", ok: "Balanced", heavy: "Busy", overloaded: "Overloaded" };

export function WeekPage({ onOpen }: { onOpen: (id: string) => void }) {
  const tasks = useTasks();
  const cats = useCategories();
  const busy = useBusy(tasks);
  const store = useStore();
  const prefs = usePrefs();
  const now = useNow();
  const minute = Math.floor(now / 60_000);
  const [weeksBack, setWeeksBack] = useState(0);
  const history = useLiveQuery(() => store.timerHistory(2000), [store]) ?? [];

  const plan = useMemo(() => {
    const z = toZoned(now, tz);
    const base = { year: z.year, month: z.month, day: z.day, hour: 0, minute: 0 };
    const days = Array.from({ length: 7 }, (_, i) => dayRange(addLocalDays(base, i), tz));
    return weekPlan(tasks, busy, days, tz, now, dayWindow());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, busy, minute]);

  const review = useMemo(() => {
    const wk = weekDates(now - weeksBack * 7 * 86400_000, tz, prefs.weekStartsOn);
    const from = dayRange(wk[0]!, tz).start;
    const to = dayRange(wk[6]!, tz).end;
    const focus = history.filter((h) => h.endedAt != null && h.endedAt >= from && h.endedAt < to).reduce((n, h) => { const v = timerView(h, h.endedAt!); return n + (v.workMs ?? v.elapsedMs); }, 0) / 60_000;
    return { from, to, r: weekReview(tasks, from, Math.min(to, now + 1), now, Math.round(focus)) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, history, weeksBack, prefs.weekStartsOn, minute]);

  const dueThisWeek = tasks
    .filter((t) => t.status !== "done" && t.status !== "archived" && t.deadlineAt != null && t.deadlineAt > now && t.deadlineAt < plan[6]!.end)
    .sort((a, b) => a.deadlineAt! - b.deadlineAt!);
  const d = (ms: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o).format(ms);
  const catName = (id: string | null) => cats.find((c) => c.id === id)?.name ?? "No category";
  const r = review.r;
  const worst = plan.find((p) => p.status === "overloaded");

  return (
    <div className="page week">
      <header className="page-head">
        <h1 className="page-title">Week plan</h1>
        <p className="muted">The next seven days at a glance, and how the week went.</p>
      </header>

      <h2 className="section">Next 7 days</h2>
      {worst && <div className="card warn" role="note"><strong>{d(worst.start, { weekday: "long" })} is overloaded:</strong> {formatMinutes(worst.dueMin)} of work is due but only {formatMinutes(worst.freeMin)} is free. Start some of it earlier in the week.</div>}
      <div className="wp">
        {plan.map((p, i) => {
          const total = p.freeMin + p.busyMin || 1;
          return (
            <section key={p.start} className={`card wp__day st--${p.status}`}>
              <h3>{i === 0 ? "Today" : d(p.start + 43_200_000, { weekday: "long" })}</h3>
              <span className="muted">{d(p.start + 43_200_000, { month: "short", day: "numeric" })}</span>
              <div className="wp__bar" aria-hidden><span style={{ width: `${(p.busyMin / total) * 100}%` }} /></div>
              <dl>
                <div><dt>Free</dt><dd>{formatMinutes(p.freeMin)}</dd></div>
                <div><dt>Busy</dt><dd>{formatMinutes(p.busyMin)}</dd></div>
                <div><dt>Due</dt><dd>{p.dueCount ? `${p.dueCount} · ${formatMinutes(p.dueMin)}` : "—"}</dd></div>
              </dl>
              <span className={`pill st-pill--${p.status}`}>{STATUS[p.status]}</span>
            </section>
          );
        })}
      </div>
      {dueThisWeek.length > 0 && (
        <>
          <h3 className="h4">Due this week</h3>
          <ul className="due-list">
            {dueThisWeek.map((t) => (
              <li key={t.id}>
                <span className="muted">{d(t.deadlineAt!, { weekday: "short", hour: "numeric", minute: "2-digit" })}</span>
                <button className="link" onClick={() => onOpen(t.id)}>{t.title}</button>
                {t.startAt == null && <span className="pill">no time planned</span>}
              </li>
            ))}
          </ul>
          <div className="row-btns"><button className="btn" onClick={() => go("today")}>Plan today</button><button className="btn btn--ghost" onClick={() => go("calendar")}>Open calendar</button></div>
        </>
      )}

      <div className="week__revhead">
        <h2 className="section">Weekly review</h2>
        <div className="seg">
          <button aria-pressed={weeksBack === 0} onClick={() => setWeeksBack(0)}>This week</button>
          <button aria-pressed={weeksBack === 1} onClick={() => setWeeksBack(1)}>Last week</button>
        </div>
      </div>
      <p className="muted">{d(review.from, { month: "short", day: "numeric" })} – {d(review.to - 1, { month: "short", day: "numeric" })}. {r.headline}</p>
      <div className="rv-stats">
        <div className="stat"><b>{r.completed}</b><span>completed</span></div>
        <div className="stat"><b>{r.onTime}</b><span>on time</span></div>
        <div className="stat"><b>{r.late}</b><span>late</span></div>
        <div className="stat"><b>{r.overdueNow}</b><span>overdue now</span></div>
        <div className="stat"><b>{formatMinutes(r.focusMin)}</b><span>focused</span></div>
        <div className="stat"><b>{r.estimatedMin ? `${Math.round((r.actualMin / r.estimatedMin) * 100)}%` : "—"}</b><span>actual vs estimate</span></div>
      </div>
      {r.byCategory.length > 0 && (
        <ul className="rv__cats">
          {r.byCategory.map((c) => <li key={c.categoryId ?? "none"}><span>{catName(c.categoryId)}</span><b>{c.count}</b></li>)}
        </ul>
      )}
      <div className="card rv__q">
        <h3 className="h4">Questions for your review</h3>
        <ul>
          <li>What moved forward this week, and what got stuck?</li>
          {r.late > 0 && <li>{r.late} {r.late === 1 ? "task was" : "tasks were"} finished late. Was the estimate too small, or did it start too late?</li>}
          {r.postponedTasks > 0 && <li>{r.postponedTasks} {r.postponedTasks === 1 ? "task was" : "tasks were"} postponed. Break them down, book a time, or drop them?</li>}
          <li>Is next week's routine still right? <button className="link" onClick={() => go("routine")}>Edit routine</button></li>
        </ul>
      </div>
    </div>
  );
}
