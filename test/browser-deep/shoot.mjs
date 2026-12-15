import puppeteer from "puppeteer-core";
import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bd";
http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5588);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 2100 });
const logs = []; p.on("console", (c) => { if (c.type() === "error") logs.push(c.text()); }); p.on("pageerror", (e) => logs.push("pageerror " + e.message));
await p.goto("http://localhost:5588/index.html?m=deep"); await sleep(1500);
const tabs = ["ภาพรวม", "ยอดขายและเป้า", "กิจกรรมการโทร", "การมาทำงาน", "กำลังคน", "รายคน", "เทียบทีม"];
for (const [i, t] of tabs.entries()) {
  await p.evaluate((t) => [...document.querySelectorAll(".deep-tabs button")].find((x) => x.textContent === t)?.click(), t); await sleep(1500); await p.evaluate(() => window.dispatchEvent(new Event("resize"))); await sleep(800);
  await p.screenshot({ path: `/tmp/deep-${i}.png`, fullPage: false });
}
await p.goto("http://localhost:5588/index.html?m=dash"); await sleep(1500); await p.screenshot({ path: `/tmp/dash.png`, fullPage: false });
console.log("errors", JSON.stringify(logs.slice(0, 8)));
await b.close(); process.exit(0);
