import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import {
  addLocalDays,
  dateKey,
  dayRange,
  findConflicts,
  fromZoned,
  layoutLanes,
  monthGrid,
  snap,
  toZoned,
  weekDates,
  type CalendarItem,
  type Conflict,
  type LocalDateTime,
} from "@horizon/core";
import { Countdown, useNow } from "@horizon/ui";
import { BlockEditor, type BlockTarget } from "../components/BlockEditor.js";
import { Icon } from "../components/Icon.js";
import { toast } from "../components/Toast.js";
import { KIND_LABEL, useBlocks, useCalendarItems } from "../lib/calendar.js";
import { hms } from "../lib/clockfmt.js";
import { tz } from "../lib/format.js";
import { go } from "../lib/router.js";
import { setPrefs, usePrefs } from "../lib/prefs.js";
import { useCategories, useStore, useTasks } from "../lib/store.js";

type View = "day" | "week" | "month" | "year" | "agenda";
type LDate = Pick<LocalDateTime, "year" | "month" | "day">;

const HOUR_PX = 52;
const MIN = 60_000;
const DAY = 86400_000;
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, { timeZone: tz, ...o });
const hm = (ms: number) => fmt({ hour: "numeric", minute: "2-digit" }).format(ms);
const localOf = (ms: number): LDate => { const z = toZoned(ms, tz); return { year: z.year, month: z.month, day: z.day }; };
const noon = (d: LDate) => fromZoned({ ...d, hour: 12, minute: 0 }, tz);
const same = (a: LDate, b: LDate) => a.year === b.year && a.month === b.month && a.day === b.day;

export function CalendarPage({ onOpen }: { onOpen: (taskId: string) => void }) {
  const prefs = usePrefs();
  const view = prefs.calendarView;
  const setView = (v: View) => setPrefs({ calendarView: v });
  const now = useNow();
  const [cursor, setCursor] = useState<LDate>(() => localOf(Date.now()));
  const [editor, setEditor] = useState<BlockTarget | null>(null);
  const [routineItem, setRoutineItem] = useState<CalendarItem | null>(null);
  const [showConflicts, setShowConflicts] = useState(false);
  const tasks = useTasks();
  const blocks = useBlocks();
  const store = useStore();
  const today = localOf(now);

  const range = useMemo(() => {
    if (view === "day") return { days: [cursor], ...dayRange(cursor, tz) };
    if (view === "week") {
      const days = weekDates(noon(cursor), tz, prefs.weekStartsOn);
      return { days, start: dayRange(days[0]!, tz).start, end: dayRange(days[6]!, tz).end };
    }
    if (view === "month") {
      const g = monthGrid(cursor.year, cursor.month, prefs.weekStartsOn);
      return { days: g, start: dayRange(g[0]!, tz).start, end: dayRange(g[41]!, tz).end };
    }
    if (view === "year") return { days: [], start: dayRange({ year: cursor.year, month: 1, day: 1 }, tz).start, end: dayRange({ year: cursor.year + 1, month: 1, day: 1 }, tz).start };
    const days = Array.from({ length: 14 }, (_, i) => addLocalDays({ ...cursor, hour: 0, minute: 0 }, i));
    return { days, start: dayRange(cursor, tz).start, end: dayRange(days[13]!, tz).end };
  }, [view, cursor, prefs.weekStartsOn]);

  const items = useCalendarItems(tasks, range.start, range.end, { includeDone: true });
  const conflicts = useMemo(() => (view === "year" ? [] : findConflicts(items.filter((i) => i.end > now))), [items, view, now > range.end ? 0 : Math.floor(now / MIN)]);
  const conflictKeys = useMemo(() => new Set(conflicts.flatMap((c) => [c.a.key, c.b.key])), [conflicts]);

  const step = (dir: number) => {
    const base = { ...cursor, hour: 0, minute: 0 };
    if (view === "day") setCursor(localOf(noon(addLocalDays(base, dir))));
    else if (view === "week") setCursor(localOf(noon(addLocalDays(base, 7 * dir))));
    else if (view === "agenda") setCursor(localOf(noon(addLocalDays(base, 14 * dir))));
    else if (view === "month") { const m = cursor.month - 1 + dir; setCursor({ year: cursor.year + Math.floor(m / 12), month: ((m % 12) + 12) % 12 + 1, day: 1 }); }
    else setCursor({ year: cursor.year + dir, month: 1, day: 1 });
  };
  const title = (() => {
    const c = noon(cursor);
    if (view === "day") return fmt({ weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(c);
    if (view === "week") {
      const a = noon(range.days[0]!), b = noon(range.days[6]!);
      return `${fmt({ month: "short", day: "numeric" }).format(a)} – ${fmt({ month: "short", day: "numeric", year: "numeric" }).format(b)}`;
    }
    if (view === "month") return fmt({ month: "long", year: "numeric" }).format(c);
    if (view === "year") return String(cursor.year);
    return `Next two weeks from ${fmt({ month: "short", day: "numeric" }).format(c)}`;
  })();

  const openItem = useCallback(
    (it: CalendarItem) => {
      if (it.source === "task" || it.source === "deadline") return onOpen(it.refId);
      if (it.source === "routine") return setRoutineItem(it);
      const row = blocks.find((b) => b.id === it.rowId);
      if (row) setEditor({ mode: "edit", block: row, occurrenceAt: it.occurrenceAt, start: it.start, end: it.end });
    },
    [blocks, onOpen],
  );

  const canDrag = useCallback(
    (it: CalendarItem) => {
      if (it.source === "block") return true;
      if (it.source !== "task" || it.done) return false;
      const t = tasks.find((x) => x.id === it.refId);
      // A fixed task's end is its deadline; dragging would change the deadline, so it is edited in the form instead.
      return !!t && !(t.flexibility === "fixed" && t.deadlineAt != null);
    },
    [tasks],
  );

  /** Commit a drag (move or resize). Deadlines are never changed by dragging. */
  const commitMove = useCallback(
    async (it: CalendarItem, start: number, end: number) => {
      if (start === it.start && end === it.end) return;
      try {
        if (it.source === "task") {
          const t = tasks.find((x) => x.id === it.refId);
          if (!t) return;
          const prev = { startAt: t.startAt, estimateMin: t.estimateMin };
          const est = Math.round((end - start) / MIN);
          await store.updateTask(t.id, { startAt: start, estimateMin: est !== Math.round((it.end - it.start) / MIN) ? est : t.estimateMin });
          toast(`Moved “${t.title}” to ${fmt({ weekday: "short", hour: "numeric", minute: "2-digit" }).format(start)}.`, { label: "Undo", run: () => void store.updateTask(t.id, prev) });
        } else if (it.source === "block") {
          const row = blocks.find((b) => b.id === it.rowId);
          if (!row) return;
          if (row.recurrence && !row.seriesId && it.occurrenceAt != null) {
            const occ = it.occurrenceAt;
            await store.editOccurrence(row.id, occ, { startAt: start, endAt: end });
            toast("Moved this occurrence only. Open it to change the whole series.", { label: "Undo", run: () => void store.editOccurrence(row.id, occ, { startAt: it.start, endAt: it.end }) });
          } else {
            await store.updateBlock(row.id, { startAt: start, endAt: end });
            toast(`Moved “${row.title}”.`, { label: "Undo", run: () => void store.updateBlock(row.id, { startAt: it.start, endAt: it.end }) });
          }
        }
      } catch (e) {
        toast(e instanceof Error ? e.message : "Couldn't move that.");
      }
    },
    [blocks, store, tasks],
  );

  return (
    <div className="page page--wide cal">
      <header className="page-head">
        <h1 className="page-title">Calendar</h1>
        <div className="cal__bar">
          <div className="seg" role="tablist" aria-label="View">
            {(["day", "week", "month", "year", "agenda"] as View[]).map((v) => (
              <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}>{v[0]!.toUpperCase() + v.slice(1)}</button>
            ))}
          </div>
          <div className="cal__nav">
            <button className="icon-btn" onClick={() => step(-1)} aria-label="Previous">‹</button>
            <button className="btn btn--ghost" onClick={() => setCursor(localOf(Date.now()))}>Today</button>
            <button className="icon-btn" onClick={() => step(1)} aria-label="Next">›</button>
          </div>
          <button className="btn btn--primary" onClick={() => { const s = snap(Math.max(now, noon(cursor) - 3 * 3600_000), 30) + 30 * MIN; setEditor({ mode: "new", start: s, end: s + 3600_000 }); }}>
            <Icon name="plus" size={18} /> New block
          </button>
        </div>
        <p className="cal__title" aria-live="polite">{title}</p>
      </header>

      {conflicts.length > 0 && (
        <div className={`card conflicts ${conflicts.some((c) => c.severity === "hard") ? "warn" : ""}`} role="note">
          <button className="conflicts__toggle" onClick={() => setShowConflicts((s) => !s)} aria-expanded={showConflicts}>
            <strong>{conflicts.length} {conflicts.length === 1 ? "clash" : "clashes"}</strong> in this view{conflicts.some((c) => c.severity === "hard") ? ", including fixed commitments that overlap" : ""}. {showConflicts ? "Hide" : "Show"}
          </button>
          {showConflicts && <ConflictList conflicts={conflicts} onOpen={openItem} />}
        </div>
      )}

      {(view === "day" || view === "week") && (
        <TimeGrid canDrag={canDrag} days={range.days} items={items} now={now} today={today} conflictKeys={conflictKeys} onOpen={openItem} onMove={commitMove}
          onCreate={(start, end) => setEditor({ mode: "new", start, end })} onDayClick={(d) => { setCursor(d); setView("day"); }} />
      )}
      {view === "month" && <MonthView days={range.days as ReturnType<typeof monthGrid>} items={items} today={today} onDay={(d) => { setCursor(d); setView("day"); }} />}
      {view === "year" && <YearView year={cursor.year} items={items} today={today} weekStartsOn={prefs.weekStartsOn} onDay={(d) => { setCursor(d); setView("day"); }} />}
      {view === "agenda" && <Agenda days={range.days} items={items} now={now} conflictKeys={conflictKeys} onOpen={openItem} />}

      {editor && <BlockEditor target={editor} onClose={() => setEditor(null)} />}
      {routineItem && <RoutineDialog item={routineItem} onClose={() => setRoutineItem(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------- time grid

interface Drag {
  mode: "move" | "resize" | "create";
  item?: CalendarItem;
  dayIdx: number;
  x0: number;
  y0: number;
  start: number;
  end: number;
  moved: boolean;
  /** Can be opened but not dragged (routine, deadline, done, fixed task with a deadline). */
  locked?: boolean;
}

function TimeGrid(props: {
  days: LDate[];
  items: CalendarItem[];
  now: number;
  today: LDate;
  conflictKeys: Set<string>;
  onOpen: (it: CalendarItem) => void;
  onMove: (it: CalendarItem, start: number, end: number) => void;
  onCreate: (start: number, end: number) => void;
  onDayClick: (d: LDate) => void;
  canDrag: (it: CalendarItem) => boolean;
}) {
  const { days, items, now, today, conflictKeys } = props;
  const cats = useCategories();
  const colorOf = (id: string | null) => cats.find((c) => c.id === id)?.color;
  const scroller = useRef<HTMLDivElement>(null);
  const cols = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [ghost, setGhost] = useState<{ key: string | null; start: number; end: number } | null>(null);

  const ranges = useMemo(() => days.map((d) => dayRange(d, tz)), [days]);
  useEffect(() => {
    // Scroll to an hour before now (or 7 AM) on first show.
    const h = days.some((d) => same(d, today)) ? Math.max(0, toZoned(Date.now(), tz).hour - 1) : 7;
    scroller.current?.scrollTo({ top: h * HOUR_PX });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days.length, dateKey(days[0]!)]);

  const perDay = useMemo(
    () =>
      ranges.map((r) => {
        const xs = items.filter((i) => i.end > r.start && i.start < r.end && i.source !== "deadline");
        return { timed: layoutLanes(xs), deadlines: items.filter((i) => i.source === "deadline" && i.start >= r.start && i.start < r.end) };
      }),
    [ranges, items],
  );

  const minutesAt = (clientY: number) => {
    const rect = cols.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1440, ((clientY - rect.top) / HOUR_PX) * 60));
  };
  const colWidth = () => cols.current!.getBoundingClientRect().width / days.length;

  function onItemDown(e: RPointerEvent, it: CalendarItem, dayIdx: number, mode: "move" | "resize") {
    e.stopPropagation();
    if (e.button !== 0) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { mode, item: it, dayIdx, x0: e.clientX, y0: e.clientY, start: it.start, end: it.end, moved: false, locked: !props.canDrag(it) };
  }
  function onColDown(e: RPointerEvent, dayIdx: number) {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".ev")) return;
    const m = Math.floor(minutesAt(e.clientY) / 15) * 15;
    const start = ranges[dayIdx]!.start + m * MIN;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { mode: "create", dayIdx, x0: e.clientX, y0: e.clientY, start, end: start + 15 * MIN, moved: false };
    setGhost({ key: null, start, end: start + 15 * MIN });
  }
  function onMove(e: RPointerEvent) {
    const d = drag.current;
    if (!d || d.locked) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return;
    d.moved = true;
    const dy = Math.round((((e.clientY - d.y0) / HOUR_PX) * 60) / 15) * 15 * MIN;
    if (d.mode === "create") {
      const m = Math.round(minutesAt(e.clientY) / 15) * 15;
      const end = Math.max(ranges[d.dayIdx]!.start + m * MIN, d.start + 15 * MIN);
      setGhost({ key: null, start: d.start, end });
      d.end = end;
    } else if (d.item) {
      const dayShift = days.length > 1 ? Math.round((e.clientX - d.x0) / colWidth()) : 0;
      if (d.mode === "move") {
        const s = d.item.start + dy + dayShift * DAY;
        setGhost({ key: d.item.key, start: s, end: s + (d.item.end - d.item.start) });
      } else {
        setGhost({ key: d.item.key, start: d.item.start, end: Math.max(d.item.start + 15 * MIN, d.item.end + dy) });
      }
    }
  }
  function onUp() {
    const d = drag.current;
    drag.current = null;
    const g = ghost;
    setGhost(null);
    if (!d) return;
    if (d.locked && d.item) return props.onOpen(d.item);
    if (d.mode === "create") {
      const end = d.moved ? d.end : d.start + 60 * MIN;
      return props.onCreate(d.start, end);
    }
    if (!d.item) return;
    if (!d.moved) return props.onOpen(d.item);
    if (g) props.onMove(d.item, g.start, g.end);
  }

  const nowIdx = days.findIndex((d) => same(d, today));
  const nowMin = nowIdx >= 0 ? (now - ranges[nowIdx]!.start) / MIN : 0;

  return (
    <div className={`tg ${days.length > 1 ? "is-week" : ""}`} style={{ ["--cols" as string]: days.length }}>
      <div className="tg__head">
        {days.map((d, i) => (
          <button key={i} className={`tg__day ${same(d, today) ? "is-today" : ""}`} onClick={() => props.onDayClick(d)}>
            <span>{fmt({ weekday: "short" }).format(noon(d))}</span>
            <b>{d.day}</b>
          </button>
        ))}
      </div>
      <div className="tg__dl">
        <span className="tg__dl-label">Due</span>
        {perDay.map((p, i) => (
          <div key={i} className="tg__dl-col">
            {p.deadlines.map((it) => (
              <button key={it.key} className="dl-chip" onClick={() => props.onOpen(it)} title={`${it.title}, due ${hm(it.start)}`}>
                {hm(it.start)} {it.title}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="tg__scroll" ref={scroller} tabIndex={0} role="region" aria-label="Calendar times, scroll to see more hours">
        <div className="tg__body" style={{ height: 24 * HOUR_PX }}>
          <div className="tg__hours" aria-hidden>
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} style={{ top: h * HOUR_PX }}>{h === 0 ? "" : fmt({ hour: "numeric" }).format(fromZoned({ ...days[0]!, hour: h, minute: 0 }, tz))}</span>
            ))}
          </div>
          <div className="tg__cols" ref={cols} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; setGhost(null); }}>
            {days.map((d, di) => {
              const r = ranges[di]!;
              const top = (ms: number) => ((Math.max(ms, r.start) - r.start) / MIN / 60) * HOUR_PX;
              return (
                <div key={di} className={`tg__col ${same(d, today) ? "is-today" : ""}`} onPointerDown={(e) => onColDown(e, di)} data-testid={`col-${dateKey(d)}`}>
                  {perDay[di]!.timed.map(({ item: it, lane, lanes }) => {
                    const g = ghost && ghost.key === it.key ? ghost : null;
                    const s = g ? g.start : it.start;
                    const e = g ? g.end : it.end;
                    const t = top(s);
                    const h = Math.max(18, top(Math.min(e, r.end)) - t);
                    const c = colorOf(it.categoryId);
                    return (
                      <div
                        key={it.key}
                        className={`ev ev--${it.kind} ${it.done ? "is-done" : ""} ${conflictKeys.has(it.key) ? "is-clash" : ""} ${g ? "is-drag" : ""} ${it.end <= now ? "is-past" : ""}`}
                        style={{ top: t, height: h, left: `calc(${(lane / lanes) * 100}% + 2px)`, width: `calc(${100 / lanes}% - 4px)`, ...(c ? { ["--ev" as string]: c } : {}) }}
                        onPointerDown={(ev) => onItemDown(ev, it, di, "move")}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(ev) => ev.key === "Enter" && props.onOpen(it)}
                        aria-label={`${it.title}, ${hm(it.start)} to ${hm(it.end)}, ${KIND_LABEL[it.kind]}`}
                        data-key={it.key}
                      >
                        <span className="ev__title">{it.recurring && <Icon name="repeat" size={12} />} {it.title}</span>
                        {h > 34 && <span className="ev__time">{hm(s)} – {hm(e)}</span>}
                        {h > 52 && !it.done && <ItemTimer start={it.start} end={it.end} />}
                        {props.canDrag(it) && <span className="ev__resize" onPointerDown={(ev) => onItemDown(ev, it, di, "resize")} aria-hidden />}
                      </div>
                    );
                  })}
                  {ghost && ghost.key === null && drag.current?.dayIdx === di && (
                    <div className="ev ev--ghost" style={{ top: top(ghost.start), height: Math.max(12, top(ghost.end) - top(ghost.start)) }}>
                      <span className="ev__time">{hm(ghost.start)} – {hm(ghost.end)}</span>
                    </div>
                  )}
                  {di === nowIdx && <div className="tg__now" style={{ top: (nowMin / 60) * HOUR_PX }} aria-hidden />}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <p className="hint">Drag on empty space to add a block. Drag an item to move it, or its bottom edge to change its length. Moving a task changes only its planned start, never its deadline.</p>
    </div>
  );
}

/** Small live countdown inside a calendar item: "in 01:20:05" or "ends in 00:12:40". */
function ItemTimer({ start, end }: { start: number; end: number }) {
  const now = useNow();
  if (end <= now || start - now > DAY) return null;
  if (start > now) return <span className="ev__cd">in {hms(start - now, "ceil").join(":")}</span>;
  return <span className="ev__cd">ends in {hms(end - now, "ceil").join(":")}</span>;
}

// ---------------------------------------------------------------- month / year

function MonthView({ days, items, today, onDay }: { days: ReturnType<typeof monthGrid>; items: CalendarItem[]; today: LDate; onDay: (d: LDate) => void }) {
  const byDay = useMemo(() => {
    const m = new Map<string, CalendarItem[]>();
    for (const it of items) {
      const k = dateKey(localOf(it.start));
      m.set(k, [...(m.get(k) ?? []), it]);
    }
    return m;
  }, [items]);
  return (
    <div className="month" role="grid">
      {days.slice(0, 7).map((d) => <span key={d.key} className="month__wd" role="columnheader">{fmt({ weekday: "short" }).format(noon(d))}</span>)}
      {days.map((d) => {
        const xs = (byDay.get(d.key) ?? []).filter((i) => !i.done);
        const shown = xs.filter((i) => i.source !== "routine").slice(0, 3);
        const routine = xs.filter((i) => i.source === "routine").length;
        const more = xs.filter((i) => i.source !== "routine").length - shown.length;
        return (
          <button key={d.key} role="gridcell" className={`month__cell ${d.inMonth ? "" : "is-out"} ${same(d, today) ? "is-today" : ""}`} onClick={() => onDay(d)} aria-label={`${fmt({ weekday: "long", month: "long", day: "numeric" }).format(noon(d))}, ${xs.length} items`}>
            <b>{d.day}</b>
            {shown.map((i) => (
              <span key={i.key} className={`month__ev month__ev--${i.kind}`}>{i.source === "deadline" ? "Due: " : `${hm(i.start)} `}{i.title}</span>
            ))}
            {more > 0 && <span className="month__more">+{more} more</span>}
            {routine > 0 && <span className="month__routine">{routine} routine</span>}
          </button>
        );
      })}
    </div>
  );
}

function YearView({ year, items, today, weekStartsOn, onDay }: { year: number; items: CalendarItem[]; today: LDate; weekStartsOn: number; onDay: (d: LDate) => void }) {
  const load = useMemo(() => {
    const m = new Map<string, { min: number; due: number }>();
    for (const it of items) {
      if (it.done || it.source === "routine") continue;
      const k = dateKey(localOf(it.start));
      const v = m.get(k) ?? { min: 0, due: 0 };
      if (it.source === "deadline") v.due++;
      else v.min += (it.end - it.start) / MIN;
      m.set(k, v);
    }
    return m;
  }, [items]);
  return (
    <div className="year">
      {Array.from({ length: 12 }, (_, i) => {
        const g = monthGrid(year, i + 1, weekStartsOn);
        return (
          <section key={i} className="year__m">
            <h3>{fmt({ month: "long" }).format(fromZoned({ year, month: i + 1, day: 15, hour: 12, minute: 0 }, tz))}</h3>
            <div className="year__grid">
              {g.map((d) => {
                const v = load.get(d.key);
                const lvl = !v ? 0 : v.min >= 360 ? 3 : v.min >= 120 ? 2 : v.min > 0 ? 1 : 0;
                return d.inMonth ? (
                  <button key={d.key} className={`year__d lvl${lvl} ${v?.due ? "has-due" : ""} ${same(d, today) ? "is-today" : ""}`} onClick={() => onDay(d)} aria-label={`${d.key}${v?.due ? `, ${v.due} due` : ""}`}>{d.day}</button>
                ) : <span key={d.key} />;
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- agenda

function Agenda({ days, items, now, conflictKeys, onOpen }: { days: LDate[]; items: CalendarItem[]; now: number; conflictKeys: Set<string>; onOpen: (it: CalendarItem) => void }) {
  const [showRoutine, setShowRoutine] = useState(false);
  const groups = days.map((d) => {
    const r = dayRange(d, tz);
    return { d, xs: items.filter((i) => i.start >= r.start && i.start < r.end && !i.done && (i.end > now || i.start >= now || (i.source === "deadline" && i.start > now)) && (showRoutine || i.source !== "routine")) };
  });
  return (
    <div className="agenda">
      <label className="inline agenda__toggle"><input type="checkbox" checked={showRoutine} onChange={(e) => setShowRoutine(e.target.checked)} /> Show routine activities</label>
      {groups.every((g) => g.xs.length === 0) && <div className="empty"><p>Nothing coming up in these two weeks.</p></div>}
      {groups.filter((g) => g.xs.length).map((g) => (
        <section key={dateKey(g.d)}>
          <h2 className="agenda__day">{fmt({ weekday: "long", month: "long", day: "numeric" }).format(noon(g.d))}</h2>
          <ul className="agenda__list">
            {g.xs.map((it) => (
              <li key={it.key}>
                <button className={`agenda__item ${conflictKeys.has(it.key) ? "is-clash" : ""}`} onClick={() => onOpen(it)}>
                  <span className="agenda__time">{it.source === "deadline" ? `Due ${hm(it.start)}` : `${hm(it.start)} – ${hm(it.end)}`}</span>
                  <span className="agenda__title">{it.title}</span>
                  <span className={`pill kind--${it.kind}`}>{KIND_LABEL[it.kind]}</span>
                  <Countdown item={it.source === "deadline" ? { kind: "deadline", endAt: it.start } : { kind: "event", startAt: it.start, endAt: it.end }} size="compact" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ConflictList({ conflicts, onOpen }: { conflicts: Conflict[]; onOpen: (it: CalendarItem) => void }) {
  return (
    <ul className="conflicts__list">
      {conflicts.slice(0, 12).map((c, i) => (
        <li key={i}>
          <span className={`pill ${c.severity === "hard" ? "pill--critical" : ""}`}>{c.severity === "hard" ? "Both fixed" : "Can move"}</span>{" "}
          {fmt({ weekday: "short", hour: "numeric", minute: "2-digit" }).format(c.b.start)}:{" "}
          <button className="link" onClick={() => onOpen(c.a)}>{c.a.title}</button> and <button className="link" onClick={() => onOpen(c.b)}>{c.b.title}</button> overlap by {c.overlapMin} min.
        </li>
      ))}
    </ul>
  );
}

function RoutineDialog({ item, onClose }: { item: CalendarItem; onClose: () => void }) {
  const store = useStore();
  const date = dateKey(localOf(item.start));
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="rd-title">
        <header className="editor__head">
          <h2 id="rd-title">{item.title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </header>
        <p className="muted">{fmt({ weekday: "long", hour: "numeric", minute: "2-digit" }).format(item.start)} – {hm(item.end)} · from your weekly routine{item.fixed ? " · fixed" : ""}{item.location ? ` · ${item.location}` : ""}</p>
        <Countdown item={{ kind: "event", startAt: item.start, endAt: item.end }} size="compact" />
        <footer className="editor__foot">
          <button className="btn btn--primary" onClick={() => { onClose(); go("routine"); }}>Edit routine</button>
          <button className="btn" onClick={async () => { await store.setOverride(date, null); toast(`No routine on ${date}.`, { label: "Undo", run: () => void store.clearOverride(date) }); onClose(); }}>No routine this day</button>
        </footer>
      </div>
    </div>
  );
}
