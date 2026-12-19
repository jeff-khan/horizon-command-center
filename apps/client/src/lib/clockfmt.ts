const p = (n: number) => String(n).padStart(2, "0");
/** HH:MM:SS for timers (hours always shown, seconds never hidden). */
export function hms(ms: number, round: "floor" | "ceil" = "floor"): [string, string, string] {
  const s = Math.max(0, round === "ceil" ? Math.ceil(ms / 1000 - 1e-9) : Math.floor(ms / 1000));
  return [p(Math.floor(s / 3600)), p(Math.floor((s % 3600) / 60)), p(s % 60)];
}
