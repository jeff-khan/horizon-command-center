import { useMemo } from "react";
import { isOpen, priorityOf } from "@horizon/core";
import { useNow } from "@horizon/ui";
import { TaskRow } from "../components/TaskRow.js";
import { boundaryKey } from "../lib/useBoundary.js";
import { useCategories, useTasks } from "../lib/store.js";

const DAY = 86400_000;
const BANDS = [
  { key: "overdue", label: "Overdue", from: -Infinity, to: 0 },
  { key: "7", label: "Next 7 days", from: 0, to: 7 * DAY },
  { key: "14", label: "8 to 14 days", from: 7 * DAY, to: 14 * DAY },
  { key: "30", label: "15 to 30 days", from: 14 * DAY, to: 30 * DAY },
  { key: "later", label: "Later", from: 30 * DAY, to: Infinity },
];

export function DeadlinesPage({ onOpen }: { onOpen: (id: string) => void }) {
  const tasks = useTasks();
  const cats = useCategories();
  const now = useNow();
  const key = boundaryKey(tasks, now);
  const groups = useMemo(() => {
    const t = now;
    const dated = tasks.filter((x) => isOpen(x) && x.deadlineAt != null).sort((a, b) => a.deadlineAt! - b.deadlineAt!);
    return BANDS.map((b) => ({ ...b, items: dated.filter((x) => x.deadlineAt! - t >= b.from && x.deadlineAt! - t < b.to) }));
  }, [tasks, key]);
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">Deadline radar</h1>
        <p className="muted">Every open task with a deadline, nearest first, with a live countdown.</p>
      </header>
      <div className="radar" aria-hidden>
        {groups.slice(0, 4).map((g) => (
          <div key={g.key} className={`radar__band radar__band--${g.key}`}>
            <strong>{g.items.length}</strong>
            <span>{g.label}</span>
          </div>
        ))}
      </div>
      {total === 0 && <div className="empty"><p>No deadlines set. Add one to a task to see it here.</p></div>}
      {groups.map((g) =>
        g.items.length ? (
          <section key={g.key}>
            <h2 className="section">{g.label}</h2>
            <ul className="tlist">
              {g.items.map((t) => <TaskRow key={t.id} task={t} priority={priorityOf(t, tasks, now)} all={tasks} cats={cats} onOpen={onOpen} />)}
            </ul>
          </section>
        ) : null,
      )}
    </div>
  );
}
