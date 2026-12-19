import { useEffect, useMemo, useState } from "react";
import { filterTasks, type DeadlineFilter, type PriorityLevel, type SortKey, type TaskStatus } from "@horizon/core";
import { useNow } from "@horizon/ui";
import { TaskRow } from "../components/TaskRow.js";
import { Icon } from "../components/Icon.js";
import { taskViewRequest } from "../lib/commands.js";
import { dayBounds } from "../lib/format.js";
import { boundaryKey } from "../lib/useBoundary.js";
import { useCategories, useTasks } from "../lib/store.js";

type View = "pending" | "overdue" | "waiting" | "parked" | "all";
const VIEWS: { v: View; l: string }[] = [
  { v: "pending", l: "Pending" },
  { v: "overdue", l: "Overdue" },
  { v: "waiting", l: "Waiting" },
  { v: "parked", l: "Parked" },
  { v: "all", l: "Everything" },
];

export function TasksPage({ onOpen, onQuickAdd }: { onOpen: (id: string) => void; onQuickAdd: () => void }) {
  const tasks = useTasks();
  const cats = useCategories();
  const now = useNow();
  const [view, setView] = useState<View>("pending");
  const [text, setText] = useState("");
  const [cat, setCat] = useState("");
  const [prio, setPrio] = useState<PriorityLevel | "">("");
  const [deadline, setDeadline] = useState<DeadlineFilter>("any");
  const [sort, setSort] = useState<SortKey>("priority");

  useEffect(() => {
    const apply = () => {
      if (taskViewRequest.filter) {
        setView(taskViewRequest.filter === "all" ? "all" : taskViewRequest.filter);
        setText(taskViewRequest.text ?? "");
        taskViewRequest.filter = null;
      }
    };
    apply();
    addEventListener("hz-task-view", apply);
    return () => removeEventListener("hz-task-view", apply);
  }, []);

  const key = boundaryKey(tasks, now);
  const rows = useMemo(() => {
    const t = now;
    const statuses: TaskStatus[] | undefined =
      view === "waiting" ? ["waiting"] : view === "parked" ? ["parked"] : view === "all" ? ["inbox", "pending", "active", "waiting", "parked", "done"] : ["inbox", "pending", "active"];
    return filterTasks(
      tasks,
      { text, statuses, categoryIds: cat ? [cat] : undefined, priorities: prio ? [prio] : undefined, deadline: view === "overdue" ? "overdue" : deadline },
      t,
      dayBounds(t),
      sort,
    );
  }, [tasks, view, text, cat, prio, deadline, sort, key]);

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">All tasks</h1>
        <button className="btn btn--primary" onClick={onQuickAdd}><Icon name="plus" size={16} /> New task</button>
      </header>
      <div className="seg" role="tablist" aria-label="Which tasks">
        {VIEWS.map((x) => (
          <button key={x.v} role="tab" aria-selected={view === x.v} onClick={() => setView(x.v)}>{x.l}</button>
        ))}
      </div>
      <div className="filters">
        <label className="search">
          <Icon name="search" size={18} />
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search titles, notes, tags, subtasks" aria-label="Search tasks" />
        </label>
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
          <option value="">All categories</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={prio} onChange={(e) => setPrio(e.target.value as PriorityLevel | "")} aria-label="Priority">
          <option value="">Any priority</option><option value="critical">Critical</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
        </select>
        <select value={deadline} onChange={(e) => setDeadline(e.target.value as DeadlineFilter)} aria-label="Deadline" disabled={view === "overdue"}>
          <option value="any">Any deadline</option><option value="today">Due today</option><option value="week">Due in 7 days</option><option value="none">No deadline</option>
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort">
          <option value="priority">Sort by priority</option><option value="deadline">Sort by deadline</option><option value="created">Newest first</option><option value="title">A to Z</option>
        </select>
      </div>
      {rows.length === 0 ? (
        <div className="empty">
          <p>{tasks.length === 0 ? "No tasks yet." : "Nothing matches these filters."}</p>
          {tasks.length === 0 && <button className="btn" onClick={onQuickAdd}>Add your first task</button>}
        </div>
      ) : (
        <>
          <p className="muted small">{rows.length} task{rows.length === 1 ? "" : "s"}</p>
          <ul className="tlist">
            {rows.map((r) => <TaskRow key={r.task.id} task={r.task} priority={r.priority} all={tasks} cats={cats} onOpen={onOpen} />)}
          </ul>
        </>
      )}
    </div>
  );
}
