import { useEffect, useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { dateKey, studySegments, studyStats, toZoned, weekStartKey, type StudyPlan, type Subject } from "@horizon/core";
import type { TimerSession } from "@horizon/data";
import { appClock, useNow } from "@horizon/ui";
import { tz } from "./format.js";
import { getPrefs } from "./prefs.js";
import { useStore } from "./store.js";
import { supabase, useSyncState } from "./sync.js";

const EMPTY_S: Subject[] = [];
const EMPTY_P: StudyPlan[] = [];
const EMPTY_T: TimerSession[] = [];

export function useSubjects(): Subject[] {
  const s = useStore();
  return useLiveQuery(() => s.subjects(), [s]) ?? EMPTY_S;
}
export function useStudyPlans(): StudyPlan[] {
  const s = useStore();
  return useLiveQuery(() => s.studyPlans(), [s]) ?? EMPTY_P;
}
export function useStudySessions(): TimerSession[] {
  const s = useStore();
  return useLiveQuery(() => s.studySessions(), [s]) ?? EMPTY_T;
}

export const keyOf = (ms: number) => dateKey(toZoned(ms, tz));

// ---------- study groups (needs sync to be set up) ----------

export interface Group { id: string; name: string; invite_code: string; owner_id: string }
export interface Member { group_id: string; user_id: string; display_name: string }
export interface Status { user_id: string; today_date: string; today_ms: number; week_start: string; week_ms: number; studying_since: string | null }

function sb() {
  const c = supabase();
  if (!c) throw new Error("Set up sync on the Devices page first.");
  return c;
}
const fail = (e: { message: string } | null) => { if (e) throw new Error(e.message); };

export async function createGroup(name: string, displayName: string): Promise<Group> {
  const { data, error } = await sb().rpc("hz_create_group", { group_name: name, display_name: displayName });
  fail(error);
  return data as Group;
}
export async function joinGroup(code: string, displayName: string): Promise<Group> {
  const { data, error } = await sb().rpc("hz_join_group", { code, display_name: displayName });
  if (error?.code === "P0002") throw new Error("No group has that code. Check it and try again.");
  fail(error);
  return data as Group;
}
export async function leaveGroup(groupId: string, userId: string) {
  const { error } = await sb().from("study_group_members").delete().eq("group_id", groupId).eq("user_id", userId);
  fail(error);
}
export async function loadGroups(): Promise<{ groups: Group[]; members: Member[]; status: Status[] }> {
  const c = sb();
  const [g, m, s] = await Promise.all([
    c.from("study_groups").select("id,name,invite_code,owner_id").order("created_at"),
    c.from("study_group_members").select("group_id,user_id,display_name"),
    c.from("study_status").select("user_id,today_date,today_ms,week_start,week_ms,studying_since"),
  ]);
  fail(g.error); fail(m.error); fail(s.error);
  return { groups: (g.data ?? []) as Group[], members: (m.data ?? []) as Member[], status: (s.data ?? []) as Status[] };
}

/**
 * Shares this account's study totals (today, this week, studying now) so group
 * mates can see them. Only totals: never subjects, tasks or anything else.
 */
export function useStudyStatusPublisher() {
  const { session } = useSyncState();
  const sessions = useStudySessions();
  const minute = Math.floor(useNow() / 300_000); // at least every 5 minutes
  const running = sessions.find((t) => t.endedAt == null && t.runningSince != null);
  useEffect(() => {
    const c = supabase();
    if (!c || !session) return;
    const now = appClock.now();
    const today = keyOf(now);
    const ws = weekStartKey(today, getPrefs().weekStartsOn);
    const segs = studySegments(sessions, now, tz);
    const st = studyStats(segs, today, getPrefs().studyGoalMin, getPrefs().weekStartsOn);
    // Running time is added live by the viewer, so send only what's banked.
    const live = running ? now - running.runningSince! : 0;
    const t = setTimeout(() => {
      void c.from("study_status").upsert({
        user_id: session.user.id,
        today_date: today,
        today_ms: Math.max(0, Math.min(86400000, Math.round(st.todayMs - live))),
        week_start: ws,
        week_ms: Math.max(0, Math.min(604800000, Math.round(st.weekMs - live))),
        studying_since: running ? new Date(running.runningSince!).toISOString() : null,
      });
    }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id, sessions, minute]);
}

export function useStudyToday() {
  const sessions = useStudySessions();
  const now = useNow();
  return useMemo(() => studySegments(sessions, now, tz), [sessions, now]);
}
