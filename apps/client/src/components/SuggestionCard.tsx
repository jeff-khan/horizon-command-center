import type { Suggestion } from "@horizon/core";
import { useStore } from "../lib/store.js";
import { feedback } from "../lib/planning.js";
import { go } from "../lib/router.js";
import { unlockAudio } from "../lib/chime.js";
import { toast } from "./Toast.js";

/** One recommendation with its actions. `slotStart` lets "Schedule" place it in a future gap. */
export function SuggestionCard({ s, slotStart, now, compact, laterStart }: { s: Suggestion; slotStart: number; now: number; compact?: boolean; laterStart?: (minutes: number) => number | null }) {
  const store = useStore();
  const startNow = async () => {
    unlockAudio();
    await store.startTimer("countdown", { taskId: s.taskId, plannedMs: s.minutes * 60_000 });
    go("focus");
  };
  const schedule = async (at: number = slotStart) => {
    if (!s.taskId) return;
    await store.updateTask(s.taskId, { startAt: at });
    toast(`Scheduled “${s.title}” for ${new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(at)}.`, { label: "Undo", run: () => void store.updateTask(s.taskId!, { startAt: null }) });
  };
  const scheduleLater = async () => {
    const at = laterStart?.(s.minutes);
    if (at == null) return toast("No later free gap fits it in the next week. Open the task to pick a time.");
    await schedule(at);
  };
  const isNow = slotStart <= now + 60_000;
  return (
    <article className={`sugg${compact ? " sugg--compact" : ""}`} data-kind={s.kind}>
      <div className="sugg__head">
        <h3 className="sugg__title">{s.title}</h3>
        <span className="sugg__min num">{s.minutes} min{s.fit === "partial" ? " session" : ""}</span>
      </div>
      <p className="sugg__why">{s.reason}</p>
      <div className="sugg__actions">
        {s.kind === "task" && isNow && <button className="btn btn--primary" onClick={() => void startNow()}>Start now</button>}
        {s.kind === "task" && !isNow && <button className="btn btn--primary" onClick={() => void schedule()}>Schedule then</button>}
        {s.kind === "task" && isNow && laterStart && <button className="btn" onClick={() => void scheduleLater()}>Schedule for later</button>}
        {s.kind === "break" && isNow && <button className="btn btn--primary" onClick={() => void store.startTimer("countdown", { plannedMs: s.minutes * 60_000 }).then(() => go("focus"))}>Start break timer</button>}
        {s.kind === "review" && <button className="btn btn--primary" onClick={() => go("tasks")}>Open tasks</button>}
        {s.taskId && <button className="btn btn--ghost" onClick={() => (feedback.saveForLater(s.taskId!), toast("Saved for later."))}>Save for later</button>}
        {s.taskId && isNow && <button className="btn btn--ghost" onClick={() => (feedback.snooze(s.taskId!, now + 30 * 60_000), toast("Snoozed for 30 minutes."))}>Snooze</button>}
        {s.taskId && <button className="btn btn--ghost" onClick={() => feedback.reject(s.taskId!)}>Not today</button>}
      </div>
    </article>
  );
}
