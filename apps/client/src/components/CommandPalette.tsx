import { useEffect, useMemo, useRef, useState } from "react";
import { parseQuickAdd } from "@horizon/core";
import { appClock } from "@horizon/ui";
import { matchCommands, openTasks } from "../lib/commands.js";
import { tz } from "../lib/format.js";
import { useCategories, useStore } from "../lib/store.js";
import { Icon } from "./Icon.js";

interface Item {
  key: string;
  title: string;
  detail?: string;
  warn?: string;
  run: () => void | Promise<void>;
}

export function CommandPalette({ open, onClose, onEdit }: { open: boolean; onClose: () => void; onEdit: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const store = useStore();
  const cats = useCategories();

  useEffect(() => {
    if (open) {
      setQ("");
      setSel(0);
      setConfirmKey(null);
      setStatus(null);
      requestAnimationFrame(() => input.current?.focus());
    }
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const list: Item[] = [];
    const text = q.trim();
    if (text) {
      const p = parseQuickAdd(text, appClock.now(), tz, cats.map((c) => c.name));
      const cat = cats.find((c) => c.name === p.category);
      list.push({
        key: "add",
        title: `Add task “${p.title}”`,
        detail: p.understood.join(" · ") || "No date",
        warn: p.ambiguities.length ? `${p.ambiguities[0]}. Press Enter again to keep the shown time, or type am/pm.` : undefined,
        run: async () => {
          const t = await store.createTask({
            title: p.title,
            startAt: p.startAt,
            deadlineAt: p.deadlineAt,
            importance: p.importance ?? 4,
            categoryId: cat?.id ?? null,
            tags: p.tags,
            estimateMin: p.estimateMin,
            recurrence: p.recurrence,
          });
          setStatus(`Added “${t.title}”.`);
          setQ("");
        },
      });
      list.push({
        key: "edit",
        title: `Add with details…`,
        detail: "Open the full editor",
        run: async () => {
          const t = await store.createTask({ title: p.title, startAt: p.startAt, deadlineAt: p.deadlineAt, importance: p.importance ?? 4, categoryId: cat?.id ?? null, tags: p.tags, estimateMin: p.estimateMin, recurrence: p.recurrence });
          onClose();
          onEdit(t.id);
        },
      });
      list.push({ key: "dump", title: `Capture to brain dump`, detail: "Save it now, organise later", run: async () => { await store.capture(text); setStatus("Captured to brain dump."); setQ(""); } });
      list.push({ key: "search", title: `Search tasks for “${text}”`, run: () => { openTasks("all", text); onClose(); } });
    }
    for (const c of matchCommands(text)) list.push({ key: c.id, title: c.title, run: () => { c.run(); onClose(); } });
    return list;
  }, [q, cats, store, onClose, onEdit]);

  useEffect(() => setSel(0), [q]);

  const runItem = async (it: Item) => {
    if (it.warn && confirmKey !== q) {
      setConfirmKey(q);
      return;
    }
    try {
      await it.run();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Something went wrong.");
    }
  };

  if (!open) return null;
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette__field">
          <Icon name="search" size={20} />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Type a task (e.g. “Lab report fri 5pm !high ~1h”) or a command"
            aria-label="Command or new task"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={items[sel] ? `pi-${items[sel]!.key}` : undefined}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(items.length - 1, s + 1)));
              else if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
              else if (e.key === "Enter" && items[sel]) (e.preventDefault(), void runItem(items[sel]!));
              else if (e.key === "Escape") onClose();
            }}
          />
          <kbd>Esc</kbd>
        </div>
        {status && <p className="palette__status" role="status">{status}</p>}
        <ul className="palette__list" id="palette-list" role="listbox">
          {items.map((it, i) => (
            <li
              key={it.key}
              id={`pi-${it.key}`}
              role="option"
              aria-selected={i === sel}
              onMouseEnter={() => setSel(i)}
              onClick={() => void runItem(it)}
            >
              <span className="palette__title">{it.title}</span>
              {it.detail && <span className="palette__detail">{it.detail}</span>}
              {it.warn && i === sel && <span className="palette__warn">{confirmKey === q ? "Press Enter to confirm." : it.warn}</span>}
            </li>
          ))}
        </ul>
        <p className="palette__help">Dates: today, tomorrow, fri, dec 24, in 3 days · Time: 5pm, 17:00, at 9 · !critical !high !low · #category · ~45m · every mon</p>
      </div>
    </div>
  );
}
