import { blockers, deadlineRisk, subtaskProgress, type Category, type PriorityResult, type Task } from "@horizon/core";
import { Countdown, appClock } from "@horizon/ui";
import { bufferFor } from "../lib/planning.js";
import { useStore } from "../lib/store.js";
import { Icon } from "./Icon.js";
import { toast } from "./Toast.js";

export function TaskRow({ task, priority, all, cats, onOpen }: { task: Task; priority?: PriorityResult; all: Task[]; cats: Category[]; onOpen: (id: string) => void }) {
  const store = useStore();
  const cat = cats.find((c) => c.id === task.categoryId);
  const blocked = blockers(task, all);
  const sp = subtaskProgress(task);
  const done = task.status === "done";
  const risk = !done && task.deadlineAt != null ? deadlineRisk(task, appClock.now(), bufferFor(cats)(task)) : null;
  const toggle = async () => {
    if (done) {
      await store.reopen(task.id);
      return;
    }
    if (blocked.length) {
      toast(`Waiting on “${blocked[0]!.title}” first.`);
      return;
    }
    const { next } = await store.complete(task.id);
    toast(next ? `Done. Next “${task.title}” is scheduled.` : `Done: “${task.title}”.`, { label: "Undo", run: () => void store.reopen(task.id) });
  };
  return (
    <li className={`trow${done ? " trow--done" : ""}`}>
      <button className="check" aria-label={done ? `Mark “${task.title}” not done` : `Complete “${task.title}”`} aria-pressed={done} onClick={() => void toggle()} disabled={!done && blocked.length > 0} title={blocked.length ? `Waiting on ${blocked.map((b) => b.title).join(", ")}` : undefined}>
        {done && <Icon name="check" size={14} />}
        {!done && blocked.length > 0 && <Icon name="lock" size={13} />}
      </button>
      <button className="trow__main" onClick={() => onOpen(task.id)}>
        <span className="trow__title">{task.title}</span>
        <span className="trow__meta">
          {cat && <span className="cat"><i style={{ background: cat.color }} />{cat.name}</span>}
          {priority && <span className={`pill pill--${priority.level}`}>{priority.level}</span>}
          {sp.total > 0 && <span>{sp.done}/{sp.total} steps</span>}
          {task.recurrence && <Icon name="repeat" size={14} label="Repeats" />}
          {task.estimateMin ? <span>~{task.estimateMin} min</span> : null}
          {blocked.length > 0 && <span className="muted">blocked</span>}
          {risk && (risk.level === "at-risk" || risk.level === "start-soon") && <span className={`risk risk--${risk.level}`} title={risk.message}>{risk.level === "at-risk" ? "at risk" : "start soon"}</span>}
        </span>
      </button>
      {(task.deadlineAt || task.startAt) && (
        <div className="trow__cd">
          <Countdown item={{ kind: "deadline", startAt: task.startAt, endAt: task.deadlineAt, completedAt: task.completedAt }} size="compact" />
        </div>
      )}
    </li>
  );
}
