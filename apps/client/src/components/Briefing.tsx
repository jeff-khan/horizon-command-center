import { useMemo } from "react";
import { dailyBriefing, freeSlots, habitStats, startOfLocalDay, type Task } from "@horizon/core";
import { useNow } from "@horizon/ui";
import { Icon } from "./Icon.js";
import { toast } from "./Toast.js";
import { useCalendarItems } from "../lib/calendar.js";
import { greeting, tz } from "../lib/format.js";
import { todayKey, useHabitLogs, useHabits } from "../lib/insights.js";
import { speak, speechSupported } from "../lib/notify.js";
import { dayEnd, dayWindow, useBusy } from "../lib/planning.js";

/** "Your day" summary on Home, with a button that reads it aloud. */
export function Briefing({ tasks }: { tasks: Task[] }) {
  const now = useNow();
  const minute = Math.floor(now / 60000);
  const day = startOfLocalDay(now, tz);
  const items = useCalendarItems(tasks, day, day + 86400_000);
  const busy = useBusy(tasks);
  const habits = useHabits();
  const logs = useHabitLogs();
  const today = todayKey(now);

  const b = useMemo(() => {
    const t = minute * 60000;
    const freeMin = freeSlots(busy, t, dayEnd(t), tz, dayWindow(), 10).reduce((n, s) => n + s.minutes, 0);
    const habitsDue = habits.filter((h) => !h.archived).map((h) => habitStats(h, logs, today)).filter((s) => s.dueToday && !s.doneToday && s.unit === "day").length;
    return dailyBriefing({ now: t, tz, greeting: greeting(t), items, tasks, freeMin, habitsDue });
  }, [items, tasks, busy, habits, logs, today, minute]);

  return (
    <article className="card briefing" aria-labelledby="brief-h">
      <div className="sec-head">
        <h2 className="h3" id="brief-h">Your day</h2>
        {speechSupported() && (
          <button className="btn btn--ghost" onClick={() => { if (!speak(b.spoken)) toast("Speech isn't available on this device."); }}>
            <Icon name="speak" size={18} /> Read it to me
          </button>
        )}
      </div>
      <ul className="briefing__lines">{b.lines.map((l) => <li key={l}>{l}</li>)}</ul>
    </article>
  );
}
