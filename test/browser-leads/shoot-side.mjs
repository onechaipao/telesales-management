import puppeteer from "puppeteer-core"; import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5607);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = []; const p = await b.newPage(); p.on("pageerror", (e) => errs.push(e.message));
for (const [w, h] of [[1920, 1080], [1366, 768], [1280, 650], [1440, 900]]) {
  await p.setViewport({ width: w, height: h }); await p.goto("http://localhost:5607/index.html?m=staff"); await sleep(1600);
  const o = await p.evaluate(() => { const s = document.querySelector(".sx-side"), n = document.querySelector(".sx-nav"), last = [...n.querySelectorAll(".staff-tab")].pop().getBoundingClientRect(), foot = document.querySelector(".sx-foot").getBoundingClientRect();
    return { navOverflow: n.scrollHeight > n.clientHeight + 1, sideOverflow: s.scrollHeight > s.clientHeight + 1, lastBottom: Math.round(last.bottom), footTop: Math.round(foot.top), footBottom: Math.round(foot.bottom), vh: innerHeight, tabH: Math.round(last.height) }; });
  console.log(w + "x" + h, JSON.stringify(o)); await p.screenshot({ path: `/tmp/side-${h}.png`, clip: { x: 0, y: 0, width: 300, height: h } });
}
console.log("ERR", JSON.stringify(errs)); await b.close(); srv.close(); process.exit(0);
