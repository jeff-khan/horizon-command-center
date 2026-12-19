import { useEffect, useMemo, useState } from "react";
import { fromZoned, heatLevel, hm, hms, parseDateKey, ranking, shiftDate, studyByDay, studyStats, weekStartKey, type Subject } from "@horizon/core";
import { ValidationFailed, type TimerSession } from "@horizon/data";
import { useNow } from "@horizon/ui";
import { BarChart } from "../components/BarChart.js";
import { Icon } from "../components/Icon.js";
import { toast } from "../components/Toast.js";
import { tz } from "../lib/format.js";
import { setPrefs, usePrefs } from "../lib/prefs.js";
import { useActiveTimer, useStore } from "../lib/store.js";
import { createGroup, joinGroup, keyOf, leaveGroup, loadGroups, useStudyPlans, useStudyToday, useSubjects, type Group, type Member, type Status } from "../lib/study.js";
import { readConfig, useSyncState } from "../lib/sync.js";

type Tab = "today" | "stats" | "planner" | "groups";
const errText = (e: unknown) => (e instanceof ValidationFailed ? e.errors[0]!.message : e instanceof Error ? e.message : String(e));
const dayName = (key: string, o: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) => new Intl.DateTimeFormat(undefined, o).format(new Date(`${key}T12:00:00`));
const clock = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(ms);

export function StudyPage() {
  const [tab, setTab] = useState<Tab>(() => (["today", "stats", "planner", "groups"].includes(sessionStorage.getItem("hz-study-tab") ?? "") ? (sessionStorage.getItem("hz-study-tab") as Tab) : "today"));
  useEffect(() => sessionStorage.setItem("hz-study-tab", tab), [tab]);
  return (
    <div className="page study">
      <header className="page-head">
        <h1 className="page-title">Study</h1>
        <div className="seg" role="tablist" aria-label="Study views">
          {(["today", "stats", "planner", "groups"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === "today" ? "Today" : t === "stats" ? "Stats" : t === "planner" ? "Planner" : "Groups"}</button>
          ))}
        </div>
      </header>
      {tab === "today" ? <TodayTab /> : tab === "stats" ? <StatsTab /> : tab === "planner" ? <PlannerTab /> : <GroupsTab />}
    </div>
  );
}

// ---------- Today ----------

function useRunning(): TimerSession | undefined {
  const active = useActiveTimer();
  return active && active.subjectId ? active : undefined;
}

function TodayTab() {
  const store = useStore();
  const subjects = useSubjects();
  const segs = useStudyToday();
  const now = useNow();
  const { studyGoalMin, weekStartsOn } = usePrefs();
  const running = useRunning();
  const active = useActiveTimer();
  const today = keyOf(now);
  const todaySegs = segs.filter((s) => s.date === today);
  const total = todaySegs.reduce((n, s) => n + s.ms, 0);
  const bySubject = new Map<string | null, number>();
  for (const s of todaySegs) bySubject.set(s.subjectId, (bySubject.get(s.subjectId) ?? 0) + s.ms);
  const stats = studyStats(segs, today, studyGoalMin, weekStartsOn);
  const ratio = Math.min(1, total / (studyGoalMin * 60_000));
  const runSubject = subjects.find((s) => s.id === running?.subjectId);
  const [name, setName] = useState("");

  async function toggle(s: Subject) {
    try {
      if (running?.subjectId === s.id) {
        await store.stopTimer(running.id);
        toast(`Stopped ${s.name}.`);
      } else {
        if (active && !active.subjectId) toast("Your other timer was stopped so this one can run.");
        await store.startTimer("stopwatch", { subjectId: s.id });
      }
    } catch (e) {
      toast(errText(e));
    }
  }

  return (
    <>
      <section className="study-hero card">
        <div className="study-ring" role="img" aria-label={`${hm(total)} studied today, ${Math.round(ratio * 100)}% of your ${hm(studyGoalMin * 60_000)} goal`}>
          <svg viewBox="0 0 120 120" aria-hidden>
            <circle cx="60" cy="60" r="52" className="study-ring__track" />
            <circle cx="60" cy="60" r="52" className="study-ring__fill" style={{ strokeDasharray: `${ratio * 326.7} 326.7` }} />
          </svg>
        </div>
        <div className="study-hero__text">
          <p className="eyebrow-s">Today</p>
          <p className="study-total" aria-live="off">{hms(total)}</p>
          <p className="muted">
            Goal {hm(studyGoalMin * 60_000)} · {total >= studyGoalMin * 60_000 ? "reached. Well done." : `${hm(studyGoalMin * 60_000 - total)} to go`}
            {stats.goalStreak > 0 && ` · ${stats.goalStreak}-day goal streak`}
          </p>
          {running && (
            <div className="study-now">
              <span className="dot dot--live" style={{ background: runSubject?.color }} aria-hidden />
              <span>Studying <b>{runSubject?.name ?? "a subject"}</b>, {hms(running.accumulatedMs + (running.runningSince != null ? Math.max(0, now - running.runningSince) : 0))} this session{running.runningSince == null ? " (paused)" : ""}</span>
              {running.runningSince != null ? (
                <button className="btn btn--ghost" onClick={() => void store.pauseTimer(running.id)}><Icon name="pause" size={16} /> Break</button>
              ) : (
                <button className="btn btn--ghost" onClick={() => void store.resumeTimer(running.id)}><Icon name="play" size={16} /> Back to it</button>
              )}
              <button className="btn btn--ghost" onClick={() => void store.stopTimer(running.id)}>Stop</button>
            </div>
          )}
        </div>
      </section>

      <section aria-labelledby="subj-h">
        <h2 className="section" id="subj-h">Subjects</h2>
        {subjects.length === 0 && <p className="muted">Add the subjects you study, then tap one to start its stopwatch. Time keeps counting even if you close the app.</p>}
        <ul className="subj-list">
          {subjects.filter((s) => !s.archived).map((s) => {
            const on = running?.subjectId === s.id;
            return (
              <li key={s.id} className={on ? "is-on" : ""}>
                <button className="subj-play" style={{ ["--c" as string]: s.color }} aria-pressed={on} aria-label={on ? `Stop ${s.name}` : `Start ${s.name}`} onClick={() => void toggle(s)}>
                  <Icon name={on ? "pause" : "play"} size={18} />
                </button>
                <span className="subj-name">{s.name}</span>
                <span className="subj-time">{hms(bySubject.get(s.id) ?? 0)}</span>
              </li>
            );
          })}
        </ul>
        <form className="inline-add" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; void store.saveSubject({ name }).then(() => setName(""), (x: unknown) => toast(errText(x))); }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New subject, e.g. Physics" aria-label="New subject" maxLength={60} />
          <button className="btn" type="submit"><Icon name="plus" size={16} /> Add</button>
        </form>
        {subjects.length > 0 && <SubjectManager subjects={subjects} />}
      </section>

      <section aria-labelledby="tl-h">
        <h2 className="section" id="tl-h">Today's sessions</h2>
        {todaySegs.length === 0 ? <p className="muted">Nothing yet today.</p> : (
          <ul className="study-tl">
            {todaySegs.slice().reverse().map((s) => {
              const sub = subjects.find((x) => x.id === s.subjectId);
              return (
                <li key={s.timerId + s.date}>
                  <span className="dot" style={{ background: sub?.color ?? "var(--text-faint)" }} aria-hidden />
                  <span>{clock(s.start)} – {s.running ? "now" : clock(s.end)}</span>
                  <b>{sub?.name ?? "Deleted subject"}</b>
                  <span className="muted">{hm(s.ms)}</span>
                  {!s.running && <button className="icon-btn" aria-label={`Delete ${sub?.name ?? ""} session at ${clock(s.start)}`} onClick={() => void store.deleteSession(s.timerId).then(() => toast("Session deleted.", { label: "Undo", run: () => void store.restoreSession(s.timerId) }))}><Icon name="trash" size={16} /></button>}
                </li>
              );
            })}
          </ul>
        )}
        {subjects.length > 0 && <AddTime subjects={subjects} />}
      </section>
    </>
  );
}

function SubjectManager({ subjects }: { subjects: Subject[] }) {
  const store = useStore();
  const [open, setOpen] = useState(false);
  const { studyGoalMin } = usePrefs();
  if (!open) return <button className="btn btn--ghost" onClick={() => setOpen(true)}>Edit subjects and daily goal</button>;
  return (
    <div className="card subj-edit">
      <label className="inline">Daily goal <input type="number" min={10} max={1440} step={10} value={studyGoalMin} onChange={(e) => setPrefs({ studyGoalMin: Math.min(1440, Math.max(10, Number(e.target.value) || 60)) })} aria-label="Daily study goal in minutes" /> minutes</label>
      <ul>
        {subjects.map((s) => (
          <li key={s.id}>
            <input type="color" value={s.color} aria-label={`Colour for ${s.name}`} onChange={(e) => void store.saveSubject({ ...s, color: e.target.value })} />
            <input defaultValue={s.name} aria-label="Subject name" onBlur={(e) => e.target.value.trim() && e.target.value !== s.name && void store.saveSubject({ ...s, name: e.target.value }).catch((x: unknown) => toast(errText(x)))} />
            <button className="icon-btn" aria-label={`Delete ${s.name}`} onClick={() => void store.deleteSubject(s.id).then(() => toast(`Deleted ${s.name}. Its past time stays in your totals.`, { label: "Undo", run: () => void store.restoreSubject(s.id) }))}><Icon name="trash" size={16} /></button>
          </li>
        ))}
      </ul>
      <button className="btn btn--ghost" onClick={() => setOpen(false)}>Done</button>
    </div>
  );
}

function AddTime({ subjects }: { subjects: Subject[] }) {
  const store = useStore();
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState(subjects[0]?.id ?? "");
  const [start, setStart] = useState("");
  const [min, setMin] = useState(30);
  if (!open) return <button className="btn btn--ghost" onClick={() => setOpen(true)}>Forgot to start the timer? Add time</button>;
  return (
    <form className="card add-time" onSubmit={(e) => {
      e.preventDefault();
      const [d, t] = start.split("T");
      if (!d || !t) return;
      const [h, m] = t.split(":").map(Number);
      const ms = fromZoned({ ...parseDateKey(d), hour: h!, minute: m!, second: 0 }, tz);
      void store.addStudyTime(sub, ms, min).then(() => { toast("Time added."); setOpen(false); }, (x: unknown) => toast(errText(x)));
    }}>
      <label className="field"><span>Subject</span><select value={sub} onChange={(e) => setSub(e.target.value)}>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="field"><span>Started at</span><input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required /></label>
      <label className="field"><span>Minutes</span><input type="number" min={1} max={1440} value={min} onChange={(e) => setMin(Number(e.target.value))} required /></label>
      <div className="row-btns"><button className="btn btn--primary" type="submit">Add</button><button className="btn btn--ghost" type="button" onClick={() => setOpen(false)}>Cancel</button></div>
    </form>
  );
}

// ---------- Stats ----------

function StatsTab() {
  const subjects = useSubjects();
  const segs = useStudyToday();
  const now = useNow();
  const { studyGoalMin, weekStartsOn } = usePrefs();
  const [range, setRange] = useState<7 | 30>(7);
  const today = keyOf(now);
  const v = useMemo(() => {
    const keys = Array.from({ length: range }, (_, i) => shiftDate(today, i - range + 1));
    const days = studyByDay(segs, keys);
    const totals = new Map<string | null, number>();
    for (const d of days) for (const [k, ms] of d.bySubject) totals.set(k, (totals.get(k) ?? 0) + ms);
    // Month calendar
    const first = today.slice(0, 8) + "01";
    const lead = (new Date(`${first}T12:00:00Z`).getUTCDay() - weekStartsOn + 7) % 7;
    const monthKeys: string[] = [];
    for (let d = first; d.slice(0, 7) === today.slice(0, 7); d = shiftDate(d, 1)) monthKeys.push(d);
    const month = studyByDay(segs, monthKeys);
    return { days, totals: [...totals].sort((a, b) => b[1] - a[1]), month, lead, stats: studyStats(segs, today, studyGoalMin, weekStartsOn) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segs, range, today, studyGoalMin, weekStartsOn]);
  const name = (id: string | null) => subjects.find((s) => s.id === id)?.name ?? "Deleted subject";
  const color = (id: string | null) => subjects.find((s) => s.id === id)?.color ?? "var(--text-faint)";
  const max = Math.max(1, ...v.totals.map(([, ms]) => ms));
  const s = v.stats;
  const wdNames = Array.from({ length: 7 }, (_, i) => dayName(shiftDate(weekStartKey(today, weekStartsOn), i), { weekday: "narrow" }));

  return (
    <>
      <dl className="stats stats--wide">
        <div><dt>Today</dt><dd>{hm(s.todayMs)}</dd></div>
        <div><dt>This week</dt><dd>{hm(s.weekMs)}</dd></div>
        <div><dt>This month</dt><dd>{hm(s.monthMs)}</dd></div>
        <div><dt>Daily average (7 days)</dt><dd>{hm(s.avg7Ms)}</dd></div>
        <div><dt>Goal streak</dt><dd>{s.goalStreak}<small> days</small></dd></div>
        <div><dt>Best day</dt><dd>{s.bestDay ? hm(s.bestDay.ms) : "–"}</dd>{s.bestDay && <span className="muted small">{dayName(s.bestDay.date)}</span>}</div>
      </dl>
      <div className="row-btns" style={{ marginBottom: 12 }}>
        <div className="seg" role="radiogroup" aria-label="Range">
          {([7, 30] as const).map((r) => <button key={r} role="radio" aria-checked={range === r} aria-pressed={range === r} onClick={() => setRange(r)}>Last {r} days</button>)}
        </div>
      </div>
      <div className="charts">
        <section className="card">
          <BarChart title="Study time per day" unit="hours" bars={v.days.map((d) => ({ key: d.date, label: dayName(d.date, range === 7 ? { weekday: "short" } : { day: "numeric" }), note: dayName(d.date, { weekday: "long", month: "short", day: "numeric" }), value: Math.round(d.ms / 60_000) }))} format={(m) => hm(m * 60_000)} tickStep={(max) => (max <= 60 ? 15 : max <= 180 ? 30 : max <= 360 ? 60 : 120)} />
        </section>
        <section className="card">
          <h2 className="h4">By subject, last {range} days</h2>
          {v.totals.length === 0 ? <p className="muted small">No study time in this range yet.</p> : (
            <ul className="hbars">
              {v.totals.map(([id, ms]) => (
                <li key={id ?? "none"}>
                  <span className="hbars__name"><i className="dot" style={{ background: color(id) }} aria-hidden />{name(id)}</span>
                  <span className="hbars__track" aria-hidden><span style={{ width: `${(ms / max) * 100}%` }} /></span>
                  <span className="hbars__val">{hm(ms)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <section className="card">
        <h2 className="h4">{dayName(today, { month: "long", year: "numeric" })}</h2>
        <div className="heat" role="grid" aria-label="Study calendar">
          {wdNames.map((w, i) => <span key={`h${i}`} className="heat__wd" aria-hidden>{w}</span>)}
          {Array.from({ length: v.lead }, (_, i) => <span key={`b${i}`} aria-hidden />)}
          {v.month.map((d) => (
            <span key={d.date} role="gridcell" className={`heat__cell l${heatLevel(d.ms, studyGoalMin)} ${d.date === today ? "is-today" : ""}`} title={`${dayName(d.date)}: ${hm(d.ms)}`} aria-label={`${dayName(d.date)}: ${hm(d.ms)}`}>
              {Number(d.date.slice(8))}
            </span>
          ))}
        </div>
        <p className="muted small">Darker = closer to your daily goal of {hm(studyGoalMin * 60_000)}. The darkest means you reached it.</p>
      </section>
    </>
  );
}

// ---------- Planner ----------

function PlannerTab() {
  const store = useStore();
  const now = useNow();
  const subjects = useSubjects();
  const plans = useStudyPlans();
  const segs = useStudyToday();
  const running = useRunning();
  const [day, setDay] = useState(() => keyOf(now));
  const [title, setTitle] = useState("");
  const [sub, setSub] = useState("");
  const [min, setMin] = useState<number | "">(60);
  const list = plans.filter((p) => p.onDate === day).sort((a, b) => Number(a.done) - Number(b.done) || a.createdAt - b.createdAt);
  const studied = new Map<string | null, number>();
  for (const s of segs) if (s.date === day) studied.set(s.subjectId, (studied.get(s.subjectId) ?? 0) + s.ms);
  const planned = list.reduce((n, p) => n + (p.plannedMin ?? 0), 0);
  const done = list.filter((p) => p.done).length;

  return (
    <>
      <div className="planner-nav">
        <button className="icon-btn" aria-label="Previous day" onClick={() => setDay(shiftDate(day, -1))}>‹</button>
        <h2 className="h3">{dayName(day, { weekday: "long", month: "long", day: "numeric" })}</h2>
        <button className="icon-btn" aria-label="Next day" onClick={() => setDay(shiftDate(day, 1))}>›</button>
        {day !== keyOf(now) && <button className="btn btn--ghost" onClick={() => setDay(keyOf(now))}>Today</button>}
      </div>
      <p className="muted">{list.length ? `${done} of ${list.length} done · ${hm(planned * 60_000)} planned` : "Nothing planned for this day yet."}</p>
      <ul className="plan-list">
        {list.map((p) => {
          const s = subjects.find((x) => x.id === p.subjectId);
          const did = p.subjectId ? studied.get(p.subjectId) ?? 0 : 0;
          return (
            <li key={p.id} className={p.done ? "is-done" : ""}>
              <input type="checkbox" checked={p.done} onChange={() => void store.savePlan({ ...p, done: !p.done })} aria-label={`Done: ${p.title}`} />
              <span className="dot" style={{ background: s?.color ?? "var(--text-faint)" }} aria-hidden />
              <span className="plan-title">{p.title}{s && <span className="muted small"> · {s.name}</span>}</span>
              <span className="muted small">{p.plannedMin ? `${hm(did)} / ${hm(p.plannedMin * 60_000)}` : did ? hm(did) : ""}</span>
              {s && day === keyOf(now) && running?.subjectId !== s.id && <button className="icon-btn" aria-label={`Start ${s.name}`} onClick={() => void store.startTimer("stopwatch", { subjectId: s.id })}><Icon name="play" size={16} /></button>}
              <button className="icon-btn" aria-label={`Delete ${p.title}`} onClick={() => void store.deletePlan(p.id)}><Icon name="close" size={16} /></button>
            </li>
          );
        })}
      </ul>
      <form className="plan-add card" onSubmit={(e) => {
        e.preventDefault();
        void store.savePlan({ onDate: day, title, subjectId: sub || null, plannedMin: min === "" ? null : min }).then(() => setTitle(""), (x: unknown) => toast(errText(x)));
      }}>
        <label className="field"><span>What</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Chapter 3 problems" maxLength={200} required /></label>
        <label className="field"><span>Subject</span><select value={sub} onChange={(e) => setSub(e.target.value)}><option value="">None</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="field"><span>Minutes</span><input type="number" min={1} max={1440} value={min} onChange={(e) => setMin(e.target.value === "" ? "" : Number(e.target.value))} /></label>
        <button className="btn btn--primary" type="submit">Add to plan</button>
      </form>
    </>
  );
}

// ---------- Groups ----------

function GroupsTab() {
  const { session } = useSyncState();
  const prefs = usePrefs();
  const now = useNow();
  const [data, setData] = useState<{ groups: Group[]; members: Member[]; status: Status[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [by, setBy] = useState<"today" | "week">("today");
  const [gname, setGname] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<string | null>(null);
  const me = session?.user.id ?? "";
  const displayName = prefs.studyName.trim();

  const refresh = () => loadGroups().then((d) => { setData(d); setErr(null); }, (e: unknown) => setErr(errText(e)));
  useEffect(() => {
    if (!session) return;
    void refresh();
    const t = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id]);

  if (!readConfig() || !session)
    return (
      <section className="card">
        <h2 className="h3">Study with friends</h2>
        <p>Make a group, share its code, and see each other's study time for today and this week, plus who's studying right now.</p>
        <p className="muted small">Groups go through your free cloud account, so set up sync first on the <a href="#devices">Devices</a> page.</p>
      </section>
    );

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try { await f(); await refresh(); } catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };

  return (
    <>
      <section className="card">
        <label className="field" style={{ maxWidth: 320 }}><span>Your name in groups</span>
          <input defaultValue={prefs.studyName} maxLength={40} placeholder="e.g. Jim" onBlur={(e) => setPrefs({ studyName: e.target.value.trim() })} />
        </label>
        <p className="muted small">Group mates see this name and your study totals (today, this week, and whether you're studying now). Never your subjects, tasks or anything else.</p>
        <div className="group-forms">
          <form onSubmit={(e) => { e.preventDefault(); if (!displayName) return toast("Set your name first."); void run(() => createGroup(gname, displayName).then((g) => { setGname(""); toast(`Made “${g.name}”. Share the code ${g.invite_code}.`); })); }}>
            <input value={gname} onChange={(e) => setGname(e.target.value)} placeholder="New group name" aria-label="New group name" maxLength={60} required />
            <button className="btn" disabled={busy} type="submit">Create</button>
          </form>
          <form onSubmit={(e) => { e.preventDefault(); if (!displayName) return toast("Set your name first."); void run(() => joinGroup(code, displayName).then((g) => { setCode(""); toast(`Joined “${g.name}”.`); })); }}>
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Invite code" aria-label="Invite code" maxLength={8} required style={{ textTransform: "uppercase" }} />
            <button className="btn" disabled={busy} type="submit">Join</button>
          </form>
        </div>
      </section>
      {err && <p className="err" role="alert">{err}</p>}
      {data && data.groups.length === 0 && <p className="muted">You're not in any group yet.</p>}
      {data && data.groups.length > 0 && (
        <div className="seg" role="radiogroup" aria-label="Rank by" style={{ marginBottom: 12 }}>
          <button role="radio" aria-checked={by === "today"} aria-pressed={by === "today"} onClick={() => setBy("today")}>Today</button>
          <button role="radio" aria-checked={by === "week"} aria-pressed={by === "week"} onClick={() => setBy("week")}>This week</button>
        </div>
      )}
      {data?.groups.map((g) => {
        const today = keyOf(now);
        const ws = weekStartKey(today, prefs.weekStartsOn);
        const rows = data.members.filter((m) => m.group_id === g.id).map((m) => {
          const st = data.status.find((s) => s.user_id === m.user_id);
          const ms = !st ? 0 : by === "today" ? (st.today_date === today ? st.today_ms : 0) : st.week_start === ws ? st.week_ms : 0;
          return { userId: m.user_id, name: m.display_name, ms, studyingSince: st?.studying_since ? Date.parse(st.studying_since) : null };
        });
        const ranked = ranking(rows, me, now);
        return (
          <section key={g.id} className="card group">
            <div className="sec-head">
              <h2 className="h3">{g.name}</h2>
              <button className="btn btn--ghost" onClick={() => void navigator.clipboard?.writeText(g.invite_code).then(() => toast("Code copied."), () => toast(`Code: ${g.invite_code}`))}>Code <b className="code">{g.invite_code}</b></button>
            </div>
            <ol className="rank">
              {ranked.map((r) => (
                <li key={r.userId} className={r.me ? "is-me" : ""}>
                  <span className="rank__n">{r.rank}</span>
                  <span className="rank__name">{r.name}{r.me && <span className="chip-s">You</span>}</span>
                  {r.studyingSince != null && <span className="rank__live"><span className="dot dot--live" aria-hidden /> studying</span>}
                  <span className="rank__t">{hms(r.ms)}</span>
                </li>
              ))}
            </ol>
            {leaving === g.id ? (
              <div className="confirm"><span>Leave “{g.name}”?</span>
                <button className="btn btn--danger" onClick={() => void run(() => leaveGroup(g.id, me)).then(() => setLeaving(null))}>Leave</button>
                <button className="btn btn--ghost" onClick={() => setLeaving(null)}>Stay</button>
              </div>
            ) : <button className="btn btn--ghost" onClick={() => setLeaving(g.id)}>Leave group</button>}
          </section>
        );
      })}
    </>
  );
}

