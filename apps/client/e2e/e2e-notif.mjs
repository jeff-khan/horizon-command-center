const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");
const BASE = process.env.HZ_URL ?? "http://localhost:4173";
const SHOTS = process.env.HZ_SHOTS ?? "e2e-shots";
(await import("node:fs")).mkdirSync(SHOTS, { recursive: true });
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1360, height: 1000 }, timezoneId: "Asia/Dhaka", permissions: ["notifications"] });
await ctx.addInitScript(() => {
  // Record notifications and speech instead of producing them.
  window.__notes = []; window.__spoken = [];
  const N = function (title, opts) { window.__notes.push([title, opts?.body]); this.close = () => {}; };
  N.permission = "granted"; N.requestPermission = async () => "granted";
  window.Notification = N;
  window.speechSynthesis.speak = (u) => window.__spoken.push(u.text);
});
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
const ok = (c, msg) => { console.log((c ? "PASS " : "FAIL ") + msg); if (!c) process.exitCode = 1; };
const lastToast = async () => (await p.$$eval(".toast span", (els) => els.map((e) => e.textContent))).pop() ?? "";
// Monday 21 Dec 2026, 10:00 Dhaka
await p.clock.install({ time: new Date("2026-12-21T04:00:00Z") });
await p.goto(BASE + "/");
await p.waitForSelector("text=Nothing planned yet.");
const add = async (text) => {
  await p.evaluate(() => document.activeElement?.blur?.());
  await p.keyboard.press("Control+k");
  await p.fill('input[aria-label="Command or new task"]', text);
  await p.keyboard.press("Enter");
  await p.waitForSelector(".palette__status");
  await p.keyboard.press("Escape");
};
// default reminder 15 min before → fires at 10:05 for a 10:20 deadline
await add("Submit form today 10:20am");
await p.goto(BASE + "/#notifications");
await p.waitForSelector(".nlist li");
ok(/Submit form/.test(await p.textContent(".nlist")) && /default/.test(await p.textContent(".nlist")), "upcoming list shows the default reminder");
ok((await p.$$(".nlist .hz-cd")).length > 0, "upcoming reminder has a live countdown");
await p.clock.runFor(5 * 60_000 + 2000);
await p.waitForTimeout(300);
const notes = await p.evaluate(() => window.__notes);
ok(notes.some(([t, body]) => t === "Submit form" && /is due in 15 minutes/.test(body)), "system notification fired at 10:05: " + JSON.stringify(notes));
ok(/is due in 15 minutes/.test(await lastToast()), "in-app toast shown");
ok(/Submit form/.test(await p.textContent(".nlist:last-of-type, .notif__grid section:last-child")), "history lists the delivery");
const n1 = notes.length;
await p.clock.runFor(30_000);
ok((await p.evaluate(() => window.__notes.length)) === n1, "does not fire again");

// alarm with voice via task editor
await add("Lab report today 11am");
await p.goto(BASE + "/#tasks");
await p.click("text=Lab report");
await p.waitForSelector(".editor");
await p.click("text=Add reminder");
await p.fill('.rem input[aria-label="Minutes before"]', "10");
await p.selectOption('.rem select[aria-label="How"]', "voice-alarm");
await p.check(".rem__repeat input");
await p.click(".editor__foot >> text=Save");
await p.waitForTimeout(300);
await p.clock.runFor(45 * 60_000); // to 10:50:32
await p.waitForSelector(".alarm", { timeout: 5000 });
ok(/Lab report/.test(await p.textContent(".alarm")) && /due in 10 minutes/.test(await p.textContent(".alarm")), "alarm screen at 10:50 with the reason");
ok((await p.evaluate(() => window.__spoken)).some((s) => /Lab report is due in 10 minutes/.test(s)), "alarm was spoken");
await p.screenshot({ path: `${SHOTS}/p6-alarm.png` });
await p.click(".alarm >> text=Snooze 5 min");
ok(!(await p.$(".alarm")), "snooze closes the alarm");
await p.clock.runFor(5 * 60_000 + 1500);
await p.waitForSelector(".alarm", { timeout: 5000 });
ok(true, "alarm rings again after the 5-minute snooze");
await p.click(".alarm >> text=Mark done");
await p.waitForTimeout(300);
ok(!(await p.$(".alarm")) && /Completed “Lab report”/.test(await lastToast()), "mark done from the alarm completes the task");
await p.clock.runFor(10 * 60_000);
ok(!(await p.$(".alarm")), "no more rings after it is done");

// quiet hours: 23:00 alarm becomes a silent notification
await add("Night task today 11:40pm !normal");
await p.goto(BASE + "/#tasks");
await p.click("text=Night task");
await p.waitForSelector(".editor");
await p.click("text=Add reminder");
await p.fill('.rem input[aria-label="Minutes before"]', "30");
await p.selectOption('.rem select[aria-label="How"]', "alarm");
await p.click(".editor__foot >> text=Save");
await p.waitForTimeout(300);
// jump while the page is "closed": close and reopen later
await p.clock.runFor(60_000);
const ctxTime = Date.parse("2026-12-21T17:10:30Z"); // 23:10:30 Dhaka
await p.clock.setSystemTime(new Date(ctxTime));
await p.clock.runFor(2000);
await p.waitForTimeout(300);
ok(!(await p.$(".alarm")), "no alarm screen during quiet hours");
ok((await p.evaluate(() => window.__notes)).some(([t]) => t === "Night task"), "still a silent notification during quiet hours");

// missed while closed
await add("Morning call tomorrow 8am");
await p.goto("about:blank");
await p.clock.setSystemTime(new Date("2026-12-22T02:30:00Z")); // 08:30 next day, reminder was 07:45
const p2 = await ctx.newPage();
p2.on("pageerror", (e) => errors.push(e.message));
await p2.goto(BASE + "/#notifications");
await p2.waitForSelector(".toast", { timeout: 5000 });
ok(/Missed while Horizon was closed: Morning call/.test(await p2.textContent(".toasts")), "missed reminder reported on return, not rung");
ok(!(await p2.$(".alarm")), "no alarm for a stale reminder");
await p2.waitForSelector(".nlist li.is-missed");
ok(true, "history marks it as missed");

// test buttons
await p2.click("text=Test alarm");
await p2.waitForSelector(".alarm");
await p2.click(".alarm >> text=Dismiss");
ok(!(await p2.$(".alarm")), "test alarm opens and dismisses");
await p2.click("text=Test voice");
ok((await p2.evaluate(() => window.__spoken)).some((s) => /Spoken reminders are working/.test(s)), "test voice speaks");
await p2.screenshot({ path: `${SHOTS}/p6-notifications.png`, fullPage: true });

// two tabs: only one delivers
const t1 = await ctx.newPage(); const t2 = await ctx.newPage();
await t1.goto(BASE + "/"); await t2.goto(BASE + "/");
await t1.waitForTimeout(500);
await t1.keyboard.press("Control+k");
await t1.fill('input[aria-label="Command or new task"]', "Two tab test today 8:50am");
await t1.keyboard.press("Enter");
await t1.waitForSelector(".palette__status");
await t1.keyboard.press("Escape");
await t2.waitForTimeout(800);
const dbg = await t2.evaluate(async () => { const r = indexedDB.open("horizon"); const db = await new Promise((res) => (r.onsuccess = () => res(r.result))); const q = db.transaction("tasks").objectStore("tasks").getAll(); const all = await new Promise((res) => (q.onsuccess = () => res(q.result))); return all.filter((t) => /Two tab/.test(t.title)).map((t) => [t.deadlineAt && new Date(t.deadlineAt).toISOString(), t.startAt && new Date(t.startAt).toISOString()]); });
console.log("  two-tab task:", JSON.stringify(dbg), "now", await t2.evaluate(() => new Date().toISOString()));
await ctx.clock.runFor(5 * 60_000 + 3000); // 08:35:03 → default reminder due
await t1.waitForTimeout(600);
const c1 = await t1.evaluate(() => window.__notes.filter(([t]) => t === "Two tab test").length);
const c2 = await t2.evaluate(() => window.__notes.filter(([t]) => t === "Two tab test").length);
const c3 = await p2.evaluate(() => window.__notes.filter(([t]) => t === "Two tab test").length);
ok(c1 + c2 + c3 === 1, `with three tabs open the reminder is delivered once (tabs ${c1}/${c2}/${c3})`);
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await b.close();
