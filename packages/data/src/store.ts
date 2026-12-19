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
  type Goal,
  type Habit,
  type HabitLog,
  type StudyPlan,
  type Subject,
  SUBJECT_COLORS,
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
  async startTimer(kind: TimerKind, opts: { taskId?: string | null; subjectId?: string | null; plannedMs?: number | null; pomodoro?: PomodoroConfig | null } = {}): Promise<TimerSession> {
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

  // ---------- habits and goals ----------

  async habits(): Promise<Habit[]> {
    return (await this.db.habits.toArray()).filter((h) => h.deletedAt == null).sort((a, b) => a.sort - b.sort);
  }

  async habitLogs(): Promise<HabitLog[]> {
    return (await this.db.habitLogs.toArray()).filter((l) => l.deletedAt == null);
  }

  async saveHabit(p: Partial<Habit> & { name: string; schedule: Habit["schedule"] }): Promise<Habit> {
    const name = p.name.trim();
    if (!name || name.length > 80) throw new ValidationFailed([{ field: "name", message: "Give the habit a name (up to 80 characters)." }]);
    if (p.schedule.kind === "days" && p.schedule.days.length === 0) throw new ValidationFailed([{ field: "schedule", message: "Pick at least one day." }]);
    if (p.schedule.kind === "weekly" && (p.schedule.times < 1 || p.schedule.times > 7)) throw new ValidationFailed([{ field: "schedule", message: "Between 1 and 7 times a week." }]);
    const cur = p.id ? await this.db.habits.get(p.id) : undefined;
    const row: Habit = cur
      ? touch({ ...cur, ...p, name }, this.now(), await this.deviceId())
      : { ...(await this.meta()), color: null, archived: false, sort: (await this.db.habits.count()), ...p, name, id: (await this.meta()).id };
    await this.write("habits", row);
    return row;
  }

  async deleteHabit(id: string): Promise<void> {
    const cur = await this.db.habits.get(id);
    if (cur) await this.write("habits", touch({ ...cur, deletedAt: this.now() }, this.now(), await this.deviceId()));
  }

  async restoreHabit(id: string): Promise<void> {
    const cur = await this.db.habits.get(id);
    if (cur) await this.write("habits", touch({ ...cur, deletedAt: null }, this.now(), await this.deviceId()));
  }

  /** Tick or untick a habit on a date ("YYYY-MM-DD"). */
  async setHabitDone(habitId: string, onDate: string, done: boolean): Promise<void> {
    const dev = await this.deviceId();
    const cur = await this.db.habitLogs.where("[habitId+onDate]").equals([habitId, onDate]).first();
    if (cur) await this.write("habitLogs", touch({ ...cur, done, deletedAt: null }, this.now(), dev));
    else {
      const row: HabitLog = { ...(await this.meta()), habitId, onDate, done };
      await this.write("habitLogs", row);
    }
  }

  async goals(): Promise<Goal[]> {
    return (await this.db.goals.toArray()).filter((g) => g.deletedAt == null);
  }

  async saveGoal(p: Partial<Goal> & { title: string }): Promise<Goal> {
    const title = p.title.trim();
    if (!title || title.length > 200) throw new ValidationFailed([{ field: "title", message: "Give the goal a title." }]);
    if (p.targetDate != null && !/^\d{4}-\d{2}-\d{2}$/.test(p.targetDate)) throw new ValidationFailed([{ field: "targetDate", message: "Pick a valid date." }]);
    const cur = p.id ? await this.db.goals.get(p.id) : undefined;
    const row: Goal = cur
      ? touch({ ...cur, ...p, title }, this.now(), await this.deviceId())
      : { ...(await this.meta()), why: null, targetDate: null, milestones: [], archived: false, ...p, title, id: (await this.meta()).id };
    await this.write("goals", row);
    return row;
  }

  async deleteGoal(id: string): Promise<void> {
    const cur = await this.db.goals.get(id);
    if (cur) await this.write("goals", touch({ ...cur, deletedAt: this.now() }, this.now(), await this.deviceId()));
  }

  async restoreGoal(id: string): Promise<void> {
    const cur = await this.db.goals.get(id);
    if (cur) await this.write("goals", touch({ ...cur, deletedAt: null }, this.now(), await this.deviceId()));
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
    const data: Record<string, unknown[]> = {};
    for (const t of BACKUP_TABLES) data[t] = await this.db.table(t).toArray();
    return JSON.stringify({ format: "horizon-export", version: 3, exportedAt: new Date(this.now()).toISOString(), ...data }, null, 2);
  }

  /** Tasks as CSV (opens in Excel / Google Sheets). */
  async exportTasksCsv(): Promise<string> {
    const [tasks, cats] = await Promise.all([this.allTasks(), this.categories()]);
    const cat = new Map(cats.map((c) => [c.id, c.name]));
    const iso = (ms: number | null) => (ms == null ? "" : new Date(ms).toISOString());
    const head = ["Title", "Status", "Category", "Importance", "Start", "Deadline", "Estimate (min)", "Actual (min)", "Completed", "Tags", "Notes"];
    const rows = tasks.map((t) => [t.title, t.status, t.categoryId ? (cat.get(t.categoryId) ?? "") : "", String(t.importance), iso(t.startAt), iso(t.deadlineAt), t.estimateMin == null ? "" : String(t.estimateMin), String(t.actualMin), iso(t.completedAt), t.tags.join(" "), t.notes]);
    return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }

  /**
   * Check a backup file before restoring: what it contains and what would change.
   * Restoring never deletes anything that exists here; a row is replaced only
   * if the backup's copy is newer.
   */
  async previewRestore(json: string): Promise<RestorePlan> {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(json) as Record<string, unknown>;
    } catch {
      throw new Error("That file isn't a Horizon backup (it isn't valid JSON).");
    }
    if (data.format !== "horizon-export") throw new Error("That file isn't a Horizon backup.");
    const plan: RestorePlan = { exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : null, tables: [], add: 0, update: 0, skip: 0 };
    for (const t of BACKUP_TABLES) {
      const rows = data[t];
      if (!Array.isArray(rows)) continue;
      let add = 0, update = 0, skip = 0;
      for (const r of rows as { id?: unknown; updatedAt?: unknown }[]) {
        if (!r || typeof r.id !== "string") { skip++; continue; }
        const cur = (await this.db.table(t).get(r.id)) as { updatedAt?: number } | undefined;
        if (!cur) add++;
        else if (typeof r.updatedAt === "number" && r.updatedAt > (cur.updatedAt ?? 0)) update++;
        else skip++;
      }
      plan.tables.push({ table: t, rows: rows.length, add, update });
      plan.add += add; plan.update += update; plan.skip += skip;
    }
    return plan;
  }

  async restore(json: string): Promise<RestorePlan> {
    const plan = await this.previewRestore(json);
    const data = JSON.parse(json) as Record<string, unknown>;
    const now = this.now();
    await this.db.transaction("rw", [...BACKUP_TABLES.map((t) => this.db.table(t)), this.db.outbox], async () => {
      for (const t of BACKUP_TABLES) {
        const rows = data[t];
        if (!Array.isArray(rows)) continue;
        for (const r of rows as { id?: unknown; updatedAt?: unknown; version?: unknown }[]) {
          if (!r || typeof r.id !== "string") continue;
          const cur = (await this.db.table(t).get(r.id)) as { updatedAt?: number } | undefined;
          if (cur && !(typeof r.updatedAt === "number" && r.updatedAt > (cur.updatedAt ?? 0))) continue;
          await this.db.table(t).put(r);
          await this.db.outbox.add({ table: t, rowId: r.id, version: typeof r.version === "number" ? r.version : 1, at: now });
        }
      }
    });
    return plan;
  }

  // ---------- study tracker ----------

  async subjects(): Promise<Subject[]> {
    return (await this.db.subjects.toArray()).filter((x) => x.deletedAt == null).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  }

  async saveSubject(p: Partial<Subject> & { name: string }): Promise<Subject> {
    const name = p.name.trim();
    if (!name || name.length > 60) throw new ValidationFailed([{ field: "name", message: "Give the subject a name (up to 60 characters)." }]);
    const all = await this.subjects();
    if (all.some((x) => x.id !== p.id && x.name.toLowerCase() === name.toLowerCase())) throw new ValidationFailed([{ field: "name", message: "You already have a subject with that name." }]);
    const cur = p.id ? await this.db.subjects.get(p.id) : undefined;
    const row: Subject = cur
      ? touch({ ...cur, ...p, name }, this.now(), await this.deviceId())
      : { ...(await this.meta()), color: SUBJECT_COLORS[all.length % SUBJECT_COLORS.length]!, archived: false, sort: all.length, ...p, name, id: (await this.meta()).id };
    await this.write("subjects", row);
    return row;
  }

  async deleteSubject(id: string): Promise<void> {
    const cur = await this.db.subjects.get(id);
    if (cur) await this.write("subjects", touch({ ...cur, deletedAt: this.now() }, this.now(), await this.deviceId()));
  }

  async restoreSubject(id: string): Promise<void> {
    const cur = await this.db.subjects.get(id);
    if (cur) await this.write("subjects", touch({ ...cur, deletedAt: null }, this.now(), await this.deviceId()));
  }

  /** Study sessions (timers with a subject), newest first. */
  async studySessions(): Promise<TimerSession[]> {
    return (await this.db.timers.toArray()).filter((t) => t.deletedAt == null && t.subjectId != null).sort((a, b) => b.createdAt - a.createdAt);
  }

  /** Add study time you forgot to record (counts as a finished session). */
  async addStudyTime(subjectId: string, start: number, minutes: number): Promise<TimerSession> {
    if (!(minutes > 0 && minutes <= 24 * 60)) throw new ValidationFailed([{ field: "minutes", message: "Between 1 minute and 24 hours." }]);
    const dev = await this.deviceId();
    const now = this.now();
    const end = start + minutes * 60_000;
    if (end > now + 60_000) throw new ValidationFailed([{ field: "start", message: "That time is in the future." }]);
    const rec: TimerSession = { ...startTimer(newId(), "stopwatch", start, { subjectId }), runningSince: null, accumulatedMs: minutes * 60_000, endedAt: end, updatedAt: now, version: 1, deviceId: dev, deletedAt: null };
    await this.write("timers", rec);
    return rec;
  }

  async deleteSession(id: string): Promise<void> {
    const cur = await this.db.timers.get(id);
    if (cur) await this.write("timers", touch({ ...cur, deletedAt: this.now() }, this.now(), await this.deviceId()));
  }

  async restoreSession(id: string): Promise<void> {
    const cur = await this.db.timers.get(id);
    if (cur) await this.write("timers", touch({ ...cur, deletedAt: null }, this.now(), await this.deviceId()));
  }

  async studyPlans(): Promise<StudyPlan[]> {
    return (await this.db.studyPlans.toArray()).filter((x) => x.deletedAt == null);
  }

  async savePlan(p: Partial<StudyPlan> & { onDate: string; title: string }): Promise<StudyPlan> {
    const title = p.title.trim();
    if (!title || title.length > 200) throw new ValidationFailed([{ field: "title", message: "Write what you plan to study." }]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.onDate)) throw new ValidationFailed([{ field: "onDate", message: "Pick a valid date." }]);
    if (p.plannedMin != null && !(p.plannedMin > 0 && p.plannedMin <= 24 * 60)) throw new ValidationFailed([{ field: "plannedMin", message: "Between 1 minute and 24 hours." }]);
    const cur = p.id ? await this.db.studyPlans.get(p.id) : undefined;
    const row: StudyPlan = cur
      ? touch({ ...cur, ...p, title }, this.now(), await this.deviceId())
      : { ...(await this.meta()), subjectId: null, plannedMin: null, done: false, ...p, title, id: (await this.meta()).id };
    await this.write("studyPlans", row);
    return row;
  }

  async deletePlan(id: string): Promise<void> {
    const cur = await this.db.studyPlans.get(id);
    if (cur) await this.write("studyPlans", touch({ ...cur, deletedAt: this.now() }, this.now(), await this.deviceId()));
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

const BACKUP_TABLES: SyncTable[] = ["tasks", "categories", "brainDump", "timers", "blocks", "routineTemplates", "routineActivities", "routineAssignments", "habits", "habitLogs", "goals", "subjects", "studyPlans"];

export interface RestorePlan {
  exportedAt: string | null;
  tables: { table: string; rows: number; add: number; update: number }[];
  add: number;
  update: number;
  skip: number;
}

function csvCell(v: string): string {
  // Neutralise spreadsheet formulas and quote when needed.
  let s = v ?? "";
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
