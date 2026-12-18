import puppeteer from "puppeteer-core";
import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5598);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const logs = [];
for (const [w, h, name] of [[1440, 900, "q-desk"], [390, 844, "q-phone"]]) {
  const p = await b.newPage(); await p.setViewport({ width: w, height: h }); p.on("pageerror", (e) => logs.push(e.message));
  await p.goto("http://localhost:5598/index.html?m=staff"); await sleep(1200);
  await p.evaluate(() => [...document.querySelectorAll("button, a")].find((x) => /คุณภาพการขาย/.test(x.textContent))?.click()); await sleep(1200);
  console.log(name, "overflowX", await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), "charts", await p.evaluate(() => document.querySelectorAll(".sq-chart").length), "| insight", await p.evaluate(() => document.querySelector(".sq-insight")?.innerText.replace(/\s+/g, " ").slice(0, 300)));
  await p.screenshot({ path: `/tmp/${name}.png`, fullPage: true });
}
console.log("ERR", logs.join(" ; ") || "none"); await b.close(); process.exit(0);
