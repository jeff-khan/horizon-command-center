const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");
const BASE = process.env.HZ_URL ?? "http://localhost:4173";
const SHOTS = process.env.HZ_SHOTS ?? "e2e-shots";
(await import("node:fs")).mkdirSync(SHOTS, { recursive: true });
import fs from "node:fs";
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1360, height: 1000 }, timezoneId: "Asia/Dhaka", acceptDownloads: true });
await ctx.addInitScript(() => { window.__spoken = []; window.speechSynthesis.speak = (u) => window.__spoken.push(u.text); });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => m.type() === "error" && !/ERR_CONNECTION_REFUSED/.test(m.text()) && errors.push(m.text())); // Horizon Link probe on localhost is expected to fail here
const ok = (c, msg) => { console.log((c ? "PASS " : "FAIL ") + msg); if (!c) process.exitCode = 1; };
// Monday 21 Dec 2026, 09:00 Dhaka
await p.clock.install({ time: new Date("2026-12-21T03:00:00Z") });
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
await add("Lab report today 5pm !high");
await add("Read chapter 4");

// Briefing on Home
await p.waitForSelector(".briefing li >> text=Due today");
const brief = await p.textContent(".briefing");
ok(/Due today: Lab report at 5:00 PM/.test(brief), "briefing lists today's deadline: " + brief);
ok(/free time/.test(brief), "briefing mentions free time");
await p.click("text=Read it to me");
const spoken = await p.evaluate(() => window.__spoken);
ok(spoken.length === 1 && /^Good morning\. /.test(spoken[0]) && /Lab report/.test(spoken[0]), "briefing read aloud: " + spoken[0]);

// Habits
await p.goto(BASE + "/#habits");
await p.waitForSelector("text=No habits yet");
await p.click(".empty >> text=Read 20 minutes");
await p.waitForSelector(".hab");
await p.click("text=New habit");
await p.fill('.hab-form input[placeholder^="e.g."]', "Gym");
await p.click('.hab-form [role="radio"]:has-text("Times a week")');
await p.fill('input[aria-label="Times per week"]', "3");
await p.click('.hab-form button[type="submit"]');
await p.waitForSelector(".hab >> text=Gym");
ok((await p.$$(".hab")).length === 2, "two habits listed");
await p.click('button[aria-label="Tick Read 20 minutes for today"]');
await p.waitForSelector('button[aria-label="Untick Read 20 minutes for today"]');
// fix yesterday and the day before
const days = p.locator('.hab:has-text("Read 20 minutes") .hab__day');
await days.nth(5).click();
await p.waitForTimeout(150);
await days.nth(4).click();
await p.waitForTimeout(250);
const readRow = await p.textContent('.hab:has-text("Read 20 minutes")');
ok(/3 in a row/.test(readRow) && /Streak3/.test(readRow.replace(/\s/g, "")), "streak counts back-filled days: " + readRow);
const gymRow = await p.textContent('.hab:has-text("Gym")');
ok(/3× a week/.test(gymRow) && /0 of 3 this week/.test(gymRow), "weekly habit described: " + gymRow);
// edit + delete with undo
await p.click('.hab__name:has-text("Gym")');
await p.click("text=Delete…");
await p.click('.hab-form .confirm button.btn--danger');
await p.waitForTimeout(200);
ok((await p.$$(".hab")).length === 1, "habit deleted after confirm");
await p.click('.toast button:has-text("Undo")');
await p.waitForTimeout(200);
ok((await p.$$(".hab")).length === 2, "undo restores the habit");

// Goals
await p.fill('input[aria-label="New goal"]', "Pass the EEE final");
await p.click("text=Add goal");
await p.waitForSelector(".goal");
await p.fill('input[aria-label="New milestone for Pass the EEE final"]', "Finish notes");
await p.click('.ms-add button[type="submit"]');
await p.waitForSelector(".ms li");
await p.selectOption('select[aria-label="Link to a task (optional)"]', { label: "Lab report" });
await p.click('.ms-add button[type="submit"]');
await p.waitForFunction(() => document.querySelectorAll(".ms li").length === 2);
ok(/0 of 2 milestones/.test(await p.textContent(".goal")), "goal shows 0 of 2");
await p.click('.ms li:has-text("Finish notes") input');
await p.waitForTimeout(200);
ok(/1 of 2 milestones/.test(await p.textContent(".goal")), "ticking a milestone updates progress");
ok(await p.isDisabled('.ms li:has-text("Lab report") input'), "task-linked milestone follows the task (checkbox disabled)");
await p.fill('input[aria-label="Target date"]', "2027-01-20");
await p.waitForTimeout(200);
ok(/30 days left/.test(await p.textContent(".goal")), "target date countdown: " + (await p.textContent(".goal__meta")));

// Complete the lab report via the task list, then the milestone ticks itself
await p.goto(BASE + "/#tasks");
await p.waitForSelector('.tlist li:has-text("Lab report")');
await p.click('.tlist li:has-text("Lab report") button[aria-label^="Mark"], .tlist li:has-text("Lab report") .check');
await p.waitForTimeout(300);
await p.goto(BASE + "/#habits");
await p.waitForSelector(".goal");
ok(/2 of 2 milestones/.test(await p.textContent(".goal")), "completing the linked task completes the milestone");

// Analytics
await p.goto(BASE + "/#analytics");
await p.waitForSelector(".chart");
await p.waitForFunction(() => /Tasks done\s*1/.test(document.querySelector(".stats--wide")?.textContent ?? ""), null, { timeout: 5000 }).catch(() => {});
const stats = await p.textContent(".stats--wide");
ok(/Tasksdone1/.test(stats.replace(/\s/g, "")), "analytics counts 1 completed: " + stats);
ok(/Ontime100%/.test(stats.replace(/\s/g, "")), "on-time rate 100%");
ok((await p.$$(".chart__bars li")).length === 14 * 2, "14-day charts have 14 bars each");
await p.click('[role="radio"]:has-text("Last 7 days")');
await p.waitForTimeout(150);
ok((await p.$$(".chart__bars li")).length === 7 * 2, "range filter switches both charts to 7 bars");
await p.hover(".chart__bars li:last-child .chart__hit >> nth=0");
ok(/1\s*tasks/.test(await p.textContent(".chart__tip")), "hover tooltip shows today's value");
await p.click(".chart__toggle >> nth=0");
ok((await p.$$("table.chart__table tbody tr")).length >= 7, "table view available");
ok(/Read 20 minutes/.test(await p.textContent(".analytics")), "habit table on analytics");

// Settings: CSV + backup + restore preview
await p.goto(BASE + "/#settings");
const [dl] = await Promise.all([p.waitForEvent("download"), p.click("text=Export tasks (CSV, for Excel)")]);
const csv = fs.readFileSync(await dl.path(), "utf8");
ok(/^Title,Status/.test(csv) && /Lab report,done/.test(csv), "CSV export downloaded");
const [dl2] = await Promise.all([p.waitForEvent("download"), p.click("text=Export all data (JSON)")]);
const backupPath = await dl2.path();
const backup = JSON.parse(fs.readFileSync(backupPath, "utf8"));
ok(backup.habits.length === 2 && backup.goals.length === 1 && backup.habitLogs.length === 3, "JSON backup includes habits, logs and goals");

// Restore into a fresh browser profile
const ctx2 = await b.newContext({ viewport: { width: 1360, height: 1000 }, timezoneId: "Asia/Dhaka" });
const q = await ctx2.newPage();
q.on("pageerror", (e) => errors.push(e.message));
await q.goto(BASE + "/#settings");
await q.waitForSelector("text=Restore from a backup");
fs.writeFileSync(`${SHOTS}/not-backup.json`, '{"hello":1}');
await q.setInputFiles('.file-btn input', `${SHOTS}/not-backup.json`);
await q.waitForSelector(".restore .err");
ok(/isn't a Horizon backup/.test(await q.textContent(".restore .err")), "rejects a non-backup file");
await q.setInputFiles('.file-btn input', backupPath);
await q.waitForSelector(".restore__plan");
const plan = await q.textContent(".restore__plan");
ok(/Habits2/.test(plan.replace(/\s/g, "")) && /Goals1/.test(plan.replace(/\s/g, "")), "preview lists contents: " + plan);
await q.click('.restore__plan >> text=Restore');
await q.waitForTimeout(400);
await q.goto(BASE + "/#habits");
await q.waitForSelector(".hab");
ok((await q.$$(".hab")).length === 2 && (await q.$$(".goal")).length === 1, "restored habits and goals on the new device");
await q.goto(BASE + "/#settings");
await q.setInputFiles('.file-btn input', backupPath);
await q.waitForSelector(".restore__plan");
ok(/nothing to restore/.test(await q.textContent(".restore__plan")), "second restore is a no-op");

// Mobile layout screenshot for a visual check
await p.setViewportSize({ width: 390, height: 844 });
await p.goto(BASE + "/#habits");
await p.waitForSelector(".hab");
await p.screenshot({ path: `${SHOTS}/p9-habits-mobile.png`, fullPage: true });
await p.setViewportSize({ width: 1360, height: 1000 });
await p.goto(BASE + "/#analytics");
await p.waitForSelector(".chart");
await p.screenshot({ path: `${SHOTS}/p9-analytics.png`, fullPage: true });
await p.goto(BASE + "/");
await p.waitForSelector(".briefing li");
await p.screenshot({ path: `${SHOTS}/p9-home.png`, fullPage: true });
ok(errors.length === 0, "no page errors: " + errors.join(" | "));
await b.close();
