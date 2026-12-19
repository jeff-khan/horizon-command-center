import { useMemo } from "react";
import { Countdown, useNow } from "@horizon/ui";
import { useCalendarItems } from "../lib/calendar.js";
import { dayBounds } from "../lib/format.js";
import { useTasks } from "../lib/store.js";

/** Small always-on-top window (Windows app): what's happening now, or next, with a live countdown. */
export function MiniPage() {
  const tasks = useTasks();
  const now = useNow();
  const { start } = dayBounds(now);
  const items = useCalendarItems(tasks, start, start + 2 * 86400_000);
  const minute = Math.floor(now / 1000);
  const pick = useMemo(() => {
    const live = items.filter((i) => !i.done && i.end > now);
    const current = live.find((i) => i.source !== "deadline" && i.start <= now && i.source !== "routine") ?? live.find((i) => i.source !== "deadline" && i.start <= now);
    const nextDeadline = live.filter((i) => i.source === "deadline").sort((a, b) => a.start - b.start)[0];
    const next = live.filter((i) => i.start > now).sort((a, b) => a.start - b.start)[0];
    return current ?? nextDeadline ?? next ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, minute]);
  return (
    <div className="mini" data-tauri-drag-region>
      {pick ? (
        <>
          <span className="mini__label" data-tauri-drag-region>{pick.source === "deadline" ? "Due" : pick.start <= now ? "Now" : "Next"} · {pick.title}</span>
          <Countdown item={pick.source === "deadline" ? { kind: "deadline", endAt: pick.start } : { kind: "event", startAt: pick.start, endAt: pick.end }} size="compact" />
        </>
      ) : (
        <span className="mini__label" data-tauri-drag-region>Nothing scheduled. Enjoy the free time.</span>
      )}
    </div>
  );
}
