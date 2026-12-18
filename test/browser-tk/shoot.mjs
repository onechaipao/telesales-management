import puppeteer from "puppeteer-core";
import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/btk";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5592);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p = await b.newPage(); const logs = []; p.on("pageerror", (e) => logs.push(e.message)); p.on("console", (c) => c.type() === "error" && logs.push(c.text().slice(0, 160)));
for (const [m, w, h, f] of [["sel", 1400, 820, "wide"], ["sel", 400, 820, "mobile-sel"], ["", 400, 820, "mobile-list"], ["form", 1200, 820, "form"]]) {
  await p.setViewport({ width: w, height: h }); await p.goto(`http://localhost:5592/index.html?m=${m}`); await sleep(700);
  if (m === "form") { await p.type(".tkf-search input", "4588"); await sleep(200); }
  await p.screenshot({ path: `/tmp/tk-${f}.png` });
}
console.log("LOGS", JSON.stringify(logs)); await b.close(); srv.close();
