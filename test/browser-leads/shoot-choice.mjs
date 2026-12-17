// node test/browser-leads/shoot.mjs <ไฟล์ Sup Assign>
import puppeteer from "puppeteer-core";
import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl", file = process.argv[2], BTN = process.argv[3];
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5592);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 900 });
const logs = []; p.on("console", (c) => logs.push(c.type() + " " + c.text())); p.on("pageerror", (e) => logs.push("pageerror " + e.message));
const txt = async () => p.evaluate(() => document.body.innerText);
await p.goto("http://localhost:5592/index.html"); await sleep(800);
const inp = await p.$("input[type=file]"); if (!inp) { console.log("NOINPUT", JSON.stringify(logs), (await txt()).slice(0, 300)); process.exit(1); } await inp.uploadFile(file); await sleep(1500);

let t = await txt();
const map = await p.evaluate(() => [...document.querySelectorAll("tbody tr")].slice(0, 14).map((r) => r.cells[0]?.innerText + "=" + (r.querySelector("select")?.selectedOptions[0]?.text || "")).join(" | "));
console.log("KPI", (t.match(/แถวที่มีข้อมูล\s*([\d,]+)/) || [])[1], (t.match(/ลีดที่จะตรวจ\s*([\d,]+)/) || [])[1], "template:", await p.evaluate(() => document.querySelectorAll("select")[2].selectedOptions[0].text));
console.log("MAP", map);
await p.screenshot({ path: "/tmp/li-1.png", fullPage: true });
await p.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent.includes("ตรวจกับลีดในระบบ")).click()); await sleep(800);
t = await txt(); console.log("CASES", t.split("ลีดที่มีในระบบแล้ว")[1]?.split("จะนำเข้า")[0].replace(/\s+/g, " ").slice(0, 400));
console.log("FOOT", (t.match(/จะนำเข้า\/ปรับ[^\n]*/) || [])[0]);
await p.screenshot({ path: "/tmp/li-2.png", fullPage: true });
console.log("BUTTONS", await p.evaluate(() => [...document.querySelectorAll("section button")].map((b) => b.textContent.trim()).filter((t) => t.startsWith("นำเข้า")).join(" | ")));
await p.evaluate((BTN) => [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === BTN).click(), BTN); await sleep(800);
console.log("CALLS", JSON.stringify(await p.evaluate(() => window.__calls)).slice(0, 700));
console.log("HISTORY", await p.evaluate(() => [...document.querySelectorAll("h3")].some((h) => h.textContent === "ประวัตินำเข้าลีด")), await p.evaluate(() => [...document.querySelectorAll("section")].find((x) => x.textContent.includes("ประวัตินำเข้าลีด"))?.querySelector("tbody tr")?.innerText.replace(/\s+/g, " ")));
console.log("RESULT", ((await txt()).match(/นำเข้าแล้ว[^\n]*/) || [])[0], "| next button:", (await txt()).includes("ไปแบ่งลีดต่อ"));
console.log("LOGS", JSON.stringify(logs.filter((l) => !l.startsWith("log ") || l.includes("flash")).slice(0, 6)));
await b.close(); srv.close(); process.exit(0);
