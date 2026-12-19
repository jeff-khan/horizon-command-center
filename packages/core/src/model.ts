/**
 * Shared data model. Mirrors the Supabase schema (supabase/migrations).
 * All instants are epoch milliseconds (UTC). `null` = not set.
 */
import type { Criticality, Importance, PostponeConsequence, PriorityLevel } from "./priority.js";
import type { RecurrenceRule } from "./recurrence.js";

/** Columns every synced row carries. */
export interface SyncMeta {
  id: string;
  createdAt: number;
  updatedAt: number;
  /** Incremented on every local change. */
  version: number;
  /** Device that last wrote the row. */
  deviceId: string;
  deletedAt: number | null;
}

export type TaskStatus = "inbox" | "pending" | "active" | "waiting" | "parked" | "done" | "archived";
export type Effort = "light" | "moderate" | "heavy";
export type Cognitive = "low" | "medium" | "high";
export type Flexibility = "fixed" | "deadline" | "flexible";
export type ReminderMode = "none" | "notify" | "voice" | "alarm" | "voice-alarm";

export interface ReminderConfig {
  id: string;
  /** Minutes before the anchor (start, or deadline if no start). 0 = at the time. */
  offsetMin: number;
  anchor: "start" | "deadline";
  mode: ReminderMode;
  /** Repeat every N minutes until acknowledged (0 = no repeat). */
  repeatEveryMin: number;
  repeatCount: number;
  escalate: boolean;
  message: string | null;
}

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

export interface Task extends SyncMeta {
  title: string;
  description: string;
  notes: string;
  categoryId: string | null;
  tags: string[];
  importance: Importance;
  priorityOverride: PriorityLevel | null;
  deadlineCriticality: Criticality;
  postponeConsequence: PostponeConsequence;
  effort: Effort;
  cognitive: Cognitive;
  flexibility: Flexibility;
  startAt: number | null;
  deadlineAt: number | null;
  estimateMin: number | null;
  actualMin: number;
  status: TaskStatus;
  completedAt: number | null;
  subtasks: Subtask[];
  dependsOn: string[];
  recurrence: RecurrenceRule | null;
  /** For a recurring series: id of the first task in the series. */
  seriesId: string | null;
  reminders: ReminderConfig[];
  postponeCount: number;
  /** Waiting-for: who/what this task waits on. */
  waitingFor: string | null;
  contextGroup: string | null;
}

export interface Category extends SyncMeta {
  name: string;
  color: string;
  icon: string;
  /** Default safety buffer for deadlines in this category (minutes). */
  bufferMin: number;
  sort: number;
}

export interface BrainDumpItem extends SyncMeta {
  text: string;
  via: "keyboard" | "voice";
  convertedTaskId: string | null;
}

export const DEFAULT_CATEGORIES: { name: string; color: string; icon: string }[] = [
  { name: "University", color: "#7A2E3A", icon: "book" },
  { name: "Projects", color: "#B5432A", icon: "layers" },
  { name: "Programming", color: "#D9714A", icon: "code" },
  { name: "Learning", color: "#E8A55B", icon: "spark" },
  { name: "Personal", color: "#A86A1F", icon: "user" },
  { name: "Competitions", color: "#4A1A22", icon: "flag" },
  { name: "Health and Routine", color: "#8E7A4A", icon: "leaf" },
  { name: "Other", color: "#7A5F58", icon: "dot" },
];

let fallbackCounter = 0;
/** RFC 4122 v4 UUID; client-generated so offline creates never collide. */
export function newId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  fallbackCounter++;
  return `00000000-0000-4000-8000-${(Date.now() + fallbackCounter).toString(16).padStart(12, "0").slice(-12)}`;
}

export function newTask(partial: Partial<Task> & { title: string }, now: number, deviceId: string): Task {
  return {
    id: newId(),
    createdAt: now,
    updatedAt: now,
    version: 1,
    deviceId,
    deletedAt: null,
    description: "",
    notes: "",
    categoryId: null,
    tags: [],
    importance: 4,
    priorityOverride: null,
    deadlineCriticality: "low",
    postponeConsequence: "none",
    effort: "moderate",
    cognitive: "medium",
    flexibility: "deadline",
    startAt: null,
    deadlineAt: null,
    estimateMin: null,
    actualMin: 0,
    status: "pending",
    completedAt: null,
    subtasks: [],
    dependsOn: [],
    recurrence: null,
    seriesId: null,
    reminders: [],
    postponeCount: 0,
    waitingFor: null,
    contextGroup: null,
    ...partial,
  };
}
