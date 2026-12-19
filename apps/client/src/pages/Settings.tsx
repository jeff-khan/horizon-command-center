import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { Icon } from "../components/Icon.js";
import { NAV } from "../components/Shell.js";
import { toast } from "../components/Toast.js";
import { setPrefs, usePrefs } from "../lib/prefs.js";
import { go } from "../lib/router.js";
import { useCategories, useStore } from "../lib/store.js";
import { tz } from "../lib/format.js";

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
    try {
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `horizon-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch {
      /* downloads may be blocked; the text box below still has it */
    }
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
        <p className="muted small">Everything is stored on this device first. Cloud sync between your phone and PC arrives in Phase 8; {pending} change{pending === 1 ? " is" : "s are"} queued for it.</p>
        <button className="btn" onClick={() => void doExport().then(() => toast("Export ready."))}><Icon name="download" size={16} /> Export all data (JSON)</button>
        {exported && (
          <>
            <textarea className="export" readOnly rows={6} value={exported} aria-label="Exported data" />
            <button className="btn btn--ghost" onClick={() => void navigator.clipboard?.writeText(exported).then(() => toast("Copied."), () => toast("Copy isn't allowed here; select the text instead."))}>Copy</button>
          </>
        )}
      </section>
    </div>
  );
}
