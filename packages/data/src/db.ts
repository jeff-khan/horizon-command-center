import Dexie, { type Table } from "dexie";
import type { BrainDumpItem, Category, Task } from "@horizon/core";

/** One pending change waiting to be pushed to the cloud (Phase 8). */
export interface OutboxEntry {
  seq?: number;
  table: "tasks" | "categories" | "brainDump";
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
  }
}
