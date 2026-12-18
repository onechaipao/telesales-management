import puppeteer from "puppeteer-core"; import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5606);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = []; const p = await b.newPage(); p.on("pageerror", (e) => errs.push(e.message));
for (const [w, h] of [[1920, 1080], [1366, 768]]) {
  await p.setViewport({ width: w, height: h }); await p.goto("http://localhost:5606/index.html?m=daily#tv"); await sleep(1500);
  const o = await p.evaluate(() => { const t = document.querySelector(".tv"); return { scroll: t.scrollHeight > t.clientHeight + 1, rows: document.querySelectorAll(".tv-board li").length }; });
  console.log(w, JSON.stringify(o)); await p.screenshot({ path: `/tmp/tv-${w}.png` });
}
console.log("ERR", JSON.stringify(errs)); await b.close(); srv.close(); process.exit(0);
