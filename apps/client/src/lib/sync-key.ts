/**
 * Sync without an account. The PC makes a random pairing code the first time
 * it runs with the cloud set up, and that code IS the sync account: an internal
 * login (made-up address + password) is derived from it, so the user never types
 * an email or password. Other devices join by entering the code once, or (on
 * Android) by opening horizon://pair?code=XXXXX-XXXXX-XXXXX-XXXXX.
 *
 * The code is about 100 bits of randomness. Anyone who has it can read and
 * change this Horizon data, so it's only shown on the Devices page.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { platform } from "./platform.js";

const KEY = "hz-sync-key";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I
const LEN = 20;

export function normalizeCode(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (s.length !== LEN || [...s].some((c) => !ALPHABET.includes(c))) return null;
  return s;
}
export function formatCode(code: string): string {
  return code.match(/.{1,5}/g)!.join("-");
}
export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(LEN));
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join(""); // 256 % 32 == 0: unbiased
}

async function sha256hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** The internal login for a code. The address is never emailed (".invalid" can't receive mail). */
export async function credentialsFor(code: string): Promise<{ email: string; password: string }> {
  return { email: `hz-${(await sha256hex(`horizon-sync:${code}`)).slice(0, 32)}@sync.horizon.invalid`, password: `hz-sync:${code}` };
}
export const isCodeAccount = (email: string | undefined | null) => !!email && email.endsWith("@sync.horizon.invalid");

export function storedCode(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
function storeCode(code: string | null) {
  try {
    if (code) localStorage.setItem(KEY, code);
    else localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/** Joins the sync group for this code. With create, makes it if it doesn't exist yet. */
export async function joinWithCode(sb: SupabaseClient, raw: string, create = false): Promise<void> {
  const code = normalizeCode(raw);
  if (!code) throw new Error("That code doesn't look right. It has 20 letters and numbers, like ABCDE-FGHJK-LMNPQ-RSTUV.");
  const { email, password } = await credentialsFor(code);
  const r = await sb.auth.signInWithPassword({ email, password });
  if (r.error) {
    if (!create) throw new Error(/invalid/i.test(r.error.message) ? "No Horizon uses that code. Check it on your PC's Devices page." : r.error.message);
    const up = await sb.auth.signUp({ email, password });
    if (up.error) throw up.error;
    if (!up.data.session) throw new Error("The cloud asks to confirm an email for new sign-ups. Turn off \"Confirm email\" in Supabase (Authentication → Sign In / Providers).");
  }
  storeCode(code);
}

/** Turns sync on for a new group and returns its code. */
export async function createCodeGroup(sb: SupabaseClient): Promise<string> {
  const code = newCode();
  await joinWithCode(sb, code, true);
  return code;
}

export function forgetCode() {
  storeCode(null);
}

let started = false;
/**
 * Runs once at start-up. Signs back in with the stored code if the session was
 * lost, and on the Windows app makes a new group the first time, so sync is on
 * with no steps. Phones and browsers wait to be paired, so they don't end up in
 * a group of their own.
 */
export async function autoPair(sb: SupabaseClient): Promise<void> {
  if (started) return;
  started = true;
  const { data } = await sb.auth.getSession();
  if (data.session) return;
  const code = storedCode();
  if (code) {
    await joinWithCode(sb, code).catch((e: unknown) => console.warn("sync sign-in failed", e));
    return;
  }
  if (platform === "windows") await createCodeGroup(sb).catch((e: unknown) => console.warn("sync setup failed", e));
}

/** Pulls a code out of a horizon://pair?code=… link. */
export function codeFromLink(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "horizon:") return null;
    return normalizeCode(u.searchParams.get("code") ?? "");
  } catch {
    return null;
  }
}
