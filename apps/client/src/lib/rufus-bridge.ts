/**
 * Rufus bridge: lets Rufus (the voice assistant in Horizon Link on this PC)
 * read and change Horizon. Every 2 seconds it asks the Link service at
 * http://127.0.0.1:47800 for queued commands, runs the allowed ones on the
 * local store, and posts each result back. Runs only in the Windows app and in
 * a browser on the same PC; if Link isn't running, nothing happens.
 *
 * Only the methods in ALLOWED can be called. Backup export/restore and other
 * housekeeping are never reachable. Task fields are checked here (enums,
 * numbers, timestamps in epoch ms) before the store's own validation, and every
 * change shows a toast so nothing changes silently.
 */
import { useEffect } from "react";
import type { Task } from "@horizon/core";
import type { Store } from "@horizon/data";
import { toast } from "../components/Toast.js";
import { platform } from "./platform.js";
import { useStore } from "./store.js";

const BASE = "http://127.0.0.1:47800/rufus/horizon";

const READS = [
  "allTasks", "getTask", "categories", "brainDump", "activeTimer", "timerHistory", "blocks", "routine",
  "habits", "habitLogs", "goals", "subjects",
] as const;
const WRITES = [
  "createTask", "updateTask", "complete", "reopen", "archive", "deleteTask", "restoreTask", "upsertCategory",
  "capture", "convertToTask", "discardCapture", "startTimer", "stopTimer", "createBlock", "updateBlock",
  "deleteBlock", "restoreBlock", "editOccurrence", "cancelOccurrence", "createTemplate", "updateTemplate",
  "deleteTemplate", "duplicateTemplate", "upsertActivity", "deleteActivity", "assignWeekday", "setOverride",
  "clearOverride", "saveHabit", "deleteHabit", "restoreHabit", "setHabitDone", "saveGoal", "deleteGoal",
  "restoreGoal", "saveSubject", "applyMoves",
] as const;
export const ALLOWED: ReadonlySet<string> = new Set<string>([...READS, ...WRITES]);
const WRITE_SET: ReadonlySet<string> = new Set<string>(WRITES);

export interface RufusCommand { id: string; method: string; args?: unknown[] }
export type RufusResult = { id: string; ok: true; result: unknown } | { id: string; ok: false; error: string };

const ENUMS: Partial<Record<keyof Task, readonly unknown[]>> = {
  status: ["inbox", "pending", "active", "waiting", "parked", "done", "archived"],
  importance: [1, 2, 3, 4, 5],
  priorityOverride: ["critical", "high", "medium", "low", null],
  deadlineCriticality: ["low", "medium", "high"],
  postponeConsequence: ["none", "minor", "significant", "severe"],
  effort: ["light", "moderate", "heavy"],
  cognitive: ["low", "medium", "high"],
  flexibility: ["fixed", "deadline", "flexible"],
};
const TIMES = ["startAt", "deadlineAt", "completedAt"] as const;
const NUMS = ["estimateMin", "actualMin", "postponeCount"] as const;
const STRINGS = ["title", "description", "notes"] as const;
const NULLABLE_STRINGS = ["categoryId", "waitingFor", "contextGroup", "seriesId"] as const;
/** Fields the caller may never set: identity and sync bookkeeping. */
const PROTECTED = ["id", "createdAt", "updatedAt", "version", "deletedAt", "deviceId", "userId"];

/** Checks a partial task from Rufus. Unknown or protected fields are dropped; bad values throw. */
export function cleanTaskPatch(raw: unknown, requireTitle: boolean): Partial<Task> {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Task fields must be an object.");
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, allowed] of Object.entries(ENUMS)) {
    if (!(k in src)) continue;
    if (!allowed!.includes(src[k])) throw new Error(`Invalid ${k}: ${JSON.stringify(src[k])}. Use one of ${allowed!.map((x) => JSON.stringify(x)).join(", ")}.`);
    out[k] = src[k];
  }
  for (const k of TIMES) {
    if (!(k in src)) continue;
    const v = src[k];
    if (v !== null && !(typeof v === "number" && Number.isFinite(v) && v > 0)) throw new Error(`${k} must be a time in epoch milliseconds, or null.`);
    out[k] = v === null ? null : Math.round(v as number);
  }
  for (const k of NUMS) {
    if (!(k in src)) continue;
    const v = src[k];
    if (k === "estimateMin" && v === null) { out[k] = null; continue; }
    if (!(typeof v === "number" && Number.isFinite(v) && v >= 0)) throw new Error(`${k} must be a number of 0 or more.`);
    out[k] = Math.round(v);
  }
  for (const k of STRINGS) {
    if (!(k in src)) continue;
    if (typeof src[k] !== "string") throw new Error(`${k} must be text.`);
    out[k] = src[k];
  }
  for (const k of NULLABLE_STRINGS) {
    if (!(k in src)) continue;
    if (src[k] !== null && typeof src[k] !== "string") throw new Error(`${k} must be text or null.`);
    out[k] = src[k];
  }
  for (const k of ["tags", "dependsOn"] as const) {
    if (!(k in src)) continue;
    const v = src[k];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new Error(`${k} must be a list of text.`);
    out[k] = v;
  }
  for (const k of ["subtasks", "reminders"] as const) {
    if (!(k in src)) continue;
    if (!Array.isArray(src[k])) throw new Error(`${k} must be a list.`);
    out[k] = src[k];
  }
  if ("recurrence" in src) {
    const v = src.recurrence;
    if (v !== null && (typeof v !== "object" || Array.isArray(v))) throw new Error("recurrence must be an object or null.");
    out.recurrence = v;
  }
  for (const k of PROTECTED) delete out[k];
  if (requireTitle && !(typeof out.title === "string" && out.title.trim())) throw new Error("A new task needs a title.");
  return out as Partial<Task>;
}

function describe(method: string, args: unknown[], result: unknown): string {
  const title = (result as { title?: string; done?: { title?: string } } | null)?.title ?? (result as { done?: { title?: string } } | null)?.done?.title;
  const what = title ? `“${title}”` : typeof args[0] === "string" ? "an item" : "Horizon";
  const verb: Record<string, string> = { createTask: "added", updateTask: "changed", complete: "completed", deleteTask: "deleted", archive: "archived", reopen: "reopened", restoreTask: "restored" };
  return `Rufus ${verb[method] ?? `ran ${method} on`} ${what}.`;
}

/** Runs one command. Never throws: errors come back as ok:false. */
export async function runRufusCommand(store: Store, cmd: RufusCommand): Promise<RufusResult> {
  const id = typeof cmd?.id === "string" ? cmd.id : "";
  try {
    const method = cmd?.method;
    if (typeof method !== "string" || !ALLOWED.has(method)) throw new Error(`Rufus isn't allowed to call ${JSON.stringify(method)}.`);
    const fn = (store as unknown as Record<string, unknown>)[method];
    if (typeof fn !== "function") throw new Error(`Horizon has no ${method}.`);
    const args = Array.isArray(cmd.args) ? [...cmd.args] : [];
    if (method === "createTask") args[0] = cleanTaskPatch(args[0], true);
    if (method === "updateTask") {
      if (typeof args[0] !== "string") throw new Error("updateTask needs a task id first.");
      args[1] = cleanTaskPatch(args[1], false);
      const before = await store.getTask(args[0]);
      if (before && "deadlineAt" in (args[1] as object) && (args[1] as Partial<Task>).deadlineAt !== before.deadlineAt)
        toast(`Rufus moved the deadline of “${before.title}”.`);
    }
    const result: unknown = await (fn as (...a: unknown[]) => Promise<unknown>).apply(store, args);
    if (WRITE_SET.has(method)) toast(describe(method, args, result));
    return { id, ok: true, result: result === undefined ? null : JSON.parse(JSON.stringify(result)) };
  } catch (e) {
    return { id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function useRufusBridge() {
  const store = useStore();
  useEffect(() => {
    if (platform === "android") return;
    if (typeof location !== "undefined" && !/^(127\.0\.0\.1|localhost|tauri\.localhost)$/.test(location.hostname)) return;
    let stopped = false;
    let busy = false;
    const tick = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        const r = await fetch(`${BASE}/next`, { cache: "no-store" });
        if (!r.ok) return;
        const body = (await r.json()) as { commands?: RufusCommand[] };
        for (const cmd of Array.isArray(body?.commands) ? body.commands : []) {
          const res = await runRufusCommand(store, cmd);
          await fetch(`${BASE}/result`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(res) }).catch(() => undefined);
        }
      } catch {
        /* Horizon Link not running: fine */
      } finally {
        busy = false;
      }
    };
    const i = setInterval(() => void tick(), 2000);
    return () => {
      stopped = true;
      clearInterval(i);
    };
  }, [store]);
}
