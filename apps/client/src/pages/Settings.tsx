import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { Icon } from "../components/Icon.js";
import { NAV } from "../components/Shell.js";
import { toast } from "../components/Toast.js";
import { setPrefs, usePrefs } from "../lib/prefs.js";
import { go } from "../lib/router.js";
import { useCategories, useStore } from "../lib/store.js";
import type { RestorePlan } from "@horizon/data";
import { tz } from "../lib/format.js";

function download(text: string, type: string, name: string) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch {
    /* downloads may be blocked; the JSON text box still has the backup */
  }
}

const TABLE_LABEL: Record<string, string> = {
  tasks: "Tasks", categories: "Categories", brainDump: "Brain dump", timers: "Focus sessions", blocks: "Calendar blocks",
  routineTemplates: "Routine templates", routineActivities: "Routine activities", routineAssignments: "Routine days",
  habits: "Habits", habitLogs: "Habit check-ins", goals: "Goals",
};

/** Restore from a backup file: preview first, then merge on confirmation. Never deletes. */
function RestoreBackup() {
  const store = useStore();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [plan, setPlan] = useState<RestorePlan | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function pick(f: File | undefined) {
    setPlan(null); setErr(null); setFile(null);
    if (!f) return;
    if (f.size > 50 * 1024 * 1024) return setErr("That file is too large to be a Horizon backup.");
    const text = await f.text();
    try {
      setPlan(await store.previewRestore(text));
      setFile({ name: f.name, text });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function apply() {
    if (!file) return;
    setBusy(true);
    try {
      const p = await store.restore(file.text);
      toast(`Restored: ${p.add} added, ${p.update} updated.`);
      setPlan(null); setFile(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="restore">
      <h3 className="h4">Restore from a backup</h3>
      <p className="muted small">Pick a Horizon backup (.json). You'll see what it contains before anything changes. Restoring adds missing items and updates items where the backup is newer; it never deletes anything here.</p>
      <label className="btn file-btn">
        <Icon name="upload" size={16} /> Choose backup file
        <input type="file" accept="application/json,.json" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {err && <p className="err" role="alert">{err}</p>}
      {plan && file && (
        <div className="restore__plan" role="region" aria-label="Restore preview">
          <p><b>{file.name}</b>{plan.exportedAt ? `, saved ${new Date(plan.exportedAt).toLocaleString()}` : ""}</p>
          <table className="chart__table">
            <thead><tr><th scope="col">What</th><th scope="col">In backup</th><th scope="col">New</th><th scope="col">Newer than here</th></tr></thead>
            <tbody>{plan.tables.filter((t) => t.rows > 0).map((t) => <tr key={t.table}><th scope="row">{TABLE_LABEL[t.table] ?? t.table}</th><td>{t.rows}</td><td>{t.add}</td><td>{t.update}</td></tr>)}</tbody>
          </table>
          {plan.add + plan.update === 0 ? (
            <p className="muted">Everything in this backup is already here, so there's nothing to restore.</p>
          ) : (
            <div className="confirm">
              <span>Add {plan.add} and update {plan.update} item{plan.add + plan.update === 1 ? "" : "s"}?</span>
              <button className="btn btn--primary" disabled={busy} onClick={() => void apply()}>Restore</button>
              <button className="btn btn--ghost" onClick={() => { setPlan(null); setFile(null); }}>Cancel</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function SettingsPage() {
  const prefs = usePrefs();
  const store = useStore();
  const cats = useCategories();
  const pending = useLiveQuery(() => store.pendingOutbox(), [store]) ?? 0;
  const [newCat, setNewCat] = useState("");
  const [exported, setExported] = useState<string | null>(null);

  const doExport = async () => {
    const json = await store.exportJson();
    setExported(json);
    download(json, "application/json", `horizon-backup-${new Date().toISOString().slice(0, 10)}.json`);
  };

  return (
    <div className="page">
      <header className="page-head"><h1 className="page-title">Settings</h1></header>

      <section className="pages-grid" aria-label="All pages">
        {NAV.filter((n) => n.route !== "settings").map((n) => (
          <button key={n.route} onClick={() => go(n.route)}><Icon name={n.route} /> {n.label}</button>
        ))}
      </section>

      <section className="card settings">
        <h2 className="h3">Appearance</h2>
        <div className="set-row">
          <span>Theme</span>
          <div className="seg">
            <button aria-pressed={prefs.theme === "light"} onClick={() => setPrefs({ theme: "light" })}>Light</button>
            <button aria-pressed={prefs.theme === "dark"} onClick={() => setPrefs({ theme: "dark" })}>Dark</button>
          </div>
        </div>
        <div className="set-row">
          <span>Main countdown</span>
          <div className="seg">
            <button aria-pressed={prefs.countdownSize === "large"} onClick={() => setPrefs({ countdownSize: "large" })}>Large</button>
            <button aria-pressed={prefs.countdownSize === "compact"} onClick={() => setPrefs({ countdownSize: "compact" })}>Compact</button>
          </div>
        </div>
        <div className="set-row">
          <span>My day runs from</span>
          <span className="inline">
            <input type="time" aria-label="Day starts" value={`${String(Math.floor(prefs.dayStartMin / 60)).padStart(2, "0")}:${String(prefs.dayStartMin % 60).padStart(2, "0")}`} onChange={(e) => { const [h, m] = e.target.value.split(":").map(Number); if (h != null && m != null) setPrefs({ dayStartMin: h * 60 + m }); }} />
            to
            <input type="time" aria-label="Day ends" value={`${String(Math.floor(prefs.dayEndMin / 60) % 24).padStart(2, "0")}:${String(prefs.dayEndMin % 60).padStart(2, "0")}`} onChange={(e) => { const [h, m] = e.target.value.split(":").map(Number); if (h != null && m != null) { const v = h * 60 + m; setPrefs({ dayEndMin: v <= prefs.dayStartMin ? v + 1440 : v }); } }} />
          </span>
        </div>
        <p className="hint">Free time and suggestions only use these hours, which protects your sleep.</p>
        <div className="set-row">
          <span>Default deadline safety buffer</span>
          <label className="inline"><input type="number" min={0} max={1440} value={prefs.defaultBufferMin} onChange={(e) => setPrefs({ defaultBufferMin: Math.max(0, Number(e.target.value) || 0) })} aria-label="Default buffer minutes" /> min before</label>
        </div>
        <div className="set-row">
          <span>Week starts on</span>
          <div className="seg">
            {[[6, "Saturday"], [0, "Sunday"], [1, "Monday"]].map(([d, l]) => (
              <button key={d} aria-pressed={prefs.weekStartsOn === d} onClick={() => setPrefs({ weekStartsOn: d as number })}>{l}</button>
            ))}
          </div>
        </div>
        <div className="set-row"><span>Time zone</span><span className="muted">{tz} (from this device)</span></div>
      </section>

      <section className="card settings">
        <h2 className="h3">Categories</h2>
        <ul className="cats">
          {cats.map((c) => (
            <li key={c.id}>
              <input type="color" value={c.color} aria-label={`Colour for ${c.name}`} onChange={(e) => void store.upsertCategory({ ...c, color: e.target.value })} />
              <input defaultValue={c.name} aria-label="Category name" onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && void store.upsertCategory({ ...c, name: e.target.value.trim() })} />
              <label className="inline">buffer <input type="number" min={0} defaultValue={c.bufferMin} aria-label={`Safety buffer minutes for ${c.name}`} onBlur={(e) => void store.upsertCategory({ ...c, bufferMin: Math.max(0, Number(e.target.value) || 0) })} /> min</label>
            </li>
          ))}
        </ul>
        <form className="inline-add" onSubmit={(e) => { e.preventDefault(); if (newCat.trim()) void store.upsertCategory({ name: newCat.trim() }).then(() => setNewCat("")); }}>
          <input value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="New category" aria-label="New category" />
          <button className="btn btn--ghost" type="submit">Add</button>
        </form>
      </section>

      <section className="card settings">
        <h2 className="h3">Your data</h2>
        <p className="muted small">Everything is stored on this device first. To keep your phone and PC in step, set up sync on the <a href="#devices">Devices</a> page{pending ? ` (${pending} change${pending === 1 ? "" : "s"} waiting to upload)` : ""}.</p>
        <button className="btn" onClick={() => void doExport().then(() => toast("Export ready."))}><Icon name="download" size={16} /> Export all data (JSON)</button>
        {exported && (
          <>
            <textarea className="export" readOnly rows={6} value={exported} aria-label="Exported data" />
            <button className="btn btn--ghost" onClick={() => void navigator.clipboard?.writeText(exported).then(() => toast("Copied."), () => toast("Copy isn't allowed here; select the text instead."))}>Copy</button>
          </>
        )}
        <div className="row-btns" style={{ marginTop: 12 }}>
          <button className="btn" onClick={() => void store.exportTasksCsv().then((csv) => { download(csv, "text/csv", `horizon-tasks-${new Date().toISOString().slice(0, 10)}.csv`); toast("Tasks exported as CSV."); })}><Icon name="download" size={16} /> Export tasks (CSV, for Excel)</button>
        </div>
        <RestoreBackup />
      </section>
    </div>
  );
}
