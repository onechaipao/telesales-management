import puppeteer from "puppeteer-core"; import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".svg") ? "image/svg+xml" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5605);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = []; const p = await b.newPage(); await p.setViewport({ width: 1280, height: 860 }); p.on("pageerror", (e) => errs.push(e.message));
await p.goto("http://localhost:5605/index.html?m=stock"); await sleep(1000);
await p.click(".stk-thumb-btn"); await sleep(300);
console.log("OPEN:", await p.evaluate(() => !!document.querySelector(".stk-lightbox img")));
await p.screenshot({ path: "/tmp/lightbox.png" });
await p.keyboard.press("Escape"); await sleep(200); console.log("CLOSED:", await p.evaluate(() => !document.querySelector(".stk-lightbox")));
await p.goto("http://localhost:5605/index.html?m=staff"); await sleep(2000);
await p.evaluate(() => [...document.querySelectorAll(".staff-tab")].find((x) => x.textContent.includes("ลีดของฉัน")).click()); await sleep(1000);
await p.click("tbody .stk-thumb-btn"); await sleep(300);
console.log("LEAD TABLE: lightbox", await p.evaluate(() => !!document.querySelector(".stk-lightbox")), "popup not opened", await p.evaluate(() => !document.querySelector(".stk-pop")));
console.log("ERR", JSON.stringify(errs)); await b.close(); srv.close(); process.exit(0);
