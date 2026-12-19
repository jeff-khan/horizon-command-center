import { useEffect, useState } from "react";

export interface Prefs {
  theme: "light" | "dark";
  countdownSize: "compact" | "large";
}
const DEFAULTS: Prefs = { theme: "light", countdownSize: "large" };
const KEY = "hz-prefs";

function load(): Prefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>) };
  } catch {
    return DEFAULTS;
  }
}

let current = load();
const listeners = new Set<() => void>();

export function setPrefs(p: Partial<Prefs>) {
  current = { ...current, ...p };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function usePrefs(): Prefs {
  const [p, setP] = useState(current);
  useEffect(() => {
    const l = () => setP(current);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = p.theme;
  }, [p.theme]);
  return p;
}
