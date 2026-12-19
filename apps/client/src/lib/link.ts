/**
 * Horizon Link: shares upcoming deadlines with the Horizon Link service on
 * this PC (http://127.0.0.1:47800), which shows them on the phone's second
 * screen. Only runs in the Windows app and the browser on the same PC; if the
 * service isn't running, nothing happens.
 */
import { useEffect } from "react";
import type { Category, Task } from "@horizon/core";
import { platform } from "./platform.js";
import { useCategories, useTasks } from "./store.js";

const ENDPOINT = "http://127.0.0.1:47800/horizon/deadlines";
const OPEN: ReadonlySet<Task["status"]> = new Set(["inbox", "pending", "active", "waiting", "parked"]);

export function upcomingForLink(tasks: Task[], categories: Category[], now: number) {
  const cat = new Map(categories.map((c) => [c.id, c.name]));
  return tasks
    .filter((t) => OPEN.has(t.status) && t.deletedAt == null && t.deadlineAt != null && t.deadlineAt > now - 86400_000)
    .sort((a, b) => (a.deadlineAt ?? 0) - (b.deadlineAt ?? 0))
    .slice(0, 12)
    .map((t) => ({
      id: t.id,
      title: t.title,
      deadlineAt: t.deadlineAt,
      startAt: t.startAt ?? null,
      importance: t.importance,
      category: t.categoryId ? cat.get(t.categoryId) ?? null : null,
    }));
}

async function publish(items: ReturnType<typeof upcomingForLink>) {
  try {
    await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "Horizon", items }),
    });
  } catch {
    /* Horizon Link not running: fine */
  }
}

export function useLinkPublisher() {
  const tasks = useTasks();
  const categories = useCategories();
  useEffect(() => {
    if (platform === "android") return;
    if (typeof location !== "undefined" && !/^(127\.0\.0\.1|localhost|tauri\.localhost)$/.test(location.hostname)) return;
    const send = () => void publish(upcomingForLink(tasks, categories, Date.now()));
    const t = setTimeout(send, 800);
    const i = setInterval(send, 5 * 60_000);
    return () => {
      clearTimeout(t);
      clearInterval(i);
    };
  }, [tasks, categories]);
}
