// TSM: อ่านและตรวจข้อมูลจากชีต Runrat (ผลงานรายวัน) และชีต Daily (เป้ารายวัน)
// ข้อมูลเข้าเป็นตาราง (array of arrays) จาก CSV ของ Google Sheets
// ความหมายคอลัมน์ (ตรวจกับข้อมูลจริงแล้ว):
//   Talk Time/Day (Hr.)  = เวลาคุยรวมทั้งวัน แบบ ชม.นาที (2.05 = 2 ชม. 5 นาที)
//   Avg:Talk Time /Min   = เวลาคุยเฉลี่ยต่อสายที่ลูกค้ารับ แบบ นาที.วินาที (1.29 = 1 นาที 29 วินาที)
//   Total called = จำนวนลีดที่โทร · Answer Call = จำนวนครั้งที่ลูกค้ารับ (ลีดเดียวรับได้หลายครั้ง)

export const LEVEL = { error: "error", warn: "warn", info: "info" };

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9ก-๙]/g, "");
const COLS = [
  ["date", (h) => h === "date"],
  ["name", (h) => h === "tlsname"],
  ["team", (h) => h === "team"],
  ["sales", (h) => h === "grosssales"],
  ["orders", (h) => h === "order" || h === "orders"],
  ["basket", (h) => h === "basket"],
  ["calls", (h) => h.startsWith("totalcall") && !h.startsWith("totalcalled")],
  ["answered", (h) => h.startsWith("answercall")],
  ["talk", (h) => h.startsWith("talktime")],
  ["success", (h) => h.startsWith("successrate")],
  ["assigned", (h) => h.startsWith("totalleadassign")],
  ["called", (h) => h === "totalcalled"],
  ["contactable", (h) => h === "contactable"],
  ["avg", (h) => h.startsWith("avgtalktime")],
];
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

// วันที่: 1/9/2025 (ว/ด/ป), 01/10/26, 1-Sep-2025, 2025-09-01, ปี พ.ศ. (เช่น 2569) แปลงเป็น ค.ศ.
export function parseDate(v) {
  if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
  const s = String(v ?? "").trim();
  let d, m, y, x;
  if ((x = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [, y, m, d] = x;
  else if ((x = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$/))) [, d, m, y] = x;
  else if ((x = s.match(/^(\d{1,2})[- ]([A-Za-z]{3})[A-Za-z]*[- ](\d{2,4})$/))) { [, d, , y] = x; m = MONTHS[x[2].toLowerCase()]; }
  else return null;
  y = +y; m = +m; d = +d;
  if (y < 100) y += 2000;
  if (y > 2400) y -= 543;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (!m || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

// ตัวเลข: "2,426" "฿7,863" "18.18%" ""  -> number | null ; ข้อความอื่น -> { text }
export function parseNum(v) {
  if (v == null) return null;
  if (typeof v === "number") return v;
  const s = String(v).trim().replace(/[฿,\s]/g, "").replace(/%$/, "");
  if (s === "" || s === "-") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : { text: String(v).trim() };
}

// ชม.นาที -> ชั่วโมง ; นาที.วินาที -> วินาที (ส่วนหลังจุดต้องไม่เกิน 59)
export function hmToHours(x) { const h = Math.trunc(x), m = Math.round((x - h) * 100); return m > 59 ? null : h + m / 60; }
export function msToSec(x) { const m = Math.trunc(x), s = Math.round((x - m) * 100); return s > 59 ? null : m * 60 + s; }

export function splitName(raw) {
  const s = String(raw ?? "").trim().replace(/\s+/g, " ");
  const m = s.match(/^([A-Z]{1,6}_\d{3,5})\s*[/ ]?\s*(.*)$/);
  return m ? { emp_code: m[1], nickname: m[2].trim() } : null;
}

function findHeader(aoa, must) {
  for (let i = 0; i < Math.min(aoa.length, 15); i++) if ((aoa[i] || []).some((c) => norm(c) === must)) return i;
  return -1;
}

// อ่านชีต Runrat -> rows (1 แถวต่อคนต่อวัน) พร้อมเลขแถวในชีต
export function parseRunrat(aoa) {
  const hi = findHeader(aoa, "tlsname");
  if (hi < 0) return { rows: [], fatal: "ไม่พบหัวคอลัมน์ \"TLS Name\" — ตรวจว่าวางลิงก์แท็บ Runrat ถูกแท็บ" };
  const head = aoa[hi].map(norm), col = {};
  COLS.forEach(([k, test]) => { const j = head.findIndex(test); if (j >= 0) col[k] = j; });
  const missing = ["date", "name", "sales", "orders", "answered", "talk"].filter((k) => col[k] == null);
  if (missing.length) return { rows: [], fatal: `ไม่พบคอลัมน์ที่จำเป็น: ${missing.join(", ")}` };
  const rows = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i] || [];
    const get = (k) => (col[k] == null ? null : r[col[k]]);
    if (!String(get("date") ?? "").trim() && !String(get("name") ?? "").trim()) continue;
    const row = { line: i + 1, raw_date: get("date"), raw_name: String(get("name") ?? "").trim(), team: String(get("team") ?? "").trim() || null, issues: [] };
    const bad = (msg) => row.issues.push({ level: LEVEL.error, kind: "format", msg });
    // ช่องตัวเลขที่อ่านไม่ได้: นำเข้าแถวได้ แต่ช่องนั้นว่าง และติดธงให้ตรวจ
    const badField = (msg) => row.issues.push({ level: LEVEL.warn, kind: "field", msg });
    row.work_date = parseDate(get("date"));
    if (!row.work_date) bad(`วันที่อ่านไม่ได้: "${get("date") ?? ""}"`);
    const nm = splitName(row.raw_name);
    if (!nm) bad(`ชื่อไม่ตรงรูปแบบ "รหัส ชื่อเล่น": "${row.raw_name}"`);
    else Object.assign(row, nm);
    const sales = parseNum(get("sales"));
    if (sales && typeof sales === "object") { row.status_code = sales.text.toUpperCase(); row.sales = null; }
    else row.sales = sales;
    const num = (k, label) => { const v = parseNum(get(k)); if (v && typeof v === "object") { badField(`${label} ไม่ใช่ตัวเลข: "${v.text}"`); return null; } return v; };
    // เวลาที่พิมพ์แบบ 2:05 หรือ 2:05:00 ก็อ่านได้
    const time = (k, label) => { const v0 = get(k); if (v0 instanceof Date) return v0.getHours() + v0.getMinutes() / 100; const raw = String(v0 ?? "").trim(), m = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/); if (m) return +m[1] + +m[2] / 100; return num(k, label); };
    row.orders = num("orders", "Order"); row.basket = num("basket", "Basket"); row.calls = num("calls", "Total Call");
    row.answered = num("answered", "Answer Call"); row.success = num("success", "Success Rate");
    row.leads_assigned = num("assigned", "Total Lead Assign"); row.leads_called = num("called", "Total called");
    row.contactable = num("contactable", "Contactable");
    const talk = time("talk", "Talk Time"), avg = time("avg", "Avg Talk Time");
    row.talk_raw = talk; row.avg_raw = avg;
    row.talk_hours = talk == null ? null : hmToHours(talk);
    if (talk != null && row.talk_hours == null) badField(`เวลาคุย ${talk}: ส่วนนาทีเกิน 59 (ต้องเป็น ชม.นาที)`);
    row.avg_talk_sec = avg == null ? null : msToSec(avg);
    if (avg != null && row.avg_talk_sec == null) badField(`เวลาเฉลี่ย ${avg}: ส่วนวินาทีเกิน 59 (ต้องเป็น นาที.วินาที)`);
    if (row.contactable != null && row.leads_called != null && row.contactable > row.leads_called) row.issues.push({ level: LEVEL.warn, kind: "contact_gt_called", msg: `ลีดติดต่อได้ (${row.contactable}) มากกว่าลีดที่โทร (${row.leads_called})` });
    rows.push(row);
  }
  return { rows };
}

const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmtSec = (s) => `${Math.floor(s / 60)} นาที ${Math.round(s % 60)} วินาที`;
export const DEFAULT_LIMITS = { avgGapSec: 60, maxAvgSec: 600, spikeX: 3, basketTol: 0.02, successTol: 1 };

// ตรวจความผิดปกติ (แถวทั้งไฟล์ใช้เป็นฐานเปรียบเทียบ) ; today = วันนี้ (ห้ามวันในอนาคต)
export function validateRunrat(rows, { today, limits = DEFAULT_LIMITS } = {}) {
  const L = { ...DEFAULT_LIMITS, ...limits };
  const warn = (r, kind, msg) => r.issues.push({ level: LEVEL.warn, kind, msg });
  const seen = new Map();
  rows.forEach((r) => {
    if (!r.work_date || !r.emp_code) return;
    if (today && r.work_date > today) r.issues.push({ level: LEVEL.error, kind: "future", msg: `วันที่ ${r.work_date} เป็นวันในอนาคต` });
    const k = r.work_date + "|" + r.emp_code;
    if (seen.has(k)) r.issues.push({ level: LEVEL.error, kind: "dup", msg: `ซ้ำกับแถว ${seen.get(k).line} (วันเดียวกัน คนเดียวกัน)` });
    else seen.set(k, r);
  });
  // ค่ากลางยอดต่อวันของแต่ละคน (ใช้จับตัวเลขพิมพ์ผิดหลัก)
  const byEmp = new Map();
  rows.forEach((r) => { if (r.emp_code && r.sales > 0) { const a = byEmp.get(r.emp_code) || []; a.push(r); byEmp.set(r.emp_code, a); } });
  const med = new Map([...byEmp].map(([k, a]) => [k, a.length >= 5 ? median(a.map((x) => x.sales)) : 0]));
  const prevOf = new Map();
  [...rows].filter((r) => r.work_date && r.emp_code).sort((a, b) => (a.work_date < b.work_date ? -1 : 1)).forEach((r) => {
    if (r.issues.some((x) => x.level === LEVEL.error)) return;
    const worked = r.sales != null || r.answered != null;
    if (worked) {
      const H = r.answered || 0;
      if (r.talk_hours != null && r.avg_talk_sec != null && H > 0) {
        const per = (r.talk_hours * 3600) / H;
        if (Math.abs(per - r.avg_talk_sec) > L.avgGapSec) warn(r, "talk_vs_avg", `เวลาคุยรวม ÷ สายรับ = ${fmtSec(per)} ต่อสาย แต่เวลาเฉลี่ยในชีต = ${fmtSec(r.avg_talk_sec)}`);
      } else if (r.talk_hours != null && H > 0 && (r.talk_hours * 3600) / H > L.maxAvgSec) warn(r, "talk_long", `คุยเฉลี่ย ${fmtSec((r.talk_hours * 3600) / H)} ต่อสาย (ปกติ 1–3 นาที)`);
      if ((r.sales || 0) > 0 && !r.orders) warn(r, "sales_no_order", `มียอดขาย ${r.sales} แต่ออเดอร์เป็น 0`);
      if (!(r.sales > 0) && r.orders > 0) warn(r, "order_no_sales", `มีออเดอร์ ${r.orders} แต่ไม่มียอดขาย`);
      if (r.orders > 0 && r.answered != null && r.orders > r.answered) warn(r, "orders_gt_answer", `ออเดอร์ (${r.orders}) มากกว่าสายที่ลูกค้ารับ (${r.answered})`);
      if (r.basket != null && r.orders > 0 && r.sales > 0) { const b = r.sales / r.orders; if (Math.abs(r.basket - b) > Math.max(1.5, b * L.basketTol)) warn(r, "basket", `Basket ในชีต ${r.basket} ไม่ตรงกับยอด ÷ ออเดอร์ = ${Math.round(b)}`); }
      if (r.success != null && r.answered > 0 && r.orders != null) { const sr = (r.orders / r.answered) * 100; if (Math.abs(r.success - sr) > L.successTol) warn(r, "success", `% Success ในชีต ${r.success}% ไม่ตรงกับออเดอร์ ÷ สายรับ = ${sr.toFixed(2)}%`); }
      const m = med.get(r.emp_code);
      if (m > 0 && r.sales > 0 && (r.sales > m * L.spikeX || r.sales < m / L.spikeX)) warn(r, "spike", `ยอด ${r.sales} ต่างจากปกติของคนนี้ (${Math.round(m)}) เกิน ${L.spikeX} เท่า`);
    }
    const p = prevOf.get(r.emp_code);
    if (p && worked && r.sales > 0 && ["sales", "orders", "answered", "talk_raw", "leads_called"].every((k) => r[k] === p[k])) warn(r, "copy", `ตัวเลขทุกช่องเหมือนวันที่ ${p.work_date} (ลืมแก้หลังคัดลอก?)`);
    if (p && r.team && p.team && r.team !== p.team) r.issues.push({ level: LEVEL.info, kind: "team_change", msg: `ทีมเปลี่ยนจาก ${p.team} เป็น ${r.team}` });
    prevOf.set(r.emp_code, r);
  });
  return rows;
}

// ชีต Daily: เป้ายอดรายคนรายวัน
export function parseDaily(aoa) {
  const hi = findHeader(aoa, "tlsname");
  if (hi < 0) return { targets: [], fatal: "ไม่พบหัวคอลัมน์ \"TLS Name\" ในแท็บ Daily" };
  const head = aoa[hi].map(norm);
  const cName = head.indexOf("tlsname"), cDate = head.indexOf("date"), cTarget = head.indexOf("target");
  if (cDate < 0 || cTarget < 0) return { targets: [], fatal: "แท็บ Daily ต้องมีคอลัมน์ Date และ Target" };
  const targets = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i] || [], nm = splitName(r[cName]), d = parseDate(r[cDate]), t = parseNum(r[cTarget]);
    if (!nm || !d || typeof t !== "number") continue;
    targets.push({ line: i + 1, emp_code: nm.emp_code, work_date: d, target: t });
  }
  return { targets };
}

// ลิงก์ Google Sheet -> { id, gid } และลิงก์ดาวน์โหลด CSV / ลิงก์ไปเซลล์
export function parseSheetLink(url) {
  const id = String(url || "").match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/)?.[1];
  const gid = String(url || "").match(/[#&?]gid=(\d+)/)?.[1] ?? null;
  return id ? { id, gid } : null;
}
export const csvUrl = ({ id, gid }) => `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ""}`;
// ดึงแท็บตามชื่อ (ใช้กับแท็บ Daily ในไฟล์เดียวกัน)
export const csvByNameUrl = ({ id }, name) => `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(name)}`;
export const cellUrl = ({ id, gid }, line) => `https://docs.google.com/spreadsheets/d/${id}/edit#gid=${gid ?? 0}&range=A${line}`;
