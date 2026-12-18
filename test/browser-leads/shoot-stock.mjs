import puppeteer from "puppeteer-core"; import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5604);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = []; const p = await b.newPage(); await p.setViewport({ width: 1366, height: 900 });
p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && !m.text().includes("404") && errs.push(m.text().slice(0, 150)));
for (const m of ["stock", "daily"]) { await p.goto("http://localhost:5604/index.html?m=" + m); await sleep(1200); await p.screenshot({ path: `/tmp/${m}.png`, fullPage: true });
  console.log(m.toUpperCase(), await p.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 260))); }
await p.goto("http://localhost:5604/index.html?m=staff"); await sleep(2000);
await p.evaluate(() => [...document.querySelectorAll(".staff-tab")].find((x) => x.textContent.includes("ลีดของฉัน")).click()); await sleep(1200);
console.log("LEADS stock cells:", await p.evaluate(() => [...document.querySelectorAll(".stk-cell")].map((x) => x.innerText).slice(0, 4).join(" | ")));
const row = await p.$("tbody tr"); if (row) { await row.click(); await sleep(800); console.log("POPUP:", await p.evaluate(() => document.querySelector(".stk-pop")?.innerText.replace(/\s+/g, " "))); }
await p.evaluate(() => [...document.querySelectorAll(".staff-tab")].find((x) => x.textContent.includes("สต็อก"))?.click()); await sleep(800);
console.log("STAFF STOCK:", await p.evaluate(() => document.querySelector(".sx-content")?.innerText.replace(/\s+/g, " ").slice(0, 200)));
console.log("ERR", JSON.stringify(errs.slice(0, 5))); await b.close(); srv.close(); process.exit(0);
