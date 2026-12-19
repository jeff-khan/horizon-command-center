import { Orbit } from "@horizon/ui";

const INFO: Record<string, { title: string; phase: number; what: string }> = {
  today: { title: "Today's schedule", phase: 5, what: "A timeline of today's classes, time blocks and tasks, with free gaps marked." },
  calendar: { title: "Calendar", phase: 5, what: "Day, week, month, year and agenda views with drag-to-schedule, routines and conflict detection." },
  "free-time": { title: "Free time", phase: 4, what: "Finds gaps in your day and suggests tasks that actually fit them." },
  focus: { title: "Focus", phase: 3, what: "One task, a large countdown, stopwatch, Pomodoro and breaks, synced across devices." },
  habits: { title: "Habits", phase: 9, what: "Recurring routines with streaks, without guilt." },
  analytics: { title: "Analytics", phase: 9, what: "Completion trends, time by category and planned versus actual time." },
  notifications: { title: "Notifications", phase: 6, what: "Every reminder, alarm and voice announcement, with snooze and history." },
  devices: { title: "Devices", phase: 8, what: "Your phone and PC, their sync status and per-device notification settings." },
};

export function PlaceholderPage({ route }: { route: string }) {
  const i = INFO[route] ?? { title: route, phase: 10, what: "" };
  return (
    <div className="page">
      <section className="hero hero--empty">
        <div className="hero__text">
          <h1 className="display">{i.title}</h1>
          <p className="lede">{i.what}</p>
          <p className="muted">Arrives in Phase {i.phase}. This page is a placeholder until then, so nothing here works yet.</p>
        </div>
        <div className="hero__art"><Orbit remaining={null} /></div>
      </section>
    </div>
  );
}
