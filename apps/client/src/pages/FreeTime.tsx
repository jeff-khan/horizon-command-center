import { useMemo, useState } from "react";
import { freeSlots, mergeIntervals, suggestForSlot, workloadCheck, formatMinutes, type FreeSlot } from "@horizon/core";
import { useNow } from "@horizon/ui";
import { SuggestionCard } from "../components/SuggestionCard.js";
import { tz } from "../lib/format.js";
import { dayEnd, dayWindow, feedback, recommendOptions, useBusy, useFeedback, workedRecently } from "../lib/planning.js";
import { useActiveTimer, useCategories, useTasks, useTimerHistory } from "../lib/store.js";
import { boundaryKey } from "../lib/useBoundary.js";

const hm = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(ms);
const dayName = (ms: number) => new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(ms);

export function FreeTimePage({ onOpen }: { onOpen: (id: string) => void }) {
  const tasks = useTasks();
  const cats = useCategories();
  const busy = useBusy(tasks);
  const f = useFeedback();
  const active = useActiveTimer();
  const history = useTimerHistory();
  const now = useNow();
  const [sel, setSel] = useState(0);
  const [breakMin, setBreakMin] = useState(0);
  const key = boundaryKey(tasks, now);

  const data = useMemo(() => {
    const t = Math.floor(now / 60_000) * 60_000;
    const end = t + 2 * 86400_000;
    const slots = freeSlots(busy, t, end, tz, dayWindow(), 10).slice(0, 12);
    const todayEnd = dayEnd(t);
    const todayFree = slots.filter((s) => s.start < todayEnd).reduce((n, s) => n + Math.min(s.end, todayEnd) - s.start, 0) / 60_000;
    const load = workloadCheck(tasks, busy, t, todayEnd > t ? todayEnd : t + 86400_000, tz, dayWindow());
    return { slots, todayEnd, todayFree: Math.round(todayFree), load };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, tasks, key]);

  const slot: FreeSlot | undefined = data.slots[sel] ?? data.slots[0];
  const effectiveStart = slot ? Math.max(slot.start, now) : now;
  const slotMin = slot ? Math.floor((slot.end - effectiveStart) / 60_000) : 0;
  const suggestions = useMemo(
    () => (slot ? suggestForSlot(tasks, slotMin, effectiveStart, { ...recommendOptions(cats, f, now, slot.start <= now ? workedRecently(active, history, now) : 0), breakMin }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, slot?.start, slot?.end, slotMin, cats, f, breakMin, key],
  );
  const saved = tasks.filter((t) => f.saved.includes(t.id) && t.status !== "done");

  // Timeline for the rest of today.
  const tl = useMemo(() => {
    const from = Math.floor(now / 60_000) * 60_000;
    const to = Math.max(data.todayEnd, from + 3600_000);
    const span = to - from;
    const blocks = mergeIntervals(busy.filter((b) => b.end > from && b.start < to)).map((b) => ({ left: ((Math.max(b.start, from) - from) / span) * 100, width: ((Math.min(b.end, to) - Math.max(b.start, from)) / span) * 100 }));
    return { from, to, blocks };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, data.todayEnd, key]);

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">Free time</h1>
        <p className="muted">{data.todayFree > 0 ? `${formatMinutes(data.todayFree)} free for the rest of today.` : "No free time left in today's window."} Suggestions only include tasks that fit.</p>
      </header>

      {data.load.overloaded && (
        <div className="card warn" role="note">
          <strong>Today is overloaded.</strong> About {formatMinutes(data.load.neededMin)} of work is due before the end of the day, but only {formatMinutes(data.load.freeMin)} is free. Consider moving or splitting something.
        </div>
      )}

      <div className="timeline" aria-hidden>
        <div className="timeline__bar">
          {tl.blocks.map((b, i) => <span key={i} className="timeline__busy" style={{ left: `${b.left}%`, width: `${b.width}%` }} />)}
        </div>
        <div className="timeline__labels"><span>Now {hm(tl.from)}</span><span>{hm(tl.to)}</span></div>
      </div>

      <div className="ft">
        <section>
          <h2 className="section">Free gaps</h2>
          {data.slots.length === 0 ? (
            <div className="empty"><p>No free gaps of 10 minutes or more in the next two days.</p></div>
          ) : (
            <ul className="slots" role="listbox" aria-label="Free gaps">
              {data.slots.map((s, i) => (
                <li key={s.start} role="option" aria-selected={i === sel} tabIndex={0} onClick={() => setSel(i)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setSel(i))}>
                  <span className="num">{s.start <= now ? "Now" : hm(s.start)} – {hm(s.end)}</span>
                  <span className="muted small">{dayName(s.start)}</span>
                  <strong className="num">{formatMinutes(s.start <= now ? Math.floor((s.end - now) / 60_000) : s.minutes)}</strong>
                </li>
              ))}
            </ul>
          )}
          <p className="hint">Busy time comes from tasks that have a start time. Classes and routines join this in the next phase.</p>
        </section>

        <section>
          <div className="sec-head">
            <h2 className="section">{slot ? `Available: ${formatMinutes(slotMin)}` : "Suggestions"}</h2>
            <label className="inline small">
              <input type="checkbox" checked={breakMin > 0} onChange={(e) => setBreakMin(e.target.checked ? 10 : 0)} /> Keep 10 min for a break
            </label>
          </div>
          <div className="sugg-list">
            {suggestions.map((s) => <SuggestionCard key={s.taskId ?? s.title} s={s} slotStart={effectiveStart} now={now} />)}
          </div>
        </section>
      </div>

      {saved.length > 0 && (
        <section>
          <h2 className="section">Saved for later</h2>
          <ul className="dump-list">
            {saved.map((t) => (
              <li key={t.id}>
                <span>{t.title}</span>
                <span className="muted small">{t.estimateMin ? `~${t.estimateMin} min` : "no estimate"}</span>
                <button className="btn btn--ghost" onClick={() => onOpen(t.id)}>Open</button>
                <button className="btn btn--ghost" onClick={() => feedback.unsave(t.id)}>Suggest again</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
