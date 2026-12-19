import { useMemo } from "react";
import { TaskRow } from "../components/TaskRow.js";
import { useCategories, useStore, useTasks } from "../lib/store.js";
import { toast } from "../components/Toast.js";

export function CompletedPage({ onOpen }: { onOpen: (id: string) => void }) {
  const tasks = useTasks();
  const cats = useCategories();
  const store = useStore();
  const groups = useMemo(() => {
    const done = tasks.filter((t) => t.status === "done" || t.status === "archived").sort((a, b) => (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt));
    const m = new Map<string, typeof done>();
    for (const t of done) {
      const k = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(t.completedAt ?? t.updatedAt);
      m.set(k, [...(m.get(k) ?? []), t]);
    }
    return [...m.entries()];
  }, [tasks]);
  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">Completed</h1>
        <p className="muted">Finished and archived tasks. Nothing here is ever deleted automatically.</p>
      </header>
      {groups.length === 0 && <div className="empty"><p>Completed tasks will collect here.</p></div>}
      {groups.map(([day, items]) => (
        <section key={day}>
          <h2 className="section">{day}</h2>
          <ul className="tlist">
            {items.map((t) =>
              t.status === "archived" ? (
                <li className="trow trow--done" key={t.id}>
                  <span className="check" aria-hidden />
                  <button className="trow__main" onClick={() => onOpen(t.id)}><span className="trow__title">{t.title}</span><span className="trow__meta">Archived</span></button>
                  <button className="btn btn--ghost" onClick={() => void store.updateTask(t.id, { status: "pending" }).then(() => toast("Moved back to pending."))}>Restore</button>
                </li>
              ) : (
                <TaskRow key={t.id} task={t} all={tasks} cats={cats} onOpen={onOpen} />
              ),
            )}
          </ul>
        </section>
      ))}
    </div>
  );
}
