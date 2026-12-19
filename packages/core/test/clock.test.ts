import { describe, expect, it } from "vitest";
import { SharedClock, estimateOffset } from "../src/clock.js";

function fakeDeps(start: number) {
  let now = start;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  return {
    deps: {
      now: () => now,
      setTimeout: (fn: () => void, ms: number) => {
        const id = nextId++;
        timers.push({ at: now + ms, fn, id });
        return id;
      },
      clearTimeout: (h: unknown) => {
        const i = timers.findIndex((t) => t.id === h);
        if (i >= 0) timers.splice(i, 1);
      },
    },
    get pending() {
      return timers.length;
    },
    advance(ms: number) {
      const target = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > target) break;
        timers.shift();
        now = t.at;
        t.fn();
      }
      now = target;
    },
    /** Jump the device clock without firing timers (sleep / manual change). */
    jump(ms: number) {
      now += ms;
    },
  };
}

describe("SharedClock", () => {
  it("uses one timer no matter how many subscribers", () => {
    const f = fakeDeps(1_000_000_250);
    const clock = new SharedClock(f.deps);
    const unsubs = Array.from({ length: 500 }, () => clock.subscribe(() => {}));
    expect(f.pending).toBe(1);
    expect(clock.subscriberCount).toBe(500);
    unsubs.forEach((u) => u());
    expect(f.pending).toBe(0);
  });

  it("ticks aligned to whole seconds", () => {
    const f = fakeDeps(1_000_000_250);
    const clock = new SharedClock(f.deps);
    const seen: number[] = [];
    clock.subscribe((t) => seen.push(t));
    f.advance(3000);
    expect(seen.length).toBe(3);
    for (const t of seen) expect(t % 1000).toBeLessThan(50);
  });

  it("resync after sleep reports the real time immediately", () => {
    const f = fakeDeps(1_000_000_000);
    const clock = new SharedClock(f.deps);
    const seen: number[] = [];
    clock.subscribe((t) => seen.push(t));
    f.jump(8 * 3600_000); // device slept, no timers fired
    clock.resync();
    expect(seen.at(-1)).toBe(1_000_000_000 + 8 * 3600_000);
    expect(f.pending).toBe(1);
  });

  it("applies server offset", () => {
    const f = fakeDeps(5_000);
    const clock = new SharedClock(f.deps);
    clock.setOffset(1500);
    expect(clock.now()).toBe(6_500);
  });

  it("estimates offset from a round trip", () => {
    // client sent at 1000, server says 5050, client received at 1100 → midpoint 1050 → offset 4000
    expect(estimateOffset(1000, 5050, 1100)).toBe(4000);
  });
});
