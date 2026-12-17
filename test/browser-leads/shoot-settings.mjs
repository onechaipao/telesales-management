import puppeteer from "puppeteer-core";
import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5593);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p = await b.newPage(); await p.setViewport({ width: 1366, height: 900 });
const logs = []; p.on("console", (c) => { if (c.type() === "error") logs.push(c.text().slice(0, 160)); }); p.on("pageerror", (e) => logs.push("pageerror " + e.message));
const click = (sel, text) => p.evaluate((sel, text) => { const el = [...document.querySelectorAll(sel)].find((x) => x.textContent.trim().startsWith(text)); if (!el) throw new Error("no " + text); el.click(); }, sel, text);
// จัดการคอลัมน์
await p.goto("http://localhost:5593/index.html?m=fields"); await sleep(1000);
console.log("FIELDS rows", await p.evaluate(() => document.querySelectorAll("tbody tr").length), "heads", await p.evaluate(() => [...document.querySelectorAll("thead th")].slice(4).map((x) => x.textContent).join("|")));
await p.screenshot({ path: "/tmp/lf-1.png" });
await click("tbody tr", "Feedback"); await sleep(400);
await p.select('.modal-panel select', "list"); await sleep(600);
console.log("CONVERT", await p.evaluate(() => (document.querySelector(".modal-panel").innerText.match(/เปลี่ยนจากข้อความเป็นรายการ[^]*?ไม่พอใจขนส่งช้า \(1\)/) || [""])[0].replace(/\s+/g, " ").slice(0, 200)));
await p.evaluate(() => [...document.querySelectorAll(".modal-panel label")].find((l) => l.textContent.includes("ไม่พอใจขนส่งช้า")).querySelector("input").click());
console.log("ADMIN hide disabled", await p.evaluate(() => document.querySelector('[aria-label="สิทธิ์ของ ผู้ดูแลระบบ"] button').disabled));
await p.evaluate(() => [...document.querySelectorAll('[aria-label="สิทธิ์ของ พนักงานทีม C"] button')].find((x) => x.textContent === "ดูอย่างเดียว").click());
await p.screenshot({ path: "/tmp/lf-2.png", fullPage: true });
await click(".modal-panel button", "บันทึก"); await sleep(500);
const sv = await p.evaluate(() => window.__saved);
console.log("SAVE", JSON.stringify(sv.map(([f, a]) => [f, a.p_field.key, a.p_field.kind, a.p_field.options.map((o) => o.label), a.p_field.perms["team:C"]])));
// ตั้งค่าการแบ่ง
await p.goto("http://localhost:5593/index.html?m=rules"); await sleep(1000);
console.log("RULES C", await p.evaluate(() => [document.querySelector('[aria-label="วิธีแบ่ง ทีม C"]').value, document.querySelector('[aria-label="ขั้นต่ำ ทีม C"]').value, document.querySelector('[aria-label="คืนลีดอัตโนมัติ ทีม C"]').value].join(",")));
console.log("ROUTES", await p.evaluate(() => [...document.querySelectorAll("thead th")].map((x) => x.textContent).join("|")));
const setNum = (label, v) => p.evaluate((label, v) => { const el = document.querySelector(`[aria-label="${label}"]`); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); }, label, v);
await setNum("วันรอ ไม่รับสาย ทุกทีม ไป ทีม C", "5"); await setNum("วันรอ ขายได้-COD ทุกทีม ไป ทีม C", "");
await p.evaluate(() => [...document.querySelectorAll("tbody tr")].find((r) => r.textContent.startsWith("ขายได้-นัดจัดส่ง")).querySelector('input[type=checkbox]').click());
await setNum("ขั้นต่ำ ทีม C", "150"); await sleep(200);
await p.evaluate(() => { window.__saved = []; });
await click("button", "บันทึกวันรอ"); await sleep(500); await click("button", "บันทึกกติกาการแบ่ง"); await sleep(400);
console.log("SAVED", JSON.stringify(await p.evaluate(() => window.__saved.map(([f, a]) => f === "lead_set_alloc_rules" ? [f, a.p_rules.C] : [f, a.p_from, a.p_to, a.p_outcome, a.p_days]))));
await p.screenshot({ path: "/tmp/lr-1.png", fullPage: true });
console.log("ERR", JSON.stringify(logs.filter((l) => !l.includes("404"))));
await b.close(); srv.close(); process.exit(0);
