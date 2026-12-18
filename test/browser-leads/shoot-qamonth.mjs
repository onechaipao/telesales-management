import puppeteer from "puppeteer-core";
import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5597);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const p = await b.newPage(); await p.setViewport({ width: 1366, height: 700 });
const logs = []; p.on("pageerror", (e) => logs.push(e.message));
await p.goto("http://localhost:5597/index.html?m=qa"); await new Promise(r=>setTimeout(r,1200));
await p.select('[aria-label="เดือนย้อนหลัง"]', "5"); await new Promise(r=>setTimeout(r,600));
console.log("SEL", await p.evaluate(() => { const s=document.querySelector('[aria-label="เดือนย้อนหลัง"]'); return s.className+" | "+s.options[s.selectedIndex].text+" | opts "+s.options.length; }));
await p.screenshot({ path: "/tmp/qa-month.png", clip: { x: 0, y: 0, width: 1366, height: 260 } });
console.log("ERR", logs.join(" ; ") || "none"); await b.close(); process.exit(0);
