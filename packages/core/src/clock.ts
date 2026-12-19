/**
 * Shared clock: ONE timer for the whole app, aligned to wall-clock seconds.
 *
 * - Subscribers get the corrected current time (device time + server offset).
 * - The timer only runs while at least one subscriber exists.
 * - On resume / focus / time change, call `resync()` to emit immediately.
 * - Every emission re-reads the real clock; nothing accumulates, so sleep,
 *   backgrounding and manual clock changes can't cause drift.
 */

export type ClockListener = (now: number) => void;

export interface ClockDeps {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

const defaultDeps: ClockDeps = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
};

export class SharedClock {
  private listeners = new Set<ClockListener>();
  private handle: unknown = null;
  private offsetMs = 0;

  constructor(private deps: ClockDeps = defaultDeps) {}

  /** Corrected current time. */
  now(): number {
    return this.deps.now() + this.offsetMs;
  }

  /** Server-minus-device offset measured during sync. */
  setOffset(ms: number): void {
    this.offsetMs = ms;
    this.resync();
  }

  getOffset(): number {
    return this.offsetMs;
  }

  subscribe(fn: ClockListener): () => void {
    this.listeners.add(fn);
    if (this.listeners.size === 1) this.schedule();
    return () => {
      this.listeners.delete(fn);
      if (this.listeners.size === 0) this.stop();
    };
  }

  get subscriberCount(): number {
    return this.listeners.size;
  }

  /** Emit immediately and realign (call on visibilitychange/resume/timechange). */
  resync(): void {
    if (this.listeners.size === 0) return;
    this.stop();
    this.emit();
    this.schedule();
  }

  private emit(): void {
    const t = this.now();
    for (const fn of this.listeners) fn(t);
  }

  private schedule(): void {
    // Fire just after the next whole second so displayed seconds flip together.
    const delay = 1000 - (this.now() % 1000) + 5;
    this.handle = this.deps.setTimeout(() => {
      this.handle = null;
      this.emit();
      if (this.listeners.size > 0) this.schedule();
    }, delay);
  }

  private stop(): void {
    if (this.handle !== null) this.deps.clearTimeout(this.handle);
    this.handle = null;
  }
}

/**
 * Estimate server clock offset from one request round trip (NTP-style).
 * offset = serverTime - (clientSend + clientReceive) / 2
 */
export function estimateOffset(clientSend: number, serverTime: number, clientReceive: number): number {
  return Math.round(serverTime - (clientSend + clientReceive) / 2);
}
