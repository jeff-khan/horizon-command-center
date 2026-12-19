import { go, type Route } from "./router.js";

/** Extensible command registry for the Ctrl+K palette. Add an entry to add a command. */
export interface Command {
  id: string;
  title: string;
  keywords?: string;
  hint?: string;
  run: () => void;
}

export const taskViewRequest: { filter: "all" | "pending" | "overdue" | null; text: string | null } = { filter: null, text: null };
export function openTasks(filter: "all" | "pending" | "overdue", text: string | null = null) {
  taskViewRequest.filter = filter;
  taskViewRequest.text = text;
  go("tasks");
  dispatchEvent(new Event("hz-task-view"));
}

const nav = (id: string, title: string, route: Route, keywords = ""): Command => ({ id, title, keywords, run: () => go(route) });

export const COMMANDS: Command[] = [
  { id: "pending", title: "Show pending tasks", keywords: "open todo list", run: () => openTasks("pending") },
  { id: "overdue", title: "Show overdue tasks", keywords: "late missed", run: () => openTasks("overdue") },
  nav("deadlines", "Show upcoming deadlines", "deadlines", "due radar"),
  nav("now", "What should I do now?", "home", "recommend next suggest"),
  nav("today", "Show today's schedule", "today", "agenda day"),
  nav("calendar", "Open calendar", "calendar", "month week"),
  nav("free", "Open free time manager", "free-time", "gap available"),
  nav("focus", "Start focus session", "focus", "pomodoro timer stopwatch countdown"),
  nav("dump", "Open brain dump", "brain-dump", "ideas inbox capture"),
  nav("done", "Show completed tasks", "completed", "history finished"),
  nav("settings", "Open settings", "settings", "preferences theme"),
];

export function matchCommands(q: string): Command[] {
  const s = q.trim().toLowerCase();
  if (!s) return COMMANDS;
  return COMMANDS.filter((c) => `${c.title} ${c.keywords ?? ""}`.toLowerCase().split(/\s+/).some((w) => w.startsWith(s)) || c.title.toLowerCase().includes(s));
}
