import { useMemo, useState } from "react";
import {
  emergencyReset,
  formatMinutes,
  freeSlots,
  missedTasks,
  planTasks,
  postponementInsights,
  workloadCheck,
  type CalendarItem,
  type PlanResult,
  type ResetResult,
} from "@horizon/core";
import { Countdown, useNow } from "@horizon/ui";
import { ProposalReview } from "../components/ProposalReview.js";
import { KIND_LABEL, useBusy, useCalendarItems, useFixedBusy } from "../lib/calendar.js";
import { dayBounds, tz } from "../lib/format.js";
import { bufferFor, dayEnd, dayWindow } from "../lib/planning.js";
import { go } from "../lib/router.js";
import { useCategories, useTasks } from "../lib/store.js";
import { boundaryKey } from "../lib/useBoundary.js";

const hm = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(ms);

type Panel = { kind: "plan"; r: PlanResult } | { kind: "carry"; r: PlanResult } | { kind: "reset"; r: ResetResult } | null;

export function TodayPage({ onOpen }: { onOpen: (id: string) => void }) {
  const tasks = useTasks();
  const cats = useCategories();
  const now = useNow();
  const { start, end } = dayBounds(now);
  const items = useCalendarItems(tasks, start, end, { includeDone: true });
  const busy = useBusy(tasks);
  const fixedBusy = useFixedBusy(tasks);
  const [showRoutine, setShowRoutine] = useState(true);
  const [panel, setPanel] = useState<Panel>(null);
  const key = boundaryKey(tasks, now);
  const itemKey = items.filter((i) => i.start <= now).length + ":" + items.filter((i) => i.end <= now).length;

  const timed = items.filter((i) => i.source !== "deadline");
  const { current, next } = useMemo(() => {
    const live = timed.filter((i) => !i.done);
    const cur = live.filter((i) => i.start <= now && i.end > now).sort((a, b) => Number(a.source === "routine") - Number(b.source === "routine") || a.end - b.end)[0];
    const nx = live.filter((i) => i.start > now)[0];
    return { current: cur, next: nx };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, itemKey]);

  const stats = useMemo(() => {
    const t = Math.floor(now / 60_000) * 60_000;
    const de = dayEnd(t);
    const free = de > t ? freeSlots(busy, t, de, tz, dayWindow(), 1).reduce((n, s) => n + s.minutes, 0) : 0;
    const load = workloadCheck(tasks, busy, t, de > t ? de : t + 1, tz, dayWindow());
    const missed = missedTasks(tasks, t);
    const unscheduled = tasks.filter((x) => x.status !== "done" && x.status !== "archived" && x.startAt == null && x.deadlineAt != null && x.deadlineAt < t + 7 * 86400_000);
    return { free, load, missed, unscheduled, dayEnd: de };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, tasks, key]);
  const insights = useMemo(() => postponementInsights(tasks), [tasks]);

  const planOpts = { day: dayWindow(), bufferFor: bufferFor(cats) };
  const planDay = () => {
    const t = Math.ceil(now / 300_000) * 300_000;
    setPanel({ kind: "plan", r: planTasks(tasks, busy, t, Math.max(stats.dayEnd, t), tz, { ...planOpts, includeUndated: true }) });
  };
  const carry = () => {
    const t = Math.ceil(now / 300_000) * 300_000;
    const ids = new Set(stats.missed.map((x) => x.id));
    const others = busy.filter((b) => !b.sourceId || !ids.has(b.sourceId));
    setPanel({ kind: "carry", r: planTasks(tasks, others, t, t + 7 * 86400_000, tz, { ...planOpts, only: ids }) });
  };
  const reset = () => {
    const t = Math.ceil(now / 300_000) * 300_000;
    setPanel({ kind: "reset", r: emergencyReset(tasks, fixedBusy, t, Math.max(stats.dayEnd, t), tz, planOpts) });
  };

  const list = timed.filter((i) => showRoutine || i.source !== "routine");
  const deadlines = items.filter((i) => i.source === "deadline");

  return (
    <div className="page today">
      <header className="page-head">
        <h1 className="page-title">Today</h1>
        <p className="muted">
          {new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(now)} · {formatMinutes(stats.free)} free for the rest of the day
          {stats.load.tasks > 0 && ` · ${formatMinutes(stats.load.neededMin)} of work due by tonight`}
        </p>
      </header>

      <div className="today__now">
        <section className="card today__card" aria-label="Now">
          <span className="eyebrow-s">Now</span>
          {current ? (
            <>
              <h2 className="today__title">{current.title}</h2>
              <p className="muted">{hm(current.start)} – {hm(current.end)} · {KIND_LABEL[current.kind]}</p>
              <Countdown item={{ kind: "event", startAt: current.start, endAt: current.end }} size="large" label="Ends in" />
            </>
          ) : (
            <>
              <h2 className="today__title">Free time</h2>
              <p className="muted">Nothing scheduled right now.</p>
              <button className="btn" onClick={() => go("free-time")}>What fits now?</button>
            </>
          )}
        </section>
        <section className="card today__card" aria-label="Next">
          <span className="eyebrow-s">Next</span>
          {next ? (
            <>
              <h2 className="today__title">{next.title}</h2>
              <p className="muted">{hm(next.start)} – {hm(next.end)} · {KIND_LABEL[next.kind]}</p>
              <Countdown item={{ kind: "event", startAt: next.start, endAt: next.end }} size="large" label="Starts in" />
            </>
          ) : (
            <><h2 className="today__title">Nothing else today</h2><p className="muted">The rest of the day is open.</p></>
          )}
        </section>
      </div>

      {stats.load.overloaded && (
        <div className="card warn" role="note">
          <strong>Today is overloaded.</strong> About {formatMinutes(stats.load.neededMin)} of work is due, but only {formatMinutes(stats.load.freeMin)} is free.{" "}
          <button className="btn btn--ghost" onClick={reset}>Emergency reset</button>
        </div>
      )}
      {stats.missed.length > 0 && (
        <div className="card tip" role="note">
          <strong>{stats.missed.length} planned {stats.missed.length === 1 ? "task was" : "tasks were"} missed:</strong> {stats.missed.slice(0, 3).map((t) => t.title).join(", ")}{stats.missed.length > 3 ? "…" : ""}.{" "}
          <button className="btn btn--ghost" onClick={carry}>Carry forward</button>
        </div>
      )}

      <div className="row-btns today__actions">
        <button className="btn btn--primary" onClick={planDay}>Plan my day</button>
        <button className="btn" onClick={() => go("calendar")}>Open calendar</button>
        <button className="btn" onClick={() => go("routine")}>Weekly routine</button>
      </div>

      {panel?.kind === "plan" && (
        <ProposalReview title="Suggested plan for the rest of today" intro="Unscheduled tasks, highest priority first, placed in free time before their deadline and safety buffer." moves={panel.r.moves} unplaced={panel.r.unplaced} onDone={() => setPanel(null)} />
      )}
      {panel?.kind === "carry" && <ProposalReview title="Carry forward missed tasks" intro="New times in your next free gaps. Deadlines stay as they are." moves={panel.r.moves} unplaced={panel.r.unplaced} onDone={() => setPanel(null)} />}
      {panel?.kind === "reset" && (
        <ProposalReview
          title="Emergency reset"
          intro={`Keeping ${panel.r.keep.length ? panel.r.keep.map((t) => `“${t.title}”`).join(", ") : "nothing else"} today (fixed, critical or due soon). Moving the rest to later days frees about ${formatMinutes(panel.r.freedMin)}.`}
          moves={panel.r.moves}
          unplaced={panel.r.unplaced}
          onDone={() => setPanel(null)}
        />
      )}

      <div className="today__schedhead">
        <h2 className="section">Schedule</h2>
        <label className="inline"><input type="checkbox" checked={showRoutine} onChange={(e) => setShowRoutine(e.target.checked)} /> Routine</label>
      </div>
      {list.length === 0 && deadlines.length === 0 ? (
        <div className="empty"><p>Nothing scheduled today. Add blocks in the calendar, set up a weekly routine, or use Plan my day.</p></div>
      ) : (
        <ol className="sched">
          {list.map((it) => <SchedRow key={it.key} it={it} now={now} onOpen={() => (it.source === "task" ? onOpen(it.refId) : go(it.source === "routine" ? "routine" : "calendar"))} />)}
        </ol>
      )}
      {deadlines.length > 0 && (
        <>
          <h2 className="section">Due today</h2>
          <ul className="sched">
            {deadlines.map((it) => (
              <li key={it.key} className="sched__row">
                <span className="sched__time">{hm(it.start)}</span>
                <button className="sched__title link" onClick={() => onOpen(it.refId)}>{it.title}</button>
                <Countdown item={{ kind: "deadline", endAt: it.start }} size="compact" />
              </li>
            ))}
          </ul>
        </>
      )}

      {insights.length > 0 && (
        <>
          <h2 className="section">Keeps getting postponed</h2>
          <ul className="insights">
            {insights.slice(0, 5).map((i) => (
              <li key={i.task.id} className="card">
                <button className="link" onClick={() => onOpen(i.task.id)}>{i.task.title}</button> <span className="pill">postponed {i.count}×</span>
                <p className="muted">{i.advice}</p>
              </li>
            ))}
          </ul>
        </>
      )}
      {stats.unscheduled.length > 0 && !panel && (
        <p className="hint">{stats.unscheduled.length} {stats.unscheduled.length === 1 ? "task is" : "tasks are"} due this week with no planned time. Plan my day can find time for them.</p>
      )}
    </div>
  );
}

function SchedRow({ it, now, onOpen }: { it: CalendarItem; now: number; onOpen: () => void }) {
  const state = it.done ? "done" : it.end <= now ? "past" : it.start <= now ? "now" : "next";
  return (
    <li className={`sched__row is-${state} src--${it.source}`}>
      <span className="sched__time">{hm(it.start)}<br /><small>{hm(it.end)}</small></span>
      <span className="sched__bar" aria-hidden />
      <button className="sched__title link" onClick={onOpen}>{it.title}</button>
      <span className={`pill kind--${it.kind}`}>{it.done ? "Done" : KIND_LABEL[it.kind]}</span>
      {state !== "past" && state !== "done" ? <Countdown item={{ kind: "event", startAt: it.start, endAt: it.end }} size="compact" /> : <span className="muted sched__cd">{state === "done" ? "Completed" : "Finished"}</span>}
    </li>
  );
}
