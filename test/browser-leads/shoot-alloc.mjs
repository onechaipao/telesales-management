import puppeteer from "puppeteer-core";
import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5590);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 900 });
const logs = []; p.on("console", (c) => { if (c.type() === "error") logs.push(c.text()); }); p.on("pageerror", (e) => logs.push("pageerror " + e.message));
await p.goto("http://localhost:5590/index.html?m=alloc"); await sleep(1200);
const txt = () => p.evaluate(() => document.body.innerText);
const sumLine = async () => ((await txt()).match(/รวม [\d,]+ \/ [\d,]+ ลีด\s*\n?\s*[^\n]*/) || [])[0]?.replace(/\s+/g, " ");
console.log("START", await sumLine());
await p.screenshot({ path: "/tmp/la-1.png", fullPage: true });
// โหมดเท่ากัน · ล็อกคนแรก 500
await p.evaluate(() => [...document.querySelectorAll(".seg-btn")].find((x) => x.textContent === "เท่ากัน").click()); await sleep(300);
console.log("EQUAL", await sumLine());
await p.evaluate(() => { const el = document.querySelector('input[aria-label="จำนวนลีดของ เชน"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "500"); el.dispatchEvent(new Event("input", { bubbles: true })); }); await sleep(300);
console.log("LOCK", await sumLine(), await p.evaluate(() => document.querySelector('input[aria-label="จำนวนลีดของ เชน"]').value));
// เอาฝ้ายออก · กรองประวัติ AB ขายได้อย่างเดียว
await p.evaluate(() => document.querySelector('input[aria-label="ฝ้าย ได้รับลีด"]').click()); await sleep(300);
await p.evaluate(() => [...document.querySelectorAll("label")].find((l) => l.textContent.startsWith(" ไม่มีประวัติ") || l.textContent.includes("ไม่มีประวัติ")).querySelector("input").click()); await sleep(800);
console.log("FILTER", await sumLine());
await p.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent.includes("ยืนยันการแบ่ง")).click()); await sleep(800);
const t = await txt(); console.log("RESULT", (t.match(/แบ่งแล้ว [\d,]+ ลีด[^\n]*\n[^\n]*/) || [])[0]);
await p.screenshot({ path: "/tmp/la-2.png", fullPage: true });
console.log("ERR", JSON.stringify(logs.filter((l) => !l.includes("404")).slice(0, 5)));
await b.close(); srv.close(); process.exit(0);
