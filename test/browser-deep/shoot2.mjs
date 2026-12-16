import puppeteer from "puppeteer-core"; import http from "http"; import fs from "fs"; import path from "path";
http.createServer((req, res) => { let p = path.join("/tmp/bd", req.url.split("?")[0]); if (p.endsWith("/")) p += "index.html"; if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); } res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5590);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const p = await b.newPage(); await p.setViewport({ width: 1366, height: 4600 });
const logs = []; p.on("pageerror", (e) => logs.push("pageerror " + e.message)); p.on("console", (c) => c.type() === "error" && logs.push(c.text()));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await p.goto("http://localhost:5590/index.html?m=deep"); await sleep(2500);
await p.screenshot({ path: "/tmp/d-all.png" });
// เรียงตามคอลัมน์ "ปิดการขาย" แล้วอ่านลำดับ
const order = await p.evaluate(async () => { const th = [...document.querySelectorAll(".sort-tbl th button")].find((x) => x.textContent.startsWith("ปิดการขาย")); th.click(); await new Promise((r) => setTimeout(r, 300));
  const idx = [...th.closest("tr").children].indexOf(th.closest("th")); return [...document.querySelectorAll(".sort-tbl")[0].querySelectorAll("tbody tr")].slice(0, 5).map((tr) => tr.children[idx].textContent); });
const issueClick = await p.evaluate(async () => { const c = document.querySelector(".deep-issue"); c.click(); await new Promise((r) => setTimeout(r, 300)); return [c.textContent.slice(0, 40), document.querySelectorAll(".sort-tbl")[0].querySelectorAll("tbody tr").length]; });
console.log(JSON.stringify({ order, issueClick, errors: logs.slice(0, 5) }));
await b.close(); process.exit(0);
