const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");
const BASE = process.env.HZ_URL ?? "http://localhost:4173";
const SHOTS = process.env.HZ_SHOTS ?? "e2e-shots";
(await import("node:fs")).mkdirSync(SHOTS, { recursive: true });
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1360, height: 1000 }, timezoneId: "Asia/Dhaka" });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
const ok = (c, msg) => { console.log((c ? "PASS " : "FAIL ") + msg); if (!c) process.exitCode = 1; };
await p.clock.install({ time: new Date("2026-12-21T03:00:00Z") }); // Mon 09:00 Dhaka
await p.goto(BASE + "/#study");
await p.waitForSelector("text=Add the subjects you study");
for (const s of ["Physics", "Maths"]) { await p.fill('input[aria-label="New subject"]', s); await p.click('.inline-add button[type="submit"]'); await p.waitForSelector(`.subj-name:has-text("${s}")`); }
await p.fill('input[aria-label="New subject"]', "physics"); await p.click('.inline-add button[type="submit"]');
await p.waitForTimeout(200);
ok((await p.$$(".subj-list li")).length === 2, "duplicate subject name refused");
await p.click('button[aria-label="Start Physics"]');
await p.waitForSelector('button[aria-label="Stop Physics"]');
await p.clock.runFor(25 * 60_000);
await p.waitForTimeout(200);
ok(/(0:24:59|0:25:0\d)/.test(await p.textContent(".study-total")), "today's total counts live: " + await p.textContent(".study-total"));
ok(/Physics/.test(await p.textContent(".timer-pill")), "running subject shown in the timer pill");
await p.click("text=Break");
await p.clock.runFor(10 * 60_000);
await p.waitForTimeout(200);
ok(/(0:24:59|0:25:0\d)/.test(await p.textContent(".study-total")), "break time isn't counted");
await p.click("text=Back to it");
await p.clock.runFor(5 * 60_000);
// switch to Maths: Physics stops
await p.click('button[aria-label="Start Maths"]');
await p.waitForSelector('button[aria-label="Stop Maths"]');
await p.clock.runFor(30 * 60_000);
await p.waitForTimeout(200);
ok(/(0:59:5\d|1:00:0\d)/.test(await p.textContent(".study-total")), "switching subjects keeps both: " + await p.textContent(".study-total"));
ok(/(0:29:59|0:30:0\d)/.test(await p.textContent('.subj-list li:has-text("Physics") .subj-time')), "Physics 30 min");
// reload keeps running
await p.reload(); await p.waitForSelector('button[aria-label="Stop Maths"]');
ok(true, "running stopwatch survives a reload");
await p.click('button[aria-label="Stop Maths"]');
await p.waitForTimeout(200);
ok((await p.$$(".study-tl li")).length === 2, "two sessions listed");
// add forgotten time
await p.click("text=Forgot to start the timer?");
await p.fill('.add-time input[type="datetime-local"]', "2026-12-21T07:00");
await p.fill('.add-time input[type="number"]', "45");
await p.click('.add-time button[type="submit"]');
await p.waitForTimeout(300);
ok(/1:45:\d\d/.test(await p.textContent(".study-total")), "added time counts: " + await p.textContent(".study-total"));
// goal
ok(/1h 15m to go/.test(await p.textContent(".study-hero")), "goal progress (3h default): " + await p.textContent(".study-hero .muted"));
// delete with undo
await p.click('.study-tl li >> nth=0 >> button[aria-label^="Delete"]');
await p.waitForTimeout(200);
await p.click('.toast button:has-text("Undo")');
await p.waitForTimeout(200);
ok(/1:45:\d\d/.test(await p.textContent(".study-total")), "undo restores a deleted session");
// Planner
await p.click('[role="tab"]:has-text("Planner")');
await p.fill('.plan-add input[maxlength="200"]', "Problem set 3");
await p.selectOption(".plan-add select", { label: "Physics" });
await p.click('.plan-add button[type="submit"]');
await p.waitForSelector('.plan-list li:has-text("Problem set 3")');
ok(/1h 15m \/ 1h 00m/.test(await p.textContent(".plan-list")), "plan shows studied vs planned: " + await p.textContent(".plan-list"));
await p.click('input[aria-label="Done: Problem set 3"]');
await p.waitForTimeout(200);
ok(/1 of 1 done/.test(await p.textContent(".study")), "plan ticked");
await p.click('button[aria-label="Next day"]');
ok(/Nothing planned/.test(await p.textContent(".study")), "next day is empty");
// Stats
await p.click('[role="tab"]:has-text("Stats")');
await p.waitForSelector(".heat");
const stats = (await p.textContent(".stats--wide")).replace(/\s/g, "");
ok(/Today1h45m/.test(stats) && /Thisweek1h45m/.test(stats), "stats tiles: " + stats);
ok((await p.$$(".chart__bars li")).length === 7, "7-day chart");
ok(/Physics/.test(await p.textContent(".hbars")) && /Maths/.test(await p.textContent(".hbars")), "by-subject breakdown");
ok((await p.$$(".heat__cell")).length === 31, "December calendar has 31 days");
ok(await p.$(".heat__cell.is-today.l2"), "today cell shaded (1h45 of 3h)");
await p.screenshot({ path: `${SHOTS}/study-stats.png`, fullPage: true });
// Groups without sync
await p.click('[role="tab"]:has-text("Groups")');
ok(/set up sync first/.test(await p.textContent(".study")), "groups explain sync is needed");
await p.click('[role="tab"]:has-text("Today")');
await p.screenshot({ path: `${SHOTS}/study-today.png`, fullPage: true });
await p.setViewportSize({ width: 390, height: 844 });
await p.screenshot({ path: `${SHOTS}/study-mobile.png`, fullPage: true });
ok(errors.length === 0, "no page errors " + errors.join("|"));
await b.close();
