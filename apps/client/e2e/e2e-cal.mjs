const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");
const BASE = process.env.HZ_URL ?? "http://localhost:4173";
const SHOTS = process.env.HZ_SHOTS ?? "e2e-shots";
(await import("node:fs")).mkdirSync(SHOTS, { recursive: true });
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1360, height: 1000 }, timezoneId: "Asia/Dhaka" });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => m.type() === "error" && !/ERR_CONNECTION_REFUSED/.test(m.text()) && errors.push("console: " + m.text()));
const ok = (c, msg) => { console.log((c ? "PASS " : "FAIL ") + msg); if (!c) process.exitCode = 1; };
const lastToast = async () => (await p.$$eval(".toast span", (els) => els.map((e) => e.textContent))).pop() ?? "";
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

// ---- Weekly routine
await p.goto(BASE + "/#routine");
await p.click(".chip >> text=University day");
await p.waitForFunction(() => document.querySelectorAll(".act").length >= 8);
ok((await p.$$(".act")).length === 8, "library template adds 8 activities");
ok((await p.$$(".act.has-problem")).length === 0, "library template has no overlap problems");
for (const wd of [1, 2, 3, 4]) await p.selectOption(`#wk-${wd}`, { label: "University day" });
await p.waitForTimeout(200);
ok((await p.$$eval("#wk-1 + .wk__bar span", (s) => s.length)) === 8, "Monday shows the template's activities");
ok(/Ends the next day/.test(await p.textContent(".acts")), "overnight sleep is explained");
// one-day override: Thursday 24th no routine
await p.fill('.ovr-form input[type="date"]', "2026-12-24");
await p.click(".ovr-form button[type=submit]");
await p.waitForSelector(".ovr li");
ok(/No routine/.test(await p.textContent(".ovr li")), "one-day override listed");
await p.screenshot({ path: `${SHOTS}/p5-routine.png`, fullPage: true });

// ---- Calendar week view
await p.goto(BASE + "/#calendar");
await p.waitForSelector(".tg");
await p.waitForSelector(".ev--routine");
const routineEvs = await p.$$eval(".ev--routine .ev__title", (e) => e.map((x) => x.textContent.trim()));
ok(routineEvs.filter((t) => t === "Classes").length === 3, "Classes appear Mon–Wed but not on the Thursday override: " + routineEvs.filter((t) => t === "Classes").length);

// drag-create a block on Tuesday 17:00-18:00
await p.$eval(".tg__scroll", (s) => (s.scrollTop = 16 * 52));
const col = await (await p.$('[data-testid="col-2026-12-22"]')).boundingBox();
const y0 = col.y + 17 * 52 + 2;
await p.mouse.move(col.x + col.width / 2, y0);
await p.mouse.down();
await p.mouse.move(col.x + col.width / 2, y0 + 30, { steps: 4 });
await p.mouse.move(col.x + col.width / 2, y0 + 52, { steps: 4 });
await p.mouse.up();
await p.waitForSelector(".block-ed");
console.log("  times:", await p.inputValue('.block-ed input[type="time"] >> nth=0'), await p.inputValue('.block-ed input[type="time"] >> nth=1'), "col", JSON.stringify(col), "scroll", await p.$eval(".tg__scroll", (s) => s.scrollTop));
ok((await p.inputValue('.block-ed input[type="time"] >> nth=0')) === "17:00" && (await p.inputValue('.block-ed input[type="time"] >> nth=1')) === "18:00", "drag on empty space pre-fills 5:00–6:00 PM");
await p.fill(".block-ed input >> nth=0", "Dentist");
await p.click("text=Add block");
await p.waitForSelector('.ev[aria-label^="Dentist"]');
ok(/5:00\s?PM to 6:00\s?PM/.test(await p.getAttribute('.ev[aria-label^="Dentist"]', "aria-label")), "block created on Tuesday 5–6 PM");

// move it down an hour by dragging
const ev = await (await p.$('.ev[aria-label^="Dentist"]')).boundingBox();
await p.mouse.move(ev.x + 20, ev.y + 10);
await p.mouse.down();
await p.mouse.move(ev.x + 20, ev.y + 40, { steps: 5 });
await p.mouse.move(ev.x + 20, ev.y + 62, { steps: 5 });
await p.mouse.up();
await p.waitForTimeout(300);
ok(/6:00\s?PM to 7:00\s?PM/.test(await p.getAttribute('.ev[aria-label^="Dentist"]', "aria-label")), "dragging moves the block to 6–7 PM");
ok(/Moved “Dentist”/.test(await lastToast()), "move toast with undo");

// resize: drag bottom edge +30 min
const ev2 = await (await p.$('.ev[aria-label^="Dentist"]')).boundingBox();
await p.mouse.move(ev2.x + 20, ev2.y + ev2.height - 3);
await p.mouse.down();
await p.mouse.move(ev2.x + 20, ev2.y + ev2.height + 26, { steps: 6 });
await p.mouse.up();
await p.waitForTimeout(300);
ok(/6:00\s?PM to 7:30\s?PM/.test(await p.getAttribute('.ev[aria-label^="Dentist"]', "aria-label")), "resizing the bottom edge makes it 6–7:30 PM");

// repeating block that clashes with fixed Classes
await p.click("text=New block");
await p.fill(".block-ed input >> nth=0", "Club meeting");
await p.fill('.block-ed input[type="date"]', "2026-12-21");
await p.fill('.block-ed input[type="time"] >> nth=0', "12:00");
await p.fill('.block-ed input[type="time"] >> nth=1', "13:30");
await p.selectOption(".block-ed select >> nth=0", "weekly");
ok(/Every week on Mon/.test(await p.textContent(".block-ed")), "repeat rule described in words");
await p.click("text=Add block");
await p.waitForSelector(".conflicts");
const cf = await p.textContent(".conflicts");
ok(/clash/.test(cf) && /fixed commitments/.test(cf), "conflict banner warns about overlapping fixed items: " + cf.slice(0, 90));
await p.click(".conflicts__toggle");
ok(/Classes/.test(await p.textContent(".conflicts__list")) && /Club meeting/.test(await p.textContent(".conflicts__list")), "conflict list names both items");
await p.screenshot({ path: `${SHOTS}/p5-week.png` });

// edit only this occurrence: open Monday's Club meeting and move it to 14:00 "this one"
await p.click('.ev[aria-label^="Club meeting"]');
await p.waitForSelector(".block-ed");
await p.fill('.block-ed input[type="time"] >> nth=0', "17:00");
await p.fill('.block-ed input[type="time"] >> nth=1', "18:30");
await p.click("text=Save this one");
await p.waitForTimeout(300);
ok(/5:00\s?PM/.test(await p.getAttribute('.ev[aria-label^="Club meeting"]', "aria-label")), "this occurrence moved to 5 PM");
await p.click('[aria-label="Next"]');
await p.waitForTimeout(200);
ok(/12:00\s?PM to 1:30\s?PM/.test(await p.getAttribute('.ev[aria-label^="Club meeting"]', "aria-label")), "next week's occurrence unchanged at noon");
await p.click("text=Today");

// ---- Tasks and Today page
await add("Essay ~60m fri 5pm !high");
await add("Call bank today at 9am ~20m");
await p.goto(BASE + "/#today");
await p.waitForSelector(".today__card");
const nowCard = await p.textContent('[aria-label="Now"]');
ok(/Classes/.test(nowCard) && /Ends in/i.test(nowCard), "Now card shows the current routine activity with an ends-in countdown: " + nowCard.slice(0, 60));
const c1 = await p.textContent('[aria-label="Now"] .hz-cd');
await p.clock.runFor(2000);
const c2 = await p.textContent('[aria-label="Now"] .hz-cd');
ok(c1 !== c2, "Now countdown ticks");
console.log("  tasks:", await p.evaluate(async () => { const r = indexedDB.open("horizon"); const db = await new Promise((res) => (r.onsuccess = () => res(r.result))); const tx = db.transaction("tasks"); const all = await new Promise((res) => { const q = tx.objectStore("tasks").getAll(); q.onsuccess = () => res(q.result); }); return all.map((t) => [t.title, new Date(t.startAt).toISOString(), t.deadlineAt && new Date(t.deadlineAt).toISOString()]); }));
ok(/missed/.test(await p.textContent(".today")), "missed 9 AM task is flagged");
await p.click("text=Carry forward");
await p.waitForSelector(".proposal");
const prop = await p.textContent(".proposal");
ok(/Call bank/.test(prop) && /Missed earlier/.test(prop), "carry-forward proposes a new time for the missed task");
await p.click(".proposal >> text=Apply 1 change");
await p.waitForTimeout(300);
ok(/Planned 1 task. Deadlines unchanged/.test(await lastToast()), "carry-forward applied with undo");
await p.click("text=Plan my day");
await p.waitForSelector(".proposal");
const plan = await p.textContent(".proposal");
ok(/Essay/.test(plan), "plan my day proposes the unscheduled Essay");
ok(!/Mon 10:/.test(plan) && !/Mon 11:/.test(plan) && !/Mon 12:/.test(plan), "plan avoids the fixed class time: " + plan.replace(/\s+/g, " ").slice(0, 200));
await p.click(".proposal .btn--primary");
await p.waitForTimeout(300);
const sched = await p.textContent(".sched");
ok(/Essay/.test(sched), "Essay now appears in today's schedule");
ok((await p.$$(".sched .hz-cd")).length >= 3, "schedule rows have live countdowns");
await p.screenshot({ path: `${SHOTS}/p5-today.png`, fullPage: true });

// Free time respects routine
await p.goto(BASE + "/#free-time");
await p.waitForSelector(".slots li");
await p.waitForTimeout(400);
const first = await p.textContent(".slots li");
ok(!/^Now/.test(first.trim()), "free time does not offer the class time as free: " + first);

// month / year / agenda / day
await p.goto(BASE + "/#calendar");
await p.click('[role="tab"] >> text=Month');
await p.waitForSelector(".month__cell");
ok((await p.$$(".month__cell")).length === 42, "month grid has 42 cells");
ok(/Due: Essay/.test(await p.textContent(".month")), "month shows the Essay deadline");
await p.screenshot({ path: `${SHOTS}/p5-month.png` });
await p.click('[role="tab"] >> text=Year');
ok((await p.$$(".year__m")).length === 12, "year view has 12 months");
await p.click('[role="tab"] >> text=Agenda');
await p.waitForSelector(".agenda__item");
ok((await p.$$(".agenda__item .hz-cd")).length > 0, "agenda items have countdowns");
await p.click('[role="tab"] >> text=Day');
await p.waitForSelector(".tg");
ok((await p.$$(".tg__day")).length === 1, "day view shows one day");
ok(!!(await p.$(".tg__now")), "day view shows the now line");

// Week plan
await p.goto(BASE + "/#week");
await p.waitForSelector(".wp__day");
ok((await p.$$(".wp__day")).length === 7, "week plan has 7 days");
ok(/Essay/.test(await p.textContent(".due-list")), "due this week lists the Essay");
await p.screenshot({ path: `${SHOTS}/p5-weekplan.png`, fullPage: true });

// mobile
await p.setViewportSize({ width: 390, height: 844 });
await p.goto(BASE + "/#today");
await p.waitForSelector(".today__card");
await p.screenshot({ path: `${SHOTS}/p5-today-mobile.png`, fullPage: false });
const overflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
ok(!overflow, "today page has no horizontal overflow on mobile");
await p.goto(BASE + "/#calendar");
await p.waitForSelector(".tg");
await p.screenshot({ path: `${SHOTS}/p5-cal-mobile.png` });
ok(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), "calendar has no page-level horizontal overflow on mobile");

ok(errors.length === 0, "no page errors " + errors.join(" | "));
await b.close();
