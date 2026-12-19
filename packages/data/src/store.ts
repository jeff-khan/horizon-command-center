/**
 * Local-first repository. Every write lands in IndexedDB first (works offline)
 * and records an outbox entry that the sync engine will push later.
 */
import {
  DEFAULT_CATEGORIES,
  completeTask,
  newId,
  newTask,
  reopenTask,
  touch,
  validateTask,
  type BrainDumpItem,
  type Category,
  type Task,
  type ValidationError,
  type PomodoroConfig,
  type TimerKind,
  type TimerRecord,
  creditedMinutes,
  extendCountdown,
  pauseTimer,
  resumeTimer,
  startTimer,
  stopTimer,
} from "@horizon/core";
import { HorizonDB, type TimerSession } from "./db.js";

export class ValidationFailed extends Error {
  constructor(public errors: ValidationError[]) {
    super(errors.map((e) => e.message).join(" "));
  }
}

export interface StoreOptions {
  now?: () => number;
  timeZone?: () => string;
}

export class Store {
  readonly db: HorizonDB;
  private deviceIdCache: string | null = null;
  private now: () => number;
  private tz: () => string;

  constructor(db: HorizonDB, opts: StoreOptions = {}) {
    this.db = db;
    this.now = opts.now ?? (() => Date.now());
    this.tz = opts.timeZone ?? (() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  }

  /** Stable per-install device id. */
  async deviceId(): Promise<string> {
    if (this.deviceIdCache) return this.deviceIdCache;
    const row = await this.db.meta.get("deviceId");
    if (row) return (this.deviceIdCache = row.value as string);
    const id = newId();
    await this.db.meta.put({ key: "deviceId", value: id });
    return (this.deviceIdCache = id);
  }

  /** Seed default categories once. */
  async ensureDefaults(): Promise<void> {
    const dev = await this.deviceId();
    await this.db.transaction("rw", this.db.categories, this.db.outbox, this.db.meta, async () => {
      const seeded = await this.db.meta.get("seeded");
      if (seeded) return;
      const now = this.now();
      const rows: Category[] = DEFAULT_CATEGORIES.map((c, i) => ({
        ...c,
        id: newId(),
        createdAt: now,
        updatedAt: now,
        version: 1,
        deviceId: dev,
        deletedAt: null,
        bufferMin: 60,
        sort: i,
      }));
      await this.db.categories.bulkPut(rows);
      await this.db.outbox.bulkAdd(rows.map((r) => ({ table: "categories" as const, rowId: r.id, version: 1, at: now })));
      await this.db.meta.put({ key: "seeded", value: true });
    });
  }

  // ---------- tasks ----------

  async allTasks(): Promise<Task[]> {
    return (await this.db.tasks.toArray()).filter((t) => t.deletedAt == null);
  }

  async getTask(id: string): Promise<Task | undefined> {
    const t = await this.db.tasks.get(id);
    return t && t.deletedAt == null ? t : undefined;
  }

  async createTask(partial: Partial<Task> & { title: string }): Promise<Task> {
    const dev = await this.deviceId();
    const t = newTask({ ...partial, title: partial.title.trim() }, this.now(), dev);
    await this.saveValidated(t);
    return t;
  }

  /** Apply a patch to a task (validated). */
  async updateTask(id: string, patch: Partial<Task>): Promise<Task> {
    const dev = await this.deviceId();
    const cur = await this.getTask(id);
    if (!cur) throw new Error("Task not found");
    const next = touch({ ...cur, ...patch, id: cur.id, createdAt: cur.createdAt }, this.now(), dev);
    await this.saveValidated(next);
    return next;
  }

  async complete(id: string): Promise<{ done: Task; next: Task | null }> {
    const dev = await this.deviceId();
    const cur = await this.getTask(id);
    if (!cur) throw new Error("Task not found");
    const res = completeTask(cur, this.now(), dev, this.tz());
    await this.db.transaction("rw", this.db.tasks, this.db.outbox, async () => {
      await this.write("tasks", res.done);
      if (res.next) await this.write("tasks", res.next);
    });
    return res;
  }

  async reopen(id: string): Promise<Task> {
    const dev = await this.deviceId();
    const cur = await this.getTask(id);
    if (!cur) throw new Error("Task not found");
    const t = reopenTask(cur, this.now(), dev);
    await this.write("tasks", t);
    return t;
  }

  async archive(id: string): Promise<Task> {
    return this.updateTask(id, { status: "archived" });
  }

  /** Soft delete (kept for sync and undo). Also removes it from other tasks' dependencies. */
  async deleteTask(id: string): Promise<void> {
    const dev = await this.deviceId();
    const now = this.now();
    await this.db.transaction("rw", this.db.tasks, this.db.outbox, async () => {
      const cur = await this.db.tasks.get(id);
      if (!cur) return;
      await this.write("tasks", touch({ ...cur, deletedAt: now }, now, dev));
      const dependents = (await this.db.tasks.toArray()).filter((t) => t.deletedAt == null && t.dependsOn.includes(id));
      for (const d of dependents) await this.write("tasks", touch({ ...d, dependsOn: d.dependsOn.filter((x) => x !== id) }, now, dev));
    });
  }

  async restoreTask(id: string): Promise<void> {
    const dev = await this.deviceId();
    const cur = await this.db.tasks.get(id);
    if (!cur) return;
    await this.write("tasks", touch({ ...cur, deletedAt: null }, this.now(), dev));
  }

  // ---------- categories ----------

  async categories(): Promise<Category[]> {
    return (await this.db.categories.orderBy("sort").toArray()).filter((c) => c.deletedAt == null);
  }

  async upsertCategory(c: Partial<Category> & { name: string }): Promise<Category> {
    const dev = await this.deviceId();
    const now = this.now();
    const existing = c.id ? await this.db.categories.get(c.id) : undefined;
    const count = await this.db.categories.count();
    const row: Category = existing
      ? touch({ ...existing, ...c }, now, dev)
      : { id: newId(), createdAt: now, updatedAt: now, version: 1, deviceId: dev, deletedAt: null, color: "#7A5F58", icon: "dot", bufferMin: 60, sort: count, ...c };
    await this.write("categories", row);
    return row;
  }

  // ---------- brain dump ----------

  async brainDump(): Promise<BrainDumpItem[]> {
    return (await this.db.brainDump.orderBy("createdAt").reverse().toArray()).filter((b) => b.deletedAt == null && !b.convertedTaskId);
  }

  async capture(text: string, via: "keyboard" | "voice" = "keyboard"): Promise<BrainDumpItem> {
    const dev = await this.deviceId();
    const now = this.now();
    const row: BrainDumpItem = { id: newId(), createdAt: now, updatedAt: now, version: 1, deviceId: dev, deletedAt: null, text: text.trim(), via, convertedTaskId: null };
    if (!row.text) throw new ValidationFailed([{ field: "title", message: "Nothing to capture." }]);
    await this.write("brainDump", row);
    return row;
  }

  /** Turn a captured item into a task; the item is kept, linked to the task. */
  async convertToTask(itemId: string, partial: Partial<Task> & { title: string }): Promise<Task> {
    const item = await this.db.brainDump.get(itemId);
    if (!item) throw new Error("Item not found");
    const task = await this.createTask({ notes: item.text, ...partial });
    const dev = await this.deviceId();
    await this.write("brainDump", touch({ ...item, convertedTaskId: task.id }, this.now(), dev));
    return task;
  }

  async discardCapture(itemId: string): Promise<void> {
    const item = await this.db.brainDump.get(itemId);
    if (!item) return;
    const dev = await this.deviceId();
    await this.write("brainDump", touch({ ...item, deletedAt: this.now() }, this.now(), dev));
  }

  // ---------- timers ----------

  /** The one running or paused timer, if any. */
  async activeTimer(): Promise<TimerSession | undefined> {
    const all = await this.db.timers.toArray();
    return all.filter((t) => t.deletedAt == null && t.endedAt == null).sort((a, b) => b.createdAt - a.createdAt)[0];
  }

  async timerHistory(limit = 50): Promise<TimerSession[]> {
    const all = await this.db.timers.orderBy("createdAt").reverse().toArray();
    return all.filter((t) => t.deletedAt == null && t.endedAt != null).slice(0, limit);
  }

  /** Start a timer. Any other active timer is stopped first (one focus at a time). */
  async startTimer(kind: TimerKind, opts: { taskId?: string | null; plannedMs?: number | null; pomodoro?: PomodoroConfig | null } = {}): Promise<TimerSession> {
    const existing = await this.activeTimer();
    if (existing) await this.stopTimer(existing.id);
    const dev = await this.deviceId();
    const now = this.now();
    const rec: TimerSession = { ...startTimer(newId(), kind, now, opts), updatedAt: now, version: 1, deviceId: dev, deletedAt: null };
    await this.write("timers", rec);
    if (rec.taskId) {
      const task = await this.getTask(rec.taskId);
      if (task && task.status !== "active") await this.write("tasks", touch({ ...task, status: "active" as const }, now, dev));
    }
    return rec;
  }

  private async changeTimer(id: string, fn: (t: TimerRecord, now: number) => TimerRecord): Promise<TimerSession> {
    const cur = await this.db.timers.get(id);
    if (!cur) throw new Error("Timer not found");
    const dev = await this.deviceId();
    const now = this.now();
    const next = touch({ ...cur, ...fn(cur, now) }, now, dev) as TimerSession;
    await this.write("timers", next);
    return next;
  }

  pauseTimer(id: string) { return this.changeTimer(id, pauseTimer); }
  resumeTimer(id: string) { return this.changeTimer(id, resumeTimer); }
  extendTimer(id: string, byMs: number) { return this.changeTimer(id, (t) => extendCountdown(t, byMs)); }

  /** Stop a timer and credit focused minutes to its task. */
  async stopTimer(id: string): Promise<{ timer: TimerSession; creditedMin: number }> {
    const cur = await this.db.timers.get(id);
    if (!cur) throw new Error("Timer not found");
    const now = this.now();
    const credited = cur.endedAt == null ? creditedMinutes(cur, now) : 0;
    const timer = await this.changeTimer(id, stopTimer);
    if (cur.endedAt == null && cur.taskId) {
      const task = await this.getTask(cur.taskId);
      if (task) {
        const dev = await this.deviceId();
        await this.write("tasks", touch({ ...task, actualMin: task.actualMin + credited, status: task.status === "active" ? ("pending" as const) : task.status }, now, dev));
      }
    }
    return { timer, creditedMin: credited };
  }

  // ---------- export ----------

  async exportJson(): Promise<string> {
    const [tasks, categories, brainDump, timers] = await Promise.all([this.db.tasks.toArray(), this.db.categories.toArray(), this.db.brainDump.toArray(), this.db.timers.toArray()]);
    return JSON.stringify({ format: "horizon-export", version: 1, exportedAt: new Date(this.now()).toISOString(), tasks, categories, brainDump, timers }, null, 2);
  }

  async pendingOutbox(): Promise<number> {
    return this.db.outbox.count();
  }

  // ---------- internals ----------

  private async saveValidated(t: Task): Promise<void> {
    const all = await this.allTasks();
    const errors = validateTask(t, all);
    if (errors.length) throw new ValidationFailed(errors);
    await this.write("tasks", t);
  }

  private async write(table: "tasks", row: Task): Promise<void>;
  private async write(table: "categories", row: Category): Promise<void>;
  private async write(table: "brainDump", row: BrainDumpItem): Promise<void>;
  private async write(table: "timers", row: TimerSession): Promise<void>;
  private async write(table: "tasks" | "categories" | "brainDump" | "timers", row: Task | Category | BrainDumpItem | TimerSession): Promise<void> {
    await this.db.transaction("rw", this.db.table(table), this.db.outbox, async () => {
      await this.db.table(table).put(row);
      await this.db.outbox.add({ table, rowId: row.id, version: row.version, at: row.updatedAt });
    });
  }
}
