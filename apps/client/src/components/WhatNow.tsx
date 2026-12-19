import { useMemo, useState } from "react";
import { freeSlots, whatNow, formatMinutes } from "@horizon/core";
import { tz } from "../lib/format.js";
import { useNow } from "@horizon/ui";
import { dayEnd, dayWindow, feedback, recommendOptions, useBusy, useFeedback, workedRecently } from "../lib/planning.js";
import { useActiveTimer, useCategories, useTasks, useTimerHistory } from "../lib/store.js";
import { boundaryKey } from "../lib/useBoundary.js";
import { SuggestionCard } from "./SuggestionCard.js";

const hm = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(ms);

export function WhatNow() {
  const tasks = useTasks();
  const cats = useCategories();
  const busy = useBusy(tasks);
  const f = useFeedback();
  const active = useActiveTimer();
  const history = useTimerHistory();
  const now = useNow();
  const [showAlt, setShowAlt] = useState(false);
  const key = boundaryKey(tasks, now);
  const ans = useMemo(
    () => whatNow(tasks, busy, now, dayEnd(now), recommendOptions(cats, f, now, workedRecently(active, history, now))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, busy, cats, f, key, active?.id, history.length],
  );

  const laterStart = (minutes: number) => {
    const from = ans.nextBlock ? ans.nextBlock.end : now + (ans.freeMin + 1) * 60_000;
    const slot = freeSlots(busy, from, from + 7 * 86400_000, tz, dayWindow(), 10).find((x) => x.minutes >= minutes + 5);
    return slot?.start ?? null;
  };
  if (active) return null; // a timer is running: Focus is the answer
  return (
    <section className="card whatnow" aria-labelledby="wn-h">
      <p className="eyebrow-s" id="wn-h">What should I do now?</p>
      {ans.current && ans.current.kind !== "task" ? (
        <p className="h3">You're in “{ans.current.title}” until {hm(ans.current.end)}.</p>
      ) : (
        <p className="muted small">
          {ans.freeMin > 0 ? `${formatMinutes(ans.freeMin)} free` : "Your day window has ended"}
          {ans.nextBlock ? ` until “${ans.nextBlock.title}” at ${hm(ans.nextBlock.start)}` : ans.freeMin > 0 ? " until the end of your day" : ""}.
        </p>
      )}
      {ans.top && <SuggestionCard s={ans.top} slotStart={now} now={now} laterStart={laterStart} />}
      {ans.alternatives.length > 0 && (
        <>
          <button className="btn btn--ghost" aria-expanded={showAlt} onClick={() => setShowAlt((x) => !x)}>
            {showAlt ? "Hide alternatives" : `View ${ans.alternatives.length} alternative${ans.alternatives.length === 1 ? "" : "s"}`}
          </button>
          {showAlt && <div className="alts">{ans.alternatives.map((s) => <SuggestionCard key={s.taskId ?? s.title} s={s} slotStart={now} now={now} compact laterStart={laterStart} />)}</div>}
        </>
      )}
      {f.rejected.length > 0 && <button className="btn btn--ghost small" onClick={() => feedback.clearRejected()}>Show skipped suggestions again ({f.rejected.length})</button>}
    </section>
  );
}
