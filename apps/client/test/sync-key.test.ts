import { describe, expect, it, vi } from "vitest";
const mem = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (x: string) => mem.get(x) ?? null, setItem: (x: string, v: string) => void mem.set(x, v), removeItem: (x: string) => void mem.delete(x) });
vi.mock("../src/lib/platform.js", () => ({ platform: "web" }));
const k = await import("../src/lib/sync-key.js");

describe("pairing codes", () => {
  it("makes valid, unique 20-character codes", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const c = k.newCode();
      expect(k.normalizeCode(c)).toBe(c);
      seen.add(c);
    }
    expect(seen.size).toBe(500);
  });
  it("accepts codes typed loosely and rejects bad ones", () => {
    const c = k.newCode();
    expect(k.normalizeCode(k.formatCode(c).toLowerCase())).toBe(c);
    expect(k.normalizeCode(" " + k.formatCode(c) + " ")).toBe(c);
    expect(k.normalizeCode("ABCDE-FGHJK")).toBeNull();
    expect(k.normalizeCode("0BCDE-FGHJK-LMNPQ-RSTUV")).toBeNull(); // 0 is not in the alphabet
  });
  it("derives the same login on every device, different per code", async () => {
    const a = await k.credentialsFor("ABCDEFGHJKLMNPQRSTUV");
    const b = await k.credentialsFor("ABCDEFGHJKLMNPQRSTUV");
    const c = await k.credentialsFor("ABCDEFGHJKLMNPQRSTUW");
    expect(a).toEqual(b);
    expect(a.email).not.toBe(c.email);
    expect(a.email).toMatch(/^hz-[0-9a-f]{32}@sync\.horizon\.invalid$/);
    expect(a.email).not.toContain("ABCDE");
    expect(k.isCodeAccount(a.email)).toBe(true);
    expect(k.isCodeAccount("jim@gmail.com")).toBe(false);
  });
  it("reads codes from horizon:// links only", () => {
    expect(k.codeFromLink("horizon://pair?code=ABCDE-FGHJK-LMNPQ-RSTUV")).toBe("ABCDEFGHJKLMNPQRSTUV");
    expect(k.codeFromLink("https://evil.example/pair?code=ABCDE-FGHJK-LMNPQ-RSTUV")).toBeNull();
    expect(k.codeFromLink("horizon://pair?code=nope")).toBeNull();
  });
  it("joins with sign-in, and creates only when asked", async () => {
    const calls: string[] = [];
    const sb = {
      auth: {
        signInWithPassword: async () => (calls.push("in"), { error: { message: "Invalid login credentials" } }),
        signUp: async () => (calls.push("up"), { data: { session: {} }, error: null }),
      },
    } as never;
    await expect(k.joinWithCode(sb, "ABCDEFGHJKLMNPQRSTUV")).rejects.toThrow(/No Horizon uses that code/);
    expect(calls).toEqual(["in"]);
    const code = await k.createCodeGroup(sb);
    expect(calls).toEqual(["in", "in", "up"]);
    expect(k.storedCode()).toBe(code);
  });
});
