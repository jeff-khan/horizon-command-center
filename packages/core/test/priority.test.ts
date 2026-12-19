import { describe, expect, it } from "vitest";
import { computePriority, rankTasks, urgencyOf } from "../src/priority.js";
import { DAY, HOUR } from "../src/time.js";

const NOW = Date.UTC(2026, 11, 19, 9, 0, 0);

describe("urgency", () => {
  it("uses slack, not just time to deadline", () => {
    expect(urgencyOf({ deadlineAt: NOW + 4 * HOUR, estimateMin: 10 }, NOW).urgency).toBe("urgent");
    expect(urgencyOf({ deadlineAt: NOW + 4 * HOUR, estimateMin: 180 }, NOW).urgency).toBe("immediate");
  });
  it("changes automatically as time passes", () => {
    const t = { deadlineAt: NOW + 10 * DAY };
    expect(urgencyOf(t, NOW).urgency).toBe("normal");
    expect(urgencyOf(t, NOW + 8 * DAY).urgency).toBe("approaching");
    expect(urgencyOf(t, NOW + 9.5 * DAY).urgency).toBe("urgent");
    expect(urgencyOf(t, NOW + 11 * DAY).urgency).toBe("immediate");
  });
  it("no deadline → not urgent", () => {
    expect(urgencyOf({}, NOW).urgency).toBe("not-urgent");
  });
});

describe("priority", () => {
  it("critical task with distant deadline can outrank a minor task due tomorrow", () => {
    const ranked = rankTasks(
      [
        { id: "minor", importance: 5, deadlineAt: NOW + 26 * HOUR, estimateMin: 15 },
        {
          id: "thesis",
          importance: 1,
          deadlineAt: NOW + 6 * DAY,
          estimateMin: 600,
          deadlineCriticality: "high",
          postponeConsequence: "severe",
        },
      ],
      NOW,
    );
    expect(ranked[0]!.task.id).toBe("thesis");
  });

  it("explains its reasoning", () => {
    const r = computePriority({ importance: 3, deadlineAt: NOW + 20 * HOUR, estimateMin: 180 }, NOW);
    expect(r.explanation).toMatch(/importance is High/);
    expect(r.explanation).toMatch(/deadline is in 20 hours/);
    expect(r.explanation).toMatch(/needs about 3 hours/);
  });

  it("flags overdue tasks", () => {
    const r = computePriority({ importance: 4, deadlineAt: NOW - 2 * HOUR }, NOW);
    expect(r.urgency).toBe("immediate");
    expect(r.reasons.join(" ")).toMatch(/overdue by 2 hours/);
  });

  it("blocked tasks drop, blocking tasks rise", () => {
    const base = { importance: 3 as const, deadlineAt: NOW + 2 * DAY };
    const blocking = computePriority({ ...base, blocksCount: 2 }, NOW).score;
    const plain = computePriority(base, NOW).score;
    const blocked = computePriority({ ...base, isBlocked: true }, NOW).score;
    expect(blocking).toBeGreaterThan(plain);
    expect(blocked).toBeLessThan(plain);
  });

  it("manual override wins but calculated level is kept", () => {
    const r = computePriority({ importance: 5, override: "critical" }, NOW);
    expect(r.level).toBe("critical");
    expect(r.calculatedLevel).toBe("low");
    expect(r.overridden).toBe(true);
    expect(r.explanation).toMatch(/^Critical priority because you set it to critical/);
  });

  it("is deterministic", () => {
    const input = { importance: 2 as const, deadlineAt: NOW + 30 * HOUR, estimateMin: 90 };
    expect(computePriority(input, NOW)).toEqual(computePriority(input, NOW));
  });
});
