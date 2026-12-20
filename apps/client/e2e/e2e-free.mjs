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
// Monday 21 Dec 2026, 10:00 in Dhaka
await p.clock.install({ time: new Date("2026-12-21T04:00:00Z") });
await p.goto(BASE + "/");
await p.waitForSelector("text=Nothing planned yet.");
const add = async (text) => {
  await p.keyboard.press("Control+k");
  await p.fill('input[aria-label="Command or new task"]', text);
  await p.keyboard.press("Enter");
  await p.waitForSelector(".palette__status");
  await p.keyboard.press("Escape");
};
await add("Project work at 11am ~90m");          // scheduled → busy 11:00-12:30
await add("Read lecture notes ~30m #learning");
await add("Practice programming ~45m #programming");
await add("Thesis chapter fri 5pm ~5h !critical");
await add("Lab report tomorrow 9am ~40m !high #university");
await p.waitForTimeout(300);

const wn = await p.textContent(".whatnow");
ok(/(59 min|1 h) free until “Project work”/.test(wn), "what-now sees 60 min free until the next commitment: " + wn.slice(0, 80));
const top = await p.textContent(".whatnow .sugg__title");
const mins = Number((await p.textContent(".whatnow .sugg__min")).match(/\d+/)[0]);
ok(mins <= 55, `top suggestion fits the gap: ${top} (${mins} min)`);
ok((await p.textContent(".whatnow .sugg__why")).length > 10, "suggestion has a reason");
await p.screenshot({ path: `${SHOTS}/p4-home.png`, fullPage: true });

// reject top → another suggestion takes its place
await p.click(".whatnow .sugg >> text=Not today");
await p.waitForTimeout(200);
const top2 = await p.textContent(".whatnow .sugg__title");
ok(top2 !== top, `after "Not today", a different suggestion: ${top2}`);

// schedule for later puts it in the next gap, not now
const t3 = await p.textContent(".whatnow .sugg__title");
await p.click(".whatnow .sugg >> text=Schedule for later");
await p.waitForSelector(".toast >> text=Scheduled");
const toastText = await p.textContent(".toast:last-child");
ok(/12:30/.test(toastText), "schedule for later uses the next free gap: " + toastText);
await p.click(".toast:last-child >> text=Undo");
await p.waitForTimeout(200);

// Free time page
await p.goto(BASE + "/#free-time");
await p.waitForSelector(".slots li");
const slots = await p.$$eval(".slots li", (els) => els.map((e) => e.textContent));
ok(/Now.*11:00/.test(slots[0]) && /(1 h|59 min)/.test(slots[0]), "first gap is now to 11:00, 1 h: " + slots[0]);
ok(/12:30/.test(slots[1]), "second gap starts at 12:30 after the scheduled work: " + slots[1]);
const titles = await p.$$eval(".sugg-list .sugg__title", (els) => els.map((e) => e.textContent));
const sizes = await p.$$eval(".sugg-list .sugg__min", (els) => els.map((e) => e.textContent));
ok(sizes.every((s) => Number(s.match(/\d+/)[0]) <= 55), "all suggestions for 60-min gap fit (with margin): " + sizes.join(","));
// break reserve shrinks the window
await p.check("text=Keep 10 min for a break");
await p.waitForTimeout(200);
const sizes2 = await p.$$eval(".sugg-list .sugg__min", (els) => els.map((e) => Number(e.textContent.match(/\d+/)[0])));
ok(sizes2.every((n) => n <= 45), "with break reserved, all fit in 45 min: " + sizes2.join(","));
await p.uncheck("text=Keep 10 min for a break");
// schedule into a later gap
await p.click(".slots li:nth-child(2)");
await p.waitForTimeout(200);
const firstLater = await p.textContent(".sugg-list .sugg__title");
await p.click(".sugg-list .sugg:first-child >> text=Schedule then");
await p.waitForSelector(".toast >> text=Scheduled");
await p.waitForTimeout(300);
const slots2 = await p.$$eval(".slots li", (els) => els.map((e) => e.textContent));
ok(!/12:30/.test(slots2[1]) || slots2.length !== slots.length, `scheduling "${firstLater}" fills that gap: ` + slots2[1]);
await p.screenshot({ path: `${SHOTS}/p4-free.png`, fullPage: true });

// start now from free time → focus with countdown
await p.click(".slots li:first-child");
await p.click(".sugg-list .sugg:first-child >> text=Start now");
await p.waitForSelector(".focus__time");
ok(/Countdown/.test(await p.textContent(".focus__label")), "start now opens a focus countdown");

// risk badge: thesis 5h due fri is fine; make an at-risk one
await p.click(".focus__controls >> text=Stop");
await add("Urgent form in 30 min ~60m");
await p.goto(BASE + "/#tasks");
await p.waitForTimeout(300);
ok((await p.$$(".risk--at-risk")).length >= 1, "at-risk badge shown for work that doesn't fit before its deadline");
ok(errors.length === 0, "no page errors " + JSON.stringify(errors.slice(0, 3)));
await b.close();
