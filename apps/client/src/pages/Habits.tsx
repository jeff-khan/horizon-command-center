import { useMemo, useState } from "react";
import { describeSchedule, goalProgress, habitStats, isOpen, newId, type Goal, type Habit, type HabitSchedule, type Milestone } from "@horizon/core";
import { useNow } from "@horizon/ui";
import { ValidationFailed } from "@horizon/data";
import { Icon } from "../components/Icon.js";
import { toast } from "../components/Toast.js";
import { useGoals, useHabitLogs, useHabits, todayKey } from "../lib/insights.js";
import { usePrefs } from "../lib/prefs.js";
import { useStore, useTasks } from "../lib/store.js";

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const errText = (e: unknown) => (e instanceof ValidationFailed ? e.errors[0]!.message : e instanceof Error ? e.message : String(e));
const dayLabel = (key: string) => new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(new Date(`${key}T12:00:00`));

export function HabitsPage() {
  const store = useStore();
  const habits = useHabits();
  const logs = useHabitLogs();
  const now = useNow();
  const today = todayKey(now);
  const [editing, setEditing] = useState<Habit | "new" | null>(null);

  const rows = useMemo(() => habits.filter((h) => !h.archived).map((h) => ({ h, s: habitStats(h, logs, today) })), [habits, logs, today]);
  const due = rows.filter((r) => r.s.dueToday && !r.s.doneToday).length;

  async function remove(h: Habit) {
    await store.deleteHabit(h.id);
    setEditing(null);
    toast(`Deleted “${h.name}”.`, { label: "Undo", run: () => void store.restoreHabit(h.id) });
  }

  return (
    <div className="page habits">
      <header className="page-head">
        <h1 className="page-title">Habits & goals</h1>
        <p className="muted">
          {rows.length === 0 ? "Small things you want to do regularly, and the bigger goals they add up to." : due ? `${due} habit${due === 1 ? "" : "s"} left for today.` : "Everything for today is ticked off."}
        </p>
      </header>

      <section aria-labelledby="h-habits">
        <div className="sec-head">
          <h2 className="section" id="h-habits">Habits</h2>
          <button className="btn" onClick={() => setEditing("new")}><Icon name="plus" size={16} /> New habit</button>
        </div>
        {editing && <HabitForm key={editing === "new" ? "new" : editing.id} habit={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDelete={remove} />}
        {rows.length === 0 && !editing ? (
          <div className="empty">
            <p>No habits yet. Try one of these:</p>
            <div className="chips" style={{ justifyContent: "center" }}>
              {SEEDS.map((s) => (
                <button key={s.name} className="chip" onClick={() => void store.saveHabit(s).then(() => toast(`Added “${s.name}”.`))}>{s.name}</button>
              ))}
            </div>
          </div>
        ) : (
          <ul className="hab-list">
            {rows.map(({ h, s }) => (
              <li key={h.id} className={`hab ${s.doneToday ? "is-done" : ""}`}>
                <button
                  className="hab__tick"
                  aria-pressed={s.doneToday}
                  aria-label={s.doneToday ? `Untick ${h.name} for today` : `Tick ${h.name} for today`}
                  onClick={() => void store.setHabitDone(h.id, today, !s.doneToday)}
                >
                  {s.doneToday && <Icon name="check" size={20} />}
                </button>
                <div className="hab__main">
                  <button className="linklike hab__name" onClick={() => setEditing(h)}>{h.name}</button>
                  <p className="muted small">{describeSchedule(h.schedule)} · {s.message}</p>
                </div>
                <div className="hab__week" role="group" aria-label={`${h.name}, last 7 days`}>
                  {s.last7.map((d) => (
                    <button
                      key={d.date}
                      className={`hab__day ${d.done ? "is-done" : ""} ${d.scheduled ? "" : "is-off"} ${d.date === today ? "is-today" : ""}`}
                      aria-pressed={d.done}
                      aria-label={`${dayLabel(d.date)}: ${d.done ? "done" : d.scheduled ? "not done" : "not scheduled"}`}
                      title={dayLabel(d.date)}
                      onClick={() => void store.setHabitDone(h.id, d.date, !d.done)}
                    >
                      {WD[new Date(`${d.date}T12:00:00`).getDay()]![0]}
                    </button>
                  ))}
                </div>
                <dl className="hab__nums">
                  <div><dt>Streak</dt><dd>{s.current}<small> {s.unit}{s.current === 1 ? "" : "s"}</small></dd></div>
                  <div><dt>Best</dt><dd>{s.best}</dd></div>
                  <div><dt>30 days</dt><dd>{s.rate30 == null ? (s.unit === "week" ? `${s.thisWeek}/${(h.schedule as { times: number }).times}` : "–") : `${Math.round(s.rate30 * 100)}%`}</dd></div>
                </dl>
              </li>
            ))}
          </ul>
        )}
        {rows.length > 0 && <p className="muted small">Missed a day? Tap it in the row of days to fix it. A missed day only resets the streak; your best and monthly rate stay.</p>}
      </section>

      <GoalsSection today={today} />
    </div>
  );
}

const SEEDS: { name: string; schedule: HabitSchedule }[] = [
  { name: "Read 20 minutes", schedule: { kind: "daily" } },
  { name: "Exercise", schedule: { kind: "weekly", times: 3 } },
  { name: "Review lecture notes", schedule: { kind: "days", days: [1, 2, 3, 4, 5] } },
  { name: "Drink water", schedule: { kind: "daily" } },
];

function HabitForm({ habit, onClose, onDelete }: { habit: Habit | null; onClose: () => void; onDelete: (h: Habit) => void }) {
  const store = useStore();
  const { weekStartsOn } = usePrefs();
  const [name, setName] = useState(habit?.name ?? "");
  const [kind, setKind] = useState<HabitSchedule["kind"]>(habit?.schedule.kind ?? "daily");
  const [days, setDays] = useState<number[]>(habit?.schedule.kind === "days" ? habit.schedule.days : [1, 2, 3, 4, 5]);
  const [times, setTimes] = useState(habit?.schedule.kind === "weekly" ? habit.schedule.times : 3);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const order = Array.from({ length: 7 }, (_, i) => (weekStartsOn + i) % 7);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const schedule: HabitSchedule = kind === "daily" ? { kind } : kind === "days" ? { kind, days: [...days].sort() } : { kind, times };
    try {
      await store.saveHabit({ ...(habit ? { id: habit.id } : {}), name, schedule });
      toast(habit ? "Habit saved." : `Added “${name.trim()}”.`);
      onClose();
    } catch (x) {
      setErr(errText(x));
    }
  }

  return (
    <form className="card hab-form" onSubmit={(e) => void save(e)} aria-label={habit ? "Edit habit" : "New habit"}>
      <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus required placeholder="e.g. Read 20 minutes" /></label>
      <fieldset className="field">
        <legend>How often</legend>
        <div className="seg" role="radiogroup">
          {(["daily", "days", "weekly"] as const).map((k) => (
            <button type="button" key={k} role="radio" aria-checked={kind === k} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {k === "daily" ? "Every day" : k === "days" ? "Certain days" : "Times a week"}
            </button>
          ))}
        </div>
      </fieldset>
      {kind === "days" && (
        <div className="chips" role="group" aria-label="Days">
          {order.map((d) => (
            <button type="button" key={d} className="chip" aria-pressed={days.includes(d)} onClick={() => setDays((xs) => (xs.includes(d) ? xs.filter((x) => x !== d) : [...xs, d]))}>{WD[d]}</button>
          ))}
        </div>
      )}
      {kind === "weekly" && (
        <label className="inline">Any <input type="number" min={1} max={7} value={times} onChange={(e) => setTimes(Math.min(7, Math.max(1, Number(e.target.value) || 1)))} aria-label="Times per week" /> days a week</label>
      )}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row-btns">
        <button className="btn btn--primary" type="submit">Save</button>
        <button className="btn btn--ghost" type="button" onClick={onClose}>Cancel</button>
        {habit && !confirm && <button className="btn btn--ghost" type="button" onClick={() => setConfirm(true)}>Delete…</button>}
      </div>
      {habit && confirm && (
        <div className="confirm" role="alert">
          <span>Delete “{habit.name}” and hide its history?</span>
          <button className="btn btn--danger" type="button" onClick={() => onDelete(habit)}>Delete</button>
          <button className="btn btn--ghost" type="button" onClick={() => setConfirm(false)}>Keep</button>
        </div>
      )}
    </form>
  );
}

function GoalsSection({ today }: { today: string }) {
  const store = useStore();
  const goals = useGoals();
  const tasks = useTasks();
  const [title, setTitle] = useState("");
  const active = goals.filter((g) => !g.archived);

  return (
    <section aria-labelledby="h-goals">
      <h2 className="section" id="h-goals">Goals</h2>
      <form className="inline-add" onSubmit={(e) => { e.preventDefault(); if (!title.trim()) return; void store.saveGoal({ title }).then(() => setTitle("")); }}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New goal, e.g. Pass the EEE final" aria-label="New goal" maxLength={200} />
        <button className="btn" type="submit">Add goal</button>
      </form>
      {active.length === 0 ? (
        <p className="muted small" style={{ marginTop: 12 }}>Goals break into milestones. A milestone can be linked to a task, and it ticks itself when the task is done.</p>
      ) : (
        <div className="goal-grid">
          {active.map((g) => <GoalCard key={g.id} goal={g} today={today} tasks={tasks} />)}
        </div>
      )}
    </section>
  );
}

function GoalCard({ goal, today, tasks }: { goal: Goal; today: string; tasks: ReturnType<typeof useTasks> }) {
  const store = useStore();
  const p = goalProgress(goal, tasks, today);
  const [ms, setMs] = useState("");
  const [link, setLink] = useState("");
  const [confirm, setConfirm] = useState(false);
  const open = tasks.filter(isOpen);
  const save = (patch: Partial<Goal>) => store.saveGoal({ id: goal.id, title: goal.title, ...patch }).catch((e: unknown) => toast(errText(e)));
  const setMilestones = (milestones: Milestone[]) => save({ milestones });
  const taskOf = (id: string | null) => (id ? tasks.find((t) => t.id === id) : undefined);

  return (
    <article className="card goal">
      <div className="goal__head">
        <input className="goal__title" defaultValue={goal.title} aria-label="Goal title" onBlur={(e) => e.target.value.trim() && e.target.value !== goal.title && void save({ title: e.target.value.trim() })} />
        {!confirm ? (
          <button className="icon-btn" aria-label={`Delete goal ${goal.title}`} onClick={() => setConfirm(true)}><Icon name="trash" size={18} /></button>
        ) : null}
      </div>
      {confirm && (
        <div className="confirm" role="alert">
          <span>Delete this goal?</span>
          <button className="btn btn--danger" onClick={() => void store.deleteGoal(goal.id).then(() => toast("Goal deleted.", { label: "Undo", run: () => void store.restoreGoal(goal.id) }))}>Delete</button>
          <button className="btn btn--ghost" onClick={() => setConfirm(false)}>Keep</button>
        </div>
      )}
      <div className="goal__meta">
        <span className="meter goal__meter" role="progressbar" aria-label="Milestones done" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done}><span style={{ transform: `scaleX(${p.ratio})` }} /></span>
        <span className="small">{p.total ? `${p.done} of ${p.total} milestones` : "No milestones yet"}</span>
        <label className="small inline">Target <input type="date" defaultValue={goal.targetDate ?? ""} onChange={(e) => void save({ targetDate: e.target.value || null })} aria-label="Target date" style={{ width: "auto" }} /></label>
        {p.daysLeft != null && <span className={`small ${p.daysLeft < 0 ? "is-late" : ""}`}>{p.daysLeft < 0 ? `${-p.daysLeft} days past target` : p.daysLeft === 0 ? "Target is today" : `${p.daysLeft} days left`}</span>}
      </div>
      <ul className="ms">
        {goal.milestones.map((m) => {
          const t = taskOf(m.taskId);
          const done = t ? t.status === "done" : m.done;
          return (
            <li key={m.id} className={done ? "is-done" : ""}>
              <label>
                <input type="checkbox" checked={done} disabled={!!t} onChange={() => void setMilestones(goal.milestones.map((x) => (x.id === m.id ? { ...x, done: !x.done } : x)))} />
                <span>{m.title}</span>
              </label>
              {t && <span className="muted small">task: {t.title}</span>}
              <button className="icon-btn" aria-label={`Remove milestone ${m.title}`} onClick={() => void setMilestones(goal.milestones.filter((x) => x.id !== m.id))}><Icon name="close" size={16} /></button>
            </li>
          );
        })}
      </ul>
      <form className="ms-add" onSubmit={(e) => { e.preventDefault(); const tt = ms.trim() || taskOf(link || null)?.title || ""; if (!tt) return; void setMilestones([...goal.milestones, { id: newId(), title: tt, done: false, taskId: link || null }]).then(() => { setMs(""); setLink(""); }); }}>
        <input value={ms} onChange={(e) => setMs(e.target.value)} placeholder="Add a milestone" aria-label={`New milestone for ${goal.title}`} maxLength={200} />
        <select value={link} onChange={(e) => setLink(e.target.value)} aria-label="Link to a task (optional)">
          <option value="">No linked task</option>
          {open.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
        </select>
        <button className="btn btn--ghost" type="submit">Add</button>
      </form>
      {p.next && <p className="muted small">Next: {p.next.title}</p>}
    </article>
  );
}
