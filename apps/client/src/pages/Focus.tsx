import { useEffect, useRef, useState } from "react";
import { DEFAULT_POMODORO, isOpen, timerView, type PomodoroConfig, type TimerKind } from "@horizon/core";
import { Countdown, Orbit, useNow } from "@horizon/ui";
import { Icon } from "../components/Icon.js";
import { toast } from "../components/Toast.js";
import { chime, unlockAudio } from "../lib/chime.js";
import { hms } from "../lib/clockfmt.js";
import { useActiveTimer, useStore, useTasks, useTimerHistory } from "../lib/store.js";

const PHASE_LABEL = { work: "Focus", "short-break": "Short break", "long-break": "Long break" } as const;
const KIND_LABEL: Record<TimerKind, string> = { pomodoro: "Pomodoro", countdown: "Countdown", stopwatch: "Stopwatch" };

function loadCfg(): PomodoroConfig {
  try {
    return { ...DEFAULT_POMODORO, ...JSON.parse(localStorage.getItem("hz-pomo") ?? "{}") };
  } catch {
    return DEFAULT_POMODORO;
  }
}

export function FocusPage() {
  const store = useStore();
  const tasks = useTasks();
  const timer = useActiveTimer();
  const history = useTimerHistory();
  const now = useNow();
  const [kind, setKind] = useState<TimerKind>("pomodoro");
  const [taskId, setTaskId] = useState<string>("");
  const [minutes, setMinutes] = useState(25);
  const [cfg, setCfg] = useState<PomodoroConfig>(loadCfg);
  const [zen, setZen] = useState(false);
  const lastPhase = useRef<string | null>(null);
  const [ended, setEnded] = useState<{ taskId: string | null; credited: number } | null>(null);

  const open = tasks.filter(isOpen);
  const task = timer?.taskId ? tasks.find((t) => t.id === timer.taskId) : undefined;
  const v = timer ? timerView(timer, now) : null;

  // Chime on Pomodoro phase change or countdown finish (while the app is open).
  useEffect(() => {
    if (!timer || !v) return void (lastPhase.current = null);
    const key = timer.kind === "pomodoro" ? `${timer.id}:${v.phase}:${v.round}` : `${timer.id}:${v.finished}`;
    if (lastPhase.current && lastPhase.current !== key) {
      chime();
      if (timer.kind === "pomodoro") toast(v.phase === "work" ? `Break over. Round ${v.round}.` : `Time for a ${PHASE_LABEL[v.phase!].toLowerCase()}.`);
    }
    lastPhase.current = key;
  }, [timer, v?.phase, v?.round, v?.finished]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    document.body.classList.toggle("zen", zen && !!timer);
    return () => document.body.classList.remove("zen");
  }, [zen, timer]);

  useEffect(() => {
    if (!v || !timer) return;
    const shown = v.remainingMs ?? v.elapsedMs;
    const [h, m, s] = hms(shown, v.remainingMs != null ? "ceil" : "floor");
    document.title = `${h !== "00" ? h + ":" : ""}${m}:${s} · ${task?.title ?? KIND_LABEL[timer.kind]}`;
    return () => void (document.title = "Horizon");
  });

  const start = async () => {
    unlockAudio();
    try {
      localStorage.setItem("hz-pomo", JSON.stringify(cfg));
    } catch {
      /* ignore */
    }
    setEnded(null);
    await store.startTimer(kind, { taskId: taskId || null, plannedMs: kind === "countdown" ? minutes * 60_000 : null, pomodoro: kind === "pomodoro" ? cfg : null });
  };

  const stop = async () => {
    if (!timer) return;
    const { creditedMin } = await store.stopTimer(timer.id);
    setZen(false);
    setEnded({ taskId: timer.taskId, credited: creditedMin });
  };

  if (timer && v) {
    const display = v.remainingMs ?? v.elapsedMs;
    const [h, m, s] = hms(display, v.remainingMs != null ? "ceil" : "floor");
    const label = timer.kind === "pomodoro" ? `${PHASE_LABEL[v.phase!]} · round ${v.round}` : timer.kind === "countdown" ? (v.finished ? "Time's up" : "Countdown") : "Stopwatch";
    const remainingFrac = v.progress != null ? 1 - v.progress : null;
    return (
      <div className={`page focus${zen ? " focus--zen" : ""}`}>
        <div className="focus__stage">
          <div className="focus__art"><Orbit remaining={remainingFrac} /></div>
          <div className="focus__center">
            <p className={`focus__label${v.phase && v.phase !== "work" ? " is-break" : ""}`}>{label}{!v.running && " · paused"}</p>
            <p className="focus__time" aria-live="off">
              <span>{h}</span><i>:</i><span>{m}</span><i>:</i><span>{s}</span>
            </p>
            <p className="focus__units" aria-hidden><span>Hours</span><span>Minutes</span><span>Seconds</span></p>
            <p className="focus__task">{task ? task.title : "No task linked"}</p>
            {timer.kind !== "stopwatch" && <p className="muted small">Focused so far {hms(timer.kind === "pomodoro" ? v.workMs ?? 0 : v.elapsedMs).join(":")}</p>}
          </div>
        </div>
        <div className="focus__controls">
          {v.running ? (
            <button className="btn btn--primary" onClick={() => void store.pauseTimer(timer.id)}>Pause</button>
          ) : (
            <button className="btn btn--primary" onClick={() => (unlockAudio(), void store.resumeTimer(timer.id))}>Resume</button>
          )}
          {timer.kind === "countdown" && <button className="btn" onClick={() => void store.extendTimer(timer.id, 5 * 60_000)}>+5 min</button>}
          <button className="btn" onClick={() => void stop()}>Stop</button>
          <button className="btn btn--ghost" onClick={() => setZen((z) => !z)} aria-pressed={zen}>{zen ? "Exit distraction-free" : "Distraction-free"}</button>
        </div>
        {timer.kind === "countdown" && v.finished && (
          <div className="card focus__done" role="alert">
            <p>Countdown finished.</p>
            <div className="row-btns">
              {task && <button className="btn btn--primary" onClick={() => void stop().then(() => store.complete(task.id)).then(() => toast(`Completed “${task.title}”.`))}>Mark task complete</button>}
              <button className="btn" onClick={() => void store.extendTimer(timer.id, 10 * 60_000)}>Keep working (+10 min)</button>
              <button className="btn btn--ghost" onClick={() => void stop()}>Stop</button>
            </div>
          </div>
        )}
        {!zen && task?.deadlineAt && (
          <section className="card focus__deadline">
            <Countdown item={{ kind: "deadline", endAt: task.deadlineAt, completedAt: task.completedAt }} size="compact" label="Task deadline" />
          </section>
        )}
      </div>
    );
  }

  const endedTask = ended?.taskId ? tasks.find((t) => t.id === ended.taskId) : undefined;
  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">Focus</h1>
        <p className="muted">One task, one timer. Time is kept from timestamps, so it stays right through sleep, reloads and switching apps.</p>
      </header>

      {ended && (
        <div className="card focus__done" role="status">
          <p>Session ended{ended.credited ? `: ${ended.credited} min added to ${endedTask ? `“${endedTask.title}”` : "the task"}` : ""}.</p>
          {endedTask && endedTask.status !== "done" && (
            <div className="row-btns">
              <button className="btn btn--primary" onClick={() => void store.complete(endedTask.id).then(() => (toast(`Completed “${endedTask.title}”.`), setEnded(null)))}>Mark task complete</button>
              <button className="btn" onClick={() => (setTaskId(endedTask.id), setEnded(null), void start())}>Keep working</button>
            </div>
          )}
        </div>
      )}

      <section className="card focus__setup">
        <label className="field">
          <span>Task</span>
          <select value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            <option value="">No task, just a timer</option>
            {open.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </label>
        <div className="seg" role="tablist" aria-label="Timer type">
          {(["pomodoro", "countdown", "stopwatch"] as TimerKind[]).map((k) => (
            <button key={k} role="tab" aria-selected={kind === k} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>
          ))}
        </div>
        {kind === "pomodoro" && (
          <div className="pomo-cfg">
            <label className="field"><span>Focus (min)</span><input type="number" min={1} max={180} value={cfg.workMin} onChange={(e) => setCfg({ ...cfg, workMin: Math.max(1, Number(e.target.value) || 1) })} /></label>
            <label className="field"><span>Short break</span><input type="number" min={1} max={60} value={cfg.shortBreakMin} onChange={(e) => setCfg({ ...cfg, shortBreakMin: Math.max(1, Number(e.target.value) || 1) })} /></label>
            <label className="field"><span>Long break</span><input type="number" min={1} max={120} value={cfg.longBreakMin} onChange={(e) => setCfg({ ...cfg, longBreakMin: Math.max(1, Number(e.target.value) || 1) })} /></label>
            <label className="field"><span>Rounds before long</span><input type="number" min={1} max={12} value={cfg.roundsBeforeLong} onChange={(e) => setCfg({ ...cfg, roundsBeforeLong: Math.max(1, Number(e.target.value) || 1) })} /></label>
          </div>
        )}
        {kind === "countdown" && (
          <div className="presets">
            {[5, 15, 25, 45, 60, 90].map((n) => (
              <button key={n} aria-pressed={minutes === n} onClick={() => setMinutes(n)}>{n} min</button>
            ))}
            <label className="inline">Custom <input type="number" min={1} max={1440} value={minutes} onChange={(e) => setMinutes(Math.max(1, Number(e.target.value) || 1))} aria-label="Minutes" /> min</label>
          </div>
        )}
        <button className="btn btn--primary btn--big" onClick={() => void start()}><Icon name="focus" size={18} /> Start {KIND_LABEL[kind].toLowerCase()}</button>
        <p className="hint">Chimes play while Horizon is open. Alerts when it's closed arrive with notifications in Phase 6.</p>
      </section>

      <section>
        <h2 className="section">Session history</h2>
        {history.length === 0 ? (
          <div className="empty"><p>Finished sessions appear here.</p></div>
        ) : (
          <ul className="hist">
            {history.map((h) => {
              const hv = timerView(h, h.endedAt!);
              const t = tasks.find((x) => x.id === h.taskId);
              return (
                <li key={h.id}>
                  <span>{t?.title ?? "No task"}</span>
                  <span className="muted small">{KIND_LABEL[h.kind]}</span>
                  <span className="num">{hms(h.kind === "pomodoro" ? hv.workMs ?? 0 : hv.elapsedMs).join(":")}</span>
                  <span className="muted small">{new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(h.createdAt)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
