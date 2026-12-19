import { useState } from "react";
import { parseQuickAdd } from "@horizon/core";
import { appClock } from "@horizon/ui";
import { Icon } from "../components/Icon.js";
import { toast } from "../components/Toast.js";
import { tz } from "../lib/format.js";
import { useBrainDump, useCategories, useStore } from "../lib/store.js";

export function BrainDumpPage({ onOpen }: { onOpen: (id: string) => void }) {
  const items = useBrainDump();
  const cats = useCategories();
  const store = useStore();
  const [text, setText] = useState("");

  const capture = async () => {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    for (const l of lines) await store.capture(l);
    setText("");
    if (lines.length) toast(`Captured ${lines.length} item${lines.length === 1 ? "" : "s"}.`);
  };

  const convert = async (id: string, raw: string) => {
    const p = parseQuickAdd(raw, appClock.now(), tz, cats.map((c) => c.name));
    const cat = cats.find((c) => c.name === p.category);
    const t = await store.convertToTask(id, { title: p.title, startAt: p.startAt, deadlineAt: p.deadlineAt, importance: p.importance ?? 4, categoryId: cat?.id ?? null, tags: p.tags, estimateMin: p.estimateMin, recurrence: p.recurrence });
    onOpen(t.id);
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">Brain dump</h1>
        <p className="muted">Get it out of your head now. Turn items into tasks when you're ready.</p>
      </header>
      <form className="dump" onSubmit={(e) => (e.preventDefault(), void capture())}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          placeholder="One idea per line. Ctrl + Enter to save."
          aria-label="Capture ideas"
          onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && (e.preventDefault(), void capture())}
        />
        <button className="btn btn--primary" type="submit" disabled={!text.trim()}>Capture</button>
      </form>
      {items.length === 0 ? (
        <div className="empty"><p>Your inbox is clear.</p></div>
      ) : (
        <ul className="dump-list">
          {items.map((b) => (
            <li key={b.id}>
              <span>{b.text}</span>
              <span className="muted small">{new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(b.createdAt)}</span>
              <button className="btn btn--ghost" onClick={() => void convert(b.id, b.text)}>Make task</button>
              <button className="icon-btn" aria-label="Discard" onClick={() => void store.discardCapture(b.id).then(() => toast("Discarded."))}><Icon name="close" size={16} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
