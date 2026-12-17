import puppeteer from "puppeteer-core";
import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5591);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 900 });
const logs = []; p.on("console", (c) => { if (c.type() === "error" || c.type() === "warning") logs.push(c.text().slice(0, 160)); }); p.on("pageerror", (e) => logs.push("pageerror " + e.message));
await p.goto("http://localhost:5591/index.html?m=staff"); await sleep(1200);
const txt = () => p.evaluate(() => document.body.innerText);
const chips = () => p.evaluate(() => [...document.querySelectorAll(".chip-row .chip")].map((c) => c.textContent).join(" | "));
console.log("CHIPS", await chips(), "BODY", (await txt()).slice(0, 200), JSON.stringify(logs));
console.log("ROWS", await p.evaluate(() => document.querySelectorAll("tbody tr").length), "first:", await p.evaluate(() => document.querySelector("tbody tr").innerText.replace(/\s+/g, " ").slice(0, 120)));
await p.screenshot({ path: "/tmp/sl-1.png" });
// ☆ ใส่แผน 2 ใบ แล้วกรอง
await p.evaluate(() => { const b = document.querySelectorAll('button[aria-label="ใส่ในแผนโทร"]'); b[2].click(); b[5].click(); }); await sleep(200);
await p.evaluate(() => [...document.querySelectorAll(".chip-row .chip")].find((c) => c.textContent.startsWith("☆")).click()); await sleep(200);
console.log("STAR rows", await p.evaluate(() => document.querySelectorAll("tbody tr").length));
await p.evaluate(() => [...document.querySelectorAll(".chip-row .chip")][0].click()); await sleep(200);
// เปิดป๊อปอัปแถวที่ยังไม่โทร · กด 1 = ขายได้-COD · บันทึกไม่ใส่เลข → ข้อความเตือน
await p.evaluate(() => [...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes("ยังไม่โทร")).click()); await sleep(600);
const title = async () => p.evaluate(() => document.querySelector(".modal-head h3")?.textContent);
const t0 = await title(); console.log("POPUP", t0);
await p.keyboard.press("1"); await sleep(200);
console.log("NEED", ((await txt()).match(/ผลนี้ต้องใส่[^\n]*/) || [])[0]);
await p.evaluate(() => [...document.querySelectorAll(".modal-panel button")].find((x) => x.textContent === " บันทึก" || x.textContent.trim() === "บันทึก").click()); await sleep(500);
console.log("ERRMSG", ((await txt()).match(/"ขายได้-COD" ต้องใส่[^\n]*/) || [])[0]);
const setv = (label, v) => p.evaluate((label, v) => { const l = [...document.querySelectorAll(".modal-panel label")].find((x) => x.textContent.startsWith(label)); const el = l.querySelector("input,textarea");
  Object.getOwnPropertyDescriptor(el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value").set.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); }, label, v);
await setv("New Order", "4584201"); await setv("ยอดขาย", "790"); await sleep(200);
await p.screenshot({ path: "/tmp/sl-2.png" });
await p.evaluate(() => [...document.querySelectorAll(".modal-panel button")].find((x) => x.textContent.includes("บันทึกแล้วไปลีดถัดไป")).click()); await sleep(900);
const t1 = await title(); console.log("NEXT", t0, "→", t1);
console.log("CHIPS2", await chips());
// คีย์ลูกศร ← และ Esc
await p.keyboard.press("ArrowLeft"); await sleep(300); console.log("LEFT", await title());
await p.keyboard.press("Escape"); await sleep(300); console.log("CLOSED", !(await title()));
console.log("LOGS", JSON.stringify(logs.filter((l) => !l.includes("404")).slice(0, 5)));
await b.close(); srv.close(); process.exit(0);
