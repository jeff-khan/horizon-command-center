const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");
const BASE = process.env.HZ_URL ?? "http://localhost:4173";
const SHOTS = process.env.HZ_SHOTS ?? "e2e-shots";
(await import("node:fs")).mkdirSync(SHOTS, { recursive: true });
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1360, height: 1000 }, timezoneId: "Asia/Dhaka" });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => m.type() === "error" && !/ERR_CONNECTION_REFUSED/.test(m.text()) && errors.push(m.text()));
const ok = (c, msg) => { console.log((c ? "PASS " : "FAIL ") + msg); if (!c) process.exitCode = 1; };
await p.goto(BASE + "/");
await p.waitForSelector("text=Nothing planned yet.");
ok(true, "empty state shown");
await p.screenshot({ path: `${SHOTS}/e-empty.png` });

const add = async (text) => {
  await p.keyboard.press("Control+k");
  await p.fill('input[aria-label="Command or new task"]', text);
  await p.waitForTimeout(100);
  await p.keyboard.press("Enter");
  await p.waitForSelector(".palette__status");
  await p.keyboard.press("Escape");
};
await add("EEE assignment tomorrow 5pm !high #university ~2h");
await add("Lab report in 3 hours !critical #university ~90m");
await add("Read chapter 4 fri #learning ~30m");
await add("Old quiz prep in 1 min");
await add("Gym every mon wed fri at 7am #health ~1h");
// ambiguous time requires confirmation
await p.keyboard.press("Control+k");
await p.fill('input[aria-label="Command or new task"]', "Call Rafi at 5");
await p.waitForTimeout(100);
const warn = await p.textContent(".palette__warn");
await p.keyboard.press("Enter");
ok((await p.textContent(".palette__warn")) === "Press Enter to confirm.", "asks to confirm");
ok(/could be/.test(warn ?? ""), "ambiguous time warns: " + warn);
await p.keyboard.press("Enter");
await p.waitForSelector(".palette__status");
await p.keyboard.press("Escape");

await p.waitForTimeout(400);
const heroTitle = await p.textContent(".display--task");
ok(heroTitle?.includes("Old quiz prep"), "hero shows nearest deadline: " + heroTitle);
const s1 = await p.textContent(".hero .hz-cd__digits"); await p.waitForTimeout(2000); const s2 = await p.textContent(".hero .hz-cd__digits");
ok(s1 !== s2, `hero countdown ticks (${s1} -> ${s2})`);
const pending = await p.textContent(".stats div:first-child dd");
ok(pending === "6", "pending count = " + pending);
await p.screenshot({ path: `${SHOTS}/e-home.png`, fullPage: true });

// wait for the 1-minute task to become overdue
await p.waitForTimeout(62000);
const overdue = await p.textContent(".stats div:nth-child(2) dd");
ok(overdue === "1", "task became overdue live: " + overdue);

// edit a task: open editor, add subtask, set estimate, save
await p.click("text=Read chapter 4");
await p.waitForSelector(".editor");
await p.fill('input[aria-label="New subtask"]', "Skim headings");
await p.keyboard.press("Enter");
await p.fill('input[aria-label="New subtask"]', "Take notes");
await p.keyboard.press("Enter");
await p.click(".editor__foot .btn--primary");
await p.waitForSelector(".editor", { state: "detached" });
ok(true, "editor saved");

// tasks page: search
await p.goto(BASE + "/#tasks");
await p.fill('input[aria-label="Search tasks"]', "skim");
await p.waitForTimeout(200);
const found = await p.$$eval(".tlist .trow__title", (els) => els.map((e) => e.textContent));
ok(found.length === 1 && found[0].includes("Read chapter 4"), "search finds by subtask text: " + found);
await p.fill('input[aria-label="Search tasks"]', "");
await p.screenshot({ path: `${SHOTS}/e-tasks.png`, fullPage: true });

// complete recurring Gym -> next instance created
const before = (await p.$$(".tlist .trow")).length;
await p.click('button[aria-label="Complete “Gym”"]');
await p.waitForSelector(".toast");
await p.waitForTimeout(300);
const after = (await p.$$(".tlist .trow")).length;
ok(before === after, `recurring completion keeps a pending Gym (${before} -> ${after})`);

// complete + undo
await p.click('button[aria-label="Complete “EEE assignment”"]');
await p.waitForSelector(".toast >> text=EEE assignment");
await p.click(".toast:has-text('EEE assignment') >> text=Undo");
await p.waitForTimeout(300);

await p.waitForTimeout(300);
ok(!!(await p.$('button[aria-label="Complete “EEE assignment”"]')), "undo reopened the task");

// brain dump
await p.goto(BASE + "/#brain-dump");
await p.fill('textarea[aria-label="Capture ideas"]', "buy resistors tomorrow\nidea: portfolio site");
await p.click("text=Capture");
await p.waitForTimeout(300);
ok((await p.$$(".dump-list li")).length === 2, "brain dump captured 2");
await p.click(".dump-list li:first-child >> text=Make task");
await p.waitForSelector(".editor");
await p.keyboard.press("Escape");

// persistence after reload
await p.reload();
await p.goto(BASE + "/#tasks");
await p.waitForTimeout(500);
const n = (await p.$$(".tlist .trow")).length;
ok(n >= 6, "tasks persist after reload: " + n);

// deadlines
await p.goto(BASE + "/#deadlines");
await p.waitForTimeout(300);
await p.screenshot({ path: `${SHOTS}/e-deadlines.png`, fullPage: true });

// mobile
await p.setViewportSize({ width: 390, height: 844 });
await p.goto(BASE + "/");
await p.waitForTimeout(400);
await p.screenshot({ path: `${SHOTS}/e-mobile.png` });
await p.click(".trow__main >> nth=0");
await p.waitForTimeout(300);
await p.screenshot({ path: `${SHOTS}/e-mobile-editor.png` });

ok(errors.length === 0, "no console errors " + JSON.stringify(errors.slice(0, 3)));
await b.close();
