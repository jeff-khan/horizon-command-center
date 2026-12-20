import { countdown, formatSpoken, splitDuration, type CountdownState, type TimedItem } from "@horizon/core";
import { useNow } from "./useNow.js";
import "./countdown.css";

const STATE_LABEL: Record<CountdownState, string> = {
  upcoming: "Upcoming",
  "starting-now": "Starting now",
  "in-progress": "In progress",
  overdue: "Overdue",
  completed: "Completed",
};

export interface CountdownProps {
  item: TimedItem;
  size?: "compact" | "large";
  label?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function Countdown({ item, size = "compact", label }: CountdownProps) {
  const now = useNow();
  const v = countdown(item, now);
  const shownMs =
    v.state === "overdue" ? v.elapsedMs : v.state === "in-progress" && v.remainingMs === 0 ? v.elapsedMs : v.remainingMs;
  const countingDown = v.state === "upcoming" || v.state === "starting-now" || (v.state === "in-progress" && v.remainingMs > 0);
  const rounding = countingDown ? "ceil" : "floor";
  const p = splitDuration(shownMs, rounding);
  const units: [number, string, string][] = [
    [p.days, "Days", "d"],
    [p.hours, "Hours", "h"],
    [p.minutes, "Minutes", "m"],
    [p.seconds, "Seconds", "s"],
  ];
  const prefix = v.state === "overdue" ? "Overdue by" : v.state === "in-progress" && v.remainingMs === 0 ? "Elapsed" : null;

  return (
    <div className={`hz-cd hz-cd--${size}`} data-state={v.state}>
      <div className="hz-cd__meta">
        <span className="hz-cd__dot" aria-hidden />
        <span>{STATE_LABEL[v.state]}</span>
        {label && <span className="hz-cd__label">· {label}</span>}
      </div>
      {v.state === "completed" ? (
        <div className="hz-cd__done">
          {v.ended ? "Ended" : "Done"}
          {v.target != null && (
            <time dateTime={new Date(v.target).toISOString()}>
              {" "}
              {new Date(v.target).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
            </time>
          )}
        </div>
      ) : (
        <>
          {prefix && <div className="hz-cd__prefix">{prefix}</div>}
          {/* Visual digits are hidden from screen readers; a calmer spoken label is provided instead. */}
          <div className="hz-cd__digits" aria-hidden>
            {units.map(([n, long, short], i) => (
              <span className="hz-cd__unit" key={long}>
                <span className="hz-cd__num">{pad(n)}</span>
                <span className="hz-cd__u">{size === "large" ? long : short}</span>
                {i < 3 && <span className="hz-cd__sep">:</span>}
              </span>
            ))}
          </div>
          <span className="hz-sr">
            {prefix ?? (v.state === "in-progress" ? "Remaining" : item.kind === "deadline" && item.startAt == null ? "Due in" : "Starts in")} {formatSpoken(shownMs, rounding)}
          </span>
          {v.state === "in-progress" && v.progress != null && (
            <div className="hz-cd__bar" role="progressbar" aria-valuenow={Math.round(v.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
              <span style={{ transform: `scaleX(${v.progress})` }} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
