/**
 * Deterministic importance / urgency / priority engine.
 * No AI involved. Every score comes with human-readable reasons.
 */
import { DAY, HOUR, MINUTE } from "./time.js";

export type Importance = 1 | 2 | 3 | 4 | 5; // 1 = Critical … 5 = Low
export const IMPORTANCE_LABEL: Record<Importance, string> = {
  1: "Critical",
  2: "Very High",
  3: "High",
  4: "Normal",
  5: "Low",
};

export type Urgency = "immediate" | "urgent" | "approaching" | "normal" | "not-urgent";
export type Criticality = "low" | "medium" | "high";
export type PostponeConsequence = "none" | "minor" | "significant" | "severe";
export type PriorityLevel = "critical" | "high" | "medium" | "low";

export interface PriorityInput {
  importance: Importance;
  deadlineAt?: number | null;
  estimateMin?: number | null;
  /** Minutes already worked (reduces remaining work). */
  actualMin?: number | null;
  deadlineCriticality?: Criticality;
  postponeConsequence?: PostponeConsequence;
  /** Number of other open tasks waiting on this one. */
  blocksCount?: number;
  /** True if this task itself is waiting on unfinished dependencies. */
  isBlocked?: boolean;
  /** Fixed-time tasks are time-sensitive. */
  flexibility?: "fixed" | "deadline" | "flexible";
  /** Manual override wins over the calculated level. */
  override?: PriorityLevel | null;
  completed?: boolean;
}

export interface PriorityResult {
  score: number; // 0..100
  level: PriorityLevel;
  calculatedLevel: PriorityLevel;
  urgency: Urgency;
  overridden: boolean;
  /** Slack = time to deadline minus remaining work (ms). null if no deadline. */
  slackMs: number | null;
  reasons: string[];
  explanation: string;
}

/**
 * Urgency is based on *slack*: how much spare time remains once the remaining
 * work is accounted for. A 3-hour task due in 4 hours is more urgent than a
 * 10-minute task due in 4 hours.
 */
export function urgencyOf(input: Pick<PriorityInput, "deadlineAt" | "estimateMin" | "actualMin">, now: number): {
  urgency: Urgency;
  slackMs: number | null;
} {
  if (input.deadlineAt == null) return { urgency: "not-urgent", slackMs: null };
  const remainingWork = Math.max(0, (input.estimateMin ?? 0) - (input.actualMin ?? 0)) * MINUTE;
  const slack = input.deadlineAt - now - remainingWork;
  let urgency: Urgency;
  if (slack <= 2 * HOUR) urgency = "immediate"; // includes overdue / impossible
  else if (slack <= DAY) urgency = "urgent";
  else if (slack <= 3 * DAY) urgency = "approaching";
  else if (slack <= 14 * DAY) urgency = "normal";
  else urgency = "not-urgent";
  return { urgency, slackMs: slack };
}

const IMPORTANCE_POINTS: Record<Importance, number> = { 1: 40, 2: 32, 3: 24, 4: 14, 5: 5 };
const URGENCY_POINTS: Record<Urgency, number> = {
  immediate: 30,
  urgent: 22,
  approaching: 14,
  normal: 6,
  "not-urgent": 0,
};
const CRIT_POINTS: Record<Criticality, number> = { low: 0, medium: 4, high: 8 };
const CONSEQ_POINTS: Record<PostponeConsequence, number> = { none: 0, minor: 2, significant: 5, severe: 8 };

function levelFor(score: number): PriorityLevel {
  if (score >= 70) return "critical";
  if (score >= 50) return "high";
  if (score >= 30) return "medium";
  return "low";
}

function humanDuration(ms: number): string {
  const abs = Math.abs(ms);
  if (abs < MINUTE) return "less than a minute";
  if (abs < HOUR) {
    const m = Math.round(abs / MINUTE);
    return `${m} minute${m === 1 ? "" : "s"}`;
  }
  if (abs < 2 * DAY) {
    const h = Math.round(abs / HOUR);
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  return `${Math.round(abs / DAY)} days`;
}

export function computePriority(input: PriorityInput, now: number): PriorityResult {
  const reasons: string[] = [];
  const { urgency, slackMs } = urgencyOf(input, now);
  let score = 0;

  score += IMPORTANCE_POINTS[input.importance];
  if (input.importance <= 3) reasons.push(`importance is ${IMPORTANCE_LABEL[input.importance]}`);

  score += URGENCY_POINTS[urgency];
  const overdue = input.deadlineAt != null && input.deadlineAt <= now;
  if (overdue) {
    score += 10;
    reasons.push(`it is overdue by ${humanDuration(now - input.deadlineAt!)}`);
  } else if (input.deadlineAt != null && (urgency === "immediate" || urgency === "urgent" || urgency === "approaching")) {
    reasons.push(`the deadline is in ${humanDuration(input.deadlineAt - now)}`);
    if (slackMs !== null && slackMs < 0) reasons.push("the remaining work no longer fits before the deadline");
  }

  const estimate = input.estimateMin ?? 0;
  if (estimate >= 120 && input.deadlineAt != null && !overdue) {
    reasons.push(`it needs about ${humanDuration(estimate * MINUTE)}`);
  }

  const crit = input.deadlineCriticality ?? "low";
  score += CRIT_POINTS[crit];
  if (crit === "high") reasons.push("missing the deadline would have serious consequences");

  const conseq = input.postponeConsequence ?? "none";
  score += CONSEQ_POINTS[conseq];
  if (conseq === "severe" || conseq === "significant") reasons.push("postponing it is costly");

  const blocks = input.blocksCount ?? 0;
  if (blocks > 0) {
    score += Math.min(8, blocks * 3);
    reasons.push(`${blocks} other task${blocks === 1 ? " is" : "s are"} waiting on it`);
  }

  if (input.flexibility === "fixed") {
    score += 4;
    reasons.push("it happens at a fixed time");
  }

  if (input.isBlocked) {
    score -= 25;
    reasons.push("it is blocked by unfinished tasks");
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  if (input.completed) score = 0;

  const calculatedLevel = levelFor(score);
  const overridden = input.override != null;
  const level = input.override ?? calculatedLevel;
  if (overridden) reasons.unshift(`you set it to ${level}`);

  const levelWord = level[0]!.toUpperCase() + level.slice(1);
  const explanation =
    reasons.length === 0
      ? `${levelWord} priority: normal importance and no pressing deadline.`
      : `${levelWord} priority because ${joinReasons(reasons)}.`;

  return { score, level, calculatedLevel, urgency, overridden, slackMs, reasons, explanation };
}

function joinReasons(r: string[]): string {
  if (r.length === 1) return r[0]!;
  return `${r.slice(0, -1).join(", ")} and ${r[r.length - 1]}`;
}

/** Sort open tasks by priority score (desc), then deadline (asc), then id for stability. */
export function rankTasks<T extends PriorityInput & { id: string }>(tasks: T[], now: number) {
  return tasks
    .map((t) => ({ task: t, priority: computePriority(t, now) }))
    .sort(
      (a, b) =>
        rankOf(b.priority) - rankOf(a.priority) ||
        b.priority.score - a.priority.score ||
        (a.task.deadlineAt ?? Infinity) - (b.task.deadlineAt ?? Infinity) ||
        a.task.id.localeCompare(b.task.id),
    );
}

const LEVEL_RANK: Record<PriorityLevel, number> = { critical: 3, high: 2, medium: 1, low: 0 };
const rankOf = (p: PriorityResult) => LEVEL_RANK[p.level];
