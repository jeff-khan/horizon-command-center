import { useEffect, useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { SyncEngine } from "@horizon/data";
import { appClock } from "@horizon/ui";
import { useStore } from "../lib/store.js";
import { supabase, supabaseTransport, useSyncLoop, useSyncState } from "../lib/sync.js";
import { useStudyStatusPublisher } from "../lib/study.js";
import { autoPair, codeFromLink, joinWithCode } from "../lib/sync-key.js";
import { platform } from "../lib/platform.js";
import { toast } from "./Toast.js";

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
  // Sync with no account: sign back in with the stored code, or (Windows app) start a group.
  useEffect(() => {
    const sb = supabase();
    if (sb) void autoPair(sb);
  }, [cfg]);
  // Android: horizon://pair?code=… pairs this phone.
  useEffect(() => {
    if (platform !== "android") return;
    let off: (() => void) | undefined;
    const pair = (url: string | undefined) => {
      const code = url ? codeFromLink(url) : null;
      const sb = supabase();
      if (!code || !sb) return;
      // Only an unpaired phone accepts a link, so another app can't move it to someone else's group.
      void sb.auth.getSession()
        .then(({ data }) => {
          if (data.session) throw new Error("this phone is already paired. To switch, sign out on the Devices page first.");
          return joinWithCode(sb, code);
        })
        .then(() => toast("Paired. This phone now syncs with your PC."))
        .catch((e: unknown) => toast(`Couldn't pair: ${e instanceof Error ? e.message : String(e)}`));
    };
    void import("@capacitor/app").then(({ App }) => {
      void App.getLaunchUrl().then((r) => pair(r?.url));
      const h = App.addListener("appUrlOpen", (e) => pair(e.url));
      off = () => void h.then((x) => x.remove());
    });
    return () => off?.();
  }, []);
  useSyncLoop(() => current, () => store.deviceId(), outbox);
  useStudyStatusPublisher();
  return null;
}
