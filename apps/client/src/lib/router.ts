import { useEffect, useState } from "react";

export type Route =
  | "home" | "tasks" | "today" | "calendar" | "routine" | "week" | "deadlines" | "free-time" | "focus" | "study" | "habits"
  | "analytics" | "completed" | "brain-dump" | "notifications" | "settings" | "devices" | "design" | "mini";

export const ROUTES: Route[] = ["home", "tasks", "today", "calendar", "routine", "week", "deadlines", "free-time", "focus", "study", "habits", "analytics", "completed", "brain-dump", "notifications", "settings", "devices", "design", "mini"];

function read(): Route {
  const h = location.hash.replace(/^#/, "") as Route;
  return ROUTES.includes(h) ? h : "home";
}

export function useRoute(): Route {
  const [r, setR] = useState<Route>(read);
  useEffect(() => {
    const on = () => setR(read());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return r;
}

export function go(r: Route) {
  location.hash = r === "home" ? "" : r;
  if (r === "home") history.replaceState(null, "", location.pathname + location.search);
  dispatchEvent(new HashChangeEvent("hashchange"));
}
