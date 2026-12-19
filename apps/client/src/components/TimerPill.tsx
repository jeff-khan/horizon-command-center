import { timerView } from "@horizon/core";
import { useNow } from "@horizon/ui";
import { hms } from "../lib/clockfmt.js";
import { go } from "../lib/router.js";
import { useActiveTimer, useTasks } from "../lib/store.js";

/** Small always-visible indicator of the running timer. */
export function TimerPill() {
  const timer = useActiveTimer();
  const tasks = useTasks();
  const now = useNow();
  if (!timer) return null;
  const v = timerView(timer, now);
  const [h, m, s] = hms(v.remainingMs ?? v.elapsedMs, v.remainingMs != null ? "ceil" : "floor");
  const task = tasks.find((t) => t.id === timer.taskId);
  return (
    <button className={`timer-pill${v.running ? "" : " is-paused"}`} onClick={() => go("focus")} aria-label={`Timer ${h}:${m}:${s}${task ? `, ${task.title}` : ""}. Open focus.`}>
      <span className="timer-pill__dot" />
      <span className="num">{h}:{m}:{s}</span>
      {task && <span className="timer-pill__task">{task.title}</span>}
    </button>
  );
}
