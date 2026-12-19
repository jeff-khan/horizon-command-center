import { useMemo } from "react";
import { filterTasks, isOpen, isOverdue, priorityOf, toZoned } from "@horizon/core";
import { Countdown, Orbit, useNow } from "@horizon/ui";
import { TaskRow } from "../components/TaskRow.js";
import { openTasks } from "../lib/commands.js";
import { dayBounds, fmtWhen, greeting, tz } from "../lib/format.js";
import { go } from "../lib/router.js";
import { usePrefs } from "../lib/prefs.js";
import { boundaryKey } from "../lib/useBoundary.js";
import { useCategories, useTasks } from "../lib/store.js";

export function HomePage({ onOpen, onQuickAdd }: { onOpen: (id: string) => void; onQuickAdd: () => void }) {
  const now = useNow();
  const tasks = useTasks();
  const cats = useCategories();
  const { countdownSize } = usePrefs();
  // Recompute lists when a minute passes or any start/deadline is crossed; countdowns tick on their own.
  const key = boundaryKey(tasks, now);
  const v = useMemo(() => {
    const t = now;
    const b = dayBounds(t);
    const open = tasks.filter(isOpen);
    const ranked = filterTasks(tasks, {}, t, b);
    const overdue = ranked.filter((r) => isOverdue(r.task, t));
    const upcoming = open.filter((x) => x.deadlineAt != null && x.deadlineAt > t).sort((a, c) => a.deadlineAt! - c.deadlineAt!);
    const active = open.find((x) => x.status === "active") ?? open.find((x) => x.startAt != null && x.startAt <= t && (x.deadlineAt == null || x.deadlineAt > t));
    const doneToday = tasks.filter((x) => x.completedAt != null && x.completedAt >= b.start && x.completedAt < b.end);
    const dueToday = tasks.filter((x) => x.deadlineAt != null && x.deadlineAt >= b.start && x.deadlineAt < b.end);
    const dueTodayDone = dueToday.filter((x) => x.status === "done").length;
    const top = ranked.find((r) => r.task.id !== active?.id && !r.priority.reasons.some((s) => s.includes("blocked")));
    return { open, ranked, overdue, upcoming, active, doneToday, dueToday, dueTodayDone, top };
  }, [tasks, key]);

  const z = toZoned(now, tz);
  const next = v.upcoming[0];
  const p2 = (n: number) => String(n).padStart(2, "0");
  const windowStart = next ? next.startAt ?? next.createdAt : 0;
  const frac = next ? (next.deadlineAt! - now) / Math.max(1, next.deadlineAt! - windowStart) : null;
  const progress = v.dueToday.length ? v.dueTodayDone / v.dueToday.length : null;

  return (
    <div className="page home">
      <header className="home__head">
        <div>
          <p className="muted">{greeting(now)} · {new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(now)}</p>
          <p className="clock" aria-label="Current time">
            {p2(z.hour)}:{p2(z.minute)}<span>:{p2(z.second)}</span>
          </p>
        </div>
        <dl className="stats">
          <div><dt>Pending</dt><dd>{v.open.length}</dd></div>
          <div className={v.overdue.length ? "is-alert" : ""}><dt>Overdue</dt><dd>{v.overdue.length}</dd></div>
          <div><dt>Done today</dt><dd>{v.doneToday.length}</dd></div>
          <div>
            <dt>Today's deadlines</dt>
            <dd>{v.dueToday.length ? `${v.dueTodayDone}/${v.dueToday.length}` : "None"}</dd>
            {progress !== null && <span className="meter"><span style={{ transform: `scaleX(${progress})` }} /></span>}
          </div>
        </dl>
      </header>

      {tasks.length === 0 ? (
        <section className="hero hero--empty">
          <div className="hero__text">
            <h1 className="display">Nothing planned yet.</h1>
            <p className="lede">Add your first task in plain words, such as “EEE assignment fri 5pm !high ~2h”, and it will show up here with a live countdown.</p>
            <button className="btn btn--primary" onClick={onQuickAdd}>Add a task</button>
            <p className="hint">Shortcut: Ctrl + K</p>
          </div>
          <div className="hero__art"><Orbit remaining={null} /></div>
        </section>
      ) : (
        <section className="hero">
          <div className="hero__text">
            {next ? (
              <>
                <p className="eyebrow-s">Next deadline</p>
                <h1 className="display display--task"><button className="linklike" onClick={() => onOpen(next.id)}>{next.title}</button></h1>
                <p className="lede">Due {fmtWhen(next.deadlineAt)}</p>
                <div className="hero__cd">
                  <Countdown item={{ kind: "deadline", endAt: next.deadlineAt, startAt: null }} size={countdownSize} />
                </div>
              </>
            ) : (
              <>
                <h1 className="display">No upcoming deadlines.</h1>
                <p className="lede">Everything open is either undated or already past due.</p>
              </>
            )}
          </div>
          <div className="hero__art"><Orbit remaining={frac} /></div>
        </section>
      )}

      {(v.active || v.top) && (
        <section className="now">
          {v.active && (
            <article className="card">
              <p className="eyebrow-s">Active now</p>
              <h2 className="h3"><button className="linklike" onClick={() => onOpen(v.active!.id)}>{v.active.title}</button></h2>
              <Countdown item={{ kind: "deadline", startAt: v.active.startAt, endAt: v.active.deadlineAt }} size="compact" />
            </article>
          )}
          {v.top && (
            <article className="card">
              <p className="eyebrow-s">Highest priority</p>
              <h2 className="h3"><button className="linklike" onClick={() => onOpen(v.top!.task.id)}>{v.top.task.title}</button></h2>
              <p className="muted small">{priorityOf(v.top.task, tasks, now).explanation}</p>
            </article>
          )}
        </section>
      )}

      {v.overdue.length > 0 && (
        <section>
          <div className="sec-head"><h2 className="section">Overdue</h2><button className="btn btn--ghost" onClick={() => openTasks("overdue")}>See all</button></div>
          <ul className="tlist">
            {v.overdue.slice(0, 4).map((r) => <TaskRow key={r.task.id} task={r.task} priority={r.priority} all={tasks} cats={cats} onOpen={onOpen} />)}
          </ul>
        </section>
      )}

      {v.ranked.length > 0 && (
        <section>
          <div className="sec-head"><h2 className="section">Pending, by priority</h2><button className="btn btn--ghost" onClick={() => openTasks("pending")}>All tasks</button></div>
          <ul className="tlist">
            {v.ranked.filter((r) => !isOverdue(r.task, now)).slice(0, 6).map((r) => <TaskRow key={r.task.id} task={r.task} priority={r.priority} all={tasks} cats={cats} onOpen={onOpen} />)}
          </ul>
        </section>
      )}

      {v.upcoming.filter((t, i) => i > 0 && !v.ranked.slice(0, 6).some((r) => r.task.id === t.id)).length > 0 && (
        <section>
          <div className="sec-head"><h2 className="section">Coming up</h2><button className="btn btn--ghost" onClick={() => go("deadlines")}>Deadline radar</button></div>
          <ul className="tlist">
            {v.upcoming.filter((t, i) => i > 0 && !v.ranked.slice(0, 6).some((r) => r.task.id === t.id)).slice(0, 4).map((t) => <TaskRow key={t.id} task={t} all={tasks} cats={cats} onOpen={onOpen} />)}
          </ul>
        </section>
      )}
    </div>
  );
}
