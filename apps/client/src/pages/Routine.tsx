import { useEffect, useMemo, useState } from "react";
import { ROUTINE_LIBRARY, checkActivities, clockLabel, dateKey, formatMinutes, parseClock, toZoned, type RoutineActivity } from "@horizon/core";
import { useNow } from "@horizon/ui";
import { Icon } from "../components/Icon.js";
import { toast } from "../components/Toast.js";
import { useRoutine } from "../lib/calendar.js";
import { tz } from "../lib/format.js";
import { usePrefs } from "../lib/prefs.js";
import { useCategories, useStore } from "../lib/store.js";
import { ValidationFailed } from "@horizon/data";

const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const toTime = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const errText = (e: unknown) => (e instanceof ValidationFailed ? e.errors[0]!.message : e instanceof Error ? e.message : String(e));

export function RoutinePage() {
  const store = useStore();
  const { templates, activities, assignments } = useRoutine();
  const prefs = usePrefs();
  const now = useNow();
  const [sel, setSel] = useState<string | null>(null);
  const selected = templates.find((t) => t.id === sel) ?? templates[0] ?? null;
  const order = Array.from({ length: 7 }, (_, i) => (prefs.weekStartsOn + i) % 7);
  const todayKey = (() => { const z = toZoned(now, tz); return dateKey(z); })();
  const overrides = assignments.filter((a) => a.onDate != null && a.onDate >= todayKey).sort((a, b) => a.onDate!.localeCompare(b.onDate!));
  const weekdayTpl = (wd: number) => assignments.find((a) => a.onDate == null && a.weekday === wd)?.templateId ?? null;
  const nameOf = (id: string | null) => (id == null ? "No routine" : templates.find((t) => t.id === id)?.name ?? "—");

  async function addSeed(i: number) {
    const t = await store.addTemplateFromSeed(ROUTINE_LIBRARY[i]!);
    setSel(t.id);
    toast(`Added “${t.name}”. Assign it to days of the week above.`);
  }
  async function newTemplate() {
    const t = await store.createTemplate("My routine");
    setSel(t.id);
  }

  return (
    <div className="page routine">
      <header className="page-head">
        <h1 className="page-title">Weekly routine</h1>
        <p className="muted">Your normal week. Routine activities count as busy time in the calendar, free time, suggestions and planning.</p>
      </header>

      <section aria-label="Week">
        <div className="wk">
          {order.map((wd) => {
            const tid = weekdayTpl(wd);
            const acts = activities.filter((a) => a.templateId === tid);
            return (
              <div key={wd} className="wk__day">
                <label className="wk__name" htmlFor={`wk-${wd}`}>{WD[wd]}</label>
                <select id={`wk-${wd}`} value={tid ?? ""} onChange={(e) => void store.assignWeekday(wd, e.target.value || null)}>
                  <option value="">No routine</option>
                  {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <div className="wk__bar" aria-hidden>
                  {acts.map((a) => {
                    const end = a.endMin <= a.startMin ? 1440 : a.endMin;
                    return <span key={a.id} className={a.isFixed ? "is-fixed" : ""} style={{ top: `${(a.startMin / 1440) * 100}%`, height: `${((end - a.startMin) / 1440) * 100}%` }} title={a.title} />;
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="routine__grid">
        <section>
          <h2 className="section">Templates</h2>
          {templates.length === 0 ? (
            <div className="empty"><p>No templates yet. Start from one below, or make your own.</p></div>
          ) : (
            <div className="seg tpl-tabs" role="tablist">
              {templates.map((t) => <button key={t.id} role="tab" aria-selected={selected?.id === t.id} onClick={() => setSel(t.id)}>{t.name}</button>)}
            </div>
          )}
          {selected && <TemplateEditor key={selected.id} id={selected.id} name={selected.name} activities={activities.filter((a) => a.templateId === selected.id)} onDeleted={() => setSel(null)} onDuplicated={(id) => setSel(id)} />}
          <div className="row-btns" style={{ marginTop: 16 }}>
            <button className="btn" onClick={() => void newTemplate()}><Icon name="plus" size={16} /> Blank template</button>
          </div>
          <h3 className="h4">Start from a template</h3>
          <div className="chips">
            {ROUTINE_LIBRARY.map((s, i) => <button key={s.name} className="chip" onClick={() => void addSeed(i)}>{s.name}</button>)}
          </div>
        </section>

        <section>
          <h2 className="section">One-day changes</h2>
          <p className="muted">Holiday, exam day or a trip: use a different template (or none) for one date. Your normal week stays the same.</p>
          <OverrideForm templates={templates.map((t) => ({ id: t.id, name: t.name }))} />
          {overrides.length > 0 && (
            <ul className="ovr">
              {overrides.map((o) => (
                <li key={o.id}>
                  <span>{new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(new Date(`${o.onDate}T12:00:00`))}</span>
                  <b>{nameOf(o.templateId)}</b>
                  <button className="icon-btn" aria-label={`Remove change on ${o.onDate}`} onClick={() => void store.clearOverride(o.onDate!)}><Icon name="close" size={18} /></button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function OverrideForm({ templates }: { templates: { id: string; name: string }[] }) {
  const store = useStore();
  const [date, setDate] = useState("");
  const [tpl, setTpl] = useState("");
  return (
    <form className="ovr-form" onSubmit={(e) => { e.preventDefault(); if (!date) return; void store.setOverride(date, tpl || null).then(() => { toast(`Changed the routine for ${date}.`); setDate(""); }); }}>
      <label className="field"><span>Date</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
      <label className="field"><span>Use</span>
        <select value={tpl} onChange={(e) => setTpl(e.target.value)}>
          <option value="">No routine</option>
          {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <button className="btn" type="submit">Add change</button>
    </form>
  );
}

function TemplateEditor({ id, name, activities, onDeleted, onDuplicated }: { id: string; name: string; activities: RoutineActivity[]; onDeleted: () => void; onDuplicated: (id: string) => void }) {
  const store = useStore();
  const [n, setN] = useState(name);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setN(name), [name]);
  const problems = useMemo(() => checkActivities(activities), [activities]);
  const busyMin = activities.reduce((s, a) => s + ((a.endMin <= a.startMin ? a.endMin + 1440 : a.endMin) - a.startMin), 0);

  async function add() {
    const last = activities.reduce((m, a) => Math.max(m, a.endMin > a.startMin ? a.endMin : 0), 8 * 60);
    const s = Math.min(last, 22 * 60);
    try {
      await store.upsertActivity({ templateId: id, title: "New activity", startMin: s, endMin: Math.min(s + 60, 1439) });
    } catch (e) { toast(errText(e)); }
  }

  return (
    <div className="card tpl">
      <div className="tpl__head">
        <label className="field tpl__name"><span>Template name</span>
          <input value={n} onChange={(e) => setN(e.target.value)} onBlur={() => n.trim() && n !== name && void store.updateTemplate(id, { name: n.trim().slice(0, 60) })} />
        </label>
        <span className="muted">{activities.length} activities · {formatMinutes(busyMin)} planned</span>
      </div>
      {activities.length === 0 && <p className="muted">No activities yet.</p>}
      <ul className="acts">
        {activities.map((a) => <ActivityRow key={a.id} a={a} problem={problems.find((p) => p.activityId === a.id)?.message} />)}
      </ul>
      <div className="row-btns">
        <button className="btn" onClick={() => void add()}><Icon name="plus" size={16} /> Add activity</button>
        <button className="btn btn--ghost" onClick={() => void store.duplicateTemplate(id).then((t) => { onDuplicated(t.id); toast(`Made a copy: “${t.name}”.`); })}>Duplicate</button>
        <span className="spacer" />
        {!confirm ? (
          <button className="btn btn--ghost" onClick={() => setConfirm(true)}>Delete template</button>
        ) : (
          <span className="confirm" role="alert">
            Delete “{name}” and remove it from your week?
            <button className="btn btn--danger" onClick={() => void store.deleteTemplate(id).then(() => { onDeleted(); toast(`Deleted “${name}”.`); })}>Delete</button>
            <button className="btn btn--ghost" onClick={() => setConfirm(false)}>Keep</button>
          </span>
        )}
      </div>
    </div>
  );
}

function ActivityRow({ a, problem }: { a: RoutineActivity; problem?: string }) {
  const store = useStore();
  const cats = useCategories();
  const [title, setTitle] = useState(a.title);
  useEffect(() => setTitle(a.title), [a.title]);
  const save = (patch: Partial<RoutineActivity>) => store.upsertActivity({ ...a, ...patch }).catch((e: unknown) => toast(errText(e)));
  const overnight = a.endMin <= a.startMin;
  return (
    <li className={`act ${problem ? "has-problem" : ""}`}>
      <input className="act__title" aria-label="Activity" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title !== a.title && void save({ title })} />
      <input type="time" aria-label={`${a.title} starts`} value={toTime(a.startMin)} onChange={(e) => e.target.value && void save({ startMin: parseClock(e.target.value) })} />
      <span aria-hidden>–</span>
      <input type="time" aria-label={`${a.title} ends`} value={toTime(a.endMin)} onChange={(e) => e.target.value && void save({ endMin: parseClock(e.target.value) || 1440 })} />
      <label className="inline act__fixed" title="Fixed activities can't be moved and are never planned over"><input type="checkbox" checked={a.isFixed} onChange={(e) => void save({ isFixed: e.target.checked })} /> Fixed</label>
      <select aria-label={`${a.title} category`} value={a.categoryId ?? ""} onChange={(e) => void save({ categoryId: e.target.value || null })}>
        <option value="">No category</option>
        {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <button className="icon-btn" aria-label={`Delete ${a.title}`} onClick={() => { void store.deleteActivity(a.id); toast(`Removed “${a.title}”.`, { label: "Undo", run: () => void store.upsertActivity({ ...a, deletedAt: null }) }); }}><Icon name="trash" size={18} /></button>
      {(problem || overnight) && <em className={problem ? "err act__note" : "hint act__note"}>{problem ?? `Ends the next day at ${clockLabel(a.endMin)}.`}</em>}
    </li>
  );
}
