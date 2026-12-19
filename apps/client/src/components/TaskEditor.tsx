import { useEffect, useMemo, useState } from "react";
import {
  IMPORTANCE_LABEL,
  deadlineRisk,
  describeRule,
  newId,
  priorityOf,
  validateTask,
  type Importance,
  type ReminderConfig,
  type Task,
} from "@horizon/core";
import { Countdown, appClock } from "@horizon/ui";
import { fromInputValue, toInputValue } from "../lib/format.js";
import { bufferFor } from "../lib/planning.js";
import { useCategories, useStore, useTasks } from "../lib/store.js";
import { Icon } from "./Icon.js";
import { toast } from "./Toast.js";

const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MODES: { v: ReminderConfig["mode"]; l: string }[] = [
  { v: "notify", l: "Notification" },
  { v: "voice", l: "Voice" },
  { v: "alarm", l: "Alarm" },
  { v: "voice-alarm", l: "Voice + alarm" },
  { v: "none", l: "None" },
];

export function TaskEditor({ taskId, onClose }: { taskId: string | null; onClose: () => void }) {
  const store = useStore();
  const all = useTasks();
  const cats = useCategories();
  const original = all.find((t) => t.id === taskId) ?? null;
  const [d, setD] = useState<Task | null>(original);
  const [newSub, setNewSub] = useState("");
  const [tried, setTried] = useState(false);

  useEffect(() => {
    setD(original);
    setTried(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  const errors = useMemo(() => (d ? validateTask(d, all) : []), [d, all]);
  if (!taskId || !d) return null;
  const set = (p: Partial<Task>) => setD({ ...d, ...p });
  const err = (f: string) => (tried ? errors.find((e) => e.field === f)?.message : undefined);
  const prio = priorityOf(d, all, appClock.now());
  const others = all.filter((t) => t.id !== d.id && t.status !== "archived");

  const save = async () => {
    setTried(true);
    if (errors.length) return;
    const { id, createdAt, version, deviceId, updatedAt, ...patch } = d;
    void createdAt; void version; void deviceId; void updatedAt;
    await store.updateTask(id, patch);
    toast("Saved.");
    onClose();
  };

  const complete = async () => {
    await save();
    const { next } = await store.complete(d.id);
    toast(next ? "Done. The next one is scheduled." : "Done.", { label: "Undo", run: () => void store.reopen(d.id) });
  };

  const remove = async () => {
    await store.deleteTask(d.id);
    onClose();
    toast(`Deleted “${d.title}”.`, { label: "Undo", run: () => void store.restoreTask(d.id) });
  };

  const archive = async () => {
    await store.archive(d.id);
    onClose();
    toast("Archived. Find it under Completed.", { label: "Undo", run: () => void store.updateTask(d.id, { status: "pending" }) });
  };

  const rec = d.recurrence;

  return (
    <div className="scrim scrim--side" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="editor" role="dialog" aria-modal="true" aria-labelledby="ed-title">
        <header className="editor__head">
          <h2 id="ed-title">Edit task</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>

        <div className="editor__body">
          <label className="field">
            <span>Title</span>
            <input value={d.title} onChange={(e) => set({ title: e.target.value })} aria-invalid={!!err("title")} autoFocus />
            {err("title") && <em className="err">{err("title")}</em>}
          </label>

          {(d.deadlineAt || d.startAt) && (
            <div className="editor__cd">
              <Countdown item={{ kind: "deadline", startAt: d.startAt, endAt: d.deadlineAt ?? null, completedAt: d.completedAt }} size="compact" />
            </div>
          )}

          <p className="why">
            <span className={`pill pill--${prio.level}`}>{prio.level}</span> {prio.explanation}
          </p>
          {(() => {
            const r = deadlineRisk(d, appClock.now(), bufferFor(cats)(d));
            if (r.level === "none") return null;
            return (
              <p className="why">
                <span className={`risk risk--${r.level}`}>{r.level.replace("-", " ")}</span> {r.message}
                {r.targetFinishAt && r.level !== "overdue" && <> Aim to finish by {new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(r.targetFinishAt)}; the real deadline stays as set.</>}
              </p>
            );
          })()}

          <div className="row2">
            <label className="field">
              <span>Starts</span>
              <input type="datetime-local" value={toInputValue(d.startAt)} onChange={(e) => set({ startAt: fromInputValue(e.target.value) })} aria-invalid={!!err("startAt")} />
            </label>
            <label className="field">
              <span>Deadline</span>
              <input type="datetime-local" value={toInputValue(d.deadlineAt)} onChange={(e) => set({ deadlineAt: fromInputValue(e.target.value) })} />
            </label>
          </div>
          {err("startAt") && <em className="err">{err("startAt")}</em>}

          <div className="row2">
            <label className="field">
              <span>Category</span>
              <select value={d.categoryId ?? ""} onChange={(e) => set({ categoryId: e.target.value || null })}>
                <option value="">None</option>
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Importance</span>
              <select value={d.importance} onChange={(e) => set({ importance: Number(e.target.value) as Importance })}>
                {([1, 2, 3, 4, 5] as Importance[]).map((i) => (
                  <option key={i} value={i}>{IMPORTANCE_LABEL[i]}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="row2">
            <label className="field">
              <span>Estimate (minutes)</span>
              <input type="number" min={0} inputMode="numeric" value={d.estimateMin ?? ""} onChange={(e) => set({ estimateMin: e.target.value === "" ? null : Number(e.target.value) })} aria-invalid={!!err("estimateMin")} />
            </label>
            <label className="field">
              <span>Time spent (minutes)</span>
              <input type="number" min={0} inputMode="numeric" value={d.actualMin} onChange={(e) => set({ actualMin: Number(e.target.value) || 0 })} />
            </label>
          </div>

          <label className="field">
            <span>Description</span>
            <textarea rows={3} value={d.description} onChange={(e) => set({ description: e.target.value })} />
          </label>

          <fieldset className="field">
            <legend>Subtasks</legend>
            <ul className="subs">
              {d.subtasks.map((s) => (
                <li key={s.id}>
                  <label>
                    <input type="checkbox" checked={s.done} onChange={() => set({ subtasks: d.subtasks.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)) })} />
                    <span>{s.title}</span>
                  </label>
                  <button className="icon-btn" aria-label={`Remove ${s.title}`} onClick={() => set({ subtasks: d.subtasks.filter((x) => x.id !== s.id) })}>
                    <Icon name="close" size={16} />
                  </button>
                </li>
              ))}
            </ul>
            <form
              className="inline-add"
              onSubmit={(e) => {
                e.preventDefault();
                if (!newSub.trim()) return;
                set({ subtasks: [...d.subtasks, { id: newId(), title: newSub.trim(), done: false }] });
                setNewSub("");
              }}
            >
              <input value={newSub} onChange={(e) => setNewSub(e.target.value)} placeholder="Add a subtask" aria-label="New subtask" />
              <button className="btn btn--ghost" type="submit">Add</button>
            </form>
          </fieldset>

          <fieldset className="field">
            <legend>Repeats</legend>
            <div className="row2">
              <select
                aria-label="Repeat frequency"
                value={rec?.freq ?? "none"}
                onChange={(e) => set({ recurrence: e.target.value === "none" ? null : { ...(rec ?? {}), freq: e.target.value as "daily" } })}
              >
                <option value="none">Doesn't repeat</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
              {rec && (
                <label className="inline">
                  every
                  <input type="number" min={1} value={rec.interval ?? 1} onChange={(e) => set({ recurrence: { ...rec, interval: Math.max(1, Number(e.target.value) || 1) } })} aria-label="Interval" />
                </label>
              )}
            </div>
            {rec?.freq === "weekly" && (
              <div className="days" role="group" aria-label="Days of week">
                {WEEK.map((w, i) => {
                  const on = rec.byWeekday?.includes(i) ?? false;
                  return (
                    <button key={w} type="button" aria-pressed={on} onClick={() => set({ recurrence: { ...rec, byWeekday: on ? rec.byWeekday!.filter((x) => x !== i) : [...(rec.byWeekday ?? []), i] } })}>
                      {w}
                    </button>
                  );
                })}
              </div>
            )}
            {rec && <p className="hint">{describeRule(rec)}{!d.startAt && !d.deadlineAt ? ". Set a start or deadline so the next one can be scheduled." : ""}</p>}
          </fieldset>

          <fieldset className="field">
            <legend>Reminders</legend>
            {d.reminders.map((r) => (
              <div className="rem" key={r.id}>
                <input type="number" min={0} value={r.offsetMin} aria-label="Minutes before" onChange={(e) => set({ reminders: d.reminders.map((x) => (x.id === r.id ? { ...x, offsetMin: Math.max(0, Number(e.target.value) || 0) } : x)) })} />
                <span>min before</span>
                <select value={r.anchor} aria-label="Before what" onChange={(e) => set({ reminders: d.reminders.map((x) => (x.id === r.id ? { ...x, anchor: e.target.value as "start" } : x)) })}>
                  <option value="deadline">deadline</option>
                  <option value="start">start</option>
                </select>
                <select value={r.mode} aria-label="How" onChange={(e) => set({ reminders: d.reminders.map((x) => (x.id === r.id ? { ...x, mode: e.target.value as ReminderConfig["mode"] } : x)) })}>
                  {MODES.map((m) => <option key={m.v} value={m.v}>{m.l}</option>)}
                </select>
                <button className="icon-btn" aria-label="Remove reminder" onClick={() => set({ reminders: d.reminders.filter((x) => x.id !== r.id) })}>
                  <Icon name="close" size={16} />
                </button>
                <label className="inline rem__repeat">
                  <input type="checkbox" checked={r.repeatEveryMin > 0} onChange={(e) => set({ reminders: d.reminders.map((x) => (x.id === r.id ? { ...x, repeatEveryMin: e.target.checked ? 5 : 0, repeatCount: e.target.checked ? 3 : 0, escalate: e.target.checked } : x)) })} />
                  Repeat every 5 min until I respond, getting louder
                </label>
              </div>
            ))}
            <button className="btn btn--ghost" type="button" onClick={() => set({ reminders: [...d.reminders, { id: newId(), offsetMin: 30, anchor: d.deadlineAt ? "deadline" : "start", mode: "notify", repeatEveryMin: 0, repeatCount: 0, escalate: false, message: null }] })}>
              <Icon name="bell" size={16} /> Add reminder
            </button>
            <p className="hint">With no reminder here, the default from Notifications applies. In the browser, reminders only fire while Horizon is open.</p>
          </fieldset>

          <details className="more">
            <summary>Priority details, dependencies and notes</summary>
            <div className="row2">
              <label className="field">
                <span>Deadline criticality</span>
                <select value={d.deadlineCriticality} onChange={(e) => set({ deadlineCriticality: e.target.value as Task["deadlineCriticality"] })}>
                  <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
                </select>
              </label>
              <label className="field">
                <span>If postponed</span>
                <select value={d.postponeConsequence} onChange={(e) => set({ postponeConsequence: e.target.value as Task["postponeConsequence"] })}>
                  <option value="none">No real cost</option><option value="minor">Minor cost</option><option value="significant">Significant cost</option><option value="severe">Severe cost</option>
                </select>
              </label>
            </div>
            <div className="row2">
              <label className="field">
                <span>Effort</span>
                <select value={d.effort} onChange={(e) => set({ effort: e.target.value as Task["effort"] })}>
                  <option value="light">Light</option><option value="moderate">Moderate</option><option value="heavy">Heavy</option>
                </select>
              </label>
              <label className="field">
                <span>Mental demand</span>
                <select value={d.cognitive} onChange={(e) => set({ cognitive: e.target.value as Task["cognitive"] })}>
                  <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
                </select>
              </label>
            </div>
            <div className="row2">
              <label className="field">
                <span>Timing</span>
                <select value={d.flexibility} onChange={(e) => set({ flexibility: e.target.value as Task["flexibility"] })}>
                  <option value="fixed">Fixed time</option><option value="deadline">Deadline-based</option><option value="flexible">Flexible</option>
                </select>
              </label>
              <label className="field">
                <span>Priority override</span>
                <select value={d.priorityOverride ?? ""} onChange={(e) => set({ priorityOverride: (e.target.value || null) as Task["priorityOverride"] })}>
                  <option value="">Automatic ({prio.calculatedLevel})</option><option value="critical">Critical</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
                </select>
              </label>
            </div>
            <div className="row2">
              <label className="field">
                <span>Status</span>
                <select value={d.status} onChange={(e) => set({ status: e.target.value as Task["status"] })}>
                  <option value="pending">Pending</option><option value="active">Active</option><option value="waiting">Waiting on someone</option><option value="parked">Parked</option><option value="inbox">Inbox</option>
                </select>
              </label>
              <label className="field">
                <span>Tags</span>
                <input value={d.tags.join(", ")} onChange={(e) => set({ tags: e.target.value.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) })} placeholder="comma, separated" />
              </label>
            </div>
            {d.status === "waiting" && (
              <label className="field">
                <span>Waiting for</span>
                <input value={d.waitingFor ?? ""} onChange={(e) => set({ waitingFor: e.target.value || null })} />
              </label>
            )}
            <fieldset className="field">
              <legend>Must finish first</legend>
              {others.length === 0 && <p className="hint">No other tasks yet.</p>}
              <div className="deps">
                {others.slice(0, 40).map((o) => (
                  <label key={o.id}>
                    <input type="checkbox" checked={d.dependsOn.includes(o.id)} onChange={(e) => set({ dependsOn: e.target.checked ? [...d.dependsOn, o.id] : d.dependsOn.filter((x) => x !== o.id) })} />
                    <span>{o.title}</span>
                  </label>
                ))}
              </div>
              {err("dependsOn") && <em className="err">{err("dependsOn")}</em>}
            </fieldset>
            <label className="field">
              <span>Notes</span>
              <textarea rows={4} value={d.notes} onChange={(e) => set({ notes: e.target.value })} />
            </label>
          </details>
        </div>

        <footer className="editor__foot">
          <button className="btn btn--primary" onClick={() => void save()}>Save</button>
          {d.status !== "done" && <button className="btn" onClick={() => void complete()}><Icon name="check" size={16} /> Complete</button>}
          <span className="spacer" />
          <button className="icon-btn" onClick={() => void archive()} aria-label="Archive" title="Archive"><Icon name="archive" /></button>
          <button className="icon-btn" onClick={() => void remove()} aria-label="Delete" title="Delete"><Icon name="trash" /></button>
        </footer>
        {tried && errors.length > 0 && <p className="err err--foot" role="alert">{errors[0]!.message}</p>}
      </aside>
    </div>
  );
}
