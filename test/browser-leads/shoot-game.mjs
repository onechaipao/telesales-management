import puppeteer from "puppeteer-core";
import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bl";
const srv = http.createServer((req, res) => { let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" }); fs.createReadStream(p).pipe(res); }).listen(5599);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];
for (const [w, h, tag] of [[1280, 900, "d"], [390, 844, "m"]]) {
  const p = await b.newPage(); await p.setViewport({ width: w, height: h });
  p.on("pageerror", (e) => errs.push(tag + " pageerror " + e.message)); p.on("console", (m) => m.type() === "error" && errs.push(tag + " console " + m.text().slice(0, 160)));
  p.on("dialog", (d) => d.accept());
  if (tag === "d") await p.evaluateOnNewDocument(() => localStorage.setItem("tsm.level.seen", JSON.stringify({ level: 5, rank: "Bronze" })));
  await p.goto("http://localhost:5599/index.html?m=staff"); await sleep(1200);
  if (tag === "d") console.log("BANNER:", await p.evaluate(() => document.querySelector(".level-banner")?.innerText.replace(/\s+/g, " ")));
  const go = async (label) => { await p.evaluate((l) => { const btn = [...document.querySelectorAll(".sx-nav .staff-tab, .top-ico")].find((x) => x.textContent.trim().startsWith(l) || x.getAttribute("aria-label")?.startsWith(l)); if (!btn) throw new Error("no tab " + l); btn.click(); }, label); await sleep(900); };
  if (tag === "d") {
    await p.screenshot({ path: `/tmp/g-home.png` });
    for (const [l, f] of [["ผลงานของฉัน", "perf"], ["วิเคราะห์เชิงลึก", "deep"], ["คุณภาพการขาย", "qa"], ["ปฏิทินของฉัน", "cal"], ["ทีมของฉัน", "team"], ["แชท", "chat"]]) {
      await go(l); await p.screenshot({ path: `/tmp/g-${f}.png`, fullPage: f !== "chat" });
      console.log(f, (await p.evaluate(() => document.querySelector(".sx-content")?.innerText.replace(/\s+/g, " ").slice(0, 160))));
    }
    await p.evaluate(() => [...document.querySelectorAll(".chat-room")][1].click()); await sleep(500);
    await p.evaluate(() => { const t = document.querySelector(".chat-input textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, "ทดสอบส่ง"); t.dispatchEvent(new Event("input", { bubbles: true })); });
    await p.evaluate(() => document.querySelector(".chat-input .btn-primary").click()); await sleep(400);
    console.log("CHAT msgs:", await p.evaluate(() => document.querySelectorAll(".chat-room.on").length + " room on · bubbles " + document.querySelectorAll(".chat-bubble").length));
    await p.screenshot({ path: `/tmp/g-chat2.png` });
    await go("ทีมของฉัน"); await p.evaluate(() => document.querySelector(".mate").click()); await sleep(300);
    await p.evaluate(() => [...document.querySelectorAll(".modal-panel button")].find((x) => x.textContent.includes("ส่งกำลังใจ")).click()); await sleep(300);
    console.log("KUDOS", JSON.stringify(await p.evaluate(() => window.__acc)));
    await go("คุณภาพการขาย"); await p.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent.includes("ปรึกษาซุปเรื่องนี้")).click()); await sleep(900);
    console.log("ASKSUP draft:", await p.evaluate(() => document.querySelector(".chat-input textarea")?.value));
    await go("วิเคราะห์เชิงลึก"); await p.evaluate(() => [...document.querySelectorAll(".leaderboard .seg-btn")].find((x) => x.textContent === "อัตราตีกลับ").click()); await sleep(200);
    console.log("BOARD returns:", await p.evaluate(() => [...document.querySelectorAll(".board-list li")].map((x) => x.innerText.replace(/\s+/g, " ")).join(" | ")));
  } else {
    for (const [l, f] of [["ผลงานของฉัน", "perf"], ["แชท", "chat"]]) { await p.evaluate(() => document.querySelector(".sx-burger")?.click()); await sleep(300); await go(l); await p.screenshot({ path: `/tmp/gm-${f}.png`, fullPage: f !== "chat" }); }
  }
  await p.close();
}
console.log("ERR", JSON.stringify(errs.slice(0, 6)));
await b.close(); srv.close(); process.exit(0);
