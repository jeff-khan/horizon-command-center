import Dexie, { type Table } from "dexie";
import type { BrainDumpItem, Category, RoutineActivity, RoutineAssignment, RoutineTemplate, Task, TimeBlock, TimerRecord } from "@horizon/core";

export type TimerSession = TimerRecord & { updatedAt: number; version: number; deviceId: string; deletedAt: number | null };

export type SyncTable = "tasks" | "categories" | "brainDump" | "timers" | "blocks" | "routineTemplates" | "routineActivities" | "routineAssignments";

/** One pending change waiting to be pushed to the cloud (Phase 8). */
export interface OutboxEntry {
  seq?: number;
  table: SyncTable;
  rowId: string;
  version: number;
  at: number;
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
  outbox!: Table<OutboxEntry, number>;
  meta!: Table<MetaRow, string>;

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
  }
}
