import { useEffect, useState } from "react";

export interface Prefs {
  theme: "light" | "dark";
  countdownSize: "compact" | "large";
  /** Usable day, minutes after midnight. */
  dayStartMin: number;
  dayEndMin: number;
  /** Default safety buffer before deadlines (minutes), when a category has none. */
  defaultBufferMin: number;
  /** First day of the week in calendars: 0 = Sunday, 1 = Monday, 6 = Saturday. */
  weekStartsOn: number;
  /** Calendar view last used. */
  calendarView: "day" | "week" | "month" | "year" | "agenda";
  /** Quiet hours: voice and alarms become silent notifications (critical items still ring). */
  quiet: { enabled: boolean; startMin: number; endMin: number };
  /** Reminder for tasks that have none of their own. */
  defaultReminder: { enabled: boolean; offsetMin: number; mode: "notify" | "voice" | "alarm" };
  /** Announce routine activities that have no reminder of their own. */
  routineReminder: { enabled: boolean; offsetMin: number; mode: "notify" | "voice" | "alarm"; fixedOnly: boolean };
  voice: { voiceURI: string | null; rate: number };
  /** Study tracker: daily goal in minutes, and the name shown to study-group mates. */
  studyGoalMin: number;
  studyName: string;
}
const DEFAULTS: Prefs = { theme: "light", countdownSize: "large", dayStartMin: 7 * 60, dayEndMin: 23 * 60, defaultBufferMin: 60, weekStartsOn: 1, calendarView: "week",
  quiet: { enabled: true, startMin: 23 * 60, endMin: 7 * 60 },
  defaultReminder: { enabled: true, offsetMin: 15, mode: "notify" },
  routineReminder: { enabled: false, offsetMin: 5, mode: "notify", fixedOnly: true },
  voice: { voiceURI: null, rate: 1 },
  studyGoalMin: 180,
  studyName: "",
};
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

export function getPrefs(): Prefs {
  return current;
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
