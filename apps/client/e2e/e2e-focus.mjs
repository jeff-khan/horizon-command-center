const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");
const BASE = process.env.HZ_URL ?? "http://localhost:4173";
const SHOTS = process.env.HZ_SHOTS ?? "e2e-shots";
(await import("node:fs")).mkdirSync(SHOTS, { recursive: true });
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1360, height: 1000 } });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
const secs = (t) => { const [h, m, s2] = t.split(":").map(Number); return h * 3600 + m * 60 + s2; };
const near = (t, exp) => Math.abs(secs(t) - secs(exp)) <= 1;
const ok = (c, msg) => { console.log((c ? "PASS " : "FAIL ") + msg); if (!c) process.exitCode = 1; };
await p.clock.install({ time: new Date("2026-12-19T09:00:00Z") });
await p.goto(BASE + "/");
await p.waitForSelector("text=Nothing planned yet.");
await p.keyboard.press("Control+k");
await p.fill('input[aria-label="Command or new task"]', "Write thesis chapter tomorrow 5pm ~3h");
await p.keyboard.press("Enter");
await p.waitForSelector(".palette__status");
await p.keyboard.press("Escape");

await p.goto(BASE + "/#focus");
await p.selectOption("select", { label: "Write thesis chapter" });
await p.click("text=Start pomodoro");
await p.waitForSelector(".focus__time");
const read = async () => (await p.textContent(".focus__time")).replace(/\s/g, "");
ok((await read()) === "00:25:00", "pomodoro starts at 25:00: " + (await read()));
await p.clock.runFor(3000);
ok(near(await read(), "00:24:57"), "ticks each second: " + (await read()));
{ const a = secs(await read()); await p.clock.runFor(1000); const c = secs(await read()); ok(a - c === 1, `one tick = exactly one second (${a} -> ${c})`); }
ok(!!(await p.$(".rail .timer-pill")), "timer pill visible app-wide");

// Simulate device sleep: jump the clock 10 minutes without running timers, then fire visibility resync
await p.clock.fastForward(10 * 60_000);
await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
await p.waitForTimeout(50);
ok(near(await read(), "00:14:57"), "after a 10-minute sleep, shows real remaining: " + (await read()));

// Reload (app restart): timer continues from timestamps
await p.reload();
await p.waitForSelector(".focus__time");
ok(near(await read(), "00:14:57"), "after reload, same time: " + (await read()));

// Phase change to break after remaining time
await p.clock.fastForward(15 * 60_000);
await p.clock.runFor(1100);
const label = await p.textContent(".focus__label");
ok(/Short break/.test(label), "moves to short break: " + label);

// Pause holds
await p.click("text=Pause");
await p.waitForSelector("text=Resume");
const paused = await read();
await p.clock.fastForward(5 * 60_000);
await p.clock.runFor(1100);
ok((await read()) === paused, "paused time does not move: " + paused);
await p.click("text=Resume");
await p.waitForSelector(".focus__controls >> text=Pause");

// Stop credits focus minutes
await p.click(".focus__controls >> text=Stop");
await p.waitForSelector("text=Session ended");
const msg = await p.textContent(".focus__done");
ok(/25 min added/.test(msg), "credits 25 focused minutes: " + msg);
ok((await p.$$(".hist li")).length === 1, "history has the session");
await p.click("text=Mark task complete");
await p.waitForTimeout(300);
await p.goto(BASE + "/#completed");
await p.waitForTimeout(300);
ok((await p.textContent(".tlist")).includes("Write thesis chapter"), "task completed");

// Countdown finish prompt
await p.goto(BASE + "/#focus");
await p.click("text=Countdown");
await p.click(".presets >> text=5 min");
await p.click("text=Start countdown");
await p.waitForSelector(".focus__time");
await p.clock.fastForward(5 * 60_000);
await p.clock.runFor(1100);
ok(!!(await p.$("text=Countdown finished.")), "countdown finished prompt");
ok((await read()) === "00:00:00", "countdown never goes negative: " + (await read()));
await p.click("text=Keep working (+10 min)");
await p.waitForSelector("text=Countdown finished.", { state: "detached" });
await p.clock.runFor(1000);
ok(near(await read(), "00:09:59"), "keep working adds 10 min: " + (await read()));
await p.click("text=Distraction-free");
ok(await p.evaluate(() => document.body.classList.contains("zen")), "distraction-free hides navigation");
await p.screenshot({ path: `${SHOTS}/f-zen.png` });
await p.click("text=Exit distraction-free");
await p.screenshot({ path: `${SHOTS}/f-active.png` });
await p.setViewportSize({ width: 390, height: 844 });
await p.screenshot({ path: `${SHOTS}/f-mobile.png` });
ok(errors.length === 0, "no page errors " + JSON.stringify(errors.slice(0, 3)));
await b.close();
