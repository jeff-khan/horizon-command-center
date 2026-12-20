import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { HorizonDB, Store } from "@horizon/data";

const toasts: string[] = [];
vi.mock("../src/components/Toast.js", () => ({ toast: (m: string) => toasts.push(m) }));
vi.mock("../src/lib/platform.js", () => ({ platform: "web" }));
vi.mock("../src/lib/store.js", () => ({ useStore: () => null }));

const { ALLOWED, runRufusCommand, cleanTaskPatch } = await import("../src/lib/rufus-bridge.js");

let n = 0;
const store = () => new Store(new HorizonDB(`rufus-${++n}`));

describe("Rufus bridge", () => {
  it("creates, updates and completes a task, with toasts", async () => {
    const s = store();
    const dl = Date.now() + 86400_000;
    const c = await runRufusCommand(s, { id: "1", method: "createTask", args: [{ title: "Essay", deadlineAt: dl, importance: 2, id: "evil", deletedAt: 5 }] });
    expect(c.ok).toBe(true);
    const t = (c as { result: { id: string; title: string; deadlineAt: number; importance: number; deletedAt: unknown; effort: string } }).result;
    expect(t).toMatchObject({ title: "Essay", deadlineAt: dl, importance: 2, deletedAt: null, effort: "moderate" });
    expect(t.id).not.toBe("evil");
    const u = await runRufusCommand(s, { id: "2", method: "updateTask", args: [t.id, { deadlineAt: dl + 3600_000 }] });
    expect(u.ok).toBe(true);
    expect(toasts.some((m) => m.includes("moved the deadline"))).toBe(true);
    const d = await runRufusCommand(s, { id: "3", method: "complete", args: [t.id] });
    expect(d.ok).toBe(true);
    expect((await s.getTask(t.id))?.status).toBe("done");
  });

  it("refuses methods off the allowlist and never exposes backup tools", async () => {
    const s = store();
    for (const m of ["exportJson", "restore", "previewRestore", "clearDeliveries", "ensureDefaults", "constructor", "__proto__"]) {
      expect(ALLOWED.has(m)).toBe(false);
      const r = await runRufusCommand(s, { id: m, method: m, args: [] });
      expect(r).toMatchObject({ id: m, ok: false });
    }
  });

  it("rejects bad enum values and bad timestamps", async () => {
    const s = store();
    const r = await runRufusCommand(s, { id: "x", method: "createTask", args: [{ title: "A", effort: "huge" }] });
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/Invalid effort/);
    expect(() => cleanTaskPatch({ deadlineAt: "tomorrow" }, false)).toThrow(/epoch milliseconds/);
    expect(() => cleanTaskPatch({}, true)).toThrow(/title/);
    expect(cleanTaskPatch({ status: "waiting", priorityOverride: null }, false)).toEqual({ status: "waiting", priorityOverride: null });
  });

  it("reads come back as plain data", async () => {
    const s = store();
    await s.createTask({ title: "One" });
    const r = await runRufusCommand(s, { id: "r", method: "allTasks" });
    expect(r.ok && (r.result as unknown[]).length).toBe(1);
  });
});
