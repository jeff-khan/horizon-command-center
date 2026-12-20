import { useCallback, useEffect, useState } from "react";
import { CommandPalette } from "./components/CommandPalette.js";
import { NativeBridge } from "./components/NativeBridge.js";
import { ReminderHost } from "./components/ReminderHost.js";
import { Shell } from "./components/Shell.js";
import { TaskEditor } from "./components/TaskEditor.js";
import { Toaster } from "./components/Toast.js";
import { useLinkPublisher } from "./lib/link.js";
import { useRufusBridge } from "./lib/rufus-bridge.js";
import { usePrefs } from "./lib/prefs.js";
import { useRoute } from "./lib/router.js";
import { HabitsPage } from "./pages/Habits.js";
import { StudyPage } from "./pages/Study.js";
import { DevicesPage } from "./pages/Devices.js";
import { SyncHost } from "./components/SyncHost.js";
import { AnalyticsPage } from "./pages/Analytics.js";
import { StoreProvider } from "./lib/store.js";
import { BrainDumpPage } from "./pages/BrainDump.js";
import { CalendarPage } from "./pages/Calendar.js";
import { NotificationsPage } from "./pages/Notifications.js";
import { RoutinePage } from "./pages/Routine.js";
import { MiniPage } from "./pages/Mini.js";
import { platform } from "./lib/platform.js";
import { TodayPage } from "./pages/Today.js";
import { WeekPage } from "./pages/Week.js";
import { CompletedPage } from "./pages/Completed.js";
import { DeadlinesPage } from "./pages/Deadlines.js";
import { DesignPage } from "./pages/Design.js";
import { FocusPage } from "./pages/Focus.js";
import { FreeTimePage } from "./pages/FreeTime.js";
import { HomePage } from "./pages/Home.js";
import { PlaceholderPage } from "./pages/Placeholder.js";
import { SettingsPage } from "./pages/Settings.js";
import { TasksPage } from "./pages/Tasks.js";

export function App() {
  usePrefs();
  return (
    <StoreProvider>
      <Main />
    </StoreProvider>
  );
}

function Main() {
  const route = useRoute();
  useLinkPublisher();
  useRufusBridge();
  const [palette, setPalette] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const openPalette = useCallback(() => setPalette(true), []);
  const closePalette = useCallback(() => setPalette(false), []);
  const closeEditor = useCallback(() => setEditing(null), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  // Windows app: tray menu or Ctrl+Alt+K from anywhere opens Quick add.
  useEffect(() => {
    if (platform !== "windows") return;
    let off: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(({ listen }) => listen("hz-quick-add", () => setPalette(true)).then((u) => (off = u)));
    return () => off?.();
  }, []);

  useEffect(() => {
    document.getElementById("main")?.scrollTo?.(0, 0);
    window.scrollTo(0, 0);
  }, [route]);

  const page = (() => {
    switch (route) {
      case "home": return <HomePage onOpen={setEditing} onQuickAdd={openPalette} />;
      case "tasks": return <TasksPage onOpen={setEditing} onQuickAdd={openPalette} />;
      case "deadlines": return <DeadlinesPage onOpen={setEditing} />;
      case "completed": return <CompletedPage onOpen={setEditing} />;
      case "brain-dump": return <BrainDumpPage onOpen={setEditing} />;
      case "focus": return <FocusPage />;
      case "calendar": return <CalendarPage onOpen={setEditing} />;
      case "today": return <TodayPage onOpen={setEditing} />;
      case "notifications": return <NotificationsPage />;
      case "routine": return <RoutinePage />;
      case "week": return <WeekPage onOpen={setEditing} />;
      case "habits": return <HabitsPage />;
      case "study": return <StudyPage />;
      case "devices": return <DevicesPage />;
      case "analytics": return <AnalyticsPage onOpen={setEditing} />;
      case "free-time": return <FreeTimePage onOpen={setEditing} />;
      case "settings": return <SettingsPage />;
      case "design": return <DesignPage />;
      default: return <PlaceholderPage route={route} />;
    }
  })();

  // The Windows mini countdown window shows only the countdown (no reminders, to avoid double alerts).
  if (route === "mini") return <MiniPage />;

  return (
    <>
      <Shell route={route} onQuickAdd={openPalette}>{page}</Shell>
      <CommandPalette open={palette} onClose={closePalette} onEdit={setEditing} />
      <TaskEditor taskId={editing} onClose={closeEditor} />
      <Toaster />
      <ReminderHost />
      <NativeBridge />
      <SyncHost />
    </>
  );
}
