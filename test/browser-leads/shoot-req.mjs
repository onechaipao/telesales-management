import puppeteer from "puppeteer-core"; import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5603);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 900 }); const errs = [];
p.on("pageerror", (e) => errs.push(e.message));
await p.goto("http://localhost:5603/index.html?m=staff"); await sleep(2000);
await p.evaluate(() => [...document.querySelectorAll(".staff-tab")].find((x) => x.textContent.includes("ขอลา")).click()); await sleep(600);
console.log("PAGE", await p.evaluate(() => document.querySelector(".sx-content")?.innerHTML.slice(0,600)), JSON.stringify(errs)); await p.evaluate(() => [...document.querySelectorAll(".seg-btn")].find((x) => x.textContent.includes("สลับวันของฉัน")).click()); await sleep(300);
const setDate = (label, v) => p.evaluate((label, v) => { const i = document.querySelector(`input[aria-label="${label}"]`); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, v); i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); }, label, v);
console.log("ERRS2", JSON.stringify(errs).slice(0,400), await p.evaluate(() => document.querySelector(".sx-content")?.innerHTML.slice(0,900))); console.log("LABELS", await p.evaluate(() => [...document.querySelectorAll("input[aria-label]")].map((i) => i.getAttribute("aria-label")).join(","))); await setDate("วันหยุดที่จะมาทำงาน", "2027-01-10"); await setDate("วันที่จะหยุดแทน", "2027-01-12"); await sleep(800);
console.log("FORM:", await p.evaluate(() => document.querySelector(".sx-swap")?.innerText.replace(/\s+/g, " ")));
await p.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent.includes("ส่งคำขอ")).click()); await sleep(500);
console.log("REQ:", JSON.stringify(await p.evaluate(() => window.__req)), "OK:", await p.evaluate(() => document.querySelector(".banner-ok")?.textContent));
await p.evaluate(() => [...document.querySelectorAll(".seg-btn")].find((x) => x.textContent.includes("กับเพื่อน")).click()); await sleep(800);
console.log("FRIEND:", await p.evaluate(() => document.querySelector(".sx-swap")?.innerText.replace(/\s+/g, " ").slice(0, 300)));
await p.screenshot({ path: "/tmp/req.png" }); console.log("ERR", JSON.stringify(errs)); await b.close(); srv.close(); process.exit(0);
