import type { ReactNode } from "react";
import { go, type Route } from "../lib/router.js";
import { Icon } from "./Icon.js";
import { TimerPill } from "./TimerPill.js";

export const NAV: { route: Route; label: string; mobile?: boolean }[] = [
  { route: "home", label: "Command center", mobile: true },
  { route: "tasks", label: "All tasks", mobile: true },
  { route: "today", label: "Today" },
  { route: "calendar", label: "Calendar", mobile: true },
  { route: "routine", label: "Weekly routine" },
  { route: "week", label: "Week plan" },
  { route: "deadlines", label: "Deadlines", mobile: true },
  { route: "free-time", label: "Free time" },
  { route: "focus", label: "Focus" },
  { route: "study", label: "Study" },
  { route: "habits", label: "Habits" },
  { route: "analytics", label: "Analytics" },
  { route: "completed", label: "Completed" },
  { route: "brain-dump", label: "Brain dump" },
  { route: "notifications", label: "Notifications" },
  { route: "settings", label: "Settings" },
  { route: "devices", label: "Devices" },
];

export function Shell({ route, onQuickAdd, children }: { route: Route; onQuickAdd: () => void; children: ReactNode }) {
  return (
    <div className="app">
      <div className="aura" aria-hidden />
      <nav className="rail" aria-label="Main">
        <a className="rail__brand" href="#" onClick={(e) => (e.preventDefault(), go("home"))}>
          Horizon
        </a>
        <button className="rail__add" onClick={onQuickAdd}>
          <Icon name="plus" size={18} />
          <span>Quick add</span>
          <kbd>Ctrl K</kbd>
        </button>
        <TimerPill />
        <ul>
          {NAV.map((n) => (
            <li key={n.route}>
              <a href={`#${n.route === "home" ? "" : n.route}`} aria-current={route === n.route ? "page" : undefined} onClick={(e) => (e.preventDefault(), go(n.route))}>
                <Icon name={n.route} size={20} />
                <span>{n.label}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <main className="main" id="main">
        <div className="mobile-timer"><TimerPill /></div>
        {children}
      </main>
      <nav className="tabbar" aria-label="Main">
        {NAV.filter((n) => n.mobile).map((n) => (
          <a key={n.route} href={`#${n.route}`} aria-current={route === n.route ? "page" : undefined} onClick={(e) => (e.preventDefault(), go(n.route))}>
            <Icon name={n.route} size={22} />
            <span>{n.label === "Command center" ? "Home" : n.label === "All tasks" ? "Tasks" : n.label}</span>
          </a>
        ))}
        <a href="#settings" aria-current={!NAV.some((n) => n.mobile && n.route === route) ? "page" : undefined} onClick={(e) => (e.preventDefault(), go("settings"))}>
          <Icon name="settings" size={22} />
          <span>More</span>
        </a>
      </nav>
      <button className="fab" onClick={onQuickAdd} aria-label="Quick add">
        <Icon name="plus" size={26} />
      </button>
    </div>
  );
}
