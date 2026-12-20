import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { ConflictRow, SyncFailure } from "@horizon/data";
import { useNow } from "@horizon/ui";
import { Icon } from "../components/Icon.js";
import { syncEngine } from "../components/SyncHost.js";
import { toast } from "../components/Toast.js";
import { fmtWhen } from "../lib/format.js";
import { PLATFORM_LABEL, platform } from "../lib/platform.js";
import { useStore } from "../lib/store.js";
import { createCodeGroup, forgetCode, formatCode, isCodeAccount, joinWithCode, storedCode } from "../lib/sync-key.js";
import { checkConfig, defaultDeviceName, heartbeat, listDevices, readConfig, saveConfig, supabase, syncNow, useSyncState, type DeviceInfo } from "../lib/sync.js";

const FIELD_LABEL: Record<string, string> = { deadlineAt: "deadline", startAt: "start time", status: "status", title: "title", endAt: "end time" };

function ago(ms: number, now: number) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return fmtWhen(ms);
}

export function DevicesPage() {
  const st = useSyncState();
  const cfg = readConfig();
  return (
    <div className="page devices">
      <header className="page-head">
        <h1 className="page-title">Devices & sync</h1>
        <p className="muted">Keep your phone and PC in step through your own free Supabase project. Everything still works offline; changes sync when you're back online.</p>
      </header>
      {!cfg ? <SetupForm /> : !st.session ? <Pair /> : <SignedIn />}
    </div>
  );
}

function SetupForm() {
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [err, setErr] = useState<string | null>(null);
  return (
    <section className="card sync-setup">
      <h2 className="h3">Connect your cloud</h2>
      <ol className="steps small">
        <li>Create a free project at supabase.com (no card needed).</li>
        <li>In the project's SQL Editor, run the two files in <code>supabase/migrations</code> from the Horizon repository, oldest first.</li>
        <li>Open Project Settings → API (or API Keys) and copy the <b>Project URL</b> and the <b>anon public</b> or <b>publishable</b> key. Never the service_role or secret key.</li>
        <li>Paste them here, on each device.</li>
      </ol>
      <form className="form-grid" onSubmit={(e) => {
        e.preventDefault();
        const c = { url, key };
        const m = checkConfig(c);
        setErr(m);
        if (!m) { saveConfig(c); toast("Saved. Now sign in or create your account."); }
      }}>
        <label className="field"><span>Project URL</span><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://abcdefgh.supabase.co" inputMode="url" autoComplete="off" required /></label>
        <label className="field"><span>Anon public or publishable key</span><input value={key} onChange={(e) => setKey(e.target.value)} placeholder="eyJ… or sb_publishable_…" autoComplete="off" spellCheck={false} required /></label>
        {err && <p className="err" role="alert">{err}</p>}
        <div className="row-btns"><button className="btn btn--primary" type="submit">Save</button></div>
      </form>
      <p className="muted small">The anon key is meant to be public: the database only lets a signed-in person reach their own rows. Setup guide: docs/sync-setup.md in the repository.</p>
    </section>
  );
}

function Pair() {
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState(false);
  if (email) return <SignIn onBack={() => setEmail(false)} />;
  async function run(fn: () => Promise<unknown>) {
    const sb = supabase();
    if (!sb) return;
    setBusy(true); setMsg(null);
    try { await fn(); } catch (x) { setMsg(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  }
  return (
    <section className="card sync-setup">
      <h2 className="h3">Pair this device</h2>
      <p className="muted small">No account needed. On the device that already syncs (your PC), open Devices & sync and copy its pairing code, then enter it here.</p>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void run(() => joinWithCode(supabase()!, code)); }}>
        <label className="field"><span>Pairing code</span><input value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCDE-FGHJK-LMNPQ-RSTUV" autoCapitalize="characters" autoComplete="off" spellCheck={false} required /></label>
        {msg && <p className="err" role="alert">{msg}</p>}
        <div className="row-btns">
          <button className="btn btn--primary" type="submit" disabled={busy}>Pair</button>
          <button className="btn btn--ghost" type="button" disabled={busy} onClick={() => void run(() => createCodeGroup(supabase()!))}>This is my first device</button>
        </div>
      </form>
      <p className="muted small"><button className="linklike" type="button" onClick={() => setEmail(true)}>Use an email account instead</button></p>
    </section>
  );
}

function SignIn({ onBack }: { onBack: () => void }) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const sb = supabase();
    if (!sb) return;
    setBusy(true); setMsg(null);
    try {
      if (mode === "in") {
        const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: pw });
        if (error) throw error;
      } else {
        const { data, error } = await sb.auth.signUp({ email: email.trim(), password: pw });
        if (error) throw error;
        if (!data.session) setMsg({ ok: true, text: "Account created. Open the confirmation email, then come back and sign in." });
      }
    } catch (x) {
      setMsg({ ok: false, text: x instanceof Error ? x.message : String(x) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card sync-setup">
      <div className="seg" role="tablist">
        <button role="tab" aria-selected={mode === "in"} onClick={() => setMode("in")}>Sign in</button>
        <button role="tab" aria-selected={mode === "up"} onClick={() => setMode("up")}>Create account</button>
      </div>
      <p className="muted small">Use the same account on your phone and your PC.</p>
      <form className="form-grid" onSubmit={(e) => void submit(e)}>
        <label className="field"><span>Email</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></label>
        <label className="field"><span>Password</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete={mode === "in" ? "current-password" : "new-password"} minLength={8} required /></label>
        {msg && <p className={msg.ok ? "ok" : "err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
        <div className="row-btns">
          <button className="btn btn--primary" type="submit" disabled={busy}>{mode === "in" ? "Sign in" : "Create account"}</button>
          <button className="btn btn--ghost" type="button" onClick={onBack}>Use a pairing code</button>
          <button className="btn btn--ghost" type="button" onClick={() => saveConfig(null)}>Change project</button>
        </div>
      </form>
    </section>
  );
}

function SignedIn() {
  const store = useStore();
  const st = useSyncState();
  const now = useNow();
  const pending = useLiveQuery(() => store.db.outbox.count(), [store]) ?? 0;
  const conflicts = useLiveQuery(() => store.db.conflicts.filter((c) => !c.resolved).toArray(), [store]) ?? [];
  const failures = (useLiveQuery(() => store.db.meta.get("sync.failures"), [store])?.value as SyncFailure[] | undefined) ?? [];
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
  const [myId, setMyId] = useState("");
  const [name, setName] = useState("");

  useEffect(() => {
    const sb = supabase();
    if (!sb) return;
    void store.deviceId().then(setMyId);
    void listDevices(sb).then(setDevices).catch(() => setDevices([]));
  }, [store, st.lastAt]);

  const me = devices?.find((d) => d.id === myId);
  const status = !st.online ? "Offline. Changes are saved here and will sync when you're back online." : st.syncing ? "Syncing…" : st.error ? `Couldn't sync: ${st.error}` : st.lastAt ? `Synced ${ago(st.lastAt, now)}.` : "Waiting to sync…";

  async function signOut() {
    await syncEngine()?.reset();
    await supabase()?.auth.signOut();
    forgetCode();
    toast("Signed out. Your data stays on this device.");
  }

  async function useOther(c: ConflictRow) {
    if (c.table === "tasks") await store.updateTask(c.rowId, { [c.field]: c.other } as never);
    else if (c.table === "blocks") await store.updateBlock(c.rowId, { [c.field]: c.other } as never);
    await store.db.conflicts.update(c.id, { resolved: true });
    toast("Switched.");
  }

  const show = (field: string, v: unknown) => (typeof v === "number" && /At$/.test(field) ? fmtWhen(v) : v == null ? "none" : String(v));

  return (
    <>
      <section className="card sync-status" aria-live="polite">
        <div className="sec-head">
          <h2 className="h3">Sync</h2>
          <button className="btn" onClick={syncNow} disabled={st.syncing}><Icon name="repeat" size={16} /> Sync now</button>
        </div>
        <p className={st.error ? "err" : ""}>{status}</p>
        <p className="muted small">{isCodeAccount(st.session?.user.email) ? "Synced with a pairing code." : `Signed in as ${st.session?.user.email}.`} {pending ? `${pending} change${pending === 1 ? "" : "s"} waiting to upload.` : "Nothing waiting to upload."}</p>
      </section>

      <PairingCode />

      {conflicts.length > 0 && (
        <section className="card">
          <h2 className="h3">Changed on two devices</h2>
          <p className="muted small">These were changed differently on two devices before they could sync. The newer change was kept. Nothing else was changed.</p>
          <ul className="conflicts">
            {conflicts.map((c) => (
              <li key={c.id}>
                <p><b>{c.title || "An item"}</b>: {FIELD_LABEL[c.field] ?? c.field} is <b>{show(c.field, c.kept)}</b>; the other device had <b>{show(c.field, c.other)}</b>.</p>
                <div className="row-btns">
                  <button className="btn" onClick={() => void store.db.conflicts.update(c.id, { resolved: true })}>Keep {show(c.field, c.kept)}</button>
                  <button className="btn btn--ghost" onClick={() => void useOther(c)}>Use {show(c.field, c.other)}</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {failures.length > 0 && (
        <section className="card">
          <h2 className="h3">Couldn't upload</h2>
          <p className="muted small">The server refused these changes, so they're only on this device. Editing the item again will retry.</p>
          <ul className="small">{failures.map((f) => <li key={f.table + f.rowId}>{f.message}</li>)}</ul>
          <button className="btn btn--ghost" onClick={() => void syncEngine()?.clearFailures()}>Dismiss</button>
        </section>
      )}

      <section className="card">
        <h2 className="h3">Your devices</h2>
        {devices == null ? <p className="muted">Loading…</p> : (
          <ul className="dev-list">
            {devices.map((d) => (
              <li key={d.id}>
                <Icon name={d.platform === "android" ? "today" : "devices"} />
                <div>
                  <b>{d.name}</b>{d.id === myId && <span className="chip-s">This device</span>}
                  <p className="muted small">{PLATFORM_LABEL[d.platform as keyof typeof PLATFORM_LABEL] ?? d.platform} · {d.last_seen_at ? `seen ${ago(Date.parse(d.last_seen_at), now)}` : "never seen"}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
        <form className="inline-add" onSubmit={(e) => { e.preventDefault(); const sb = supabase(); if (sb && name.trim()) void heartbeat(sb, myId, name.trim().slice(0, 80)).then(() => listDevices(sb)).then(setDevices).then(() => setName("")); }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={me?.name ?? defaultDeviceName()} aria-label="Name this device" maxLength={80} />
          <button className="btn btn--ghost" type="submit">Rename this device</button>
        </form>
        <p className="muted small">This is the {PLATFORM_LABEL[platform].toLowerCase()}.</p>
      </section>

      <RemoteDesktop />

      <section className="card">
        <h2 className="h3">What syncs</h2>
        <p className="small">Tasks, categories, brain dump, calendar blocks, weekly routine, focus sessions, habits and goals. Settings such as theme, quiet hours and voice stay per device, and so do reminder snoozes. Alarms are scheduled on each device from the synced tasks.</p>
        <div className="row-btns"><button className="btn btn--ghost" onClick={() => void signOut()}>Sign out</button></div>
      </section>
    </>
  );
}

/** Remote desktop and live screen view are part of Horizon Link (the PC companion and phone app). */
const LINK_PC = "http://127.0.0.1:47800/";
const LINK_PHONE = "horizonlink://remote";

function RemoteDesktop() {
  const onPhone = platform === "android" || /Android/.test(navigator.userAgent);
  return (
    <section className="card">
      <h2 className="h3">Remote desktop</h2>
      <p className="small">Control your PC from your phone and see its screen live. This runs in Horizon Link, the companion app on your PC and phone, over your home Wi-Fi.</p>
      <div className="row-btns">
        <a className="btn" href={onPhone ? LINK_PHONE : LINK_PC} target={onPhone ? undefined : "_blank"} rel="noreferrer"><Icon name="devices" size={16} /> Open remote desktop</a>
      </div>
      <p className="muted small">Needs Horizon Link installed and paired. If nothing opens, start Horizon Link first.</p>
    </section>
  );
}

function PairingCode() {
  const code = storedCode();
  const [shown, setShown] = useState(false);
  if (!code) return null;
  const nice = formatCode(code);
  return (
    <section className="card">
      <h2 className="h3">Pair another device</h2>
      <p className="muted small">On your phone, open Horizon → Devices & sync and enter this code. Keep it private: anyone with it can see and change your Horizon.</p>
      {shown ? <p className="pair-code" aria-label="Pairing code"><code>{nice}</code></p> : null}
      <div className="row-btns">
        <button className="btn" onClick={() => setShown((v) => !v)}>{shown ? "Hide code" : "Show code"}</button>
        <button className="btn btn--ghost" onClick={() => void navigator.clipboard?.writeText(nice).then(() => toast("Pairing code copied."))}>Copy code</button>
      </div>
    </section>
  );
}
