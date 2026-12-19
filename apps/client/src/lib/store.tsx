import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { HorizonDB, Store } from "@horizon/data";
import { deviceTimeZone, type BrainDumpItem, type Category, type Task } from "@horizon/core";
import { appClock } from "@horizon/ui";

const StoreCtx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const store = useMemo(() => new Store(new HorizonDB(), { now: () => appClock.now(), timeZone: deviceTimeZone }), []);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    store
      .ensureDefaults()
      .then(() => setReady(true))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [store]);
  if (error)
    return (
      <div className="boot">
        <h1>Storage isn't available</h1>
        <p>Horizon keeps your tasks in this browser's storage, and it couldn't be opened ({error}). Private browsing can cause this.</p>
      </div>
    );
  if (!ready) return <div className="boot" aria-busy="true" />;
  return <StoreCtx.Provider value={store}>{children}</StoreCtx.Provider>;
}

export function useStore(): Store {
  const s = useContext(StoreCtx);
  if (!s) throw new Error("StoreProvider missing");
  return s;
}

const EMPTY_T: Task[] = [];
const EMPTY_C: Category[] = [];
const EMPTY_B: BrainDumpItem[] = [];

export function useTasks(): Task[] {
  const s = useStore();
  return useLiveQuery(() => s.allTasks(), [s]) ?? EMPTY_T;
}
export function useCategories(): Category[] {
  const s = useStore();
  return useLiveQuery(() => s.categories(), [s]) ?? EMPTY_C;
}
export function useBrainDump(): BrainDumpItem[] {
  const s = useStore();
  return useLiveQuery(() => s.brainDump(), [s]) ?? EMPTY_B;
}

export function useActiveTimer() {
  const s = useStore();
  return useLiveQuery(() => s.activeTimer(), [s]);
}
export function useTimerHistory() {
  const s = useStore();
  return useLiveQuery(() => s.timerHistory(30), [s]) ?? [];
}
