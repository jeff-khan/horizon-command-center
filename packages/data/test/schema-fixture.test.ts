/**
 * Keeps the app's row mapping and the cloud schema in step. This test turns one
 * sample row of every synced table into what the app would send, and compares
 * it with supabase/tests/sync_rows.json. The SQL test (supabase/tests/rls_test.sql)
 * inserts that same file into a real PostgreSQL database with the migrations
 * applied, so a column the app sends but the database lacks (or a wrong type)
 * fails CI. Regenerate after a deliberate change: UPDATE_FIXTURES=1 pnpm test.
 */
import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { HorizonDB } from "../src/db.js";
import { Store } from "../src/store.js";
import { SERVER_TABLE, SYNC_TABLES, toServer, type LocalRow } from "../src/sync/index.js";

const FILE = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../supabase/tests/sync_rows.json");

it("the rows the app sends match the checked-in fixture", async () => {
  const clock = Date.parse("2026-12-21T03:00:00Z");
  let seq = 0;
  const ids = new Map<string, string>();
  const g = globalThis.crypto as Crypto & { randomUUID: () => string };
  const orig = g.randomUUID.bind(g);
  g.randomUUID = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}` as `${string}-${string}-${string}-${string}-${string}`;
  try {
    const s = new Store(new HorizonDB("fixture"), { now: () => clock, timeZone: () => "Asia/Dhaka" });
    await s.ensureDefaults();
    const cat = (await s.categories())[0]!;
    const t = await s.createTask({ title: "Lab report", categoryId: cat.id, deadlineAt: clock + 86400_000, startAt: clock, estimateMin: 90, tags: ["eee"], reminders: [{ id: "r1", offsetMin: 15, channel: "notify" }] as never });
    await s.capture("call mum");
    const tpl = await s.createTemplate("Uni day", "#7A2E3A");
    await s.upsertActivity({ templateId: tpl.id, title: "Lecture", startMin: 540, endMin: 630, isFixed: true } as never);
    await s.assignWeekday(1, tpl.id);
    await s.setOverride("2026-12-25", null);
    const b = await s.createBlock({ title: "Gym", startAt: clock, endAt: clock + 3600_000, recurrence: { freq: "daily" } as never });
    await s.editOccurrence(b.id, clock + 86400_000, { title: "Gym (late)" });
    const tm = await s.startTimer("pomodoro", { taskId: t.id, pomodoro: { workMin: 25, shortBreakMin: 5, longBreakMin: 15, roundsBeforeLong: 4 } });
    await s.stopTimer(tm.id);
    const subj = await s.saveSubject({ name: "Physics" });
    const st = await s.startTimer("stopwatch", { subjectId: subj.id });
    await s.stopTimer(st.id);
    await s.savePlan({ onDate: "2026-12-21", subjectId: subj.id, title: "Problem set 3", plannedMin: 60 });
    const h = await s.saveHabit({ name: "Read", schedule: { kind: "days", days: [1, 3] } });
    await s.setHabitDone(h.id, "2026-12-21", true);
    await s.saveGoal({ title: "Pass finals", targetDate: "2027-01-20", why: "scholarship", milestones: [{ id: "m1", title: "Notes", done: false, taskId: t.id }] });
    const out: Record<string, Record<string, unknown>[]> = {};
    for (const tb of SYNC_TABLES) {
      const rows = (await s.db.table(tb).toArray()) as LocalRow[];
      out[SERVER_TABLE[tb]] = rows.map((r) => toServer(tb, r));
    }
    out.categories = out.categories!.slice(0, 2);
    const json = JSON.stringify(out, null, 2) + "\n";
    void ids;
    if (process.env.UPDATE_FIXTURES) fs.writeFileSync(FILE, json);
    expect(json).toBe(fs.readFileSync(FILE, "utf8"));
  } finally {
    g.randomUUID = orig;
  }
});
