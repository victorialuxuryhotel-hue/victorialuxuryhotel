// The hotel's stations are all-in-one desktops (Windows, 1920×1080, keyboard and mouse, sometimes touch): see
// docs/station-setup.md. The till and station screens at 1920×1080, 1366×768 and 1280×720; the keyboard wherever a
// touch pad was assumed; Ctrl L on every station type; the mouse keeping the idle lock away.
import { as, check, clickText, finish, go, one, pinStaff, settle, tapName, text, until, val, waitForText } from "./lib.mjs";

const SIZES = [[1920, 1080], [1366, 768], [1280, 720]];
const addItem = (p) =>
  until(async () => {
    if (/Total · 1 item/.test(await text(p))) return true;
    await p.click("section[aria-label=Menu] li button:not([disabled])").catch(() => {});
    return false;
  }, "an item added", 15000);
const scrolls = (p) => p.evaluate(() => ({ down: document.documentElement.scrollHeight - innerHeight, across: document.documentElement.scrollWidth - innerWidth }));
const focused = (p) => p.evaluate(() => document.activeElement?.getAttribute("name") ?? document.activeElement?.tagName ?? "none");

// 1. Layout at each size: more items per row on a big screen, nothing stretched, nothing scrolling.
for (const [width, height] of SIZES) {
  const size = `${width}×${height}`;
  const { ctx, p } = await as("restaurant_bar", { viewport: { width, height } });
  await p.setViewport({ width, height });
  await p.evaluate(() => localStorage.setItem("victoria-station", JSON.stringify({ counter: "bar", printLayout: "none", autoPrint: false })));
  await go(p, "/app/sales");
  await p.waitForSelector("[data-pay]");
  await addItem(p);
  const grid = await p.$$eval("section[aria-label=Menu] ul.grid > li", (lis) => {
    const top = lis[0]?.getBoundingClientRect().top;
    const r = lis[0]?.getBoundingClientRect();
    return { perRow: lis.filter((l) => l.getBoundingClientRect().top === top).length, w: Math.round(r?.width ?? 0), h: Math.round(r?.height ?? 0) };
  });
  const want = width >= 1800 ? 6 : 4;
  check(`${size}: ${want} menu items per row`, grid.perRow === want || grid.perRow === (await p.$$eval("section[aria-label=Menu] ul.grid > li", (l) => l.length)), JSON.stringify(grid));
  check(`${size}: menu tiles neither stretched nor tiny`, grid.w >= 170 && grid.w <= 280 && grid.h >= 90, JSON.stringify(grid));
  const s1 = await scrolls(p);
  check(`${size}: the till fits without scrolling`, s1.down <= 0 && s1.across <= 0, JSON.stringify(s1));

  await p.click("[data-pay]");
  await until(async () => (await focused(p)) === "cashReceived", "focus in Customer gave", 5000).catch(() => {});
  check(`${size}: Take payment opens with the cash field ready to type into`, (await focused(p)) === "cashReceived", await focused(p));
  const s2 = await scrolls(p);
  check(`${size}: the payment step fits without scrolling`, s2.down <= 0 && s2.across <= 0, JSON.stringify(s2));
  const confirm = await p.$$eval("button[type=submit]", (bs) => {
    const b = bs.find((x) => /^Confirm /.test(x.innerText.trim()));
    const r = b?.getBoundingClientRect();
    return r ? { w: Math.round(r.width), inView: r.bottom <= innerHeight } : null;
  });
  check(`${size}: Confirm is on screen and not stretched`, Boolean(confirm?.inView) && confirm.w <= 480, JSON.stringify(confirm));

  await go(p, "/app/sales/closing");
  await settle(p);
  const pad = await p.$eval('[role=group][aria-label="Number pad for the cash you counted"]', (g) => Math.round(g.getBoundingClientRect().width)).catch(() => null);
  check(`${size}: the closing number pad isn't stretched`, pad == null || pad <= 420, String(pad));
  const s3 = await scrolls(p);
  check(`${size}: Daily closing fits across`, s3.across <= 0, JSON.stringify(s3));
  await ctx.close();
}

// 2. Keyboard at the till (1920×1080): payment fields, POS slip, the calculator.
{
  const { ctx, p } = await as("restaurant_bar", { viewport: { width: 1920, height: 1080 } });
  await p.setViewport({ width: 1920, height: 1080 });
  await p.evaluate(() => localStorage.setItem("victoria-station", JSON.stringify({ counter: "bar", printLayout: "none", autoPrint: false })));
  await go(p, "/app/sales");
  await p.waitForSelector("[data-pay]");
  await addItem(p);
  await p.click("[data-pay]");
  await until(async () => (await focused(p)) === "cashReceived", "focus in Customer gave", 5000);
  await p.keyboard.type("5000");
  check("typing on the keyboard fills Customer gave", (await p.$eval("input[name=cashReceived]", (i) => i.value)) === "5000");
  await p.keyboard.press("Backspace");
  check("Backspace deletes a digit", (await p.$eval("input[name=cashReceived]", (i) => i.value)) === "500");
  check("Customer gave doesn't open the Windows touch keyboard", (await p.$eval("input[name=cashReceived]", (i) => i.inputMode)) === "none");
  await clickText(p, "[role=radiogroup] label", "POS / card");
  await until(async () => (await focused(p)) === "slipLast4", "focus in the slip field", 5000);
  await p.keyboard.type("98765");
  check("POS: the slip takes typed digits, 4 at most", (await p.$eval("input[name=slipLast4]", (i) => i.value)) === "9876");
  await clickText(p, "button", "Back to order");

  // The calculator is always on the till; once tapped, it takes the keyboard.
  const calcBox = "[role=group][aria-label=Calculator]";
  await p.keyboard.type("5");
  check("the calculator ignores keys until it is tapped", /^\s*Calculator\s+0\b/.test(await p.$eval(calcBox, (d) => d.innerText)), await p.$eval(calcBox, (d) => d.innerText.replace(/\s+/g, " ")));
  await p.click(`${calcBox} button`);
  await p.click(`${calcBox} button:nth-of-type(13)`);
  await p.keyboard.type("12*3");
  await p.keyboard.press("Enter");
  const calc = await p.$eval(calcBox, (d) => d.innerText);
  check("the calculator takes the keyboard: 12*3 Enter = 36", /\b36\b/.test(calc), calc.replace(/\s+/g, " "));

  // 3. Ctrl L locks the bar station; the name grid takes a typed PIN and Enter.
  await p.keyboard.down("Control");
  await p.keyboard.press("KeyL");
  await p.keyboard.up("Control");
  await p.waitForSelector("[role=dialog][aria-label=Locked]", { visible: true });
  check("Ctrl L locks a bar station", true);
  await tapName(p, "E2E Bar Staff");
  await p.keyboard.type("2580");
  await p.keyboard.press("Enter");
  await p.waitForSelector("[role=dialog][aria-label=Locked]", { hidden: true, timeout: 30000 });
  check("a typed PIN and Enter sign back in, with the order still there", /Total · 1 item/.test(await text(p)));
  await ctx.close();
}

// 4. Void with the manager's PIN typed on the keyboard; Escape keeps the sale.
{
  const manager = await pinStaff("restaurant_bar_manager");
  const { ctx, p, acc } = await as("restaurant_bar", { viewport: { width: 1920, height: 1080 } });
  await p.setViewport({ width: 1920, height: 1080 });
  await p.evaluate(() => localStorage.setItem("victoria-station", JSON.stringify({ counter: "bar", printLayout: "none", autoPrint: false })));
  await go(p, "/app/sales");
  await p.waitForSelector("[data-pay]");
  await addItem(p);
  await p.click("[data-pay]");
  await clickText(p, "button", "Exact");
  await clickText(p, "button[type=submit]", "Confirm");
  await waitForText(p, /Give change/);
  const orderId = await val("SELECT id FROM pos_orders WHERE paid_by = ? AND status = 'paid' AND method = 'cash' ORDER BY paid_at DESC LIMIT 1", acc.id);
  await go(p, `/app/sales/orders/${orderId}`);
  await clickText(p, "button", "Void sale");
  await p.waitForSelector("button[aria-pressed]");
  check("the void opens with the first manager focused", await p.evaluate(() => document.activeElement?.getAttribute("aria-pressed") !== null));
  await p.keyboard.press("Escape");
  await until(async () => /Void sale/.test(await text(p)) && !(await p.$("button[aria-pressed]")), "void closed", 5000);
  check("Escape keeps the sale", (await val("SELECT status FROM pos_orders WHERE id = ?", orderId)) === "paid");
  await clickText(p, "button", "Void sale");
  await clickText(p, "label", "Cash returned to the customer");
  await clickText(p, "button[aria-pressed]", manager.fullName);
  await p.keyboard.type(manager.pin);
  const dots = await p.$$eval("span.size-4.rounded-full.bg-navy-900", (s) => s.length);
  check("the manager's PIN can be typed", dots === manager.pin.length, String(dots));
  await p.keyboard.press("Enter");
  await until(async () => (await val("SELECT status FROM pos_orders WHERE id = ?", orderId)) === "void", "the sale voided", 20000);
  const v = await one("SELECT status, void_approved_by FROM pos_orders WHERE id = ?", orderId);
  check("Enter voids it, approved by the manager", v?.status === "void" && v?.void_approved_by === manager.id, JSON.stringify(v));
  await ctx.close();
}

// 5. Ctrl L on a front desk station; moving the mouse keeps the idle lock away.
{
  const { ctx, p } = await as("front_desk", { viewport: { width: 1920, height: 1080 } });
  await p.setViewport({ width: 1920, height: 1080 });
  await go(p, "/app/today");
  await settle(p);
  await p.keyboard.down("Control");
  await p.keyboard.press("KeyL");
  await p.keyboard.up("Control");
  await p.waitForSelector("[role=dialog][aria-label=Locked]", { visible: true });
  check("Ctrl L locks a front desk station", true);
  await tapName(p, "E2E Desk Clerk");
  await p.keyboard.type("2580");
  await p.keyboard.press("Enter");
  await p.waitForSelector("[role=dialog][aria-label=Locked]", { hidden: true, timeout: 30000 });

  await p.evaluate(() => localStorage.setItem("victoria-idle-lock-ms", "6000"));
  await go(p, "/app/today");
  await settle(p);
  const started = Date.now();
  for (let i = 0; Date.now() - started < 9000; i++) {
    await p.mouse.move(200 + (i % 2) * 300, 300 + (i % 3) * 50);
    await new Promise((r) => setTimeout(r, 1500));
  }
  check("moving the mouse counts as activity (no lock after 9 s of movement with a 6 s idle time)", !(await p.$("[role=dialog][aria-label=Locked]")));
  await p.waitForSelector("[role=dialog][aria-label=Locked]", { visible: true, timeout: 20000 });
  check("and once the mouse stops, the screen locks", true);
  await p.evaluate(() => localStorage.removeItem("victoria-idle-lock-ms"));
  await ctx.close();
}

await finish();
