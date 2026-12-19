import { useEffect, useState } from "react";
import { describeRule, fromZoned, localWeekday, newId, toZoned, type BlockKind, type RecurrenceRule, type ReminderConfig, type ReminderMode, type TimeBlock } from "@horizon/core";
import { Countdown } from "@horizon/ui";
import { tz } from "../lib/format.js";
import { useCategories, useStore } from "../lib/store.js";
import { Icon } from "./Icon.js";
import { toast } from "./Toast.js";

/** What the editor opens on: a new block, or an existing block/occurrence. */
export type BlockTarget =
  | { mode: "new"; start: number; end: number }
  | { mode: "edit"; block: TimeBlock; occurrenceAt: number | null; start: number; end: number };

type Repeat = "none" | "daily" | "weekdays" | "weekly" | "monthly";

const p2 = (n: number) => String(n).padStart(2, "0");
const dateVal = (ms: number) => { const z = toZoned(ms, tz); return `${z.year}-${p2(z.month)}-${p2(z.day)}`; };
const timeVal = (ms: number) => { const z = toZoned(ms, tz); return `${p2(z.hour)}:${p2(z.minute)}`; };
function combine(date: string, time: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  return fromZoned({ year: +d[1]!, month: +d[2]!, day: +d[3]!, hour: +t[1]!, minute: +t[2]! }, tz);
}
function repeatOf(r: RecurrenceRule | null): Repeat {
  if (!r) return "none";
  if (r.freq === "daily") return "daily";
  if (r.freq === "monthly") return "monthly";
  if (r.freq === "weekly" && r.byWeekday?.length === 5 && [1, 2, 3, 4, 5].every((d) => r.byWeekday!.includes(d))) return "weekdays";
  return "weekly";
}
function ruleOf(rep: Repeat, start: number, prev: RecurrenceRule | null): RecurrenceRule | null {
  const ex = prev?.exdates;
  const z = toZoned(start, tz);
  switch (rep) {
    case "none": return null;
    case "daily": return { freq: "daily", exdates: ex };
    case "weekdays": return { freq: "weekly", byWeekday: [1, 2, 3, 4, 5], exdates: ex };
    case "weekly": return { freq: "weekly", byWeekday: [localWeekday(z)], exdates: ex };
    case "monthly": return { freq: "monthly", exdates: ex };
  }
}

export function BlockEditor({ target, onClose }: { target: BlockTarget; onClose: () => void }) {
  const store = useStore();
  const cats = useCategories();
  const editing = target.mode === "edit" ? target.block : null;
  const series = editing && (editing.recurrence != null || editing.seriesId != null);
  const [title, setTitle] = useState(editing?.title ?? "");
  const [kind, setKind] = useState<BlockKind>(editing?.kind ?? "fixed");
  const [date, setDate] = useState(dateVal(target.start));
  const [start, setStart] = useState(timeVal(target.start));
  const [end, setEnd] = useState(timeVal(target.end));
  const [repeat, setRepeat] = useState<Repeat>(repeatOf(editing?.recurrence ?? null));
  const [categoryId, setCategoryId] = useState<string | null>(editing?.categoryId ?? null);
  const [location, setLocation] = useState(editing?.location ?? "");
  const [description, setDescription] = useState(editing?.description ?? "");
  const firstRem = editing?.reminders[0] ?? null;
  const [remOffset, setRemOffset] = useState<number>(firstRem ? firstRem.offsetMin : -1);
  const [remMode, setRemMode] = useState<ReminderMode>(firstRem?.mode ?? "notify");
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  const startAt = combine(date, start);
  let endAt = combine(date, end);
  if (startAt != null && endAt != null && endAt <= startAt) endAt += 86400_000; // ends after midnight
  const isOccurrence = editing != null && target.mode === "edit" && target.occurrenceAt != null;
  const masterId = editing?.seriesId ?? editing?.id ?? null;

  function validate(): { startAt: number; endAt: number } | null {
    if (!title.trim()) return setError("Give it a name."), null;
    if (startAt == null || endAt == null) return setError("Pick a date, a start and an end."), null;
    if (endAt - startAt > 24 * 3600_000) return setError("A block can be at most 24 hours."), null;
    setError(null);
    return { startAt, endAt };
  }
  const reminders = (): ReminderConfig[] =>
    remOffset < 0 ? [] : [{ id: firstRem?.id ?? newId(), offsetMin: remOffset, anchor: "start", mode: remMode, repeatEveryMin: 0, repeatCount: 0, escalate: false, message: null }];
  const common = () => ({ title: title.trim(), kind, categoryId, location: location.trim() || null, description: description.trim() || null, reminders: reminders() });

  async function saveNew() {
    const v = validate();
    if (!v) return;
    const b = await store.createBlock({ ...common(), ...v, recurrence: ruleOf(repeat, v.startAt, null) });
    toast(`Added “${b.title}”.`, { label: "Undo", run: () => void store.deleteBlock(b.id) });
    onClose();
  }

  /** Change only this occurrence of a series. */
  async function saveThis() {
    const v = validate();
    if (!v || !editing || target.mode !== "edit") return;
    if (editing.seriesId) await store.updateBlock(editing.id, { ...common(), ...v });
    else await store.editOccurrence(editing.id, target.occurrenceAt!, { ...common(), ...v });
    toast("Changed this occurrence only.");
    onClose();
  }

  /** Change the whole series (or a one-off block). Time changes shift every occurrence. */
  async function saveAll() {
    const v = validate();
    if (!v || !editing || target.mode !== "edit") return;
    const master = editing.seriesId ? await store.db.blocks.get(editing.seriesId) : editing;
    if (!master) return;
    const anchor = target.start;
    const shift = v.startAt - anchor;
    const newStart = master.startAt + shift;
    const dur = v.endAt - v.startAt;
    await store.updateBlock(master.id, { ...common(), startAt: newStart, endAt: newStart + dur, recurrence: ruleOf(repeat, newStart, master.recurrence) });
    toast(master.recurrence ? "Updated every occurrence." : "Saved.");
    onClose();
  }

  async function remove(scope: "this" | "all") {
    if (!editing || target.mode !== "edit") return;
    if (scope === "this" && isOccurrence && masterId) {
      const occ = target.occurrenceAt!;
      await store.cancelOccurrence(masterId, occ);
      toast("Removed this occurrence.", {
        label: "Undo",
        run: async () => {
          const m = await store.db.blocks.get(masterId);
          if (m?.recurrence) await store.updateBlock(masterId, { recurrence: { ...m.recurrence, exdates: (m.recurrence.exdates ?? []).filter((x) => x !== occ) } });
        },
      });
    } else {
      const id = masterId ?? editing.id;
      await store.deleteBlock(id);
      toast(`Deleted “${editing.title}”.`, { label: "Undo", run: () => void store.restoreBlock(id) });
    }
    onClose();
  }

  const preview = ruleOf(repeat, startAt ?? target.start, null);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog block-ed" role="dialog" aria-modal="true" aria-labelledby="be-title">
        <header className="editor__head">
          <h2 id="be-title">{editing ? "Edit time block" : "New time block"}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </header>
        {editing && startAt != null && endAt != null && (
          <div className="editor__cd"><Countdown item={{ kind: "event", startAt: target.start, endAt: target.end }} size="compact" /></div>
        )}
        <label className="field">
          <span>Name</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus placeholder="Lecture, gym, dentist…" aria-invalid={!!error && !title.trim()} />
        </label>
        <div className="field">
          <span>Type</span>
          <div className="seg" role="group" aria-label="Type">
            {(["fixed", "flexible", "focus", "break"] as BlockKind[]).map((k) => (
              <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{k[0]!.toUpperCase() + k.slice(1)}</button>
            ))}
          </div>
          <em className="hint">{kind === "fixed" ? "Fixed: can't be moved (class, exam, appointment)." : kind === "flexible" ? "Flexible: could move if needed." : kind === "focus" ? "Focus: protected time for deep work." : "Break: rest; doesn't count as a conflict."}</em>
        </div>
        <div className="row3">
          <label className="field"><span>Date</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label className="field"><span>Starts</span><input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="field"><span>Ends</span><input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        </div>
        {(!isOccurrence || !editing?.seriesId) && (
          <label className="field">
            <span>Repeats</span>
            <select value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat)} disabled={!!editing?.seriesId}>
              <option value="none">Doesn't repeat</option>
              <option value="daily">Every day</option>
              <option value="weekdays">Every weekday (Mon–Fri)</option>
              <option value="weekly">Every week on this day</option>
              <option value="monthly">Every month on this date</option>
            </select>
            {preview && <em className="hint">{describeRule(preview)}, at the same local time.</em>}
          </label>
        )}
        <div className="row2">
          <label className="field">
            <span>Category</span>
            <select value={categoryId ?? ""} onChange={(e) => setCategoryId(e.target.value || null)}>
              <option value="">None</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="field"><span>Location</span><input value={location} onChange={(e) => setLocation(e.target.value)} /></label>
        </div>
        <div className="row2">
          <label className="field">
            <span>Remind me</span>
            <select value={remOffset} onChange={(e) => setRemOffset(Number(e.target.value))}>
              <option value={-1}>No reminder</option>
              <option value={0}>When it starts</option>
              {[5, 10, 15, 30, 60].map((m) => <option key={m} value={m}>{m} min before</option>)}
            </select>
          </label>
          <label className="field">
            <span>How</span>
            <select value={remMode} disabled={remOffset < 0} onChange={(e) => setRemMode(e.target.value as ReminderMode)}>
              <option value="notify">Notification</option>
              <option value="voice">Spoken</option>
              <option value="alarm">Alarm</option>
              <option value="voice-alarm">Alarm + spoken</option>
            </select>
          </label>
        </div>
        <label className="field"><span>Notes</span><textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        {error && <p className="err" role="alert">{error}</p>}
        <footer className="editor__foot">
          {!editing && <button className="btn btn--primary" onClick={() => void saveNew()}>Add block</button>}
          {editing && series && <button className="btn btn--primary" onClick={() => void saveThis()}>Save this one</button>}
          {editing && <button className={series ? "btn" : "btn btn--primary"} onClick={() => void saveAll()}>{series ? "Save all" : "Save"}</button>}
          <span className="spacer" />
          {editing && !confirmDelete && <button className="icon-btn" onClick={() => setConfirmDelete(true)} aria-label="Delete" title="Delete"><Icon name="trash" /></button>}
        </footer>
        {editing && confirmDelete && (
          <div className="confirm" role="alert">
            <span>{series ? "Delete just this one, or the whole series?" : `Delete “${editing.title}”?`}</span>
            {series && <button className="btn" onClick={() => void remove("this")}>Just this one</button>}
            <button className="btn btn--danger" onClick={() => void remove("all")}>{series ? "Whole series" : "Delete"}</button>
            <button className="btn btn--ghost" onClick={() => setConfirmDelete(false)}>Keep</button>
          </div>
        )}
      </div>
    </div>
  );
}
