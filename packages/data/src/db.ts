import Dexie, { type Table } from "dexie";
import type { BrainDumpItem, Category, Delivery, Goal, Habit, HabitLog, StudyPlan, Subject, RoutineActivity, RoutineAssignment, RoutineTemplate, Task, TimeBlock, TimerRecord } from "@horizon/core";

export type TimerSession = TimerRecord & { updatedAt: number; version: number; deviceId: string; deletedAt: number | null };

export type SyncTable = "tasks" | "categories" | "brainDump" | "timers" | "blocks" | "routineTemplates" | "routineActivities" | "routineAssignments" | "deliveries" | "habits" | "habitLogs" | "goals" | "subjects" | "studyPlans";

/** One pending change waiting to be pushed to the cloud (Phase 8). */
export interface OutboxEntry {
  seq?: number;
  table: SyncTable;
  rowId: string;
  version: number;
  at: number;
}

/** What this device last saw of a row on the server: its version and contents (for 3-way merges). */
export interface SyncStateRow {
  /** `${table}:${id}` */
  key: string;
  serverVersion: number;
  base: Record<string, unknown>;
}

/** A field two devices changed differently; the newer edit was kept and the user can switch. */
export interface ConflictRow {
  id: string;
  at: number;
  table: SyncTable;
  rowId: string;
  field: string;
  title: string;
  kept: unknown;
  other: unknown;
  resolved: boolean;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export class HorizonDB extends Dexie {
  tasks!: Table<Task, string>;
  categories!: Table<Category, string>;
  brainDump!: Table<BrainDumpItem, string>;
  timers!: Table<TimerSession, string>;
  blocks!: Table<TimeBlock, string>;
  routineTemplates!: Table<RoutineTemplate, string>;
  routineActivities!: Table<RoutineActivity, string>;
  routineAssignments!: Table<RoutineAssignment, string>;
  deliveries!: Table<Delivery, string>;
  habits!: Table<Habit, string>;
  habitLogs!: Table<HabitLog, string>;
  goals!: Table<Goal, string>;
  subjects!: Table<Subject, string>;
  studyPlans!: Table<StudyPlan, string>;
  outbox!: Table<OutboxEntry, number>;
  meta!: Table<MetaRow, string>;
  syncState!: Table<SyncStateRow, string>;
  conflicts!: Table<ConflictRow, string>;

  constructor(name = "horizon") {
    super(name);
    this.version(1).stores({
      tasks: "id, status, deadlineAt, startAt, categoryId, updatedAt, deletedAt, seriesId",
      categories: "id, sort, deletedAt",
      brainDump: "id, createdAt, deletedAt",
      outbox: "++seq, table, rowId",
      meta: "key",
    });
    this.version(2).stores({
      timers: "id, taskId, createdAt, endedAt, deletedAt",
    });
    this.version(3).stores({
      blocks: "id, startAt, seriesId, deletedAt",
      routineTemplates: "id, deletedAt",
      routineActivities: "id, templateId, deletedAt",
      routineAssignments: "id, templateId, weekday, onDate, deletedAt",
    });
    this.version(4).stores({
      deliveries: "id, instanceKey, sourceId, firedAt",
    });
    this.version(5).stores({
      habits: "id, sort, deletedAt",
      habitLogs: "id, habitId, onDate, [habitId+onDate], deletedAt",
      goals: "id, deletedAt",
    });
    this.version(6).stores({
      syncState: "key",
      conflicts: "id, at, resolved",
    });
    this.version(7).stores({
      subjects: "id, sort, deletedAt",
      studyPlans: "id, onDate, subjectId, deletedAt",
      timers: "id, taskId, subjectId, createdAt, endedAt, deletedAt",
    });
  }
}
