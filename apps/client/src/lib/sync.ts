/**
 * Cloud sync through the user's own (free) Supabase project.
 *
 * The project URL and the public anon / publishable key are entered in the app
 * (Devices page) or given at build time as VITE_SUPABASE_URL and
 * VITE_SUPABASE_ANON_KEY. Both are public by design: Row Level Security on every
 * table means a signed-in user can only ever reach their own rows. A secret /
 * service-role key is refused.
 */
import { useEffect, useSyncExternalStore } from "react";
import { createClient, type RealtimeChannel, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { SyncEngine, SyncError, type PullAfter, type ServerRow, type SyncTransport } from "@horizon/data";
import { appClock } from "@horizon/ui";
import { platform, PLATFORM_LABEL } from "./platform.js";

export interface SyncConfig { url: string; key: string }

const CFG_KEY = "hz-sync-config";

export function readConfig(): SyncConfig | null {
  try {
    const raw = localStorage.getItem(CFG_KEY);
    if (raw) return JSON.parse(raw) as SyncConfig;
  } catch {
    /* ignore */
  }
  const env = import.meta.env as Record<string, string | undefined>;
  const url = env.VITE_SUPABASE_URL, key = env.VITE_SUPABASE_ANON_KEY;
  if (url && key && !url.includes("your-project-ref")) return { url, key };
  return null;
}

/** Checks a URL and key before saving. Returns an error message, or null if fine. */
export function checkConfig(c: SyncConfig): string | null {
  let u: URL;
  try {
    u = new URL(c.url.trim());
  } catch {
    return "That isn't a web address. It looks like https://abcdefgh.supabase.co";
  }
  if (u.protocol !== "https:" && u.hostname !== "localhost" && u.hostname !== "127.0.0.1") return "The address must start with https://";
  const key = c.key.trim();
  if (!key) return "Paste the anon or publishable key.";
  if (key.startsWith("sb_secret_")) return "That's a secret key. Use the publishable key (sb_publishable_…) instead; the secret key must never be put in an app.";
  if (key.split(".").length === 3) {
    try {
      const payload = JSON.parse(atob(key.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as { role?: string };
      if (payload.role === "service_role") return "That's the service_role key. Use the anon public key instead; the service_role key must never be put in an app.";
    } catch {
      return "That key doesn't look right. Copy the anon public key again.";
    }
  } else if (!key.startsWith("sb_publishable_")) return "That key doesn't look right. Use the anon public key or the publishable key (sb_publishable_…).";
  return null;
}

export function saveConfig(c: SyncConfig | null) {
  if (c) localStorage.setItem(CFG_KEY, JSON.stringify({ url: c.url.trim().replace(/\/+$/, ""), key: c.key.trim() }));
  else localStorage.removeItem(CFG_KEY);
  resetClient();
}

// ---------- client + state ----------

let client: SupabaseClient | null = null;
let clientFor = "";

export function supabase(): SupabaseClient | null {
  const c = readConfig();
  if (!c) return null;
  const id = `${c.url}|${c.key}`;
  if (!client || clientFor !== id) {
    client = createClient(c.url, c.key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: "hz-auth" } });
    clientFor = id;
  }
  return client;
}

function resetClient() {
  void channel?.unsubscribe();
  channel = null;
  client = null;
  clientFor = "";
  setState({ session: null, error: null, lastAt: null, cfg: state.cfg + 1 });
}

export interface SyncState {
  session: Session | null;
  syncing: boolean;
  lastAt: number | null;
  error: string | null;
  online: boolean;
  /** Bumped when the server settings change. */
  cfg: number;
}

let state: SyncState = { session: null, syncing: false, lastAt: null, error: null, online: typeof navigator === "undefined" ? true : navigator.onLine, cfg: 0 };
const subs = new Set<() => void>();
function setState(p: Partial<SyncState>) {
  state = { ...state, ...p };
  subs.forEach((f) => f());
}
export function useSyncState(): SyncState {
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => state);
}

// ---------- transport ----------

const PERMANENT = new Set(["23514", "23503", "23502", "22P02", "22001", "22003", "22007", "22008", "42703", "PGRST204", "PGRST102"]);

function fail(e: { code?: string; message: string; status?: number } | null, what: string): never {
  const code = e?.code ?? "";
  if (PERMANENT.has(code)) throw new SyncError(`${what}: ${e?.message ?? "refused"}`, true, code);
  if (code === "42501") throw new SyncError("The server refused access. Sign in again.", false, code);
  throw new SyncError(e?.message ? `${what}: ${e.message}` : `${what} failed. Check your connection.`, false, code);
}

export function supabaseTransport(sb: SupabaseClient): SyncTransport {
  return {
    async pull(table: string, after: PullAfter, limit: number) {
      let q = sb.from(table).select("*").order("updated_at", { ascending: true }).order("id", { ascending: true }).limit(limit);
      if (after.ts) q = after.id ? q.or(`updated_at.gt."${after.ts}",and(updated_at.eq."${after.ts}",id.gt.${after.id})`) : q.gte("updated_at", after.ts);
      const { data, error } = await q;
      if (error) fail(error, "Download");
      return (data ?? []) as ServerRow[];
    },
    async insert(table, row) {
      const { data, error } = await sb.from(table).insert(row).select("*").single();
      if (error?.code === "23505") return null;
      if (error) fail(error, "Upload");
      return data as ServerRow;
    },
    async update(table, id, base, row) {
      const { data, error } = await sb.from(table).update(row).eq("id", id).eq("version", base).select("*");
      if (error) fail(error, "Upload");
      return ((data ?? [])[0] as ServerRow | undefined) ?? null;
    },
    async get(table, id) {
      const { data, error } = await sb.from(table).select("*").eq("id", id).maybeSingle();
      if (error) fail(error, "Download");
      return (data as ServerRow | null) ?? null;
    },
  };
}

// ---------- device list ----------

export interface DeviceInfo { id: string; name: string; platform: string; last_seen_at: string | null }

export async function heartbeat(sb: SupabaseClient, deviceId: string, name?: string): Promise<void> {
  const row: Record<string, unknown> = { id: deviceId, platform, last_seen_at: new Date().toISOString(), client_updated_at: Date.now(), device_id: deviceId };
  if (name) row.name = name;
  const { data } = await sb.from("devices").select("id").eq("id", deviceId).maybeSingle();
  if (data) await sb.from("devices").update(row).eq("id", deviceId);
  else await sb.from("devices").insert({ ...row, name: name ?? defaultDeviceName() });
}

export async function listDevices(sb: SupabaseClient): Promise<DeviceInfo[]> {
  const { data, error } = await sb.from("devices").select("id,name,platform,last_seen_at").is("deleted_at", null).order("last_seen_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as DeviceInfo[];
}

export function defaultDeviceName(): string {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const m = /Android [\d.]+; ([^;)]+)/.exec(ua);
  if (platform === "android" && m) return m[1]!.replace(/ Build.*/, "").trim();
  return PLATFORM_LABEL[platform] + (platform === "web" ? (/Windows/.test(ua) ? " on Windows" : /Android/.test(ua) ? " on Android" : "") : "");
}

// ---------- the running sync loop ----------

let channel: RealtimeChannel | null = null;

/** Mounted once in the app: keeps this device in sync while signed in. */
export function useSyncLoop(engine: () => SyncEngine | null, deviceId: () => Promise<string>, outboxCount: number) {
  const { cfg, session } = useSyncState();
  // Session tracking.
  useEffect(() => {
    const sb = supabase();
    if (!sb) return;
    void sb.auth.getSession().then(({ data }) => setState({ session: data.session }));
    const { data } = sb.auth.onAuthStateChange((_e, session) => setState({ session }));
    return () => data.subscription.unsubscribe();
  }, [cfg]);

  const signedIn = !!session;

  // Periodic + event-driven sync.
  useEffect(() => {
    if (!signedIn) return;
    const sb = supabase();
    if (!sb) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let stopped = false;
    const run = async () => {
      const e = engine();
      if (!e || stopped) return;
      if (!navigator.onLine) return setState({ online: false });
      setState({ syncing: true, online: true });
      try {
        await e.sync();
        failures = 0;
        setState({ syncing: false, lastAt: appClock.now(), error: null });
      } catch (err) {
        failures++;
        setState({ syncing: false, error: err instanceof Error ? err.message : String(err) });
        // Back off: 15 s, 30 s, 60 s … up to 5 minutes.
        schedule(Math.min(300_000, 15_000 * 2 ** (failures - 1)));
      }
    };
    const schedule = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void run(), ms);
    };
    void deviceId().then((id) => heartbeat(sb, id)).catch(() => {});
    schedule(0);
    const every = setInterval(() => void run(), 60_000);
    const onOnline = () => { setState({ online: true }); schedule(500); };
    const onOffline = () => setState({ online: false });
    const onVisible = () => document.visibilityState === "visible" && schedule(500);
    addEventListener("online", onOnline);
    addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);
    addEventListener("hz-sync-now", onOnline);
    // Another device changed something: pull soon.
    channel = sb
      .channel("hz-changes")
      .on("postgres_changes", { event: "*", schema: "public" }, () => schedule(800))
      .subscribe();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(every);
      removeEventListener("online", onOnline);
      removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
      removeEventListener("hz-sync-now", onOnline);
      void channel?.unsubscribe();
      channel = null;
    };
  }, [signedIn, cfg]);

  // Local changes: push shortly after the user stops typing.
  useEffect(() => {
    if (!signedIn || outboxCount === 0) return;
    const t = setTimeout(() => dispatchEvent(new Event("hz-sync-now")), 2000);
    return () => clearTimeout(t);
  }, [signedIn, outboxCount]);
}

export function syncNow() {
  dispatchEvent(new Event("hz-sync-now"));
}
