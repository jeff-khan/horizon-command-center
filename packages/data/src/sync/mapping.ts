/**
 * Row mapping between the app's local tables (camelCase, millisecond times)
 * and the cloud tables (snake_case, timestamptz). Kept deliberately generic:
 * a field named `somethingAt` is a timestamp; everything else maps by name.
 */
import type { SyncTable } from "../db.js";

/** Tables that sync, in push order (parents before children, for foreign keys). */
export const SYNC_TABLES = [
  "categories", "tasks", "brainDump", "routineTemplates", "routineActivities", "routineAssignments",
  "blocks", "subjects", "timers", "habits", "habitLogs", "goals", "studyPlans",
] as const satisfies readonly SyncTable[];
export type SyncedTable = (typeof SYNC_TABLES)[number];

export const SERVER_TABLE: Record<SyncedTable, string> = {
  categories: "categories",
  tasks: "tasks",
  brainDump: "brain_dump_items",
  routineTemplates: "routine_templates",
  routineActivities: "routine_activities",
  routineAssignments: "routine_assignments",
  blocks: "time_blocks",
  timers: "timer_sessions",
  habits: "habits",
  habitLogs: "habit_logs",
  goals: "goals",
  subjects: "subjects",
  studyPlans: "study_plans",
};

/** Timestamp fields that don't end in "At". */
const EXTRA_TIME = new Set(["runningSince"]);
/** Server columns the app doesn't keep. */
const SERVER_ONLY = new Set(["user_id", "updated_at", "version", "client_updated_at", "started_at", "config", "routine_activity_id", "source", "external_id"]);

const isTime = (k: string) => k.endsWith("At") || EXTRA_TIME.has(k);
const snake = (k: string) => k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
const camel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

export type ServerRow = Record<string, unknown> & { id: string; version: number; updated_at: string; client_updated_at: number };
export type LocalRow = Record<string, unknown> & { id: string; updatedAt: number; version: number };

/** Local row → columns to send. Never sends user_id (the server fills it from the sign-in) or version (the server counts). */
export function toServer(table: SyncedTable, row: LocalRow): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (k === "version") continue;
    if (k === "updatedAt") { out.client_updated_at = Math.round(v as number); continue; }
    out[snake(k)] = isTime(k) ? (v == null ? null : new Date(v as number).toISOString()) : v;
  }
  if (table === "timers") out.started_at = out.created_at;
  return out;
}

/** Server row → local row (version = the server's version). */
export function fromServer(_table: SyncedTable, row: Record<string, unknown>): LocalRow {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (SERVER_ONLY.has(k)) continue;
    const c = camel(k);
    out[c] = isTime(c) ? (v == null ? null : Date.parse(v as string)) : v;
  }
  out.updatedAt = Number(row.client_updated_at) || Date.parse(row.updated_at as string);
  out.version = Number(row.version);
  return out as LocalRow;
}

/** Fields where two devices disagreeing is worth telling the user about. */
export const IMPORTANT: Partial<Record<SyncedTable, string[]>> = {
  tasks: ["deadlineAt", "startAt", "status", "title"],
  blocks: ["startAt", "endAt"],
};

const SKIP_MERGE = new Set(["id", "version", "createdAt", "updatedAt", "deviceId"]);

export interface MergeConflict { field: string; kept: unknown; other: unknown }

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Three-way merge of one row. A field changed on only one side takes that
 * side's value; a field changed differently on both sides takes the newer
 * edit, and is reported if it's an important field.
 */
export function merge3(table: SyncedTable, base: LocalRow | null, local: LocalRow, remote: LocalRow): { row: LocalRow; conflicts: MergeConflict[] } {
  const localNewer = local.updatedAt >= remote.updatedAt;
  const out: Record<string, unknown> = { ...remote };
  const conflicts: MergeConflict[] = [];
  const keys = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const k of keys) {
    if (SKIP_MERGE.has(k)) continue;
    const l = local[k], r = remote[k];
    if (same(l, r)) continue;
    const lChanged = base ? !same(l, base[k]) : true;
    const rChanged = base ? !same(r, base[k]) : true;
    if (lChanged && !rChanged) out[k] = l;
    else if (rChanged && !lChanged) out[k] = r;
    else {
      out[k] = localNewer ? l : r;
      if (IMPORTANT[table]?.includes(k)) conflicts.push({ field: k, kept: out[k], other: localNewer ? r : l });
    }
  }
  out.id = remote.id;
  out.createdAt = remote.createdAt ?? local.createdAt;
  out.updatedAt = Math.max(local.updatedAt, remote.updatedAt);
  out.deviceId = localNewer ? local.deviceId : remote.deviceId;
  out.version = remote.version;
  return { row: out as LocalRow, conflicts };
}

/** Rows that mean the same thing even with different ids (made on two devices while offline). */
export function naturalKey(table: SyncedTable, r: Record<string, unknown>): string | null {
  if (r.deletedAt != null) return null;
  if (table === "habitLogs") return `${r.habitId}|${r.onDate}`;
  if (table === "routineAssignments") return r.onDate != null ? `d|${r.onDate}` : `w|${r.weekday}`;
  if (table === "categories") return `c|${String(r.name).trim().toLowerCase()}`;
  return null;
}
