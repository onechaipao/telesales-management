import puppeteer from "puppeteer-core";
import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5601);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];
for (const m of ["game", "chatadmin", "qaset", "ret"]) {
  const p = await b.newPage(); p.on("pageerror", (e) => errs.push(m + " " + e.message));
  await p.goto("http://localhost:5601/index.html?m=" + m); await sleep(800);
  if (m === "chatadmin") for (const t of ["ตั้งค่าแชท", "ข้อความที่ถูกรายงาน"]) { await p.evaluate((t) => [...document.querySelectorAll(".seg-btn")].find((x) => x.textContent === t).click(), t); await sleep(300); }
  if (m === "game") { await p.evaluate(() => [...document.querySelectorAll(".seg-btn")].find((x) => x.textContent === "กติกา EXP").click()); await sleep(300); }
  console.log(m, "→", (await p.evaluate(() => document.body.innerText.replace(/\s+/g, " "))).slice(0, 110));
  await p.close();
}
console.log("ERR", JSON.stringify(errs));
await b.close(); srv.close(); process.exit(0);
