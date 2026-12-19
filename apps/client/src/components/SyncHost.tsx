import { useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { SyncEngine } from "@horizon/data";
import { appClock } from "@horizon/ui";
import { useStore } from "../lib/store.js";
import { supabase, supabaseTransport, useSyncLoop, useSyncState } from "../lib/sync.js";
import { useStudyStatusPublisher } from "../lib/study.js";

let current: SyncEngine | null = null;
/** The running engine, for the Devices page (conflicts, failures). */
export const syncEngine = () => current;

export function SyncHost() {
  const store = useStore();
  const { cfg, session } = useSyncState();
  const outbox = useLiveQuery(() => store.db.outbox.count(), [store]) ?? 0;
  current = useMemo(() => {
    const sb = supabase();
    return sb && session ? new SyncEngine(store.db, supabaseTransport(sb), { now: () => appClock.now() }) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, cfg, session?.user.id]);
  useSyncLoop(() => current, () => store.deviceId(), outbox);
  useStudyStatusPublisher();
  return null;
}
