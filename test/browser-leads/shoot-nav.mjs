import puppeteer from "puppeteer-core"; import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5607);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = []; const p = await b.newPage(); p.on("pageerror", (e) => errs.push(e.message));
await p.setViewport({ width: 1366, height: 768 });
await p.goto("http://localhost:5607/index.html?m=nav"); await sleep(800);
const st = () => p.evaluate(() => { const n = document.querySelector(".side-nav"), sb = document.querySelector(".sidebar"); return { items: document.querySelectorAll(".side-nav .nav-item").length, navOverflow: n.scrollHeight > n.clientHeight, sidebarH: sb.offsetHeight, vh: innerHeight, bar: n.offsetWidth - n.clientWidth }; });
console.log("ADMIN", JSON.stringify(await st()));
await p.evaluate(() => [...document.querySelectorAll(".nav-toggle")].find((b) => b.textContent.includes("ลีดและสินค้า")).click()); await sleep(200);
console.log("ADMIN + leads group", JSON.stringify(await st())); await p.screenshot({ path: "/tmp/nav-admin.png", clip: { x: 0, y: 0, width: 300, height: 768 } });
await p.goto("http://localhost:5607/index.html?m=staff"); await sleep(1800);
console.log("STAFF", JSON.stringify(await p.evaluate(() => { const n = document.querySelector(".sx-nav"), s = document.querySelector(".sx-side"); return { overflow: n.scrollHeight > n.clientHeight, sideFits: s.scrollHeight <= s.clientHeight + 1, bar: n.offsetWidth - n.clientWidth }; })));
await p.screenshot({ path: "/tmp/nav-staff.png", clip: { x: 0, y: 0, width: 300, height: 768 } });
console.log("ERR", JSON.stringify(errs)); await b.close(); srv.close(); process.exit(0);
