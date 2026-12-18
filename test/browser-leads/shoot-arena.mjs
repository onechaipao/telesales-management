import puppeteer from "puppeteer-core"; import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5609);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = []; const p = await b.newPage(); await p.setViewport({ width: 1366, height: 900 }); p.on("pageerror", (e) => errs.push(e.message));
const clickText = (sel, t) => p.evaluate((sel, t) => { const x = [...document.querySelectorAll(sel)].find((b) => b.textContent.includes(t)); if (!x) throw new Error("no " + t); x.click(); }, sel, t);
await p.goto("http://localhost:5609/index.html?m=staff"); await sleep(2000);
console.log("HOME arena:", await p.evaluate(() => document.querySelector(".ar-today")?.innerText.replace(/\s+/g, " ").slice(0, 160)));
await clickText(".staff-tab", "Telesale Arena"); await sleep(1200);
await p.screenshot({ path: "/tmp/arena-battle.png", fullPage: true });
for (const t of ["อันดับทั้งบริษัท", "ความเคลื่อนไหวรวม", "ท้าดวล"]) { await clickText(".ar-hero .seg-btn", t); await sleep(700); console.log(t, ":", await p.evaluate(() => document.querySelector(".ar .card")?.innerText.replace(/\s+/g, " ").slice(0, 200))); }
await p.screenshot({ path: "/tmp/arena-duels.png" });
await clickText(".ar .btn-primary", "ท้าดวล"); await sleep(600);
await p.select(".modal-panel select", "e2"); await clickText(".modal-panel button", "ส่งคำท้า"); await sleep(400);
console.log("DUEL ARG:", JSON.stringify(await p.evaluate(() => window.__duel)));
await p.goto("http://localhost:5609/index.html?m=arena"); await sleep(1000); await clickText(".ar-hero .seg-btn", "ตั้งค่า"); await sleep(500);
console.log("SETTINGS:", await p.evaluate(() => document.querySelectorAll(".ar-tog").length));
console.log("ERR", JSON.stringify(errs)); await b.close(); srv.close(); process.exit(0);
