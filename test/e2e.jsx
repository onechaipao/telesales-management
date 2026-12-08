// End-to-end: the real App in jsdom, talking to the real Postgres test database.
import { JSDOM } from "jsdom";
import fs from "fs";

const dom = new JSDOM("<!doctype html><html><body><div id=root></div></body></html>", { url: "http://localhost/", pretendToBeVisual: true });
const g = globalThis;
for (const k of ["window", "document", "navigator", "HTMLElement", "Node", "File", "FileReader", "Blob", "Event", "MouseEvent", "KeyboardEvent", "getComputedStyle", "HTMLInputElement", "HTMLSelectElement", "requestAnimationFrame", "cancelAnimationFrame"]) {
  try { g[k] = dom.window[k]; } catch { Object.defineProperty(g, k, { value: dom.window[k], configurable: true }); }
}
g.window.confirm = () => true; g.window.prompt = () => "ลบ"; g.window.alert = () => {};
g.IS_REACT_ACT_ENVIRONMENT = true;
g.window.URL.createObjectURL = () => "blob:x"; g.window.URL.revokeObjectURL = () => {};
g.ResizeObserver = g.window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
const errors = [];
const origErr = console.error;
console.error = (...a) => { const s = a.map(String).join(" "); if (!/width\(0\) and height\(0\)|act\(|not wrapped in act/.test(s)) errors.push(s); };

// ProseMirror measures text in the browser; jsdom has no layout
g.window.Element.prototype.getClientRects = function () { return []; };
g.window.Element.prototype.getBoundingClientRect = function () { return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; };
g.window.Range.prototype.getClientRects = function () { return []; };
g.window.Range.prototype.getBoundingClientRect = function () { return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; };
g.document.elementFromPoint = () => null;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const React = await import("react");
const { default: App } = await import("../src/App.jsx");
const { sql, setUid, calls, supabase: supabaseMock } = await import("./mock-supabase.js");

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = () => document.body.textContent;
async function waitFor(fnOrText, ms = 20000) {
  const t0 = Date.now();
  const test = typeof fnOrText === "string" ? () => text().includes(fnOrText) : fnOrText;
  while (Date.now() - t0 < ms) { let v; try { v = test(); } catch { v = false; } if (v) return v; await act(async () => { await sleep(40); }); }
  origErr("ERRORS:", errors.slice(-5), JSON.stringify(calls.slice(-4)).slice(0, 1500)); throw new Error("timeout waiting for " + fnOrText);
}
const q1 = (sel) => document.querySelector(sel);
const qa = (sel) => [...document.querySelectorAll(sel)];
const byText = (sel, t) => qa(sel).find((e) => e.textContent.trim().includes(t));
async function click(el) { if (!el) throw new Error("click: no element"); await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); await sleep(30); }); }
const setterFor = (el) => Object.getOwnPropertyDescriptor(el instanceof window.HTMLSelectElement ? window.HTMLSelectElement.prototype : el instanceof window.HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype, "value").set;
async function change(el, value) {
  if (!el) throw new Error("change: no element");
  await act(async () => { setterFor(el).call(el, value); el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); await sleep(30); });
}
async function upload(input, path, name, type) {
  const file = new File([fs.readFileSync(path)], name, { type });
  await act(async () => { Object.defineProperty(input, "files", { value: [file], configurable: true }); input.dispatchEvent(new Event("change", { bubbles: true })); await sleep(50); });
}
const nav = async (label) => { await click(qa(".nav-item").find((e) => e.textContent.trim() === label) || byText(".nav-item", label)); await sleep(50); };
const rt = async (label, html) => { await waitFor(() => !!window.__rt?.[label]); await act(async () => { window.__rt[label].commands.setContent(html, { emitUpdate: true }); await sleep(30); }); };
const dump = (name) => { if (process.env.DUMP) fs.writeFileSync(`/tmp/dump_${name}.html`, document.body.innerHTML); };
const db = (s) => sql(`select to_json(x) from (${s}) x;`).data;

let root = createRoot(document.getElementById("root"));
await act(async () => { root.render(React.createElement(App)); });
await waitFor("ภาพรวมผลงาน");
ok(text().includes("Supervisor") || text().includes("ผู้ดูแลระบบ"), "logged-in shell renders with role");

// ---------- 0. page-assignment template before any page exists: preview explains why ----------
await nav("จัดเพจ");
await waitFor("แอดมินที่เข้างาน");
await upload(q1('input[type=file]'), "/home/claude/work/templates/3_จัดเพจ_ตัวอย่างจากยอดจริง_15พ.ย._นำเข้า.xlsx", "3_จัดเพจ.xlsx", "application/octet-stream");
await waitFor("พบรายการใหม่ในไฟล์");
ok(qa(".newitems tbody tr").length > 100 && q1('select[aria-label="set all"]'), "assign import with no pages yet: popup lists every unknown page, with a set-all control");
await click(byText(".modal-panel button", "ยกเลิกการนำเข้า"));
ok(db("select count(*) n from pages").n === 0, "cancel in the popup creates nothing");

// ---------- 0b. page registry imported from Excel first ----------
await nav("ทะเบียนเพจ"); await waitFor("เพจทั้งหมด");
await upload(q1('input[type=file]'), "/home/claude/work/templates/4_ทะเบียนเพจ_นำเข้า.xlsx", "4_ทะเบียนเพจ.xlsx", "application/octet-stream");
await waitFor("ตรวจสอบก่อนนำเข้าทะเบียนเพจ");
ok(text().includes("ยืนยันนำเข้า 473 เพจ") && db("select count(*) n from pages").n === 0, "page import preview: 473 pages, nothing saved yet");
await click(byText(".modal-panel button", "ยืนยันนำเข้า 473 เพจ"));
await waitFor(() => db("select count(*) n from pages").n === 473, 30000);
ok(db("select count(*) n from pages where jst_name is not null").n === 94, "473 pages imported, incl. the 94 whose JST shop name differs");

// ---------- 1. import BC export ----------
await nav("นำเข้ายอดขาย");
await waitFor("ไฟล์ BC export");
let inputs = qa('input[type=file]');
await upload(inputs[0], "/home/claude/work/bc_in/bc.csv", "BC_export_2026-11-23.csv", "text/csv");
await waitFor("ตรวจสอบก่อนนำเข้า");
ok(text().includes("10,516 แถว") && text().includes("พนักงาน 34 คน"), "BC preview: 10,516 rows, 34 people");
await click(byText("button", "ยืนยันนำเข้า"));
await waitFor(() => text().includes("นำเข้า BC_export_2026-11-23.csv แล้ว"), 60000);
ok(db("select count(*) n, sum(sales) s from sales_bc").n === 10516, "BC rows in DB = 10,516");
await waitFor("สร้างพนักงานที่ยังไม่มี (34)");
await click(byText("button", "สร้างพนักงานที่ยังไม่มี"));
await waitFor(() => db("select count(*) n from employees").n === 34);
ok(db("select count(*) n from sales_bc where employee_id is null").n === 0, "34 employees created, every BC row linked to a person");
ok(db("select team from employees where emp_code='SCM_0003'").team === "SCM" && db("select nickname from employees where emp_code='SCM_0003'").nickname === "เมย์", "team + nickname parsed (SCM_0003 = เมย์, team SCM)");

// ---------- 2. import Facebook page report ----------
inputs = qa('input[type=file]');
await upload(inputs[1], "/home/claude/work/fb_in/fb.xlsx", "Facebook_page_sale_report.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
await waitFor("ตรวจสอบก่อนนำเข้า", 60000);
ok(text().includes("17 วัน") && !text().includes("ไม่ตรง (หัวรายงาน"), "FB preview: 17 days, all match the report headers");
await click(byText("button", "ยืนยันนำเข้า"));
await waitFor(() => text().includes("นำเข้า Facebook_page_sale_report.xlsx แล้ว"), 90000);
const fbc = db("select (select count(*) from page_daily) d, (select count(*) from page_campaign_daily) c, (select sum(leads) from page_daily) l");
ok(fbc.d === 6071 && fbc.c === 14511 && fbc.l === 240540, `FB in DB: ${fbc.d} page-days, ${fbc.c} campaigns, ${fbc.l} leads`);
await sleep(300);
ok(!byText("button", "สร้างเพจที่ยังไม่มี"), "pages imported beforehand: every Facebook + BC row linked automatically, no 'create pages' needed");
const pg = db("select (select count(*) from pages) p, (select count(*) from sales_bc where page_id is null) b");
ok(pg.b === 0 && pg.p > 400, `pages created (${pg.p}); every BC + Facebook row linked to a page`);

// ---------- 3. roster ----------
await nav("ตารางกะ");
await waitFor("เติมหลายช่อง");
await change(q1('input[type=month]'), "2026-11");
await waitFor("พฤศจิกายน 2569");
await click(byText("button", "เติมหลายช่อง"));
await waitFor("เติมตารางกะหลายช่องพร้อมกัน");
await change(q1(".modal-panel select"), "S:M08");
await click(byText(".modal-panel button", "เติมข้อมูล"));
await waitFor(() => db("select count(*) n from roster").n === 34 * 30, 30000);
ok(true, "bulk fill: 34 people x 30 days = 1,020 roster rows");
await waitFor(() => qa(".rg-cell select").filter((x) => x.value).length === 1020, 20000);
ok(true, "roster grid shows all 1,020 filled cells (read past the 1,000-row page limit)");
await waitFor(() => q1('select[aria-label="SCM_0004 2026-11-12"]'));
await change(q1('select[aria-label="SCM_0004 2026-11-12"]'), "L:OFF");
await waitFor(() => db("select leave_code from roster r join employees e on e.id=r.employee_id where e.emp_code='SCM_0004' and work_date='2026-11-12'")?.leave_code === "OFF");
ok(true, "single cell changed to OFF and saved");
ok(db("select count(*) n from roster where shift_code='M08' and work_mode='OFFICE'").n === 1019 && db("select count(*) n from roster where leave_code is not null and work_mode is not null").n === 0, "work location: M08 days default to Onsite, leave days have no location");
await change(q1('select[aria-label="SCM_0004 2026-11-13"]'), "S:M08|WFH");
await waitFor(() => db("select work_mode from roster r join employees e on e.id=r.employee_id where e.emp_code='SCM_0004' and work_date='2026-11-13'")?.work_mode === "WFH");
ok(q1('select[aria-label="SCM_0004 2026-11-13"]').closest("td").classList.contains("wfh"), "single cell set to M08 WFH: saved and marked in the grid");
await click(byText("button", "เติมหลายช่อง")); await waitFor("เติมตารางกะหลายช่องพร้อมกัน");
await change(qa(".modal-panel select")[0], "S:A15");
await change(qa(".modal-panel select")[1], "WFH");
await change(qa('.modal-panel input[type=number]')[0], "20"); await change(qa('.modal-panel input[type=number]')[1], "21");
await click(byText(".modal-panel button", "ไม่เลือก"));
await click(qa(".modal-panel label.chip").find((l) => l.textContent.includes("SCM_0001") || l.textContent.trim().endsWith(db("select nickname from employees where emp_code='SCM_0001'").nickname)));
await click(qa(".modal-panel input[type=checkbox]").at(-1));
await click(byText(".modal-panel button", "เติมข้อมูล"));
await waitFor(() => db("select count(*) n from roster r join employees e on e.id=r.employee_id where e.emp_code='SCM_0001' and shift_code='A15' and work_mode='WFH' and work_date between '2026-11-20' and '2026-11-21'").n === 2);
ok(true, "bulk fill with location: A15 WFH on 20–21 Nov for one person");
ok(db("select wfh_days, office_days, work_days from report_employees('2026-11-01','2026-11-30') where emp_code='SCM_0004'").wfh_days === 1, "report counts WFH days per person");

// ---------- 4. page assignment ----------
await nav("จัดเพจ");
await waitFor("แอดมินที่เข้างาน");
const setDay = async (d) => { await change(qa('input[type=date]')[0], d); await change(qa('input[type=date]')[1], d); };
await setDay("2026-11-11");
await waitFor(() => text().includes("11 พ.ย. 2569"));
await waitFor(() => qa("select.assignee-add").length > 10);
const firstAdd = qa("select.assignee-add")[0];
const empOpt = [...firstAdd.options].find((o) => o.textContent.startsWith("เมย์"));
await change(firstAdd, empOpt.value);
await waitFor(() => db("select count(*) n from page_assignments").n === 1);
const rowChecks = qa('tbody input[type=checkbox]').slice(1, 4);
for (const c of rowChecks) await click(c);
await waitFor("เลือก 3 เพจ");
await change(q1(".bulk-bar select"), empOpt.value);
await click(byText(".bulk-bar button", "มอบหมาย"));
await waitFor(() => db("select count(*) n from page_assignments").n === 4);
ok(db("select count(*) n from page_assignments where shift_code = 'M08'").n === 4, "4 pages assigned to เมย์ with her shift M08 (single + bulk)");
ok(/4 เพจ/.test(byText(".emp-load", "เมย์")?.textContent || ""), "load panel shows 4 pages for เมย์");
await setDay("2026-11-12");
await waitFor(() => text().includes("12 พ.ย. 2569"));
await click(byText("button", "คัดลอกจาก"));
await waitFor(() => db("select count(*) n from page_assignments where work_date='2026-11-12'").n === 4);
ok(true, "copy from previous day: 4 assignments copied to 12 Nov");
// ---- date range: 20–22 Nov, พิม is off on the 21st ----
sql("reset role; update roster set shift_code = null, leave_code = 'OFF' where work_date = '2026-11-21' and employee_id = (select id from employees where emp_code = 'SCM_0004');");
await change(qa('input[type=date]')[0], "2026-11-20"); await change(qa('input[type=date]')[1], "2026-11-22");
await waitFor("3 วัน");
const rc = qa('tbody input[type=checkbox]').slice(0, 3);
for (const c of rc) await click(c);
await waitFor("เลือก 3 เพจ");
const pimOpt = [...q1(".bulk-bar select").options].find((o) => o.textContent.startsWith("พิม"));
await change(q1(".bulk-bar select"), pimOpt.value);
await click(byText(".bulk-bar button", "มอบหมาย"));
await waitFor(() => db("select count(*) n from page_assignments where work_date between '2026-11-20' and '2026-11-22'").n === 6);
ok(db("select count(*) n from page_assignments where work_date = '2026-11-21'").n === 0, "range 20–22 Nov: 3 pages x พิม = 6 rows, skipping the 21st when she is off");
ok(/2\/3/.test(byText("tbody tr", "พิม")?.textContent || ""), "chip shows พิม covers 2/3 days");
const pimChipX = q1('button[aria-label="นำ พิม ออก"]');
await click(pimChipX);
await waitFor(() => db("select count(*) n from page_assignments where work_date between '2026-11-20' and '2026-11-22'").n === 4);
ok(true, "removing a chip removes that person from the page for the whole range");

// ---------- 5. dashboard ----------
await nav("ภาพรวมผลงาน");
const dates = qa(".date-range input");
await change(dates[0], "2026-11-01"); await change(dates[1], "2026-11-15");
await waitFor("฿16,693,149", 30000);
ok(text().includes("240,540") === false && text().includes("฿16,693,149"), "dashboard: BC total ฿16,693,149 for 1–15 Nov");
ok(qa(".chart-card").length >= 15 && text().includes("อัตราปิดการขาย") && text().includes("ยอด 20% เพจแรก"), `dashboard: ${qa(".chart-card").length} charts across sales, people, pages, workforce`);

// ---------- 6. plan vs actual ----------
await nav("แผน vs ยอดจริง");
const pd = qa(".date-range input");
await change(pd[0], "2026-11-11"); await change(pd[1], "2026-11-12");
await waitFor("ยอดขายบนเพจที่ได้รับมอบหมาย");
await waitFor(() => qa(".tbl tbody tr").length > 5);
ok(byText(".tbl tbody tr", "เมย์") !== undefined, "plan vs actual: rows per person");

// ---------- 7. pages ----------
await nav("ทะเบียนเพจ");
await waitFor("ชื่อที่ยังไม่จับคู่ (0)");
ok(true, "pages: no unmatched names left");
{
  const pname = db("select name from pages where active order by name limit 1").name;
  const tr = qa(".tbl tbody tr").find((r) => [...r.cells].some((c) => c.textContent === pname));
  await click(tr.querySelector('button[aria-label="แก้ไข"]')); await waitFor("ทีมที่ดูแล (เลือกได้หลายทีม");
  for (const c of qa('.team-pick input')) if (c.checked) await click(c);
  await click(q1('input[aria-label="ทีม SCM"]')); await click(q1('input[aria-label="ทีม A"]'));
  await click(byText(".modal-panel button", "บันทึก"));
  await waitFor(() => db(`select array_to_string(teams, ',') t from pages where name='${pname.replace(/'/g, "''")}'`).t === "SCM,A");
  ok(db(`select team from pages where name='${pname.replace(/'/g, "''")}'`).team === "SCM", "page can belong to several teams (SCM + A), first one stays the main team");
  const fsel = qa("select").find((x) => [...x.options].some((o) => o.textContent === "ทั้งหมด") && [...x.options].some((o) => o.value === "A"));
  await change(fsel, "A"); await sleep(50);
  ok(qa(".tbl tbody tr").some((r) => [...r.cells].some((c) => c.textContent === pname)), "team filter finds the page under its second team");
  await change(fsel, "");
}

// ---------- 8. master data: add a shift ----------
await nav("ตั้งค่า กะ");
await waitFor("ประเภทกะ");
await click(byText(".card-head-row button", "เพิ่ม"));
const mi = qa(".modal-panel input");
await change(mi[0], "n22"); await change(mi[1], "กะดึก 22:00–07:00"); await change(mi[2], "22:00"); await change(mi[3], "07:00");
await click(byText(".modal-panel button", "บันทึก"));
await waitFor(() => db("select count(*) n from shift_types where code='N22'").n === 1);
ok(true, "new shift N22 added (code upper-cased)");

// ---------- 9. employees ----------
await nav("พนักงาน");
await waitFor("34 คน");
ok(true, "employees list shows 34");
await click(q1('thead input[aria-label="เลือกทั้งหมด"]'));
await waitFor("เลือก 34 รายการ");
await click(byText(".bulk-bar button", "แก้ไขที่เลือก"));
await waitFor("แก้ไขพนักงานหลายคน");
const bsel = qa(".modal-panel select");
await change(bsel[2], "M08");
await click(byText(".modal-panel button", "บันทึก 34 รายการ"));
await waitFor(() => db("select count(*) n from employees where default_shift = 'M08'").n === 34);
ok(db("select count(distinct team) n from employees").n === 3, "bulk edit: all 34 get default shift M08 in one go, teams untouched");
await nav("ทะเบียนเพจ");
await waitFor("เพจทั้งหมด");
const pchecks = qa('tbody input[type=checkbox]').slice(0, 3);
for (const c of pchecks) await click(c);
await click(byText(".bulk-bar button", "แก้ไขที่เลือก"));
await waitFor("แก้ไขหลายเพจ");
await change(qa(".modal-panel select")[3], "__false");
await click(byText(".modal-panel button", "บันทึก 3 รายการ"));
await waitFor(() => db("select count(*) n from pages where not active").n === 3);
// pages without a team can be filtered and given a team in one go (other teams kept)
{
  const none0 = db("select count(*) n from pages where cardinality(teams) = 0").n;
  await change(q1('select[aria-label="page team filter"]'), "__none"); await sleep(50);
  const rowsN = qa(".tbl tbody tr").length;
  ok(none0 > 0 && rowsN === Math.min(none0, rowsN) && qa(".tbl tbody tr").every((r) => !r.querySelector(".code-chip, .chip")), `filter 'no team yet' lists ${rowsN} of ${none0} pages without a team`);
  const all = q1('thead input[type=checkbox]'); if (all) await click(all);
  await click(byText(".bulk-bar button", "แก้ไขที่เลือก")); await waitFor("เพิ่มทีม (ทีมเดิมยังอยู่)");
  await change(qa(".modal-panel select")[0], "SCM");
  await click(byText(".modal-panel .btn-primary", "บันทึก"));
  await waitFor(() => db("select count(*) n from pages where cardinality(teams) = 0").n < none0);
  ok(true, `bulk 'add team' gave ${none0 - db("select count(*) n from pages where cardinality(teams) = 0").n} team-less pages the SCM team`);
  await change(q1('select[aria-label="page team filter"]'), "");
}
ok(true, "bulk edit: 3 pages switched off at once");

// ---------- 9b. imports with preview: employees, roster (Dec), assignments ----------
await nav("พนักงาน"); await waitFor("34 คน");
await upload(q1('input[type=file]'), "/home/claude/work/templates/1_พนักงาน_นำเข้า.xlsx", "1_พนักงาน.xlsx", "application/octet-stream");
await waitFor("ตรวจสอบก่อนนำเข้าพนักงาน");
ok(text().includes("อัปเดตคนที่มีอยู่แล้ว") && qa(".modal-panel tbody tr").length === 35, "employee import preview: 35 rows listed before saving");
ok(db("select count(*) n from employees where start_date is not null").n === 0, "nothing saved before pressing confirm");
await click(byText(".modal-panel button", "ยืนยันนำเข้า 35 คน"));
await waitFor(() => db("select count(*) n from employees where start_date is not null").n === 5);
ok(true, "employee import saved after confirm (SCM start dates filled)");
await nav("ตารางกะ"); await waitFor("เติมหลายช่อง");
await change(q1('input[type=month]'), "2026-12"); await waitFor("ธันวาคม 2569");
await upload(q1('input[type=file]'), "/home/claude/work/templates/2_ตารางกะ_ธ.ค.2569_นำเข้า.xlsx", "2_ตารางกะ.xlsx", "application/octet-stream");
await waitFor("ตรวจสอบก่อนนำเข้าตารางกะ");
ok(text().includes("ไม่มีแถวที่นำเข้าได้"), "empty roster template: preview says nothing to import (no silent no-op)");
await click(byText(".modal-panel button", "ยกเลิก"));
await nav("จัดเพจ"); await waitFor("แอดมินที่เข้างาน");
await upload(q1('input[type=file]'), "/home/claude/work/templates/3_จัดเพจ_ตัวอย่างจากยอดจริง_15พ.ย._นำเข้า.xlsx", "3_จัดเพจ.xlsx", "application/octet-stream");
await waitFor("ตรวจสอบก่อนนำเข้าการจัดเพจ");
await waitFor("ยืนยันนำเข้า 700 รายการ");
ok(db("select count(*) n from page_assignments where work_date='2026-11-15'").n === 0, "assign preview: 700 rows shown, nothing saved yet");
await click(byText(".modal-panel button", "ยืนยันนำเข้า 700 รายการ"));
await waitFor(() => db("select count(*) n from page_assignments where work_date='2026-11-15'").n === 700, 30000);
await waitFor("15 พ.ย. 2569");
ok(true, "assign import saved 700 rows after confirm and jumped to 15 Nov");

// ---------- 9c. new values in an import file: ask add / use existing / skip ----------
{
  const XLSX = await import("xlsx");
  const save = (f, aoa) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "s"); XLSX.writeFile(wb, f); };
  save("/tmp/new_roster.xlsx", [["รหัสพนักงาน", "ชื่อเล่น", "ชื่อ", "ทีม", "1", "2", "3", "4"], ["SCM_0001", "", "", "", "OUTING", "OFFF", "XYZ", "A15 WFH"]]);
  await nav("ตารางกะ"); await waitFor("เติมหลายช่อง");
  await change(q1('input[type=month]'), "2026-12"); await waitFor("ธันวาคม 2569");
  await upload(q1('input[type=file]'), "/tmp/new_roster.xlsx", "new_roster.xlsx", "application/octet-stream");
  await waitFor("พบรายการใหม่ในไฟล์ 3 รายการ");
  ok(q1('select[aria-label="new OFFF"]').value === "map:OFF" && q1('select[aria-label="new OUTING"]').value === "create:leave_off", "new-items popup: OFFF guessed as typo of OFF, OUTING offered as a new day-off code");
  await change(q1('input[aria-label="name OUTING"]'), "ไปเที่ยวบริษัท");
  await change(q1('select[aria-label="new XYZ"]'), "skip");
  ok(db("select count(*) n from leave_types where code='OUTING'").n === 0, "nothing created before pressing the button");
  await click(byText(".modal-panel button", "เพิ่ม 1 รายการ"));
  await waitFor("ตรวจสอบก่อนนำเข้าตารางกะ");
  ok(db("select is_day_off, name from leave_types where code='OUTING'").is_day_off === true && !!q1(".preview-errors") && text().includes("XYZ"), "OUTING created as a day-off type; XYZ (skip) listed as not imported");
  await click(byText(".modal-panel button", "ยืนยันนำเข้า 3 ช่อง"));
  await waitFor(() => db("select count(*) n from roster r join employees e on e.id=r.employee_id where e.emp_code='SCM_0001' and work_date between '2026-12-01' and '2026-12-04'").n === 3);
  const dec = db("select string_agg(coalesce(shift_code, leave_code) || coalesce(' ' || work_mode, ''), ',' order by work_date) s from roster r join employees e on e.id=r.employee_id where e.emp_code='SCM_0001' and work_date between '2026-12-01' and '2026-12-04'").s;
  ok(dec === "OUTING,OFF,A15 WFH", "roster saved with the new code, the typo mapped to OFF, and the WFH cell: " + dec);

  save("/tmp/new_emp.xlsx", [["รหัสพนักงาน", "ชื่อ", "นามสกุล", "ชื่อเล่น", "ทีม", "สถานะ", "กะประจำ"], ["SCM_0099", "ทดสอบ", "ระบบ", "เทส", "scm", "ฝึกงาน", "A15"]]);
  await nav("พนักงาน"); await waitFor("คน");
  await upload(q1('input[type=file]'), "/tmp/new_emp.xlsx", "new_emp.xlsx", "application/octet-stream");
  await waitFor("พบรายการใหม่ในไฟล์ 2 รายการ");
  ok(q1('select[aria-label="new scm"]').value === "map:SCM" && q1('select[aria-label="new ฝึกงาน"]').value === "create:status", "employee import: team 'scm' guessed as SCM, new status offered");
  await click(byText(".modal-panel button", "เพิ่ม 1 รายการ"));
  await waitFor("ตรวจสอบก่อนนำเข้าพนักงาน");
  await click(byText(".modal-panel button", "ยืนยันนำเข้า 1 คน"));
  await waitFor(() => db("select team, status from employees where emp_code='SCM_0099'")?.status === "ฝึกงาน");
  ok(db("select team from employees where emp_code='SCM_0099'").team === "SCM", "employee saved with team SCM and the new status");

  const pg1 = db("select name from pages order by name limit 1").name;
  save("/tmp/new_asg.xlsx", [["วันที่", "เพจ", "รหัสพนักงาน", "ชื่อเล่น", "กะ"], ["2026-12-05", pg1, "SCM_0001", "", "A15"], ["2026-12-05", "เพจใหม่ทดสอบ", "SCM_0001", "", "A15"]]);
  await nav("จัดเพจ"); await waitFor("แอดมินที่เข้างาน");
  await upload(q1('input[type=file]'), "/tmp/new_asg.xlsx", "new_asg.xlsx", "application/octet-stream");
  await waitFor("พบรายการใหม่ในไฟล์ 1 รายการ");
  await click(byText(".modal-panel button", "เพิ่ม 1 รายการ"));
  await waitFor("ยืนยันนำเข้า 2 รายการ");
  ok(db("select count(*) n from pages where name='เพจใหม่ทดสอบ'").n === 1, "assign import: new page added to the registry from the popup");
  await click(byText(".modal-panel button", "ยืนยันนำเข้า 2 รายการ"));
  await waitFor(() => db("select count(*) n from page_assignments where work_date='2026-12-05'").n === 2);
  ok(true, "assignments on the new page saved");
  // a file with one team replaces only that team's plan for those days
  const before = db("select count(*) filter (where e.team <> 'SCM') o, count(*) filter (where e.team = 'SCM') s from page_assignments a join employees e on e.id=a.employee_id where work_date='2026-11-15'");
  save("/tmp/scm_asg.xlsx", [["วันที่", "เพจ", "รหัสพนักงาน", "ชื่อเล่น", "กะ"], ["2026-11-15", pg1, "SCM_0002", "", "M06"]]);
  await upload(q1('input[type=file]'), "/tmp/scm_asg.xlsx", "scm_asg.xlsx", "application/octet-stream");
  await waitFor("ยืนยันนำเข้า 1 รายการ");
  ok(text().includes("เฉพาะทีม SCM"), "assign import preview says only team SCM is replaced");
  await click(byText(".modal-panel button", "ยืนยันนำเข้า 1 รายการ"));
  await waitFor(() => db("select count(*) filter (where e.team = 'SCM') s from page_assignments a join employees e on e.id=a.employee_id where work_date='2026-11-15'").s === 1);
  ok(db("select count(*) filter (where e.team <> 'SCM') o from page_assignments a join employees e on e.id=a.employee_id where work_date='2026-11-15'").o === before.o && before.o > 0,
    `importing a SCM-only file kept the other teams' ${before.o} assignments on that day`);
}

// ---------- 9d. combined daily page file (one row per campaign) + reconciliation + analysis ----------
await nav("นำเข้ายอดขาย"); await waitFor("ไฟล์ BC export");
await upload(qa('input[type=file]')[1], "/mnt/user-data/uploads/32333779-_____________________________________.xlsx", "รวมข้อมูลรายวัน.xlsx", "application/octet-stream");
await waitFor("ตรวจสอบก่อนนำเข้า", 60000);
ok(text().includes("22 วัน"), "combined campaign-row file: preview shows 22 days");
await click(byText("button", "ยืนยันนำเข้า"));
await waitFor(() => text().includes("นำเข้า รวมข้อมูลรายวัน.xlsx แล้ว"), 120000);
const fb2 = db("select (select count(*) from page_daily where work_date between '2026-11-01' and '2026-11-22') d, (select sum(leads) from page_daily where work_date between '2026-11-01' and '2026-11-22') l, (select sum(sales) from page_daily where work_date between '2026-11-01' and '2026-11-22') s, (select sum(inbox+comment) from page_campaign_daily where work_date between '2026-11-01' and '2026-11-22') ic");
ok(fb2.d === 7830 && fb2.l === 304877 && Math.round(fb2.s) === 24420210 && fb2.ic === 304877, `combined file in DB: ${fb2.d} page-days, ${fb2.l} leads (= Inbox+Comment of all campaigns), ฿${Math.round(fb2.s)}`);

await nav("กระทบยอด"); await waitFor("เพจ-วันที่ไม่ตรง");
await change(qa('input[type=date]')[0], "2026-11-01"); await change(qa('input[type=date]')[1], "2026-11-15");
await waitFor(() => qa('select[aria-label^="reason P|"]').length > 0, 30000);
const firstKey = q1('select[aria-label^="reason P|"]').getAttribute("aria-label").slice(7);
await click(q1(`button[aria-label="detail ${firstKey}"]`)); await waitFor(() => !text().includes("กำลังโหลด…"), 10000);
ok(/· ฿[\d,]+/.test(text()), "recon: row detail lists who sold how much on that page-day");
await change(q1('select[aria-label^="reason P|"]'), "WRONG_SHOP");
await waitFor(() => db(`select reason_code from recon_reviews where key='${firstKey}'`)?.reason_code === "WRONG_SHOP");
ok(true, "recon: a mismatching page-day marked with a reason and saved");
const rp = db("select count(*) filter (where status<>'OK') bad, count(*) n from recon_pages('2026-11-01','2026-11-15')");
ok(rp.n > 4000 && rp.bad > 0 && text().includes("เพจ-วันที่ไม่ตรง"), `recon: ${rp.bad} of ${rp.n} page-days flagged`);
await change(q1('select[aria-label="status filter"]'), "done"); await waitFor(() => qa('select[aria-label^="reason P|"]').length === 1);
ok(true, "recon filter 'ตรวจแล้ว' shows the reviewed item only");

await nav("วิเคราะห์ผลงาน"); await waitFor("ดัชนีเทียบเพจ");
await change(qa('input[type=date]')[0], "2026-11-01"); await change(qa('input[type=date]')[1], "2026-11-15");
await waitFor(() => qa(".tbl tbody tr").length > 20, 30000);
const rpe = db("select count(*) filter (where ranked) r, round(sum(sales_on_leads)/nullif(sum(expected),0),3) ratio from report_people('2026-11-01','2026-11-15')");
ok(rpe.r > 20 && Math.abs(rpe.ratio - 1) < 0.02, `analysis: ${rpe.r} people ranked; page-adjusted index is centred (total actual / expected = ${rpe.ratio})`);
ok(db("select count(*) n from report_people('2026-11-01','2026-11-15') where close_rate between 1 and 100").n > 20 && text().includes("% ปิดการขาย"), "analysis: close rate per person shown");
{
  const ths = qa(".tbl thead th"); const ci = ths.findIndex((t) => t.textContent.startsWith("ยอด BC")); const th = ths[ci];
  const colVals = () => qa(".tbl tbody tr").filter((tr) => tr.cells.length > 1).map((tr) => +tr.cells[ci].textContent.replace(/[^\d.]/g, ""));
  await click(th); await sleep(150);
  const up = colVals(); ok(up.length > 20 && up.every((v, i) => !i || up[i - 1] <= v) && th.textContent.includes("▲"), "sortable table: click header → ascending");
  await click(th); await sleep(150);
  const dn = colVals(); ok(dn.every((v, i) => !i || dn[i - 1] >= v) && th.textContent.includes("▼"), "sortable table: click again → descending");
  await click(th); await sleep(150);
}
await click(q1(".tbl tr.clickable")); await waitFor("— รายเพจ"); await waitFor(() => !text().includes("กำลังโหลด…"), 15000);
ok(qa(".modal-panel tbody tr").length > 0 && text().includes("% ปิดของเพจ"), "analysis: person drill-down lists pages with close rate vs the page's");
await click(q1(".modal-panel .modal-head .icon-btn")); await sleep(100);
await click(byText(".seg-btn", "รายเพจ")); await waitFor("% ปิด");
await click(q1(".tbl tr.clickable")); await waitFor("— รายแอดมิน"); await waitFor(() => !text().includes("กำลังโหลด…"), 15000);
ok(qa(".modal-panel tbody tr").length > 0, "analysis: page drill-down lists each admin's close rate on that page");
await click(q1(".modal-panel .modal-head .icon-btn"));
ok(qa(".tbl tbody tr").length > 300, "analysis per page lists the pages");
await click(byText(".seg-btn", "WFH vs Onsite")); await waitFor("ภายในกะเดียวกันเท่านั้น");
ok(true, "analysis WFH vs Onsite tab renders");
{
  const teamSel = qa("select").find((x) => [...x.options].some((o) => o.textContent === "ทุกทีม"));
  await change(teamSel, "SCM"); await sleep(300);
  await waitFor(() => qa(".tbl tbody tr").length > 0, 15000);
  ok(true, "analysis WFH vs Onsite with a team selected still shows rows");
  await click(byText(".seg-btn", "รายเพจ"));
  await waitFor(() => qa(".tbl tbody tr").length > 0, 15000);
  const n = qa(".tbl tbody tr").length;
  ok(n > 0 && n < 100 && text().includes("แสดงเฉพาะเพจที่ทีมนี้ขายหรือได้รับมอบหมาย"), `analysis pages with team SCM: ${n} pages the team worked on`);
  await change(teamSel, ""); await sleep(300);
}
const ps = db("select * from assignment_plan_stats('2026-11-01','2026-11-30')");
ok(ps.retro === ps.total && ps.total > 0, "assignments entered after their work day are counted as history, not plan");

// ---------- 9e. BC file with order counts replaces the same dates ----------
await nav("นำเข้ายอดขาย"); await waitFor("ไฟล์ BC export");
await upload(qa('input[type=file]')[0], "/mnt/user-data/uploads/1d99010a-BC________________01-11-2026_____15-11-2026.csv", "BC_orders_1-15.csv", "text/csv");
await waitFor("ตรวจสอบก่อนนำเข้า", 60000);
ok(text().includes("ออเดอร์ 74,908") && text().includes("16,693,148.87"), "BC orders file: preview shows sales ฿16,693,148.87 and 74,908 orders");
await click(byText("button", "ยืนยันนำเข้า"));
await waitFor(() => text().includes("นำเข้า BC_orders_1-15.csv แล้ว"), 120000);
const bo = db("select count(*) n, sum(sales) s, sum(orders) o, count(*) filter (where orders is null) nul from sales_bc where work_date between '2026-11-01' and '2026-11-15'");
ok(bo.o === 74908 && Math.round(bo.s * 100) === 1669314887 && bo.nul === 0, `BC orders in DB: ${bo.o} orders, sales unchanged, rows ${bo.n}`);
const rpo = db("select count(*) filter (where order_days = bc_days and bc_days > 0) full_, sum(bc_orders) o from report_people('2026-11-01','2026-11-15')");
ok(rpo.o === 74908 && rpo.full_ > 30, "report: per-person orders are BC's real counts on every day");
const ppo = db("select round(sum(est_orders)) eo, sum(bc_orders) bo from person_page_days('2026-11-01','2026-11-15')");
ok(+ppo.eo === +ppo.bo, "close rate uses real BC orders (estimated orders = BC orders on days that have them)");
const rco = db("select sum(bc_orders) o, count(*) filter (where orders_diff <> 0) d from recon_pages('2026-11-01','2026-11-15')");
ok(rco.o > 70000 && rco.d > 0, `recon: page orders vs BC orders compared (${rco.d} page-days differ)`);

// ---------- 9f. search, scorecard by shift, hourly leads, รายงานเชิงลึก ----------
{
  const e1 = db("select e.id, e.emp_code, e.nickname, e.first_name from employees e join sales_bc s on s.employee_id = e.id where s.work_date between '2026-11-01' and '2026-11-15' group by 1 order by sum(s.sales) desc limit 1");
  const e2 = db("select e.id, e.emp_code from employees e join sales_bc s on s.employee_id = e.id where s.work_date between '2026-11-01' and '2026-11-15' group by 1 order by sum(s.sales) desc offset 1 limit 1");
  await nav("ตารางกะ"); await waitFor("เติมหลายช่อง");
  const all = qa("td.rg-name").length;
  await change(q1('input[aria-label="search roster"]'), e1.emp_code);
  await waitFor(() => qa("td.rg-name").filter((t) => t.textContent.includes(e1.emp_code)).length > 0 && qa("td.rg-name").length < all);
  ok(!qa("td.rg-name").some((t) => t.textContent.includes(e2.emp_code)), `roster search by code ${e1.emp_code} narrows the grid`);
  if (e1.first_name) {
    await change(q1('input[aria-label="search roster"]'), e1.first_name);
    await waitFor(() => qa("td.rg-name").some((t) => t.textContent.includes(e1.emp_code)));
    ok(true, "roster search by first name finds the person");
  }
  await change(q1('input[aria-label="search roster"]'), "");

  await nav("วิเคราะห์ผลงาน"); await waitFor("ดัชนีเทียบเพจ");
  await change(qa('input[type=date]')[0], "2026-11-01"); await change(qa('input[type=date]')[1], "2026-11-15");
  await waitFor(() => qa(".tbl tbody tr").length > 20, 30000);
  await change(q1('input[aria-label="search people"]'), e1.emp_code);
  await waitFor(() => qa(".tbl tbody tr.clickable").length === 1);
  ok(text().includes(e1.nickname), "analysis people search by code leaves one person");
  await click(q1(".tbl tr.clickable")); await waitFor("— รายเพจ"); await waitFor(() => !text().includes("กำลังโหลด…"), 15000);
  await click(byText(".modal-panel button", "เปิดในรายงานเชิงลึก"));
  await waitFor(() => window.location.hash.startsWith("#deep") && text().includes("สัดส่วนยอดขายตามเพจ"), 30000);
  ok(window.location.hash.includes(e1.id) && window.location.hash.includes("from=2026-11-01") && byText(".nav-item.active, .nav-item[aria-current]", "รายงานเชิงลึก") !== undefined,
    "analysis popup → รายงานเชิงลึก opens the person profile with a shareable #deep link");
  ok(text().includes("Conversion รายวัน") && text().includes("แยกตามกะ / WFH / Onsite") && text().includes("ลีดตามเวลาจริง"), "deep person profile: conversion, shift/WFH breakdown, accuracy label");
  const dp = db(`select sum(bc_sales) s from deep_person('2026-11-01','2026-11-15', array['${e1.id}']::uuid[])`);
  ok(text().includes("฿" + Math.round(dp.s).toLocaleString("th-TH")), `deep person total sales matches the database (฿${Math.round(dp.s)})`);

  // compare: add a 2nd person through the picker
  const pick = q1(".deep-pick input");
  await act(async () => { pick.dispatchEvent(new Event("focus", { bubbles: true })); pick.focus(); await sleep(30); });
  await change(pick, e2.emp_code);
  await act(async () => { pick.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await sleep(50); });
  await waitFor("สรุปเปรียบเทียบ", 30000);
  ok(window.location.hash.includes(e2.id) && qa(".deep-chip").length === 2 && text().includes("ยอดขายสะสม"), "deep: picking a 2nd person switches to the overlay comparison");

  // page profile via link
  const pg = db("select page_id from sales_bc where work_date between '2026-11-01' and '2026-11-15' group by 1 order by sum(sales) desc limit 1");
  await act(async () => { window.location.hash = `#deep?mode=page&ids=${pg.page_id}&from=2026-11-01&to=2026-11-15`; window.dispatchEvent(new window.HashChangeEvent("hashchange")); await sleep(50); });
  await waitFor(() => text().includes("ยอดขายรายวันแยกตามแอดมิน") && text().includes("แอดมินในเพจนี้"), 30000);
  ok(text().includes("ลีดเฉลี่ยตามวันในสัปดาห์"), "deep page profile renders (daily, admins stacked, weekday)");

  // shift profile: compares within the team
  const sc = db("select shift_code from roster where work_date between '2026-11-01' and '2026-11-15' and shift_code is not null group by 1 order by count(*) desc limit 1");
  await act(async () => { window.location.hash = `#deep?mode=shift&ids=${sc.shift_code}&from=2026-11-01&to=2026-11-15`; window.dispatchEvent(new window.HashChangeEvent("hashchange")); await sleep(50); });
  await waitFor(() => text().includes(`อันดับในกะ ${sc.shift_code}`) && text().includes("เทียบทุกกะ"), 30000);
  ok(text().includes("ยังไม่มีลีดรายชั่วโมง"), `deep shift profile ${sc.shift_code}: ranking, shift × weekday, hourly empty state`);

  await nav("ภาพรวมผลงาน");
  await waitFor(() => !window.location.hash.startsWith("#deep"));
  ok(true, "leaving รายงานเชิงลึก clears the #deep link");
  // pin the dashboard to November so the test does not depend on today's date
  if (qa('input[type=date]').length >= 2) { await change(qa('input[type=date]')[0], "2026-11-01"); await change(qa('input[type=date]')[1], "2026-11-15"); }
  await waitFor(() => !!q1('select[aria-label="scorecard compare by"]'), 60000);
  await change(q1('select[aria-label="scorecard compare by"]'), "shift");
  await waitFor("กะหลักเดียวกัน");
  ok(text().includes("กะหลัก"), "scorecard: compare within the same main shift");
  await change(q1('input[aria-label="scorecard search"]'), e1.emp_code);
  await sleep(100);
  ok(qa("#scorecard tbody tr").length >= 1 && qa("#scorecard tbody tr").length <= 3, "scorecard search by code");
}
// hourly leads: shift-based split, night hours go to the next shift to start
{
  const pg = db("select page_id, work_date from person_page_days('2026-11-10','2026-11-10') group by 1,2 having count(distinct employee_id) > 1 limit 1");
  const pd = db(`select raw_page_name, batch_id from page_daily where page_id='${pg.page_id}' and work_date='${pg.work_date}' limit 1`); const raw = pd.raw_page_name;
  const before = db(`select round(sum(est_leads)) l, count(*) filter (where lead_basis='hourly') h from person_page_days('${pg.work_date}','${pg.work_date}') where page_id='${pg.page_id}'`);
  sql(`reset role; insert into public.page_hourly (batch_id, work_date, raw_page_name, hour, leads) values ('${pd.batch_id}', '${pg.work_date}', '${raw.replace(/'/g, "''")}', 2, 10), ('${pd.batch_id}', '${pg.work_date}', '${raw.replace(/'/g, "''")}', 10, 20);`);
  const after = db(`select round(sum(est_leads)) l, count(*) filter (where lead_basis='hourly') h from person_page_days('${pg.work_date}','${pg.work_date}') where page_id='${pg.page_id}'`);
  ok(+after.l === +before.l && after.h > 0 && before.h === 0, `hourly leads: same page total (${after.l}), now split by shift hours`);
  sql(`reset role; delete from public.page_hourly where work_date='${pg.work_date}';`);
}

// ---------- 9g. automatic page assignment ----------
{
  await nav("จัดเพจ"); await waitFor("ลีดเฉลี่ย/วัน");
  await change(q1('input[aria-label="ตั้งแต่วันที่"]'), "2026-11-16"); await change(q1('input[aria-label="ถึงวันที่"]'), "2026-11-17");
  await waitFor(() => qa(".grade-chip").length > 50, 30000);
  ok(qa(".grade-chip:not(.none)").length > 50, "page table shows grades A–D");

  // settings: grades
  await click(byText("button", "ตั้งค่าการจัด")); await waitFor("เกรดรายเพจ", 30000);
  const distA = +qa(".modal-panel table")[1].rows[1].cells[2].textContent;
  await change(q1('input[aria-label="gw sales"]'), "40");
  await waitFor(() => text().includes("น้ำหนักรวมต้องเท่ากับ 100%"));
  ok(byText(".modal-panel button", "บันทึกเกณฑ์").disabled, "grade weights not 100% → cannot save");
  await change(q1('input[aria-label="gw leads"]'), "15");
  await change(q1('input[aria-label="gs A"]'), "20");
  await waitFor(() => +qa(".modal-panel table")[1].rows[1].cells[2].textContent > distA);
  dump("grade");
  ok(text().includes("เพจจะเปลี่ยนเกรด"), "live preview: raising A share shows more A pages and how many change");
  await click(byText(".modal-panel button", "บันทึกเกณฑ์"));
  await waitFor(() => db("select value->'weights'->>'sales' s from assign_settings where key='grading'")?.s === "40");
  ok(db("select count(*) n from assign_settings_log where key='grading'").n === 1, "grading saved (weights sales 40 / leads 15, A 20%) and logged");
  await waitFor(() => !!q1('select[aria-label^="lock "]'), 30000);
  const lockSel = q1('select[aria-label^="lock "]'); const lockedName = lockSel.getAttribute("aria-label").slice(5);
  await change(lockSel, "A");
  await waitFor(() => db(`select count(*) n from page_grade_locks l join pages p on p.id=l.page_id where p.name='${lockedName.replace(/'/g, "''")}' and grade='A'`).n === 1);
  ok(true, "grade locked by hand");
  // capacity
  await click(byText(".modal-panel .seg-btn", "ความจุต่อคน")); await waitFor("ค่าแนะนำจากข้อมูล", 30000);
  ok(/\d{3} \/ \d{3}/.test(text()) && text().includes("ความเชื่อมั่น"), "capacity: recommendation with confidence");
  await change(q1('select[aria-label="cap level"]'), "strict");
  await click(byText(".modal-panel button", "บันทึก"));
  await waitFor(() => db("select value->>'level' l from assign_settings where key='capacity'")?.l === "strict");
  await waitFor("ประวัติการเปลี่ยน", 20000);
  dump("cap");
  ok(text().includes("เข้มงวด"), "capacity level saved and shown in the change history");
  // admin: turn a basic logic off
  await click(byText(".modal-panel .seg-btn", "ลอจิกที่เปิดใช้")); await waitFor(() => !!q1('input[aria-label="logic fit"]'));
  await click(q1('input[aria-label="logic fit"]'));
  await click(byText(".modal-panel button", "บันทึก"));
  await waitFor(() => db("select value->>'fit' f from app_settings where key='assign_logics'")?.f === "false");
  ok(true, "admin turned the 'fit' logic off");
  await click(q1(".modal-panel .modal-head .icon-btn")); await sleep(100);

  // auto assign
  await click(byText("button", "จัดอัตโนมัติ")); await waitFor("สร้างร่าง", 60000);
  ok(!text().includes("คนเก่งเพจไหนอยู่เพจนั้น") && text().includes("เกลี่ยภาระให้เท่ากัน"), "disabled logic is not offered");
  await click(byText(".modal-panel button", "สร้างร่าง"));
  await waitFor("ร่างนี้ · เกลี่ยภาระให้เท่ากัน", 30000);
  ok(text().includes("ยอดขายคาดการณ์") && text().includes("ภาระรายคน") && text().includes("ความเชื่อมั่น"), "draft: summary, forecast and per-person load");
  await click(q1('.aa-logic input[value="perf"]'));
  await click(byText(".modal-panel button", "สร้างร่างใหม่"));
  await waitFor("ร่างก่อนหน้า · เกลี่ยภาระให้เท่ากัน", 30000);
  ok(text().includes("ร่างนี้ · ตามประสิทธิภาพ"), "two drafts side by side with the current plan");
  dump("draft");
  const pinBtn = q1('button[aria-label^="pin "]'); const pinLabel = pinBtn.getAttribute("aria-label");
  await click(pinBtn);
  await click(q1('.aa-logic input[value="balance"]'));
  await click(byText(".modal-panel button", "สร้างร่างใหม่")); await sleep(300);
  await waitFor(() => !!q1(`button[aria-label="${pinLabel}"]`) && q1(`button[aria-label="${pinLabel}"]`).closest(".assignee").classList.contains("pinned"));
  ok(true, "locked pair (person + page) survives a new draft");
  // matching pages to people: split by the page registry (default, all teams), one team only, split + team-less pages, mixed
  {
    const empTeam = Object.fromEntries(db("select json_agg(json_build_array(id, team)) j from employees").j);
    const pageTeams = Object.fromEntries(db("select json_agg(json_build_array(id, teams)) j from pages").j);
    const teamCodes = db("select json_agg(code) j from teams").j;
    ok(qa(".aa-team-chips .sx-chip.on").length === teamCodes.length && text().includes("เพจของทีมไหน ให้คนทีมนั้นดูแลเท่านั้น"), "default: every team chosen, split by the page registry, explained in plain words");
    const own0 = Object.fromEntries((window.__aaLast?.plan || []).map((p) => [p.id, p.owner]));
    const r0 = (window.__aaLast?.rows || []).filter((x) => !x.fixed);
    ok(r0.length > 0 && r0.every((x) => own0[x.page_id] && own0[x.page_id].split("+").includes(empTeam[x.employee_id])), `default draft: every page went to its own team's staff (${r0.length} placements)`);
    for (const c of teamCodes) if (c !== "SCM") await click(q1(`button[aria-label="aa team ${c}"]`));
    window.__aaLast = null; await click(byText(".modal-panel button", "สร้างร่าง")); await waitFor(() => window.__aaLast?.rows?.length > 0, 30000);
    const r1 = window.__aaLast.rows.filter((x) => !x.fixed);
    ok(r1.every((x) => empTeam[x.employee_id] === "SCM" && (pageTeams[x.page_id] || []).includes("SCM")), `team SCM only: ${r1.length} placements, SCM staff on SCM pages`);
    await click(byText(".modal-panel .seg-btn", "จัดรวม ไม่แยกทีม"));
    window.__aaLast = null; await click(byText(".modal-panel button", "สร้างร่าง")); await waitFor(() => window.__aaLast?.rows?.length > 0, 30000);
    ok(text().includes("ไม่ดูทีมในทะเบียนเพจ"), "mixed mode explained and drafted");
    await click(byText(".modal-panel .seg-btn", "แยกตามทีม + เพจที่ยังไม่มีทีม"));
    await click(byText(".aa-team-chips .sidebar-link-btn", "เลือกทุกทีม"));
    window.__aaLast = null; await click(byText(".modal-panel button", "สร้างร่าง")); await waitFor(() => window.__aaLast?.rows?.length > 0, 30000);
    ok(!!q1(".aa-lock") && q1(".aa-lock").textContent.includes("ล็อก"), "lock buttons are labelled");
  }
  // mixed formula, saved
  await click(byText(".modal-panel .seg-btn", "สูตรผสม"));
  await change(q1('input[aria-label="formula name"]'), "สูตรทดสอบ");
  await change(q1('input[aria-label="weight cont"]'), "80");
  await click(byText(".modal-panel button", "บันทึกสูตร"));
  await waitFor(() => db("select count(*) n from assign_formulas where name='สูตรทดสอบ'").n === 1);
  ok(db("select (params->'weights'->>'cont')::int c from assign_formulas").c === 80, "mixed formula saved with its weights");
  await click(byText(".modal-panel button", "สร้างร่างใหม่"));
  await waitFor("ร่างนี้ · สูตรทดสอบ", 30000);
  await click(byText(".modal-panel button", "บันทึกแผนนี้"));
  await waitFor(() => db("select count(*) n from assign_runs").n === 1, 60000);
  await waitFor(() => !q1(".modal-panel"), 60000);
  const run = db("select r.rows_count, r.method, (select count(*) from page_assignments a where a.run_id = r.id) n, (r.forecast->>'sales')::numeric s from assign_runs r");
  ok(run.n === run.rows_count && run.n > 100 && run.method === "สูตรทดสอบ" && run.s > 0, `plan saved: ${run.n} rows linked to the run, forecast ฿${Math.round(run.s)}`);
  const bad = db("select count(*) n from page_assignments a left join roster r on r.employee_id=a.employee_id and r.work_date=a.work_date where a.run_id is not null and r.shift_code is null").n;
  ok(bad === 0, "every automatically assigned admin works that day");
  const unc = db("select count(*) n from pages p cross join (values ('2026-11-16'::date),('2026-11-17')) d(dt) where p.active and not exists (select 1 from page_assignments a where a.page_id=p.id and a.work_date=d.dt)").n;
  ok(unc === 0, "every active page has an admin on both days");
  // manual mode: live summary
  await waitFor(() => !!q1('button[aria-label="summary toggle"]'), 30000);
  await click(q1('button[aria-label="summary toggle"]'));
  await waitFor(() => text().includes("ยอดคาดการณ์ ฿"), 30000);
  ok(true, "manual mode: summary and forecast of the current plan");
  dump("assign");
  // plan vs actual: saved runs listed
  await nav("แผน vs ยอดจริง");
  await change(qa('input[type=date]')[0], "2026-11-14"); await change(qa('input[type=date]')[1], "2026-11-20");
  await waitFor("แผนที่บันทึกจากการจัดอัตโนมัติ", 30000);
  ok(text().includes("สูตรทดสอบ"), "plan vs actual lists the saved plan with its forecast");
}

// ---------- 10. admin: add a 2nd Supervisor, a new role, approve a self sign-up ----------
await nav("ผู้ดูแลระบบ");
await waitFor("บทบาทและสิทธิ์");
await click(byText("button", "เพิ่มผู้ใช้"));
await waitFor("รหัสผ่านเริ่มต้น");
let mi2 = qa(".modal-panel input");
await change(mi2[0], "Sup2@Company.co.th"); await change(mi2[1], "ซุป ทีม B"); await change(mi2[2], "temp1234");
ok(q1(".modal-panel select").value === "SUP", "add-user form defaults to the Supervisor role");
await click(byText(".modal-panel button", "เพิ่มผู้ใช้"));
await waitFor(() => db("select role, active, display_name from profiles where email = 'sup2@company.co.th'")?.role === "SUP");
const sup2 = db("select id, active, display_name, permissions from profiles where email = 'sup2@company.co.th'");
ok(sup2.active && sup2.display_name === "ซุป ทีม B" && sup2.permissions.manageRoster && !sup2.permissions.manageUsers, "2nd Supervisor added from the app: active, Supervisor permissions, not admin");
await click(byText(".org-tab", "บทบาทและสิทธิ์"));
await click(byText("button", "เพิ่มบทบาท"));
await waitFor("รหัสบทบาท");
mi2 = qa(".modal-panel input[type=text], .modal-panel input:not([type])");
await change(mi2[0], "tl"); await change(mi2[1], "หัวหน้าทีม");
const permBoxes = qa(".modal-panel input[type=checkbox]");
await click(permBoxes[1]); await click(permBoxes[2]);   // จัดตารางกะ + จัดเพจ
await click(byText(".modal-panel button", "บันทึก"));
await waitFor(() => db("select permissions from roles where code = 'TL'")?.permissions?.managePages === true);
ok(db("select permissions from roles where code='TL'").permissions.manageSales === false, "custom role TL (หัวหน้าทีม): roster + pages only");
const walk = sql("reset role; insert into auth.users (id, email) values ('55555555-5555-5555-5555-555555555555', 'walkin@x.com');");
ok(walk.error && db("select count(*) n from profiles where email='walkin@x.com'").n === 0, "sign-up without being added by the admin is refused");

// ---------- 10b. staff accounts (admin) + staff self-service ----------
const thbS = (v) => (Number(v) || 0).toLocaleString("th-TH", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const asRoot = (q) => sql(`reset role; select to_json(x) from (${q}) x;`).data;
await nav("ผู้ดูแลระบบ"); await waitFor("ผู้ใช้งาน (");
await click(byText(".org-tab", "ผู้ใช้งาน (")); await waitFor("สร้างบัญชีพนักงาน");
await click(byText("button", "สร้างบัญชีพนักงาน")); await waitFor("พนักงานที่ทำงานอยู่และยังไม่มีบัญชี");
await change(q1(".modal-panel select"), "SCM");
await waitFor(() => /สร้างบัญชี [1-9]\d* คน/.test(byText(".modal-panel .btn-primary", "สร้างบัญชี")?.textContent || ""));
const nScm = asRoot("select count(*) n from employees e join employee_statuses s on s.name=e.status and s.is_active where e.team='SCM'").n;
await click(byText(".modal-panel .btn-primary", "สร้างบัญชี"));
await waitFor("สร้างบัญชีพนักงานแล้ว", 60000);
const credRows = qa(".modal-panel tbody tr").map((tr) => [...tr.cells].map((c) => c.textContent));
const cred = credRows.find((r) => r[0] === "SCM_0001");
ok(credRows.length === nScm && cred && /^[A-Za-z0-9]{10}$/.test(cred[2]), `admin created ${credRows.length} SCM staff accounts with random 10-character passwords`);
const au = asRoot(`select u.encrypted_password = crypt('${cred[2]}', u.encrypted_password) pw, u.email_confirmed_at is not null conf, u.confirmation_token = '' tok, p.role, e.emp_code
  from auth.users u join profiles p on p.id=u.id join employees e on e.id=p.employee_id where u.email='scm_0001@salechat.staff'`);
ok(au?.pw && au.conf && au.tok && au.role === "STAFF" && au.emp_code === "SCM_0001", "staff login = scm_0001@salechat.staff, bcrypt password, confirmed, linked to SCM_0001");
ok(text().includes("รหัสผ่านแสดงครั้งเดียว"), "credentials shown once with a warning");
await click(byText(".modal-panel button", "เก็บแล้ว ปิด"));
// reset one password from the user editor
await click(byText(".seg-btn", "บัญชีพนักงาน"));
await waitFor(() => qa(".tbl tbody tr").length === nScm);
const rowS = qa(".tbl tbody tr").find((tr) => tr.cells[0].textContent === "SCM_0002");
await click(rowS.querySelector('button[aria-label="แก้ไขผู้ใช้"]'));
await click(byText(".modal-panel button", "รีเซ็ตรหัสผ่าน"));
await waitFor("รหัสผ่านใหม่");
const newPw = qa(".modal-panel tbody tr")[0].cells[2].textContent;
ok(asRoot(`select encrypted_password = crypt('${newPw}', encrypted_password) ok from auth.users where email='scm_0002@salechat.staff'`).ok, "admin reset a staff password (new random password works)");
await click(byText(".modal-panel button", "เก็บแล้ว ปิด"));
const staffId = asRoot("select id from profiles where email='scm_0001@salechat.staff'").id;
const nAdmin = asRoot("select count(*) n from profiles").n;

// news written by the admin: one for everyone (important), one for team A only
await nav("ข่าวสาร / คลังความรู้"); await waitFor("ยังไม่มีประกาศ");
await click(byText("button", "เขียนประกาศ"));
await change(q1('input[aria-label="news title"]'), "ประกาศวันหยุดปีใหม่");
await rt("news body", "<p>บริษัทหยุด <strong>31 ธ.ค. – 1 ม.ค.</strong></p><p>กะวันที่ 2 ม.ค. เข้าตามปกติ</p>");
await click(q1('input[aria-label="news important"]'));
await click(byText(".modal-panel .btn-primary", "ส่งประกาศ"));
await waitFor(() => asRoot("select count(*) n from announcements").n === 1);
await click(byText("button", "เขียนประกาศ"));
await change(q1('input[aria-label="news title"]'), "เฉพาะทีม A: ประชุมพรุ่งนี้");
await change(q1('select[aria-label="news audience"]'), "teams");
await click(q1('input[aria-label="team A"]'));
await click(byText(".modal-panel .btn-primary", "ส่งประกาศ"));
await waitFor(() => asRoot("select count(*) n from announcements").n === 2);
await waitFor("อ่านแล้ว 0 /");
ok(asRoot("select audience, teams from announcements where title like 'เฉพาะทีม A%'").teams[0] === "A", "admin wrote 2 announcements (everyone + team A only) with read counters");
await click(byText(".org-tab", "คลังความรู้")); await waitFor("ยังไม่มีบทความ");
// categories are created in advance (CMS style)
await click(byText(".kb-subtabs button", "หมวดหมู่")); await waitFor("ยังไม่มีหมวดหมู่");
for (const [nm, ds] of [["สคริปต์แชท", "วิธีตอบแชทลูกค้า"], ["คู่มือ", ""], ["ลบทิ้ง", ""]]) {
  await click(byText("button", "เพิ่มหมวดหมู่"));
  await change(q1('input[aria-label="category name"]'), nm); await change(q1('input[aria-label="category description"]'), ds);
  await click(byText(".modal-panel .btn-primary", "บันทึก"));
  await waitFor(() => asRoot(`select count(*) n from kb_categories where name='${nm}'`).n === 1);
}
await click(q1('button[aria-label="แก้ไขหมวด ลบทิ้ง"]')); await click(byText(".modal-panel .btn-ghost", "ลบหมวด"));
await waitFor(() => asRoot("select count(*) n from kb_categories").n === 2);
ok(asRoot("select string_agg(name, ',' order by sort_order) s from kb_categories").s === "สคริปต์แชท,คู่มือ", "categories created in advance, in order; an empty one deleted");
await click(byText(".kb-subtabs button", "บทความ"));
await click(byText("button", "เพิ่มบทความ"));
await waitFor(() => !!q1('input[aria-label="kb title"]'));
await change(q1('input[aria-label="kb title"]'), "สคริปต์ตอบเรื่องการรับประกัน");
ok(qa(".kb-catpick .sx-chip").some((c) => c.textContent === "สคริปต์แชท") && qa(".kb-catpick .sx-chip").some((c) => c.textContent === "คู่มือ"), "the editor offers the categories made in advance");
await click(byText(".kb-catpick .sx-chip", "สคริปต์แชท"));
await rt("kb body", "<h2>การรับประกัน</h2><p>รับประกัน 1 ปี</p><p>เคลมผ่านไลน์ร้าน</p><script>alert(1)</script><iframe src=\"https://evil.example/x\"></iframe>");
// toolbar: embed a YouTube clip and a picture from a Google Drive link
await act(async () => { window.__rt["kb body"].commands.focus("end"); });
await click(q1('button[aria-label="ฝังวิดีโอ / สไลด์จากลิงก์"]'));
await change(q1('input[aria-label="rt video url"]'), "https://example.com/not-a-video");
await click(byText(".rt-ask .btn-primary", "แทรก")); await waitFor("รองรับลิงก์ YouTube");
await change(q1('input[aria-label="rt video url"]'), "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10");
await click(byText(".rt-ask .btn-primary", "แทรก"));
await click(q1('button[aria-label="แทรกรูปจากลิงก์"]'));
await change(q1('input[aria-label="rt image url"]'), "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view?usp=sharing");
await change(q1('input[aria-label="rt image caption"]'), "รูปตัวอย่าง");
await click(byText(".rt-ask .btn-primary", "แทรก"));
await act(async () => { window.__rt["kb body"].chain().focus("end").insertContent("<p>ข้อควรรู้ก่อนเคลม</p>").run(); });
await click(q1('button[aria-label="กล่องเน้นข้อความ"]'));
await act(async () => { window.__rt["kb body"].chain().focus("end").insertContent("<p></p>").run(); });
await click(q1('button[aria-label="แทรกตาราง"]'));
ok(!!q1(".rt-context") && q1(".rt-context").textContent.includes("ตาราง"), "table tools appear while the cursor is in a table");
await change(q1('input[aria-label="kb link"]'), "javascript:alert(1)");
await click(byText(".modal-panel .btn-primary", "บันทึก"));
await waitFor("ลิงก์ต้องขึ้นต้นด้วย https://");
await change(q1('input[aria-label="kb link"]'), "https://example.com/warranty");
await click(byText(".modal-panel .btn-primary", "บันทึก"));
await waitFor(() => asRoot("select count(*) n from kb_articles").n === 1);
await click(byText("button", "เพิ่มบทความ"));
await change(q1('input[aria-label="kb title"]'), "ทีม A เท่านั้น: โปรโมชันลับ");
await click(byText(".modal-panel .btn-primary", "บันทึก")); await waitFor("เลือกหมวดหมู่");
await click(byText(".kb-catpick .sx-chip", "สคริปต์แชท"));
await change(q1('select[aria-label="kb audience"]'), "teams");
await click(q1('input[aria-label="kb team A"]'));
await click(byText(".modal-panel .btn-primary", "บันทึก"));
await waitFor(() => asRoot("select count(*) n from kb_articles").n === 2);
{
  const body = asRoot("select body from kb_articles where title like 'สคริปต์%'").body;
  ok(body.includes("youtube-nocookie.com/embed/dQw4w9WgXcQ") && body.includes("drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQrStUv") && body.includes("<h2") && body.includes("rt-fig") && body.includes("รูปตัวอย่าง") && body.includes('rt-callout') && body.includes("<table"), "editor: headings, YouTube clip, Drive picture with caption, callout box and table");
  ok(!body.includes("evil.example") && !body.includes("<script"), "editor drops scripts and iframes from other sites");
}
// a PDF (PowerPoint saved as PDF)
{
  const { PDFDocument } = await import("pdf-lib");
  const pd = await PDFDocument.create(); pd.addPage([400, 300]); pd.addPage([400, 300]);
  fs.writeFileSync("/tmp/kb_test.pdf", await pd.save());
}
await click(byText("button", "เพิ่มบทความ"));
await click(byText(".modal-panel .seg-btn", "อัปโหลด PDF / PowerPoint"));
fs.writeFileSync("/tmp/notes.pptx", "not a pdf");
await upload(q1('input[aria-label="kb pdf"]'), "/tmp/notes.pptx", "notes.pptx", "application/vnd.ms-powerpoint");
ok(text().includes("รองรับเฉพาะไฟล์ PDF"), "a .pptx file is refused with a hint to save it as PDF");
await upload(q1('input[aria-label="kb pdf"]'), "/tmp/kb_test.pdf", "คู่มือสินค้า.pdf", "application/pdf");
ok(q1('input[aria-label="kb title"]').value === "คู่มือสินค้า", "PDF picked: title filled from the file name");
await click(byText(".kb-catpick .sx-chip", "หมวดใหม่")); await change(q1('input[aria-label="kb new category"]'), "  สคริปต์แชท "); await click(byText(".kb-newcat button", "เพิ่ม"));
await sleep(100);
ok(asRoot("select count(*) n from kb_categories").n === 2 && q1(".kb-catpick .sx-chip.on")?.textContent === "สคริปต์แชท", "typing an existing category name re-uses it (no near-duplicate categories)");
await click(byText(".kb-catpick .sx-chip", "คู่มือ"));
await click(byText(".modal-panel .btn-primary", "บันทึก"));
await waitFor(() => asRoot("select count(*) n from kb_articles").n === 3);
{
  const k = asRoot("select kind, file_path, file_name, file_size from kb_articles where kind='pdf'");
  ok(k.file_name === "คู่มือสินค้า.pdf" && k.file_size > 100 && asRoot(`select count(*) n from storage.objects where bucket_id='kb-files' and name='${k.file_path}'`).n === 1, "PDF uploaded to the private kb-files bucket and linked to the article");
}
ok(true, "knowledge library: articles saved (everyone + one team + PDF), unsafe link refused");
await click(byText(".kb-subtabs button", "หมวดหมู่"));
await click(q1('button[aria-label="แก้ไขหมวด คู่มือ"]')); await change(q1('input[aria-label="category name"]'), "คู่มือสินค้า");
await click(byText(".modal-panel .btn-primary", "บันทึก"));
await waitFor(() => asRoot("select category from kb_articles where kind='pdf'").category === "คู่มือสินค้า");
ok(true, "renaming a category renames it on its articles");
await click(q1('button[aria-label="แก้ไขหมวด คู่มือสินค้า"]')); await click(byText(".modal-panel .btn-ghost", "ย้ายบทความแล้วลบหมวด")); await waitFor("เลือกหมวดที่จะย้ายบทความไปก่อน");
await change(q1('select[aria-label="move articles to"]'), asRoot("select id from kb_categories where name='สคริปต์แชท'").id);
await click(byText(".modal-panel .btn-ghost", "ย้ายบทความแล้วลบหมวด"));
await waitFor(() => asRoot("select count(*) n from kb_categories").n === 1);
ok(asRoot("select count(*) n from kb_articles where category='สคริปต์แชท'").n === 3, "deleting a category with articles moves them to another one first");
await click(q1('button[aria-label="บทเรียนในหมวด สคริปต์แชท"]')); await waitFor(() => qa(".kb-lessons li").length === 3);
await click(q1('button[aria-label="เลื่อน คู่มือสินค้า ขึ้น"]'));
await waitFor(() => asRoot("select string_agg(title, '|' order by position) s from kb_articles").s.split("|")[1] === "คู่มือสินค้า");
ok(true, "lessons can be re-ordered inside a category");
await click(byText(".kb-subtabs button", "บทความ"));
await waitFor(() => qa(".kb-grid .kb-card").length === 3); dump("kbadmin");
ok(!!qa(".kb-card").find((c) => c.textContent.includes("สคริปต์ตอบ"))?.querySelector(".kb-cover img[src*='drive.google.com/thumbnail']") && !!qa(".kb-card").find((c) => c.textContent.includes("คู่มือสินค้า"))?.querySelector(".kb-tag.pdf"), "card grid with covers (first picture of the article) and a PDF tag");

// commission plans: tiered for team SCM, flat override for SCM_0002
await nav("ค่าคอม / เป้ายอดขาย"); await waitFor("ประมาณการ");
await click(byText(".org-tab", "ตั้งค่าแผน")); await waitFor("ยังไม่มีแผน");
await click(byText("button", "สร้างแผน"));
await change(q1('input[aria-label="plan name"]'), "ขั้นบันได SCM");
await change(q1('input[aria-label="sample sales"]'), "300000");
ok(q1(".comm-preview").textContent.includes("฿3,000"), "editor preview: 300,000 at 1% (whole) = ฿3,000");
await change(q1('select[aria-label="tier mode"]'), "marginal");
ok(q1(".comm-preview").textContent.includes("ค่าคอม ฿1,000"), "editor preview: marginal 200k–300k at 1% = ฿1,000");
await change(q1('select[aria-label="tier mode"]'), "whole");
await click(byText(".modal-panel .btn-primary", "บันทึกแผน"));
await waitFor(() => asRoot("select count(*) n from commission_plans").n === 1);
await click(byText("button", "สร้างแผน"));
await change(q1('input[aria-label="plan name"]'), "คงที่ 1.5%");
await click(byText(".modal-panel .seg-btn", "คงที่ (%)"));
await change(q1('input[aria-label="flat rate"]'), "1.5");
await click(byText(".modal-panel .btn-primary", "บันทึกแผน"));
await waitFor(() => asRoot("select count(*) n from commission_plans").n === 2);
const planT = asRoot("select id from commission_plans where kind='tiered'").id, planF = asRoot("select id from commission_plans where kind='flat'").id;
await waitFor(() => [...(q1('select[aria-label="team plan SCM"]')?.options || [])].length === 3);
await change(q1('select[aria-label="team plan SCM"]'), planT);
await waitFor(() => asRoot("select count(*) n from commission_targets where team='SCM'").n === 1);
await change(q1('select[aria-label="override employee"]'), asRoot("select id from employees where emp_code='SCM_0002'").id);
await change(q1('select[aria-label="override plan"]'), planF);
await click(byText(".aa-conds button", "เพิ่ม"));
await waitFor(() => asRoot("select count(*) n from commission_targets where employee_id is not null").n === 1);
ok(asRoot("select flat_rate, kind from commission_plans where id='" + planF + "'").flat_rate == 1.5, "2 plans saved (tiered + flat 1.5%), team plan + one personal override");
await click(byText(".org-tab", "ประมาณการ"));
await change(q1('input[aria-label="commission month"]'), "2026-11");
await waitFor(() => qa(".tbl tbody tr").length > 5, 20000);
const cr = asRoot("select emp_code, plan_name, commission, projected_commission from commission_report('2026-11-01', null) where emp_code='SCM_0002'");
const cr1 = asRoot("select sales, commission from commission_report('2026-11-01', null) where emp_code='SCM_0001'");
const row2 = qa(".tbl tbody tr").find((r) => r.textContent.includes("SCM_0002"));
ok(cr.plan_name === "คงที่ 1.5%" && row2.textContent.includes("฿" + thbS(cr.commission)), `estimate: SCM_0002 uses the personal flat plan (฿${thbS(cr.commission)})`);
const expect1 = Number(cr1.sales) >= 400000 ? Number(cr1.sales) * 0.015 : Number(cr1.sales) >= 200000 ? Number(cr1.sales) * 0.01 : 0;
ok(Math.abs(expect1 - Number(cr1.commission)) < 0.01, `tiered maths: sales ฿${Math.round(cr1.sales)} → ฿${Number(cr1.commission).toFixed(2)}`);
dump("commission");
await click(byText(".org-tab", "เป้ายอดขาย")); await waitFor("เป้าของแต่ละทีม");
await change(q1('input[aria-label="team target SCM"]'), "400000"); await change(q1('input[aria-label="team conv SCM"]'), "30");
await change(q1('input[aria-label="person target SCM_0001"]'), "500000");
ok(text().includes("มีการแก้ไข 2 รายการที่ยังไม่บันทึก"), "targets: edits wait for one save button");
await click(byText(".btn-primary", "บันทึกทั้งหมด"));
await waitFor(() => asRoot("select count(*) n from sales_targets").n === 2);
const tgs = asRoot("select string_agg(e.emp_code || ':' || t.target_sales || ':' || t.source, ',' order by e.emp_code) s from _target_rows(date_trunc('month', current_date)::date, null, 'SCM') t join employees e on e.id=t.employee_id where e.emp_code in ('SCM_0001','SCM_0002')").s;
ok(tgs === "SCM_0001:500000:person,SCM_0002:400000:team", `targets: team 400k for SCM, personal 500k for SCM_0001 (${tgs})`);

// staff signs in
await act(async () => { root.unmount(); });
setUid(staffId);
const rootT = createRoot(document.getElementById("root"));
await act(async () => { rootT.render(React.createElement(App)); });
await waitFor("ผลงานของฉัน", 30000);
ok(!q1(".sidebar") && !byText(".nav-item", "ตารางกะ"), "staff account opens the staff view only (no manager menus)");
ok(!!q1(".staff-watermark") && q1(".staff-watermark").textContent.includes("SCM_0001"), "watermark with the employee code on screen");
await waitFor(() => !!q1(".news-pop"), 20000);
ok(q1(".news-pop").textContent.includes("ประกาศวันหยุดปีใหม่") && q1(".news-pop").textContent.includes("กะวันที่ 2 ม.ค."), "important announcement pops up on sign-in");
await click(byText(".news-pop button", "รับทราบ"));
await waitFor(() => asRoot("select count(*) n from announcement_reads").n === 1);
ok(!q1(".news-pop"), "acknowledged: pop-up closed and the read is recorded");
await click(byText(".staff-tab", "ข่าวสาร")); await waitFor("ประกาศวันหยุดปีใหม่");
ok(!text().includes("เฉพาะทีม A"), "team-A announcement is not shown to a SCM employee");
await click(byText(".staff-tab", "หน้าแรก")); await waitFor("ยอดขายสะสม");
ok(text().includes("กะ 7 วันข้างหน้า") && text().includes("7 วันที่ผ่านมา") && !!q1(".sx-hero"), "home: today card, month stats, last 7 days and next shifts");
ok(q1(".sx-hero-kpis").textContent.includes("ค่าคอมสะสม") && q1(".sx-hero-kpis").textContent.includes("ของเป้า ฿500,000") && q1(".sx-goal").textContent.includes("เป้ารายบุคคล"), "home hero: commission, sales vs personal target, average/day, conversion; goal card");
ok(!!q1(".sx-diag") && q1(".sx-diag").textContent.includes("วิเคราะห์ผลงานของคุณ") && qa(".sx-factors tbody tr").length === 6, `diagnosis card with the drivers table (${q1(".sx-diag-hl")?.textContent})`);
ok(qa(".sx-coach .sx-tip").length >= 1 && q1(".sx-coach").textContent.includes("เรียงตามสาเหตุ"), `personal coaching tips shown (${qa(".sx-coach .sx-tip b").map((b) => b.textContent).join(" / ")})`);
await waitFor("วิเคราะห์ Performance ภาพรวม", 20000);
{
  const nov = asRoot("select coalesce(sum(sales),0) s from sales_bc s join employees e on e.id=s.employee_id where e.emp_code='SCM_0001' and work_date between '2026-11-01' and '2026-11-30'").s;
  const row = qa(".tbl tbody tr").find((r) => r.cells[0].textContent.startsWith("พฤศจิกายน"));
  ok(row && row.textContent.includes("฿" + Math.round(nov).toLocaleString("th-TH")), `home history: November row = ฿${Math.round(nov)}, with work / leave / off days`);
  ok(text().includes("สัดส่วนวันทำงาน / ลา / หยุด (ภาพรวม)") && text().includes("ผลงานล่าสุด"), "home: all-time ratios, insights and a 'latest results' button (sales are not real-time)");
  dump("home");
}
await click(byText(".staff-tab", "คลังความรู้")); await waitFor("สคริปต์ตอบเรื่องการรับประกัน");
ok(!text().includes("โปรโมชันลับ"), "knowledge library hides the team-A article from SCM staff");
await change(q1('input[aria-label="ค้นหาความรู้"]'), "เคลม");
ok(qa(".sx-course").some((c) => c.textContent.includes("สคริปต์แชท") && c.textContent.includes("อ่านจบ 0 / 2")), "knowledge home shows categories like courses with progress");
await click(byText(".kb-card .kb-title", "สคริปต์ตอบเรื่องการรับประกัน")); await waitFor("เปิดลิงก์ประกอบ");
ok(text().includes("บทที่ 1 / 2") && text().includes("อ่านประมาณ") && !!q1(".sx-outline") && text().includes("บทถัดไป"), "lesson view: position in the course, reading time, outline and next lesson");
ok(text().includes("เคลมผ่านไลน์ร้าน") && !!q1(".rt-view iframe[src*='youtube-nocookie']") && !!q1(".rt-view img[src*='drive.google.com/thumbnail']") && !q1(".rt-view iframe[src*='evil']"), "staff opened the article: formatted text, embedded clip and picture");
await waitFor("ผู้ที่อ่านแล้ว 1 คน");
ok(asRoot("select count(*) n from kb_reads where kind='view'").n === 1, "opening the article is counted (who + how many times)");
await click(byText(".sx-lesson-end .btn-primary", "อ่านจบแล้ว"));
await waitFor(() => asRoot("select count(*) n from kb_reads where kind='complete'").n === 1);
ok(text().includes("คุณอ่านบทนี้จบแล้ว"), "marking a lesson as read is saved (once)");
await click(byText(".sx-navbtn", "บทถัดไป")); await waitFor(() => !!q1(".pdf-reader"));
await click(byText(".sx-crumbs .sx-back", "คลังความรู้"));
await change(q1('input[aria-label="ค้นหาความรู้"]'), "");
await waitFor(() => qa(".sx-course").some((c) => c.textContent.includes("อ่านจบ 1 / 2"))); dump("kb");
await click(byText(".kb-card .kb-title", "คู่มือสินค้า"));
await waitFor(() => q1(".pdf-paper canvas")?.getAttribute("data-page") === "1", 20000);
ok(q1(".pdf-pageno").textContent.includes("/ 2"), "PDF opens as an e-book: page 1 of 2");
await click(q1('button[aria-label="หน้าถัดไป"]')); await waitFor(() => q1(".pdf-paper canvas")?.getAttribute("data-page") === "2");
await click(q1('button[aria-label="ซูมเข้า"]')); await waitFor(() => q1(".pdf-zv").textContent === "125%");
await click(q1('button[aria-label="เห็นทั้งหน้า"]')); await waitFor(() => q1(".pdf-zv").textContent === "ทั้งหน้า");
ok(true, "page turn, zoom and whole-page view work");
{
  let saved = null;
  window.URL.createObjectURL = (b) => { saved = b; return "blob:x"; }; window.URL.revokeObjectURL = () => {};
  document.addEventListener("click", (e) => { if (e.target.tagName === "A" && e.target.hasAttribute("download")) e.preventDefault(); }, true);
  await click(byText(".pdf-bar button", "ดาวน์โหลด")); await waitFor(() => saved != null, 20000);
  const { PDFDocument } = await import("pdf-lib");
  const buf = saved.arrayBuffer ? await saved.arrayBuffer() : await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsArrayBuffer(saved); });
  const got = await PDFDocument.load(new Uint8Array(buf));
  ok(got.getPageCount() === 2 && (got.getSubject() || "").includes("SCM_0001"), `downloaded copy is watermarked on every page (${got.getSubject()})`);
  await waitFor(() => asRoot("select count(*) n from kb_reads where kind='download'").n === 1);
  ok(true, "download is counted too");
  const other = await supabaseMock.storage.from("kb-files").download("not-linked.pdf");
  ok(!!other.error, "staff cannot fetch files that are not attached to an article they can see");
}
await click(byText(".staff-tab", "ผลงานของฉัน"));
await click(byText(".seg-btn", "เดือนก่อน"));
await waitFor("ตำแหน่งของฉันในทีม", 30000);
const nick1 = asRoot("select nickname from employees where emp_code='SCM_0001'").nickname, nick2 = asRoot("select nickname from employees where emp_code='SCM_0002'").nickname;
ok(/อันดับ \d+ จาก \d+/.test(text()) && !text().includes(nick2), "own rank in team shown without other people's names");
const mySales = asRoot("select coalesce(sum(sales),0) s from sales_bc s join employees e on e.id=s.employee_id where e.emp_code='SCM_0001' and work_date between '2026-11-01' and '2026-11-30'").s;
ok(text().includes("฿" + Math.round(mySales).toLocaleString("th-TH")), `own November sales match the database (฿${Math.round(mySales)})`);
await waitFor("ค่าคอมมิชชั่น (ประมาณการ)", 20000);
ok(q1(".comm-card").textContent.includes("฿" + thbS(cr1.commission)) && q1(".comm-card").textContent.includes("ขั้นบันได SCM"), "staff sees own commission estimate for November with the plan");
await click(byText(".seg-btn", "เลือกช่วงวัน"));
await change(q1('input[aria-label="ผลงานตั้งแต่"]'), "2026-11-10"); await change(q1('input[aria-label="ผลงานถึง"]'), "2026-11-12");
{
  const s3 = asRoot("select coalesce(sum(sales),0) s from sales_bc s join employees e on e.id=s.employee_id where e.emp_code='SCM_0001' and work_date between '2026-11-10' and '2026-11-12'").s;
  await waitFor(() => (q1(".dash-tile")?.textContent || "").includes("฿" + Math.round(s3).toLocaleString("th-TH")), 20000);
  ok(true, `performance with a chosen date range (10–12 Nov = ฿${Math.round(s3)})`);
}
await click(byText(".seg-btn", "เดือนก่อน")); await waitFor("ผลงานรายเพจ", 20000);
await click(q1('button[aria-label="โปรไฟล์ของฉัน"]')); await waitFor("ชื่อผู้ใช้สำหรับเข้าระบบ");
ok(!!q1('input[aria-label="รหัสผ่านใหม่"]') && !qa(".sx-nav .staff-tab").some((b) => b.textContent.includes("รหัสผ่าน")), "password change lives in the profile page, not in the sidebar menu");
await click(byText(".staff-tab", "ผลงานของฉัน")); await waitFor("ผลงานรายเพจ", 20000);
ok(text().includes("ยอดขายรายเดือน") && text().includes("ผลงานรายเพจ") && text().includes("Conversion รายวัน"), "staff charts: daily, conversion vs team, monthly, pages");
dump("staff");
// row-level security: a staff account reads nothing directly
const leak = sql("select to_json(x) from (select (select count(*) from sales_bc) s, (select count(*) from employees) e, (select count(*) from roster) r, (select count(*) from profiles) p, (select count(*) from page_daily) d) x;").data;
ok(leak.s === 0 && leak.e === 0 && leak.r === 0 && leak.p === 1 && leak.d === 0, "staff cannot read shared tables directly (RLS): only their own profile");
const otherDaily = sql("select to_json(x) from (select count(*) n from public.dash_person_daily('2026-11-01','2026-11-30', null)) x;").data;
ok(!otherDaily || otherDaily.n === 0, "manager RPCs give staff no rows");
// screen protection
await act(async () => { window.dispatchEvent(new window.KeyboardEvent("keyup", { key: "PrintScreen", bubbles: true })); await sleep(50); });
await waitFor("คุณไม่ได้รับอนุญาตให้บันทึกภาพหน้าจอ");
await waitFor(() => asRoot("select count(*) n from staff_screen_events where kind='printscreen'").n === 1);
ok(q1(".staff-main").classList.contains("shielded"), "PrintScreen: content blurred, warning shown and the attempt logged");
ok(!!q1(".staff-shield-box button") && q1(".staff-shield-box").textContent.includes("รับทราบ"), "warning is a pop-up with a button");
await click(q1(".staff-shield-box button"));
ok(!q1(".staff-shield"), "pop-up closes with the button");
// clicks and drop-downs inside the page do not trigger it
await click(byText(".seg-btn", "เดือนนี้")); await click(byText(".seg-btn", "เดือนก่อน"));
await act(async () => { q1(".staff-bar .seg-btn").focus(); window.dispatchEvent(new window.Event("blur")); window.dispatchEvent(new window.Event("focus")); await sleep(900); });
ok(!q1(".staff-shield"), "normal clicks / a short focus change do not show the warning");
await act(async () => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new window.Event("visibilitychange")); await sleep(30); });
ok(!!q1(".staff-shield") && text().includes("ซ่อนข้อมูลชั่วคราว"), "leaving the page (tab hidden) hides the content");
await act(async () => { Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); });
await click(q1(".staff-shield-box button"));
// own shifts and pages
await click(byText(".staff-tab", "กะของฉัน")); await waitFor("ทำงาน");
await click(q1('button[aria-label="เดือนก่อน"]')); await waitFor(() => !!q1(".staff-cal-s"), 20000); dump("cal");
await click(q1('button[aria-label="วันที่ 2026-11-12"]')); await waitFor("เพจของวันนั้น", 20000);
const d12 = asRoot("select coalesce(sum(sales),0) s from sales_bc s join employees e on e.id=s.employee_id where e.emp_code='SCM_0001' and work_date='2026-11-12'").s;
ok(q1(".sx-kpis").textContent.includes("฿" + Math.round(d12).toLocaleString("th-TH")), `calendar day click shows that day's sales (฿${Math.round(d12)}) and pages`);
dump("day");
await click(q1(".modal-head .icon-btn"));
await click(byText(".staff-tab", "เพจของฉัน")); await waitFor("ตาราง 7 วัน");
await waitFor(() => !!q1(".sx-pg-on"), 20000);
{
  const cols = qa('.sx-pg thead th button[aria-label^="ผลงาน"]').map((b) => b.getAttribute("aria-label").slice(-10));
  const want = asRoot(`select count(*) n from page_assignments a join employees e on e.id=a.employee_id where e.emp_code='SCM_0001' and a.work_date between '${cols[0]}' and '${cols[cols.length - 1]}'`).n;
  ok(cols.length === 7 && qa(".sx-pg-on").length === want, `my pages as a 7-day table (${cols[0]}…): ${want} assignments match the database`);
}
dump("pages");
{
  let copied = null;
  const nav0 = g.navigator || window.navigator;
  Object.defineProperty(nav0, "clipboard", { value: { writeText: async (t) => { copied = t; } }, configurable: true });
  const ic = q1('.sx-pg thead .sx-copy-ic');
  await click(ic); await waitFor(() => copied != null);
  const day = ic.getAttribute("aria-label").slice(-10);
  const names = asRoot(`select string_agg(p.name, '|' order by p.name) s from page_assignments a join pages p on p.id=a.page_id join employees e on e.id=a.employee_id where e.emp_code='SCM_0001' and a.work_date='${day}'`).s.split("|");
  ok(copied.split("\n").sort().join("|") === [...names].sort().join("|"), `copy button puts that day's ${names.length} page names on the clipboard (${day})`);
}
await click(byText(".seg-btn", "รายวัน")); await waitFor("เพจที่ฉันดูแล");
// requests
await click(byText(".staff-tab", "ขอลา")); await waitFor("ยื่นคำขอใหม่");
await change(q1('input[aria-label="ลาตั้งแต่"]'), "2026-12-20"); await change(q1('input[aria-label="ลาถึง"]'), "2026-12-21");
await change(q1('input[aria-label="เหตุผล"]'), "ธุระที่บ้าน");
await click(byText(".staff-main .btn-primary", "ส่งคำขอ"));
await waitFor("รออนุมัติ");
// future roster for the swap tests: 10 Dec different shifts; 12 Dec I am off / mate works; 13 Dec I work / mate is off
sql(`reset role;
  delete from roster where work_date in ('2026-12-10','2026-12-12','2026-12-13') and employee_id in (select id from employees where emp_code in ('SCM_0001','SCM_0002'));
  insert into roster (work_date, employee_id, shift_code) select '2026-12-10', id, case emp_code when 'SCM_0001' then 'M08' else 'A15' end from employees where emp_code in ('SCM_0001','SCM_0002');
  insert into roster (work_date, employee_id, shift_code) select '2026-12-12', id, 'M08' from employees where emp_code = 'SCM_0002';
  insert into roster (work_date, employee_id, shift_code) select '2026-12-13', id, 'M08' from employees where emp_code = 'SCM_0001';
  insert into page_assignments (work_date, page_id, employee_id, shift_code) select '2026-12-10', (select id from pages where active order by name limit 1), id, 'M08' from employees where emp_code = 'SCM_0001';
  select 1;`);
const id2 = asRoot("select id from employees where emp_code='SCM_0002'").id;
await click(byText(".seg-btn", "ขอสลับกะ"));
await change(q1('input[aria-label="วันที่สลับกะ"]'), "2026-12-10");
await waitFor(() => !!q1(`button[aria-label="เลือก ${nick2}"]`) && !q1(`button[aria-label="เลือก ${nick2}"]`).disabled, 20000);
ok(text().includes("ใครเข้ากะ / หยุด วันที่") && text().includes("กะ A15"), "swap: shows who works which shift that day");
await click(q1(`button[aria-label="เลือก ${nick2}"]`));
ok(q1(".sx-contact").textContent.includes(`ติดต่อ ${nick2}`), "swap: reminds the employee to contact the person on that shift");
await change(q1('input[aria-label="เหตุผล"]'), "ติดธุระช่วงเช้า");
await click(byText(".staff-main .btn-primary", "ส่งคำขอ"));
await waitFor(() => asRoot("select count(*) n from staff_requests where kind='swap' and partner_status='pending'").n === 1);
await click(byText(".seg-btn", "ขอสลับวันหยุด"));
await change(q1('input[aria-label="วันหยุดที่จะมาทำงาน"]'), "2026-12-12"); await change(q1('input[aria-label="วันที่จะหยุดแทน"]'), "2026-12-13");
await waitFor(() => !!q1(`button[aria-label="เลือก ${nick2}"]`) && !q1(`button[aria-label="เลือก ${nick2}"]`).disabled, 20000);
await click(q1(`button[aria-label="เลือก ${nick2}"]`));
await click(byText(".staff-main .btn-primary", "ส่งคำขอ"));
await waitFor(() => asRoot("select count(*) n from staff_requests where kind='dayoff'").n === 1);
ok(text().includes(`สลับกะกับ ${nick2}`) && text().includes(`สลับวันหยุดกับ ${nick2}`) && text().includes("รอเพื่อนตอบ"), "staff sent leave, shift-swap and day-off-swap requests (waiting for the mate)");
await act(async () => { rootT.unmount(); });

// the mate answers (wrong tap first, then changes the answer)
const staff2 = asRoot("select id from profiles where email='scm_0002@salechat.staff'").id;
setUid(staff2);
const rootM = createRoot(document.getElementById("root"));
await act(async () => { rootM.render(React.createElement(App)); });
await waitFor(() => !!q1(".sx-askbar"), 30000);
ok(q1(".sx-askbar").textContent.includes("2 รายการ"), "mate is alerted: 2 requests to answer");
await click(q1(".sx-askbar")); await waitFor("คำขอถึงฉัน");
const inc = () => qa(".sx-in");
const swapIn = () => inc().find((c) => c.textContent.includes("ขอสลับกะ"));
const offIn = () => inc().find((c) => c.textContent.includes("ขอสลับวันหยุด"));
ok(swapIn().textContent.includes("ตอนนี้: A15") && swapIn().textContent.includes("ถ้าตกลง: M08"), "mate sees what changes for them");
await click([...swapIn().querySelectorAll("button")].find((b) => b.textContent.includes("ปฏิเสธ")));
await waitFor(() => asRoot("select partner_status s from staff_requests where kind='swap'").s === "declined");
await click([...swapIn().querySelectorAll("button")].find((b) => b.textContent.includes("เปลี่ยนเป็นตกลง")));
await waitFor(() => asRoot("select partner_status s from staff_requests where kind='swap'").s === "accepted");
ok(true, "mate tapped decline by mistake and changed it to accept");
await click([...offIn().querySelectorAll("button")].find((b) => b.textContent.includes("ปฏิเสธ")));
await waitFor(() => asRoot("select partner_status s from staff_requests where kind='dayoff'").s === "declined");
await act(async () => { rootM.unmount(); });

// supervisor approves
setUid("11111111-1111-1111-1111-111111111111");
const rootU = createRoot(document.getElementById("root"));
await act(async () => { rootU.render(React.createElement(App)); });
await waitFor(() => !!q1(".nav-badge"), 30000);
ok(q1(".nav-badge").textContent === "3", "menu badge: 3 requests waiting");
await click(byText(".nav-item", "คำขอพนักงาน")); await waitFor("ตอนนี้ในตารางกะ"); dump("reqs");
const swapDay = "2026-12-10";
const offCard = qa(".req-card").find((c) => c.textContent.includes("สลับวันหยุด"));
ok(offCard.textContent.includes("เพื่อนปฏิเสธ") && [...offCard.querySelectorAll("button")].find((b) => b.textContent.trim() === "อนุมัติ").disabled, "supervisor sees the mate declined the day-off swap; approve is blocked");
const before = asRoot(`select (select shift_code from roster r join employees e on e.id=r.employee_id where e.emp_code='SCM_0001' and work_date='${swapDay}') a, (select shift_code from roster r join employees e on e.id=r.employee_id where e.emp_code='SCM_0002' and work_date='${swapDay}') b`);
const swapCard = qa(".req-card").find((c) => c.textContent.includes("สลับกะ") && !c.textContent.includes("วันหยุด"));
ok(swapCard.textContent.includes("เพื่อนตกลงแล้ว"), "supervisor sees the mate accepted the shift swap");
await click([...swapCard.querySelectorAll("button")].find((b) => b.textContent.trim() === "อนุมัติ"));
await waitFor(() => asRoot("select count(*) n from staff_requests where status='approved'").n === 1);
const after = asRoot(`select (select shift_code from roster r join employees e on e.id=r.employee_id where e.emp_code='SCM_0001' and work_date='${swapDay}') a, (select shift_code from roster r join employees e on e.id=r.employee_id where e.emp_code='SCM_0002' and work_date='${swapDay}') b`);
ok(after.a === before.b && after.b === before.a, `approved swap exchanged the shifts in the roster (${before.a}⇄${before.b})`);
ok(asRoot(`select count(*) n from page_assignments where work_date='${swapDay}' and employee_id='${id2}'`).n === 1, "the page assigned to the shift moved to the mate");
const offCard2 = qa(".req-card").find((c) => c.textContent.includes("สลับวันหยุด"));
await click([...offCard2.querySelectorAll("button")].find((b) => b.textContent.includes("ไม่อนุมัติ")));
await waitFor(() => asRoot("select count(*) n from staff_requests where kind='dayoff' and status='rejected'").n === 1);
const leaveCard = qa(".req-card").find((c) => c.textContent.includes("ขอ") && !c.textContent.includes("สลับกะ"));
await change(leaveCard.querySelector("input"), "ช่วงนั้นคนไม่พอ");
await click([...leaveCard.querySelectorAll("button")].find((b) => b.textContent.includes("ไม่อนุมัติ")));
await waitFor(() => asRoot("select count(*) n from staff_requests where status='rejected' and decision_note='ช่วงนั้นคนไม่พอ'").n === 1);
ok(asRoot("select count(*) n from roster r join employees e on e.id=r.employee_id where e.emp_code='SCM_0001' and work_date='2026-12-20' and leave_code is not null").n === 0, "rejected leave left the roster unchanged");
await click(byText(".org-tab", "ประวัติ")); await waitFor("ก่อนเปลี่ยน:");
ok(true, "history keeps the roster before the change");
await nav("ข่าวสาร / คลังความรู้"); await waitFor("อ่านแล้ว 1 /");
await click(byText(".org-tab", "คลังความรู้")); await waitFor(() => !!q1('button[aria-label^="ผู้อ่าน สคริปต์"]'));
await click(q1('button[aria-label^="ผู้อ่าน สคริปต์"]')); await waitFor("อ่านแล้ว 1 จาก");
ok(q1(".modal-panel").textContent.includes("ยังไม่อ่าน") && q1(".modal-panel").textContent.includes("SCM_0001"), "admin sees who read the article (and who has not) with view counts");
await click(q1(".modal-head .icon-btn")); await click(byText(".org-tab", "ประกาศ"));
ok(true, "writer sees 1 employee has read the important announcement");
await nav("คำขอพนักงาน"); await waitFor("รออนุมัติ");
await click(byText(".org-tab", "การพยายามบันทึกหน้าจอ")); await waitFor("กดปุ่ม PrintScreen");
ok(text().includes(nick1), "admin sees the screen-capture attempt with the employee");
// delete a staff account
await nav("ผู้ดูแลระบบ"); await waitFor("ผู้ใช้งาน (");
await click(byText(".seg-btn", "บัญชีพนักงาน"));
const rowD = qa(".tbl tbody tr").find((tr) => tr.cells[0].textContent === "SCM_0002");
await click(rowD.querySelector('button[aria-label="แก้ไขผู้ใช้"]'));
await click(byText(".modal-panel button", "ลบบัญชี"));
await waitFor(() => asRoot("select count(*) n from auth.users where email='scm_0002@salechat.staff'").n === 0);
ok(asRoot("select count(*) n from employees where emp_code='SCM_0002'").n === 1 && asRoot("select count(*) n from profiles").n === nAdmin - 1, "deleting the account keeps the employee and their data");
await act(async () => { rootU.unmount(); });
root = createRoot(document.getElementById("root"));
await act(async () => { root.render(React.createElement(App)); });
await waitFor("ภาพรวม", 30000);

// ---------- 11. 2nd Supervisor logs in ----------
await act(async () => { root.unmount(); });
setUid(sup2.id);
const rootS = createRoot(document.getElementById("root"));
await act(async () => { rootS.render(React.createElement(App)); });
await waitFor("Supervisor");
await click(byText(".nav-item", "ตารางกะ"));
await waitFor("เติมหลายช่อง");
ok(!!q1(".rg-cell select") && !byText(".nav-item", "ผู้ดูแลระบบ"), "2nd Supervisor can edit the roster but has no admin menu");
await act(async () => { rootS.unmount(); });

// ---------- 12. viewer (executive) ----------
setUid("22222222-2222-2222-2222-222222222222");
const root2 = createRoot(document.getElementById("root"));
await act(async () => { root2.render(React.createElement(App)); });
await waitFor("ผู้บริหาร / ผู้จัดการ · ดูอย่างเดียว");
await click(byText(".nav-item", "ตารางกะ"));
await waitFor("ตารางกะ / วันหยุด");
ok(!byText("button", "เติมหลายช่อง") && !q1(".rg-cell select"), "viewer: roster is read-only (no edit controls)");
await click(byText(".nav-item", "นำเข้ายอดขาย"));
await waitFor("คุณดูได้อย่างเดียว");
ok(!qa('input[type=file]').length, "viewer: no import buttons");
ok(!byText(".nav-item", "ผู้ดูแลระบบ"), "viewer: no admin menu");

ok(errors.length === 0, `no React/console errors${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
console.log(fails ? `\n${fails} FAILED` : "\nALL E2E CHECKS PASSED");
await act(async () => { root2.unmount(); });
process.exit(fails ? 1 : 0);
