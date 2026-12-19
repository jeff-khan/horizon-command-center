/**
 * Reminder engine. Pure: decides WHEN reminders fire and HOW (notify, voice,
 * alarm), given the user's rules. Delivering them is platform work (browser
 * tab now; Android/Windows background schedulers in Phase 7).
 */
import type { ReminderConfig, ReminderMode } from "./model.js";
import { formatSpoken, MINUTE } from "./time.js";
import { toZoned } from "./zone.js";

export type ReminderSourceKind = "task" | "block" | "routine";

export interface ReminderSource {
  kind: ReminderSourceKind;
  id: string;
  title: string;
  startAt: number | null;
  /** Deadline for tasks, end for blocks/routine. */
  deadlineAt: number | null;
  reminders: ReminderConfig[];
  done: boolean;
  /** Critical items may ring during quiet hours. */
  critical: boolean;
}

export interface ReminderInstance {
  /** Stable id of this firing: source, rule and the anchor time it belongs to. */
  key: string;
  source: ReminderSource;
  rule: ReminderConfig;
  anchor: "start" | "deadline";
  anchorAt: number;
  /** First firing time. */
  fireAt: number;
}

export interface Delivery {
  /** `${instance.key}#${attempt}` */
  id: string;
  instanceKey: string;
  sourceKind: ReminderSourceKind;
  sourceId: string;
  title: string;
  attempt: number;
  firedAt: number;
  mode: ReminderMode;
  /** What the user did; null while unanswered. */
  action: "dismiss" | "snooze" | "complete" | "start" | "missed" | null;
  snoozeUntil: number | null;
  text: string;
}

export interface QuietHours {
  enabled: boolean;
  /** Minutes after local midnight. Window may cross midnight (22:00–07:00). */
  startMin: number;
  endMin: number;
}

export interface DueFiring {
  instance: ReminderInstance;
  attempt: number;
  /** When this attempt was meant to fire. */
  at: number;
  mode: ReminderMode;
  /** Fired more than `lateAfterMs` late (app was closed): shown, not rung. */
  late: boolean;
  text: string;
  quiet: boolean;
}

/** Each reminder rule of each source, as concrete instances in [from, to). */
export function reminderInstances(sources: ReminderSource[], from: number, to: number): ReminderInstance[] {
  const out: ReminderInstance[] = [];
  for (const s of sources) {
    if (s.done) continue;
    for (const r of s.reminders) {
      if (r.mode === "none") continue;
      const anchorAt = r.anchor === "start" ? (s.startAt ?? s.deadlineAt) : (s.deadlineAt ?? s.startAt);
      if (anchorAt == null) continue;
      const anchor = r.anchor === "start" && s.startAt != null ? "start" : s.deadlineAt != null ? "deadline" : "start";
      const fireAt = anchorAt - r.offsetMin * MINUTE;
      // Include instances whose repeats may still fall in the window.
      const lastRepeat = fireAt + Math.max(0, r.repeatEveryMin) * Math.max(0, r.repeatCount) * MINUTE;
      if (lastRepeat < from || fireAt >= to) continue;
      out.push({ key: `${s.kind}:${s.id}:${r.id}:${anchorAt}`, source: s, rule: r, anchor, anchorAt, fireAt });
    }
  }
  return out.sort((a, b) => a.fireAt - b.fireAt);
}

export function inQuietHours(now: number, tz: string, q: QuietHours): boolean {
  if (!q.enabled || q.startMin === q.endMin) return false;
  const z = toZoned(now, tz);
  const m = z.hour * 60 + z.minute;
  return q.startMin < q.endMin ? m >= q.startMin && m < q.endMin : m >= q.startMin || m < q.endMin;
}

const LADDER: ReminderMode[] = ["notify", "voice", "alarm"];

/** Mode for an attempt: escalation steps up one level per unanswered repeat. */
export function modeFor(rule: ReminderConfig, attempt: number): ReminderMode {
  if (!rule.escalate || attempt === 0) return rule.mode;
  if (rule.mode === "voice-alarm") return rule.mode;
  const i = Math.max(0, LADDER.indexOf(rule.mode));
  return LADDER[Math.min(LADDER.length - 1, i + attempt)]!;
}

/** What to say/show, e.g. "EEE report is due in 30 minutes." */
export function reminderText(inst: ReminderInstance, now: number): string {
  if (inst.rule.message?.trim()) return inst.rule.message.trim();
  const t = inst.source.title;
  const diff = inst.anchorAt - now;
  const verb = inst.anchor === "deadline" ? (inst.source.kind === "task" ? "is due" : "ends") : "starts";
  const past = inst.anchor === "deadline" ? (inst.source.kind === "task" ? "was due" : "ended") : "started";
  if (Math.abs(diff) < MINUTE) return `${t} ${verb} now.`;
  const rounded = Math.round(Math.abs(diff) / MINUTE) * MINUTE;
  if (diff > 0) return `${t} ${verb} in ${formatSpoken(rounded)}.`;
  return `${t} ${past} ${formatSpoken(rounded)} ago.`;
}

export interface DueOptions {
  tz: string;
  quiet: QuietHours;
  /** A firing older than this is "late" (app was closed): logged as missed, not rung. Default 10 min. */
  lateAfterMs?: number;
  /** Ignore firings older than this entirely. Default 24 h. */
  lookbackMs?: number;
}

/**
 * Firings that should happen now and have not been delivered yet.
 * `deliveries` is every delivery recorded for these instances (any device/tab).
 */
export function dueFirings(instances: ReminderInstance[], deliveries: Delivery[], now: number, o: DueOptions): DueFiring[] {
  const late = o.lateAfterMs ?? 10 * MINUTE;
  const lookback = o.lookbackMs ?? 24 * 60 * MINUTE;
  const byInst = new Map<string, Delivery[]>();
  for (const d of deliveries) byInst.set(d.instanceKey, [...(byInst.get(d.instanceKey) ?? []), d]);
  const quiet = inQuietHours(now, o.tz, o.quiet);
  const out: DueFiring[] = [];
  for (const inst of instances) {
    const ds = (byInst.get(inst.key) ?? []).sort((a, b) => a.attempt - b.attempt);
    // Answered (dismissed / completed / started / missed) → nothing more.
    if (ds.some((d) => d.action && d.action !== "snooze")) continue;
    const last = ds[ds.length - 1];
    let attempt: number;
    let at: number;
    if (!last) {
      attempt = 0;
      at = inst.fireAt;
    } else if (last.action === "snooze" && last.snoozeUntil != null) {
      attempt = last.attempt + 1;
      at = last.snoozeUntil;
    } else {
      // Unanswered: repeat if the rule says so.
      if (inst.rule.repeatEveryMin <= 0 || last.attempt >= inst.rule.repeatCount) continue;
      attempt = last.attempt + 1;
      at = last.firedAt + inst.rule.repeatEveryMin * MINUTE;
    }
    if (at > now || now - at > lookback) continue;
    let mode = modeFor(inst.rule, attempt);
    const isQuiet = quiet && !inst.source.critical;
    if (isQuiet) mode = "notify";
    out.push({ instance: inst, attempt, at, mode, late: now - at > late, text: reminderText(inst, now), quiet: isQuiet });
  }
  return out;
}

/** Default reminder for items that have none of their own. */
export function withDefaultReminder(s: ReminderSource, def: { enabled: boolean; offsetMin: number; mode: ReminderMode } | null): ReminderSource {
  if (!def?.enabled || s.reminders.length > 0) return s;
  return {
    ...s,
    reminders: [{ id: "default", offsetMin: def.offsetMin, anchor: s.startAt != null ? "start" : "deadline", mode: def.mode, repeatEveryMin: 0, repeatCount: 0, escalate: false, message: null }],
  };
}

export interface PlannedFiring {
  /** `${instanceKey}#${attempt}`, same id the in-app delivery would use. */
  id: string;
  /** 31-bit positive integer for OS notification ids. */
  osId: number;
  instanceKey: string;
  attempt: number;
  at: number;
  mode: ReminderMode;
  title: string;
  body: string;
  sourceKind: ReminderSourceKind;
  sourceId: string;
  quiet: boolean;
}

/** Stable 31-bit hash (FNV-1a) for OS notification ids. */
export function osIdFor(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 1) || 1;
}

/**
 * Every future firing in (now, until], assuming nobody answers: for OS
 * schedulers that must fire with the app closed. Already-delivered or answered
 * firings are skipped; a snooze moves the next attempt to the snooze time.
 */
export function plannedFirings(instances: ReminderInstance[], deliveries: Delivery[], now: number, until: number, o: { tz: string; quiet: QuietHours }, max = 60): PlannedFiring[] {
  const byInst = new Map<string, Delivery[]>();
  for (const d of deliveries) byInst.set(d.instanceKey, [...(byInst.get(d.instanceKey) ?? []), d]);
  const out: PlannedFiring[] = [];
  for (const inst of instances) {
    const ds = (byInst.get(inst.key) ?? []).sort((a, b) => a.attempt - b.attempt);
    if (ds.some((d) => d.action && d.action !== "snooze")) continue;
    const last = ds[ds.length - 1];
    let attempt = last ? last.attempt + 1 : 0;
    let at = !last ? inst.fireAt : last.action === "snooze" && last.snoozeUntil != null ? last.snoozeUntil : last.firedAt + inst.rule.repeatEveryMin * MINUTE;
    if (last && last.action !== "snooze" && (inst.rule.repeatEveryMin <= 0 || last.attempt >= inst.rule.repeatCount)) continue;
    for (; attempt <= (inst.rule.repeatEveryMin > 0 ? inst.rule.repeatCount : attempt); attempt++) {
      if (at > now && at <= until) {
        const quiet = inQuietHours(at, o.tz, o.quiet) && !inst.source.critical;
        const id = `${inst.key}#${attempt}`;
        out.push({
          id,
          osId: osIdFor(id),
          instanceKey: inst.key,
          attempt,
          at,
          mode: quiet ? "notify" : modeFor(inst.rule, attempt),
          title: inst.source.title,
          body: reminderText(inst, at),
          sourceKind: inst.source.kind,
          sourceId: inst.source.id,
          quiet,
        });
      }
      if (inst.rule.repeatEveryMin <= 0) break;
      at += inst.rule.repeatEveryMin * MINUTE;
    }
  }
  return out.sort((a, b) => a.at - b.at).slice(0, max);
}
