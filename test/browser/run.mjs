import puppeteer from "puppeteer-core";
import http from "http"; import fs from "fs"; import path from "path";
const root = "/tmp/bh";
const srv = http.createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") || p.endsWith(".mjs") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html" });
  fs.createReadStream(p).pipe(res);
}).listen(5577);
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function page(m) {
  const p = await b.newPage(); const logs = [];
  p.on("console", (c) => { if (c.type() === "error" || c.type() === "warning") logs.push(c.type() + ": " + c.text()); });
  p.on("pageerror", (e) => logs.push("pageerror: " + e.message));
  await p.goto(`http://localhost:5577/index.html?m=${m}`); await sleep(1500);
  return { p, logs };
}
const len = (p) => p.evaluate(() => document.getElementById("root").innerHTML.length);
const clickText = (p, sel, t) => p.evaluate((sel, t) => { const el = [...document.querySelectorAll(sel)].find((x) => x.textContent.includes(t)); el?.click(); return !!el; }, sel, t);
{ // staff: open article, back; open PDF, back
  const { p, logs } = await page("staff");
  console.log("staff list html", await len(p));
  console.log("open article", await clickText(p, ".kb-title", "บทความ")); await sleep(1500);
  console.log("article html", await len(p));
  console.log("back", await clickText(p, ".sx-crumbs .sx-back", "คลังความรู้")); await sleep(1000);
  console.log("after back html", await len(p));
  console.log("open pdf", await clickText(p, ".kb-title", "คู่มือ PDF")); await sleep(2500);
  console.log("pdf page", await p.evaluate(() => document.querySelector(".pdf-pageno")?.textContent));
  const px = () => p.evaluate(() => { const c = document.querySelector(".pdf-paper canvas"); if (!c) return "none"; const d = c.getContext("2d").getImageData(0, 0, c.width, Math.min(c.height, 80)).data; let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 200) dark++; return `${c.width}x${c.height} css=${c.style.width} dark=${dark} page=${c.getAttribute("data-page")}`; });
  console.log("p1", await px());
  await p.click('button[aria-label="หน้าถัดไป"]'); await sleep(800); console.log("p2", await px());
  await p.click('button[aria-label="ซูมเข้า"]'); await p.click('button[aria-label="ซูมเข้า"]'); await sleep(800); console.log("zoom", await p.evaluate(() => document.querySelector(".pdf-zv").textContent), await px());
  await p.keyboard.press("ArrowLeft"); await sleep(800); console.log("key left", await px());
  await p.click('button[aria-label="เห็นทั้งหน้า"]'); await sleep(800); console.log("fit page", await px());
  await p.screenshot({ path: "/tmp/pdfview.png" });
  console.log("back", await clickText(p, ".sx-crumbs .sx-back", "คลังความรู้")); await sleep(1000);
  console.log("after pdf back html", await len(p));
  console.log("errors", await p.evaluate(() => window.__errors), logs);
}
{ // admin: view modal open/close, editor open/close
  const { p, logs } = await page("admin");
  console.log("admin html", await len(p));
  for (const t of ["บทความ", "คู่มือ PDF"]) {
    console.log("open", t, await p.evaluate((t) => { const c = [...document.querySelectorAll(".kb-card")].find((x) => x.querySelector(".kb-title").textContent === t); c?.querySelector(".kb-cover").click(); return !!c; }, t)); await sleep(2000);
    console.log("close", await p.evaluate(() => { const b = document.querySelector(".modal-head .icon-btn"); b?.click(); return !!b; })); await sleep(800);
    console.log("after close html", await len(p));
  }
  console.log("edit", await p.evaluate(() => { const b = document.querySelector('button[aria-label^="แก้ไข"]'); b?.click(); return !!b; })); await sleep(1200);
  console.log("close editor", await p.evaluate(() => { const b = document.querySelector(".modal-head .icon-btn"); b?.click(); return !!b; })); await sleep(800);
  console.log("after editor close html", await len(p));
  console.log("errors", await p.evaluate(() => window.__errors), logs);
}
{ // full staff app: read a PDF / an article, then log out
  for (const t of ["คู่มือ PDF", "บทความ"]) {
    const { p, logs } = await page("full");
    await clickText(p, ".staff-tab", "คลังความรู้"); await sleep(1200);
    console.log("lazy pdf cover on card", await p.evaluate(() => { const c = [...document.querySelectorAll(".kb-card")].find((x) => x.textContent.includes("คู่มือ PDF")); const i = c?.querySelector(".kb-cover img"); return i ? i.src.slice(0, 30) + " len " + i.src.length : "none"; }));
    await clickText(p, ".kb-title", t); await sleep(2000);
    await clickText(p, ".sx-logout", "ออกจากระบบ"); await sleep(1000);
    console.log("logout after", t, "→", await p.evaluate(() => document.getElementById("out")?.textContent || "BLANK: " + document.getElementById("root").innerHTML.length));
    console.log("errors", await p.evaluate(() => window.__errors), logs.filter((l) => !l.includes("404")));
  }
}
{ // staff lesson: contents, read to the end, next lesson, log out from inside a lesson
  const { p, logs } = await page("full");
  await clickText(p, ".staff-tab", "คลังความรู้"); await sleep(1000);
  await p.screenshot({ path: "/tmp/kbhome.png" });
  await clickText(p, ".kb-title", "บทความ"); await sleep(1200);
  console.log("toc items", await p.evaluate(() => document.querySelectorAll(".sx-toc li").length), "outline", await p.evaluate(() => document.querySelectorAll(".sx-outline li").length));
  await p.screenshot({ path: "/tmp/lesson.png" });
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await sleep(1200);
  console.log("not yet after a quick scroll", await p.evaluate(() => document.querySelector(".sx-lesson-end")?.textContent));
  await sleep(8000);
  console.log("auto complete at the end", await p.evaluate(() => document.querySelector(".sx-lesson-end")?.textContent));
  await clickText(p, ".sx-navbtn", "บทถัดไป"); await sleep(2000);
  console.log("next lesson is pdf", await p.evaluate(() => !!document.querySelector(".pdf-reader")));
  await clickText(p, ".sx-logout", "ออกจากระบบ"); await sleep(800);
  console.log("logout from lesson →", await p.evaluate(() => document.getElementById("out")?.textContent || "BLANK"));
  console.log("errors", await p.evaluate(() => window.__errors), logs.filter((l) => !l.includes("404")));
}
{ // admin editor: toolbar, table, callout, preview, full screen, close
  const { p, logs } = await page("admin");
  await p.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent.includes("เพิ่มบทความ"))?.click()); await sleep(800);
  await p.click(".rt-area .ProseMirror"); await p.keyboard.type("หัวข้อทดสอบ");
  await p.select('select[aria-label="รูปแบบย่อหน้า"]', "h2"); await p.keyboard.press("End"); await p.keyboard.press("Enter"); await p.keyboard.type("เนื้อหาย่อหน้าแรก ");
  await p.click('button[aria-label="ตัวหนา"]'); await p.keyboard.type("ตัวหนา"); await p.click('button[aria-label="ตัวหนา"]');
  await p.keyboard.press("Enter"); await p.keyboard.type("เคล็ดลับ"); await p.click('button[aria-label="กล่องเน้นข้อความ"]'); await sleep(200);
  await p.evaluate(() => [...document.querySelectorAll(".rt-context button")].find((b) => b.textContent === "คำเตือน")?.click());
  await p.keyboard.press("Enter"); await p.keyboard.press("Enter"); await p.keyboard.press("Enter");
  await p.click('button[aria-label="แทรกตาราง"]'); await sleep(200); await p.keyboard.type("รุ่น");
  console.log("context bar", await p.evaluate(() => document.querySelector(".rt-context")?.textContent.slice(0, 40)));
  await p.click('button[aria-label="แทรกรูปจากลิงก์"]'); await p.type('input[aria-label="rt image url"]', "http://localhost:5577/cover.jpg");
  await p.click(".rt-ask .btn-primary"); await sleep(300);
  console.log("image link refused (not https)", await p.evaluate(() => document.querySelector(".rt-err")?.textContent || ""));
  await p.click('.rt-ask button[aria-label="ยกเลิก"]');
  await p.screenshot({ path: "/tmp/editor.png" });
  const html = await p.evaluate(() => window.__rt["kb body"].getHTML());
  console.log("html has", ["<h2", "<strong>", "rt-callout", 'data-type="warn"', "<table"].map((k) => k + ":" + html.includes(k)).join(" "));
  await p.click('button[aria-label="ดูตัวอย่าง"]'); await sleep(300); console.log("preview", await p.evaluate(() => !!document.querySelector(".rt-preview .rt-view table")));
  await p.click('button[aria-label="กลับไปแก้ไข"]'); await p.click('button[aria-label="เขียนเต็มจอ"]'); await sleep(300);
  console.log("full screen", await p.evaluate(() => !!document.querySelector(".rt-editor.full")));
  await p.keyboard.press("Escape"); await sleep(200);
  await p.evaluate(() => document.querySelector(".modal-head .icon-btn").click()); await sleep(600);
  console.log("editor closed, page ok", await len(p));
  await p.evaluate(() => [...document.querySelectorAll(".kb-subtabs button")].find((b) => b.textContent.includes("หมวดหมู่")).click()); await sleep(500);
  console.log("categories tab", await p.evaluate(() => document.querySelectorAll(".kb-cat-row").length));
  console.log("errors", await p.evaluate(() => window.__errors), logs.filter((l) => !l.includes("404")));
}
{ // admin: pick a PDF → cover from the first page
  const { p, logs } = await page("admin");
  await p.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent.includes("เพิ่มบทความ"))?.click()); await sleep(800);
  await p.evaluate(() => [...document.querySelectorAll(".seg-btn")].find((x) => x.textContent.includes("PDF"))?.click()); await sleep(400);
  const inp = await p.$('input[aria-label="kb pdf"]'); await inp.uploadFile("/tmp/h.pdf"); await sleep(2500);
  console.log("modal text", await p.evaluate(() => document.querySelector(".kb-file")?.textContent + " | " + (document.querySelector(".banner-error")?.textContent || "")));
  console.log("cover preview", await p.evaluate(() => { const i = document.querySelector(".kb-cover-prev img"); return i ? i.src.slice(0, 30) + " len " + i.src.length : "none"; }));
  const shot = await p.evaluate(() => document.querySelector(".kb-cover-prev img")?.src || "");
  if (shot.startsWith("data:")) fs.writeFileSync("/tmp/cover.jpg", Buffer.from(shot.split(",")[1], "base64"));
  console.log("errors", await p.evaluate(() => window.__errors), logs.filter((l) => !l.includes("404")));
}
await b.close(); srv.close();
