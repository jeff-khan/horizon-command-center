import { useEffect, useState } from "react";

interface ToastMsg { id: number; text: string; action?: { label: string; run: () => void } }
let seq = 0;
const listeners = new Set<(t: ToastMsg) => void>();

export function toast(text: string, action?: { label: string; run: () => void }) {
  const t = { id: ++seq, text, action };
  listeners.forEach((l) => l(t));
}

export function Toaster() {
  const [items, setItems] = useState<ToastMsg[]>([]);
  useEffect(() => {
    const l = (t: ToastMsg) => {
      setItems((xs) => [...xs.slice(-2), t]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== t.id)), 6000);
    };
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div className="toast" key={t.id}>
          <span>{t.text}</span>
          {t.action && (
            <button onClick={() => { t.action!.run(); setItems((xs) => xs.filter((x) => x.id !== t.id)); }}>{t.action.label}</button>
          )}
        </div>
      ))}
    </div>
  );
}
