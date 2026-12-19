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
  parseClock,
  type RoutineActivity,
  type RoutineAssignment,
  type RoutineTemplate,
  type TemplateSeed,
  type TimeBlock,
  type Delivery,
} from "@horizon/core";
import { HorizonDB, type SyncTable, type TimerSession } from "./db.js";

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

  // ---------- calendar blocks ----------

  async blocks(): Promise<TimeBlock[]> {
    return (await this.db.blocks.toArray()).filter((b) => b.deletedAt == null);
  }

  async createBlock(p: Partial<TimeBlock> & { title: string; startAt: number; endAt: number }): Promise<TimeBlock> {
    const dev = await this.deviceId();
    const now = this.now();
    const b: TimeBlock = {
      id: newId(), createdAt: now, updatedAt: now, version: 1, deviceId: dev, deletedAt: null,
      kind: "fixed", taskId: null, categoryId: null, timeZone: this.tz(), recurrence: null, seriesId: null,
      overridesOccurrenceAt: null, location: null, description: null, reminders: [],
      ...p,
      title: p.title.trim(),
    };
    checkBlock(b);
    await this.write("blocks", b);
    return b;
  }

  async updateBlock(id: string, patch: Partial<TimeBlock>): Promise<TimeBlock> {
    const dev = await this.deviceId();
    const cur = await this.db.blocks.get(id);
    if (!cur || cur.deletedAt != null) throw new Error("Block not found");
    const next = touch({ ...cur, ...patch, id: cur.id, createdAt: cur.createdAt }, this.now(), dev);
    checkBlock(next);
    await this.write("blocks", next);
    return next;
  }

  /** Soft-delete a block; for a repeating block, its exceptions too. */
  async deleteBlock(id: string): Promise<void> {
    const dev = await this.deviceId();
    const now = this.now();
    const rows = (await this.db.blocks.toArray()).filter((b) => b.deletedAt == null && (b.id === id || b.seriesId === id));
    for (const r of rows) await this.write("blocks", touch({ ...r, deletedAt: now }, now, dev));
  }

  async restoreBlock(id: string): Promise<void> {
    const dev = await this.deviceId();
    const cur = await this.db.blocks.get(id);
    if (cur) await this.write("blocks", touch({ ...cur, deletedAt: null }, this.now(), dev));
  }

  /** Change one occurrence of a repeating block (stored as an exception row). */
  async editOccurrence(seriesId: string, occurrenceAt: number, patch: Partial<Pick<TimeBlock, "startAt" | "endAt" | "title" | "kind" | "location">>): Promise<TimeBlock> {
    const master = await this.db.blocks.get(seriesId);
    if (!master || master.deletedAt != null) throw new Error("Block not found");
    const existing = (await this.db.blocks.where("seriesId").equals(seriesId).toArray()).find((b) => b.deletedAt == null && b.overridesOccurrenceAt === occurrenceAt);
    if (existing) return this.updateBlock(existing.id, patch);
    const dur = master.endAt - master.startAt;
    return this.createBlock({
      kind: master.kind, title: master.title, categoryId: master.categoryId, location: master.location, description: master.description,
      taskId: master.taskId, timeZone: master.timeZone, reminders: master.reminders,
      startAt: occurrenceAt, endAt: occurrenceAt + dur,
      ...patch,
      seriesId, overridesOccurrenceAt: occurrenceAt, recurrence: null,
    });
  }

  /** Skip one occurrence of a repeating block. */
  async cancelOccurrence(seriesId: string, occurrenceAt: number): Promise<void> {
    const master = await this.db.blocks.get(seriesId);
    if (!master?.recurrence) throw new Error("Not a repeating block");
    const ex = new Set(master.recurrence.exdates ?? []);
    ex.add(occurrenceAt);
    await this.updateBlock(seriesId, { recurrence: { ...master.recurrence, exdates: [...ex] } });
    const override = (await this.db.blocks.where("seriesId").equals(seriesId).toArray()).find((b) => b.deletedAt == null && b.overridesOccurrenceAt === occurrenceAt);
    if (override) await this.deleteBlock(override.id);
  }

  // ---------- weekly routine ----------

  async routine(): Promise<{ templates: RoutineTemplate[]; activities: RoutineActivity[]; assignments: RoutineAssignment[] }> {
    const [templates, activities, assignments] = await Promise.all([
      this.db.routineTemplates.toArray(),
      this.db.routineActivities.toArray(),
      this.db.routineAssignments.toArray(),
    ]);
    const live = <T extends { deletedAt: number | null }>(xs: T[]) => xs.filter((x) => x.deletedAt == null);
    return { templates: live(templates), activities: live(activities).sort((a, b) => a.startMin - b.startMin || a.sort - b.sort), assignments: live(assignments) };
  }

  async createTemplate(name: string, color: string | null = null): Promise<RoutineTemplate> {
    const n = name.trim();
    if (!n || n.length > 60) throw new ValidationFailed([{ field: "name", message: "Give the template a name (up to 60 characters)." }]);
    const row: RoutineTemplate = { ...(await this.meta()), name: n, color };
    await this.write("routineTemplates", row);
    return row;
  }

  async updateTemplate(id: string, patch: Partial<Pick<RoutineTemplate, "name" | "color">>): Promise<void> {
    const cur = await this.db.routineTemplates.get(id);
    if (!cur) throw new Error("Template not found");
    await this.write("routineTemplates", touch({ ...cur, ...patch }, this.now(), await this.deviceId()));
  }

  /** Soft-delete a template with its activities and weekday assignments. */
  async deleteTemplate(id: string): Promise<void> {
    const dev = await this.deviceId();
    const now = this.now();
    const r = await this.routine();
    const t = r.templates.find((x) => x.id === id);
    if (!t) return;
    await this.write("routineTemplates", touch({ ...t, deletedAt: now }, now, dev));
    for (const a of r.activities.filter((x) => x.templateId === id)) await this.write("routineActivities", touch({ ...a, deletedAt: now }, now, dev));
    for (const a of r.assignments.filter((x) => x.templateId === id)) await this.write("routineAssignments", touch({ ...a, deletedAt: now }, now, dev));
  }

  async duplicateTemplate(id: string): Promise<RoutineTemplate> {
    const r = await this.routine();
    const t = r.templates.find((x) => x.id === id);
    if (!t) throw new Error("Template not found");
    const copy = await this.createTemplate(`${t.name} (copy)`.slice(0, 60), t.color);
    for (const a of r.activities.filter((x) => x.templateId === id)) {
      const { id: _id, createdAt: _c, updatedAt: _u, version: _v, deviceId: _d, deletedAt: _x, templateId: _t, ...rest } = a;
      await this.upsertActivity({ ...rest, templateId: copy.id });
    }
    return copy;
  }

  /** Create a template from a library seed, matching categories by name. */
  async addTemplateFromSeed(seed: TemplateSeed): Promise<RoutineTemplate> {
    const cats = await this.categories();
    const t = await this.createTemplate(seed.name, seed.color);
    let i = 0;
    for (const a of seed.activities)
      await this.upsertActivity({
        templateId: t.id,
        title: a.title,
        startMin: parseClock(a.start),
        endMin: parseClock(a.end),
        isFixed: a.fixed ?? false,
        categoryId: cats.find((c) => c.name.toLowerCase() === a.category?.toLowerCase())?.id ?? null,
        sort: i++,
      });
    return t;
  }

  async upsertActivity(p: Partial<RoutineActivity> & { templateId: string; title: string; startMin: number; endMin: number }): Promise<RoutineActivity> {
    const errs: ValidationError[] = [];
    if (!p.title.trim() || p.title.length > 120) errs.push({ field: "title", message: "Give the activity a name (up to 120 characters)." });
    if (p.startMin === p.endMin) errs.push({ field: "endMin", message: "Start and end can't be the same time." });
    if ([p.startMin, p.endMin].some((m) => !Number.isInteger(m) || m < 0 || m > 1440)) errs.push({ field: "startMin", message: "Times must be within the day." });
    if (errs.length) throw new ValidationFailed(errs);
    const dev = await this.deviceId();
    const cur = p.id ? await this.db.routineActivities.get(p.id) : undefined;
    const row: RoutineActivity = cur
      ? touch({ ...cur, ...p, title: p.title.trim() }, this.now(), dev)
      : { ...(await this.meta()), categoryId: null, location: null, description: null, isFixed: false, reminders: [], sort: 0, ...p, id: (await this.meta()).id, title: p.title.trim() };
    await this.write("routineActivities", row);
    return row;
  }

  async deleteActivity(id: string): Promise<void> {
    const cur = await this.db.routineActivities.get(id);
    if (cur) await this.write("routineActivities", touch({ ...cur, deletedAt: this.now() }, this.now(), await this.deviceId()));
  }

  /** Set which template runs on a weekday (null = none). */
  async assignWeekday(weekday: number, templateId: string | null): Promise<void> {
    await this.setAssignment((a) => a.onDate == null && a.weekday === weekday, { weekday, onDate: null }, templateId, templateId == null);
  }

  /** One-day override: a different template (or null = no routine) on one date "YYYY-MM-DD". */
  async setOverride(onDate: string, templateId: string | null): Promise<void> {
    await this.setAssignment((a) => a.onDate === onDate, { weekday: null, onDate }, templateId, false);
  }

  async clearOverride(onDate: string): Promise<void> {
    await this.setAssignment((a) => a.onDate === onDate, { weekday: null, onDate }, null, true);
  }

  private async setAssignment(match: (a: RoutineAssignment) => boolean, key: { weekday: number | null; onDate: string | null }, templateId: string | null, remove: boolean) {
    const dev = await this.deviceId();
    const now = this.now();
    const all = (await this.db.routineAssignments.toArray()).filter((a) => a.deletedAt == null && match(a));
    for (const a of all.slice(remove ? 0 : 1)) await this.write("routineAssignments", touch({ ...a, deletedAt: now }, now, dev));
    if (remove) return;
    const cur = all[0];
    const row: RoutineAssignment = cur ? touch({ ...cur, templateId }, now, dev) : { ...(await this.meta()), ...key, templateId };
    await this.write("routineAssignments", row);
  }

  // ---------- reminder deliveries ----------

  /**
   * Record that a reminder fired. Returns false if this exact firing was already
   * recorded (another tab or device got there first), so it rings only once.
   */
  async recordFiring(d: Delivery): Promise<boolean> {
    try {
      await this.db.transaction("rw", this.db.deliveries, this.db.outbox, async () => {
        await this.db.deliveries.add(d);
        await this.db.outbox.add({ table: "deliveries", rowId: d.id, version: 1, at: d.firedAt });
      });
      return true;
    } catch (e) {
      if (e instanceof Error && e.name === "ConstraintError") return false;
      throw e;
    }
  }

  async answerFiring(id: string, action: NonNullable<Delivery["action"]>, snoozeUntil: number | null = null): Promise<void> {
    const cur = await this.db.deliveries.get(id);
    if (!cur) return;
    await this.db.transaction("rw", this.db.deliveries, this.db.outbox, async () => {
      await this.db.deliveries.put({ ...cur, action, snoozeUntil });
      await this.db.outbox.add({ table: "deliveries", rowId: id, version: cur.attempt + 2, at: this.now() });
    });
  }

  async deliveries(since: number): Promise<Delivery[]> {
    return this.db.deliveries.where("firedAt").aboveOrEqual(since).toArray();
  }

  async clearDeliveries(before: number): Promise<void> {
    await this.db.deliveries.where("firedAt").below(before).delete();
  }

  // ---------- plan approvals ----------

  /** Apply approved start-time moves in one go. Returns the previous starts, for undo. */
  async applyMoves(moves: { taskId: string; toStart: number | null }[]): Promise<{ taskId: string; toStart: number | null }[]> {
    const dev = await this.deviceId();
    const now = this.now();
    const undo: { taskId: string; toStart: number | null }[] = [];
    await this.db.transaction("rw", this.db.tasks, this.db.outbox, async () => {
      for (const m of moves) {
        const cur = await this.db.tasks.get(m.taskId);
        if (!cur || cur.deletedAt != null) continue;
        undo.push({ taskId: cur.id, toStart: cur.startAt });
        // Only the planned start changes; deadlines are never touched here.
        await this.write("tasks", touch({ ...cur, startAt: m.toStart }, now, dev));
      }
    });
    return undo;
  }

  private async meta() {
    const now = this.now();
    return { id: newId(), createdAt: now, updatedAt: now, version: 1, deviceId: await this.deviceId(), deletedAt: null };
  }

  async exportJson(): Promise<string> {
    const [tasks, categories, brainDump, timers, blocks, routineTemplates, routineActivities, routineAssignments] = await Promise.all([
      this.db.tasks.toArray(), this.db.categories.toArray(), this.db.brainDump.toArray(), this.db.timers.toArray(),
      this.db.blocks.toArray(), this.db.routineTemplates.toArray(), this.db.routineActivities.toArray(), this.db.routineAssignments.toArray(),
    ]);
    return JSON.stringify({ format: "horizon-export", version: 2, exportedAt: new Date(this.now()).toISOString(), tasks, categories, brainDump, timers, blocks, routineTemplates, routineActivities, routineAssignments }, null, 2);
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

  private async write(table: SyncTable, row: { id: string; version: number; updatedAt: number }): Promise<void> {
    await this.db.transaction("rw", this.db.table(table), this.db.outbox, async () => {
      await this.db.table(table).put(row);
      await this.db.outbox.add({ table, rowId: row.id, version: row.version, at: row.updatedAt });
    });
  }
}

function checkBlock(b: TimeBlock): void {
  const errs: ValidationError[] = [];
  if (!b.title || b.title.length > 200) errs.push({ field: "title", message: "Give the block a name (up to 200 characters)." });
  if (!(b.endAt > b.startAt)) errs.push({ field: "endAt", message: "The end must be after the start." });
  if (errs.length) throw new ValidationFailed(errs);
}
