import puppeteer from "puppeteer-core";
import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5600);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 900 });
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto("http://localhost:5600/index.html?m=game"); await sleep(900);
await p.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent.includes("บันทึกกติกา")).click()); await sleep(200);
console.log("SAVE", JSON.stringify(await p.evaluate(() => window.__acc)).slice(0, 120));
for (const t of ["เลเวลพนักงาน", "คุณภาพการขาย", "แชท", "ข้อความที่ถูกรายงาน", "นำเข้าตีกลับ"]) {
  await p.evaluate((t) => [...document.querySelectorAll(".seg-btn")].find((x) => x.textContent === t).click(), t); await sleep(400);
  console.log(t, "→", (await p.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 400))).split("นำเข้าตีกลับ").pop().slice(0, 110));
}
await p.screenshot({ path: "/tmp/ga.png" });
console.log("ERR", JSON.stringify(errs));
await b.close(); srv.close(); process.exit(0);
