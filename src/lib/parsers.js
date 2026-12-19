// Pure parsing / shaping functions for every Excel file the system reads or writes.
// No React and no Supabase in here, so they are tested directly with Node against
// the real files (see test/parsers.test.mjs).
import * as XLSX from "xlsx";

const pad2 = (n) => String(n).padStart(2, "0");
export const isoDate = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;
const num = (v) => {
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const n = Number(String(v).replace(/[,\s฿]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const txt = (v) => (v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim());
export const normName = (t) => txt(t).toLowerCase();

// ---- dates ----------------------------------------------------------------------------------
const TH_MONTHS = [
  ["ม.ค.", "มกราคม", "มค"], ["ก.พ.", "กุมภาพันธ์", "กพ"], ["มี.ค.", "มีนาคม", "มีค"], ["เม.ย.", "เมษายน", "เมย"],
  ["พ.ค.", "พฤษภาคม", "พค"], ["มิ.ย.", "มิถุนายน", "มิย"], ["ก.ค.", "กรกฎาคม", "กค"], ["ส.ค.", "สิงหาคม", "สค"],
  ["ก.ย.", "กันยายน", "กย"], ["ต.ค.", "ตุลาคม", "ตค"], ["พ.ย.", "พฤศจิกายน", "พย"], ["ธ.ค.", "ธันวาคม", "ธค"],
];
const validDate = (y, m, d) => {
  if (y >= 2400) y -= 543;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return "";
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return "";
  return isoDate(y, m, d);
};
// any date cell -> YYYY-MM-DD ("" if unreadable). Text dates are day-first (Thai convention).
export function parseDate(v) {
  if (v === null || v === undefined || v === "") return "";
  if (v instanceof Date) return isNaN(v) ? "" : validDate(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === "number") {   // Excel serial date (days since 1899-12-30)
    if (v < 20000 || v > 80000) return "";
    const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return validDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  const s = txt(v);
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return validDate(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/))) return validDate(+m[3], +m[2], +m[1]);
  return parseThaiDateText(s);
}
// "Sale Report\nวันที่ 1 พ.ย. 2569" -> 2026-11-01
export function parseThaiDateText(s) {
  const t = txt(s).replace(/วันที่/g, " ");
  for (let i = 0; i < 12; i++) {
    for (const name of TH_MONTHS[i]) {
      const re = new RegExp(`(\\d{1,2})\\s*${name.replace(/\./g, "\\.")}\\s*(\\d{4})`);
      const m = t.match(re);
      if (m) return validDate(+m[2], i + 1, +m[1]);
    }
  }
  return "";
}

const sheetRows = (ws) => XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });

// ---- BC export (salesperson x shop x date columns) -------------------------------------------
// "SCM_0001/ภิญญาพัชญ์ สุภาพแท้ (หนูนา)" -> { code, first, last, nickname }
export function parseSalesperson(raw) {
  const s = txt(raw);
  const [codePart, ...rest] = s.split("/");
  const namePart = rest.join("/");
  const nick = (namePart.match(/\(([^)]*)\)\s*$/) || [])[1] || "";
  const full = namePart.replace(/\([^)]*\)\s*$/, "").trim();
  const [first, ...last] = full.split(" ");
  const code = txt(codePart);
  const team = /^SCM/i.test(code) ? "SCM" : (code.match(/^([A-Za-z]+)[_-]/) || [])[1] || "";
  return { code, first: first || "", last: last.join(" "), nickname: txt(nick), team: team.toUpperCase() };
}

// ---- ไฟล์ Sales Lines แบบรายบรรทัด (View "QA & Training Export" → Analysis/Open in Excel) ----------------
// แปลงเป็นตารางแบบเดียวกับไฟล์ BC export (คน × เพจ × "<วันที่> ยอดขาย" / "<วันที่> ออเดอร์") เพื่อใช้ตัวอ่านเดิม
// นับเฉพาะ Document Type = Order · ไม่นับบรรทัด Cancelled · ยอดขาย = Amount Including VAT · ออเดอร์ = Document No. ไม่ซ้ำ
const hk = (v) => txt(v).toLowerCase().replace(/[^a-z0-9]/g, "");
export function flatSalesToPivot(rows) {
  const need = { type: ["documenttype"], doc: ["documentno"], date: ["orderdate"], sp: ["dimsalespersonname", "salespersonname"], shop: ["shopname"], amt: ["amountincludingvat", "amountinclvat"], st: ["ordermanagementstatus"] };
  const hIdx = rows.findIndex((r) => r && ["doc", "date", "sp", "shop", "amt"].every((k) => r.some((c) => need[k].includes(hk(c)))));
  if (hIdx < 0) return null;
  const h = rows[hIdx].map(hk), col = Object.fromEntries(Object.entries(need).map(([k, ns]) => [k, h.findIndex((x) => ns.includes(x))]));
  const agg = new Map(), dates = new Set();
  for (let r = hIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    if (col.type >= 0 && txt(row[col.type]) && !/^order$/i.test(txt(row[col.type]))) continue;
    if (col.st >= 0 && /cancel/i.test(txt(row[col.st]))) continue;
    const d = parseDate(row[col.date]), sp = txt(row[col.sp]), shop = txt(row[col.shop]);
    if (!d || !sp || !shop) continue;
    const k = `${sp}\u0001${shop}`; if (!agg.has(k)) agg.set(k, { sp, shop, by: new Map() });
    const by = agg.get(k).by; if (!by.has(d)) by.set(d, { sales: 0, docs: new Set() });
    const x = by.get(d); x.sales += num(row[col.amt]); if (txt(row[col.doc])) x.docs.add(txt(row[col.doc]));
    dates.add(d);
  }
  const ds = [...dates].sort(), dmy = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const head = ["Dim Salesperson Name", "Shop Name", ...ds.flatMap((d) => [`${dmy(d)} ยอดขาย`, `${dmy(d)} ออเดอร์`])];
  const body = [...agg.values()].map((g) => [g.sp, g.shop, ...ds.flatMap((d) => { const x = g.by.get(d); return x ? [Math.round(x.sales * 100) / 100, x.docs.size] : ["", ""]; })]);
  return [head, ...body];
}

export function parseBcWorkbook(wb) {
  const warnings = [];
  for (const name of wb.SheetNames) {
    const raw = sheetRows(wb.Sheets[name]);
    const rows = flatSalesToPivot(raw) || raw;
    const hIdx = rows.findIndex((r) => r && r.some((c) => /shop\s*name/i.test(txt(c))) && r.some((c) => /salesperson/i.test(txt(c))));
    if (hIdx < 0) continue;
    const header = rows[hIdx];
    const spCol = header.findIndex((c) => /salesperson/i.test(txt(c)));
    const shopCol = header.findIndex((c) => /shop\s*name/i.test(txt(c)));
    // a date column is either plain ("01/11/2026" = sales) or paired: "01/11/2026 ยอดขาย" + "01/11/2026 ออเดอร์"
    const cols = header.map((c, i) => {
      if (i === spCol || i === shopCol) return null;
      const t = txt(c); if (/^รวม/.test(t)) return null;
      const m = t.match(/^(.*?\d{4})\s*(ยอดขาย|ออเดอร์|sales|orders?)?\s*$/i);
      const date = m ? parseDate(m[1]) : parseDate(c);
      if (!date) return null;
      return { i, date, kind: m && m[2] && /ออเดอร์|order/i.test(m[2]) ? "orders" : "sales" };
    }).filter(Boolean);
    const dateCols = cols.filter((c) => c.kind === "sales");
    const orderCol = new Map(cols.filter((c) => c.kind === "orders").map((c) => [c.date, c.i]));
    const hasOrders = orderCol.size > 0;
    if (!dateCols.length) { warnings.push(`ชีต "${name}": ไม่พบคอลัมน์วันที่`); continue; }
    const out = [];
    let lastSp = "";
    for (let r = hIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const sp = txt(row[spCol]) || lastSp;   // tolerate merged / blank salesperson cells
      const shop = txt(row[shopCol]);
      if (txt(row[spCol])) lastSp = txt(row[spCol]);
      if (!sp || !shop) continue;
      if (/^(total|รวม|grand total)$/i.test(shop) || /^(total|รวม|grand total)$/i.test(sp)) continue;
      for (const dc of dateCols) {
        const v = num(row[dc.i]);
        const o = hasOrders && orderCol.has(dc.date) ? Math.round(num(row[orderCol.get(dc.date)])) : null;
        if (v !== 0 || o) out.push({ work_date: dc.date, raw_salesperson: sp, raw_shop: shop, sales: Math.round(v * 100) / 100, ...(hasOrders ? { orders: o || 0 } : {}) });
      }
    }
    // the same person+shop+date twice (shouldn't happen) is summed
    const merged = new Map();
    for (const o of out) {
      const k = `${o.work_date}|${o.raw_salesperson}|${o.raw_shop}`;
      if (merged.has(k)) { const m = merged.get(k); m.sales = Math.round((m.sales + o.sales) * 100) / 100; if (hasOrders) m.orders += o.orders; } else merged.set(k, { ...o });
    }
    const list = [...merged.values()];
    return { sheet: name, rows: list, dates: [...new Set(dateCols.map((d) => d.date))].sort(), warnings, hasOrders };
  }
  return { sheet: null, rows: [], dates: [], warnings: [...warnings, "ไม่พบหัวตาราง Dim Salesperson Name / Shop Name ในไฟล์นี้"] };
}

// ---- Facebook page sale report (one sheet per day, blank page name = same page as above) -------
const findCol = (header, tests) => header.findIndex((c) => tests.some((t) => (t instanceof RegExp ? t.test(txt(c)) : txt(c) === t)));

function parseFbDaySheet(name, rows) {
  // date: from the title in the first rows, else from the sheet name? (sheet "1" alone is not a date)
  let date = "";
  for (let r = 0; r < Math.min(rows.length, 6) && !date; r++) for (const c of rows[r] || []) { if (!date && c) date = parseThaiDateText(c); }
  const hIdx = rows.findIndex((r) => r && r.some((c) => txt(c) === "ชื่อเพจ"));
  if (hIdx < 0) return null;
  const h = rows[hIdx];
  const col = {
    page: findCol(h, ["ชื่อเพจ"]),
    jst: findCol(h, [/JST/i]),
    camp: findCol(h, ["ชื่อแคมเปญ"]),
    cid: findCol(h, [/^ID แคมเปญ/i, /campaign id/i]),
    inbox: findCol(h, [/^inbox$/i]),
    comment: findCol(h, [/^comment$/i]),
    total: findCol(h, [/^total$/i]),
    orders: findCol(h, ["จำนวนออเดอร์"]),
    sales: findCol(h, [/^ยอดขาย/]),
  };
  if (col.page < 0 || col.total < 0) return null;
  // header totals (ยอดขายรวมบน BC / จำนวนออเดอร์บน BC / จำนวน Lead รวม) for reconciliation
  const headerTotals = {};
  for (let r = 0; r < hIdx; r++) {
    const row = rows[r] || [];
    row.forEach((c, i) => {
      const t = txt(c);
      if (/ยอดขายรวม/.test(t)) headerTotals.sales = num(row[i + 1]);
      else if (/จำนวนออเดอร์/.test(t)) headerTotals.orders = num(row[i + 1]);
      else if (/Lead รวม/i.test(t)) headerTotals.leads = num(row[i + 1]);
    });
  }
  const pages = [], campaigns = [];
  let cur = null, seqByPage = new Map();
  for (let r = hIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const page = txt(row[col.page]);
    const jst = col.jst >= 0 ? txt(row[col.jst]) : "";
    const camp = col.camp >= 0 ? txt(row[col.camp]) : "";
    const cid = col.cid >= 0 ? txt(row[col.cid]) : "";
    const hasNum = [col.inbox, col.comment, col.total, col.orders, col.sales].some((i) => i >= 0 && row[i] !== null && row[i] !== "");
    if (!page && !jst && !camp && !cid) {
      if (hasNum && cur) break;          // the grand-total row at the bottom -> stop
      continue;                          // blank row
    }
    if (page) {
      cur = {
        work_date: date, raw_page_name: page, jst_shop: jst, note: txt(row[0]) && col.page !== 0 && typeof row[0] !== "number" && !(row[0] instanceof Date) && !parseDate(row[0]) ? txt(row[0]) : "",   // column A may hold the date, not a note
        campaign_count: 0, inbox: 0, comment: 0,
        leads: Math.round(num(row[col.total])), orders: col.orders >= 0 ? Math.round(num(row[col.orders])) : 0,
        sales: col.sales >= 0 ? Math.round(num(row[col.sales]) * 100) / 100 : 0,
      };
      pages.push(cur);
    } else if (!cur) continue;           // campaign row before any page: ignore
    if (camp || cid) {
      const inbox = col.inbox >= 0 ? Math.round(num(row[col.inbox])) : 0;
      const comment = col.comment >= 0 ? Math.round(num(row[col.comment])) : 0;
      cur.campaign_count += 1; cur.inbox += inbox; cur.comment += comment;
      const key = cur.raw_page_name;
      const seq = (seqByPage.get(key) || 0) + 1; seqByPage.set(key, seq);
      campaigns.push({ work_date: date, raw_page_name: key, seq, campaign_name: camp, campaign_id: cid, inbox, comment });
    }
  }
  // the same page name twice in one day: merge into one row
  const byName = new Map();
  for (const p of pages) {
    const k = normName(p.raw_page_name);
    if (!byName.has(k)) { byName.set(k, p); continue; }
    const a = byName.get(k);
    for (const f of ["campaign_count", "inbox", "comment", "leads", "orders"]) a[f] += p[f];
    a.sales = Math.round((a.sales + p.sales) * 100) / 100;
  }
  const merged = [...byName.values()];
  const sum = (f) => merged.reduce((s, p) => s + p[f], 0);
  const totals = { leads: sum("leads"), orders: sum("orders"), sales: Math.round(sum("sales") * 100) / 100 };
  const leadMismatch = merged.filter((p) => p.campaign_count > 0 && p.inbox + p.comment !== p.leads).length;
  return { sheet: name, date, pages: merged, campaigns, totals, headerTotals, leadMismatch };
}

// hour of day from "14", "14:00", "14.00", "14:00-14:59", 14, or an Excel time fraction (0.5833 = 14:00)
export function parseHour(v) {
  if (v == null || v === "") return null;
  if (typeof v === "number") { const h = v < 1 ? Math.floor(v * 24 + 1e-6) : Math.floor(v); return h >= 0 && h <= 23 ? h : null; }
  const m = String(v).trim().match(/^(\d{1,2})(?:[:.](\d{2}))?/);
  if (!m) return null; const h = +m[1]; return h >= 0 && h <= 23 ? h : null;
}

// combined daily sheet, one row per campaign: วันที่ | ชื่อเพจ | ชื่อร้านค้าใน JST | ชื่อแคมเปญ | ID แคมเปญ | Inbox | Comment | Total | จำนวนออเดอร์ | ยอดขายรายเพจ
// Inbox/Comment are per campaign; Total, orders and sales are page-day totals written on the page's first row only (other rows 0/blank).
function parseFbCampaignSheet(name, rows) {
  const hIdx = rows.findIndex((r) => r && r.some((c) => /^วันที่$/.test(txt(c))) && r.some((c) => /^ชื่อเพจ$/.test(txt(c)))
    && r.some((c) => /^(id แคมเปญ|ชื่อแคมเปญ)$/i.test(txt(c))) && r.some((c) => /^total$/i.test(txt(c))));
  if (hIdx < 0) return null;
  const h = rows[hIdx].map((x) => txt(x).toLowerCase());
  const c = (...names) => h.findIndex((x) => names.includes(x));
  const col = { date: c("วันที่"), page: c("ชื่อเพจ"), jst: c("ชื่อร้านค้าใน jst", "ชื่อร้านใน jst"), cname: c("ชื่อแคมเปญ"), cid: c("id แคมเปญ"),
    inbox: c("inbox"), comment: c("comment"), total: c("total"), orders: c("จำนวนออเดอร์", "ออเดอร์"), sales: c("ยอดขายรายเพจ", "ยอดขาย"),
    hour: c("ชั่วโมง", "เวลา", "hour", "time") };
  const byDate = new Map();
  for (let r = hIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const d = parseDate(row[col.date]); const page = txt(row[col.page]);
    if (!d || !page) continue;
    if (!byDate.has(d)) byDate.set(d, new Map());
    const pages = byDate.get(d);
    if (!pages.has(page)) pages.set(page, { work_date: d, raw_page_name: page, jst_shop: "", campaign_count: 0, inbox: 0, comment: 0, leads: 0, orders: 0, sales: 0, note: "", _camps: [], _totalRows: 0 });
    const p = pages.get(page);
    const inbox = Math.round(num(row[col.inbox])), comment = Math.round(num(row[col.comment])), total = Math.round(num(row[col.total]));
    const orders = col.orders >= 0 ? Math.round(num(row[col.orders])) : 0, sales = col.sales >= 0 ? num(row[col.sales]) : 0;
    if (!p.jst_shop && col.jst >= 0) p.jst_shop = txt(row[col.jst]);
    p.campaign_count++; p.inbox += inbox; p.comment += comment; p.leads += total; p.orders += orders; p.sales = Math.round((p.sales + sales) * 100) / 100;
    if (total || orders || sales) p._totalRows++;
    if (col.hour >= 0) {
      const hr = parseHour(row[col.hour]);
      if (hr != null) { p._hours ||= new Map(); p._hours.set(hr, (p._hours.get(hr) || 0) + (inbox + comment || total)); }
    }
    p._camps.push({ work_date: d, raw_page_name: page, seq: p._camps.length + 1, campaign_name: col.cname >= 0 ? txt(row[col.cname]) || null : null, campaign_id: col.cid >= 0 ? txt(row[col.cid]) || null : null, inbox, comment });
  }
  return [...byDate.entries()].sort().map(([date, m]) => {
    const all = [...m.values()];
    const pages = all.map(({ _camps, _totalRows, _hours, ...p }) => p);
    const hourly = all.flatMap((p) => (p._hours ? [...p._hours.entries()].map(([hour, leads]) => ({ work_date: date, raw_page_name: p.raw_page_name, hour, leads })) : []));
    return {
      sheet: name, date, pages, campaigns: all.flatMap((p) => p._camps), hourly, headerTotals: {},
      leadMismatch: all.filter((p) => p.inbox + p.comment !== p.leads).length,
      multiTotal: all.filter((p) => p._totalRows > 1).length,
      totals: { leads: pages.reduce((s, p) => s + p.leads, 0), orders: pages.reduce((s, p) => s + p.orders, 0), sales: Math.round(pages.reduce((s, p) => s + p.sales, 0) * 100) / 100 },
    };
  });
}

// rows exported earlier from this system / the combined PAGE_DAILY sheet: one row per page per day
function parseFbLongSheet(name, rows) {
  const hIdx = rows.findIndex((r) => r && r.some((c) => /^(date|วันที่)$/i.test(txt(c))) && r.some((c) => /^(page_name|ชื่อเพจ)$/i.test(txt(c)))
    && r.some((c) => /^(orders|ออเดอร์)$/i.test(txt(c))));   // campaign-level sheets have no orders column -> not this format
  if (hIdx < 0) return null;
  const h = rows[hIdx];
  const c = (names) => h.findIndex((x) => names.includes(txt(x).toLowerCase()));
  const col = {
    date: c(["date", "วันที่"]), page: c(["page_name", "ชื่อเพจ"]), jst: c(["jst_shop", "ชื่อร้านค้าใน jst"]),
    camp: c(["campaign_count", "จำนวนแคมเปญ"]), inbox: c(["inbox"]), comment: c(["comment"]), leads: c(["leads", "ลีด"]),
    orders: c(["orders", "ออเดอร์"]), sales: c(["sales", "ยอดขาย"]), note: c(["note", "หมายเหตุ"]),
  };
  const byDate = new Map();
  for (let r = hIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const d = parseDate(row[col.date]); const page = txt(row[col.page]);
    if (!d || !page) continue;
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d).push({
      work_date: d, raw_page_name: page, jst_shop: col.jst >= 0 ? txt(row[col.jst]) : "",
      campaign_count: col.camp >= 0 ? Math.round(num(row[col.camp])) : 0,
      inbox: col.inbox >= 0 ? Math.round(num(row[col.inbox])) : 0, comment: col.comment >= 0 ? Math.round(num(row[col.comment])) : 0,
      leads: Math.round(num(row[col.leads])), orders: col.orders >= 0 ? Math.round(num(row[col.orders])) : 0,
      sales: col.sales >= 0 ? Math.round(num(row[col.sales]) * 100) / 100 : 0, note: col.note >= 0 ? txt(row[col.note]) : "",
    });
  }
  return [...byDate.entries()].map(([date, pages]) => ({
    sheet: name, date, pages, campaigns: [], headerTotals: {}, leadMismatch: 0,
    totals: { leads: pages.reduce((s, p) => s + p.leads, 0), orders: pages.reduce((s, p) => s + p.orders, 0), sales: Math.round(pages.reduce((s, p) => s + p.sales, 0) * 100) / 100 },
  }));
}

export function parseFbWorkbook(wb, { onlySheets } = {}) {
  const days = [], skipped = [], warnings = [];
  for (const name of wb.SheetNames) {
    if (onlySheets && !onlySheets.includes(name)) continue;
    const rows = sheetRows(wb.Sheets[name]);
    const camp = parseFbCampaignSheet(name, rows);
    if (camp) {
      camp.forEach((d) => { if (d.leadMismatch) warnings.push(`${d.date}: ${d.leadMismatch} เพจที่ Total ไม่เท่ากับ Inbox + Comment รวม`); if (d.multiTotal) warnings.push(`${d.date}: ${d.multiTotal} เพจมียอด Total/ออเดอร์/ยอดขายมากกว่า 1 แถว — ระบบรวมให้ ตรวจว่าไม่ได้ใส่ซ้ำ`); });
      days.push(...camp); continue;
    }
    const long = parseFbLongSheet(name, rows);
    if (long) { days.push(...long); continue; }
    const day = parseFbDaySheet(name, rows);
    if (!day) { skipped.push(name); continue; }
    if (!day.date) { warnings.push(`ชีต "${name}": อ่านวันที่จากหัวรายงานไม่ได้ — ข้ามชีตนี้`); continue; }
    if (!day.pages.length) { skipped.push(name); continue; }
    days.push(day);
  }
  // the same date in two sheets (e.g. a template copy): keep the one with more pages
  const byDate = new Map();
  for (const d of days) {
    const prev = byDate.get(d.date);
    if (prev) warnings.push(`วันที่ ${d.date} อยู่ในชีต "${prev.sheet}" และ "${d.sheet}" — ใช้ชีตที่มีข้อมูลมากกว่า`);
    if (!prev || d.pages.length > prev.pages.length) byDate.set(d.date, d);
  }
  const list = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  return { days: list, skipped, warnings };
}

// ---- roster grid: rows = employees, columns = day of month, cell = shift/leave code ------------
// work location suffix: "A15 WFH", "M06 ONSITE"; no suffix = the shift's default location
const MODE_WORDS = { WFH: "WFH", HOME: "WFH", "บ้าน": "WFH", ONSITE: "OFFICE", OFFICE: "OFFICE", OFC: "OFFICE", "ออฟฟิศ": "OFFICE" };
export function buildRosterAoa({ year, month, employees, rosterByKey, teamName, shiftDefaults = {} }) {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const head = ["รหัสพนักงาน", "ชื่อเล่น", "ชื่อ-นามสกุล", "ทีม", ...Array.from({ length: days }, (_, i) => String(i + 1))];
  const body = employees.map((e) => [
    e.emp_code, e.nickname || "", `${e.first_name || ""} ${e.last_name || ""}`.trim(), teamName ? teamName(e.team) : e.team || "",
    ...Array.from({ length: days }, (_, i) => {
      const r = rosterByKey.get(`${isoDate(year, month, i + 1)}|${e.id}`);
      if (!r) return "";
      if (!r.shift_code) return r.leave_code || "";
      const def = shiftDefaults[r.shift_code] || "OFFICE", mode = r.work_mode || def;
      return mode === "WFH" ? `${r.shift_code} WFH` : def === "WFH" ? `${r.shift_code} ONSITE` : r.shift_code;
    }),
  ]);
  return [head, ...body];
}
// ตารางวันหยุดแบบ Excel ของหัวหน้า ("MASTER Schedule"): คอลัมน์ B = "ATLS_0001/ชื่อ (เล่น)", แถวถัดจากหัวตาราง = วันที่ของแต่ละคอลัมน์,
// ช่อง = W (ทำงาน) / OFF / EXOFF / SL / BL / VAC ... -> แปลงเป็นรูปแบบมาตรฐาน (รหัสพนักงาน + คอลัมน์วันที่ 1..31)
// W แปลงเป็นรหัสวันทำงานของระบบ (workCode) · แถวหัวหน้างาน (ไม่มีรหัสพนักงาน) ข้าม · อ่านเฉพาะตารางแรกของชีต
const xlDate = (v) => {
  if (v instanceof Date) return new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()));
  if (typeof v === "number" && v > 30000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5));
  const m = typeof v === "string" && v.match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
};
export function convertMasterSchedule(aoa, workCode = "D") {
  const h = aoa.findIndex((r, i) => r && /ชื่อ-นามสกุล/.test(txt(r[1])) && (aoa[i + 1] || []).filter((c) => xlDate(c)).length >= 20);
  if (h < 0) return null;
  const cols = (aoa[h + 1] || []).map((c, i) => ({ i, d: xlDate(c) })).filter((x) => x.d && x.i >= 2);
  const first = cols[0].d, year = first.getUTCFullYear(), month = first.getUTCMonth() + 1;
  const days = cols.filter((x) => x.d.getUTCFullYear() === year && x.d.getUTCMonth() + 1 === month);
  const head = ["รหัสพนักงาน", ...days.map((x) => String(x.d.getUTCDate()))], body = [];
  for (let r = h + 2; r < aoa.length; r++) {
    const row = aoa[r] || [];
    if (/ชื่อ-นามสกุล/.test(txt(row[1]))) break;          // ตารางถัดไป (หัวหน้างาน / สรุป) หยุดอ่าน
    const m = txt(row[1]).match(/^([A-Za-z]+_\d+)\s*\//);
    if (!m) continue;
    body.push([m[1].toUpperCase(), ...days.map((x) => { const v = txt(row[x.i]).toUpperCase(); return v === "W" ? workCode : v; })]);
  }
  return { aoa: [head, ...body], year, month, people: body.length };
}

// -> { changes: [{work_date, employee_id, shift_code|null, leave_code|null, work_mode|null}], clears: [...], errors: [] }
export function parseRosterAoa(aoa, { year, month, employeesByCode, shiftCodes, leaveCodes }) {
  const errors = [], changes = [], clears = [];
  const hIdx = aoa.findIndex((r) => r && txt(r[0]) === "รหัสพนักงาน");
  if (hIdx < 0) return { changes, clears, errors: ["ไม่พบหัวตาราง (คอลัมน์แรกต้องเป็น \"รหัสพนักงาน\")"] };
  const h = aoa[hIdx];
  const dayCols = h.map((c, i) => ({ i, d: /^\d{1,2}$/.test(txt(c)) ? +txt(c) : 0 })).filter((x) => x.d >= 1 && x.d <= 31);
  const shifts = new Set(shiftCodes.map((c) => c.toUpperCase())), leaves = new Set(leaveCodes.map((c) => c.toUpperCase()));
  for (let r = hIdx + 1; r < aoa.length; r++) {
    const row = aoa[r] || [];
    const code = txt(row[0]);
    if (!code) continue;
    const emp = employeesByCode.get(code);
    if (!emp) { errors.push(`แถว ${r + 1}: ไม่พบรหัสพนักงาน ${code}`); continue; }
    for (const dc of dayCols) {
      const date = validDate(year, month, dc.d);
      if (!date) continue;
      const raw = txt(row[dc.i]).toUpperCase();
      if (!raw) { clears.push({ work_date: date, employee_id: emp.id }); continue; }
      const m = shifts.has(raw) || leaves.has(raw) ? [raw, raw] : raw.match(/^(\S+?)(?:[\s\-_/]+(\S+))?$/);
      const v = m ? m[1] : raw, mode = m && m[2] ? MODE_WORDS[m[2]] : null;
      if (m && m[2] && !mode) { errors.push(`แถว ${r + 1} (${code}) วันที่ ${dc.d}: ไม่รู้จักสถานที่ "${m[2]}" (ใช้ WFH หรือ ONSITE)`); continue; }
      if (shifts.has(v)) changes.push({ work_date: date, employee_id: emp.id, shift_code: shiftCodes.find((c) => c.toUpperCase() === v), leave_code: null, work_mode: mode });
      else if (leaves.has(v) && !mode) changes.push({ work_date: date, employee_id: emp.id, shift_code: null, leave_code: leaveCodes.find((c) => c.toUpperCase() === v), work_mode: null });
      else if (leaves.has(v)) errors.push(`แถว ${r + 1} (${code}) วันที่ ${dc.d}: วันหยุด/ลา "${v}" ใส่สถานที่ทำงานไม่ได้`);
      else errors.push(`แถว ${r + 1} (${code}) วันที่ ${dc.d}: ไม่รู้จักรหัส "${raw}"`);
    }
  }
  return { changes, clears, errors };
}

// ---- page assignments (long format) ------------------------------------------------------------
export const ASSIGN_HEADERS = ["วันที่", "เพจ", "รหัสพนักงาน", "ชื่อเล่น", "กะ", "หมายเหตุ"];
export function parseAssignRows(aoa, { pagesByNorm, employeesByCode, shiftCodes }) {
  const errors = [], rows = [];
  const hIdx = aoa.findIndex((r) => r && txt(r[0]) === "วันที่");
  if (hIdx < 0) return { rows, errors: ["ไม่พบหัวตาราง (คอลัมน์แรกต้องเป็น \"วันที่\")"] };
  const h = aoa[hIdx].map(txt);
  const ci = (n) => h.indexOf(n);
  const cDate = ci("วันที่"), cPage = ci("เพจ"), cEmp = ci("รหัสพนักงาน"), cShift = ci("กะ"), cNote = ci("หมายเหตุ");
  const shifts = new Map(shiftCodes.map((c) => [c.toUpperCase(), c]));
  for (let r = hIdx + 1; r < aoa.length; r++) {
    const row = aoa[r] || [];
    if (!row.some((c) => txt(c))) continue;
    const date = parseDate(row[cDate]); const page = pagesByNorm.get(normName(row[cPage])); const emp = employeesByCode.get(txt(row[cEmp]));
    if (!date) { errors.push(`แถว ${r + 1}: วันที่ไม่ถูกต้อง`); continue; }
    if (!page) { errors.push(`แถว ${r + 1}: ไม่พบเพจ "${txt(row[cPage])}"`); continue; }
    if (!emp) { errors.push(`แถว ${r + 1}: ไม่พบรหัสพนักงาน "${txt(row[cEmp])}"`); continue; }
    const s = cShift >= 0 ? txt(row[cShift]).toUpperCase() : "";
    if (s && !shifts.has(s)) { errors.push(`แถว ${r + 1}: ไม่รู้จักกะ "${s}"`); continue; }
    rows.push({ work_date: date, page_id: page.id, employee_id: emp.id, shift_code: s ? shifts.get(s) : null, note: cNote >= 0 ? txt(row[cNote]) || null : null });
  }
  return { rows, errors };
}

// ---- employees ---------------------------------------------------------------------------------
export const EMPLOYEE_HEADERS = ["รหัสพนักงาน", "ชื่อ", "นามสกุล", "ชื่อเล่น", "ทีม", "สถานะ", "กะประจำ", "วันที่เริ่มงาน", "วันที่ลาออก", "เบอร์โทร", "หมายเหตุ"];
export function parseEmployeeRows(aoa, { teamCodes, statusNames, shiftCodes }) {
  const errors = [], rows = [];
  const hIdx = aoa.findIndex((r) => r && txt(r[0]) === "รหัสพนักงาน");
  if (hIdx < 0) return { rows, errors: ["ไม่พบหัวตาราง (คอลัมน์แรกต้องเป็น \"รหัสพนักงาน\")"] };
  const h = aoa[hIdx].map(txt);
  const g = (row, n) => { const i = h.indexOf(n); return i >= 0 ? txt(row[i]) : ""; };
  for (let r = hIdx + 1; r < aoa.length; r++) {
    const row = aoa[r] || [];
    const code = g(row, "รหัสพนักงาน");
    if (!code) continue;
    const team = g(row, "ทีม"), status = g(row, "สถานะ"), shift = g(row, "กะประจำ");
    if (team && !teamCodes.includes(team)) { errors.push(`แถว ${r + 1} (${code}): ไม่พบทีม "${team}"`); continue; }
    if (status && !statusNames.includes(status)) { errors.push(`แถว ${r + 1} (${code}): ไม่พบสถานะ "${status}"`); continue; }
    if (shift && !shiftCodes.includes(shift)) { errors.push(`แถว ${r + 1} (${code}): ไม่พบกะ "${shift}"`); continue; }
    const iStart = h.indexOf("วันที่เริ่มงาน"), iEnd = h.indexOf("วันที่ลาออก");
    rows.push({
      emp_code: code, first_name: g(row, "ชื่อ"), last_name: g(row, "นามสกุล"), nickname: g(row, "ชื่อเล่น"),
      team: team || null, status: status || undefined, default_shift: shift || null,
      start_date: iStart >= 0 ? parseDate(row[iStart]) || null : null, end_date: iEnd >= 0 ? parseDate(row[iEnd]) || null : null,
      phone: g(row, "เบอร์โทร") || null, note: g(row, "หมายเหตุ") || null,
    });
  }
  return { rows, errors };
}

// ---- small helpers ----------------------------------------------------------------------------
export const chunk = (arr, size) => { const out = []; for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size)); return out; };
export const sheetAoa = (wb, name) => sheetRows(wb.Sheets[name || wb.SheetNames[0]]);

// ---- page registry ---------------------------------------------------------------------------
export const PAGE_HEADERS = ["ชื่อเพจ", "ชื่อร้านใน JST", "ทีม", "ใช้งาน", "หมายเหตุ"];
const yes = (v) => !/^(ไม่|no|n|false|0|ปิด)$/i.test(txt(v));
export function parsePageRows(aoa, { teamCodes }) {
  const errors = [], rows = [];
  const hIdx = aoa.findIndex((r) => r && r.some((c) => txt(c) === "ชื่อเพจ"));
  if (hIdx < 0) return { rows, errors: ["ไม่พบหัวตาราง (ต้องมีคอลัมน์ \"ชื่อเพจ\")"] };
  const h = aoa[hIdx].map(txt);
  const ci = (n) => h.indexOf(n);
  const cName = ci("ชื่อเพจ"), cJst = ci("ชื่อร้านใน JST"), cTeam = ci("ทีม"), cAct = ci("ใช้งาน"), cNote = ci("หมายเหตุ");
  const seen = new Set();
  for (let r = hIdx + 1; r < aoa.length; r++) {
    const row = aoa[r] || [];
    const name = txt(row[cName]);
    if (!name) continue;
    const k = normName(name);
    if (seen.has(k)) { errors.push(`แถว ${r + 1}: "${name}" ซ้ำกับแถวก่อนหน้า`); continue; }
    seen.add(k);
    const teams = [...new Set((cTeam >= 0 ? txt(row[cTeam]) : "").split(/[,;/|\s]+/).map((x) => x.trim()).filter(Boolean))];
    const badTeam = teams.find((t) => !teamCodes.includes(t));
    if (badTeam) { errors.push(`แถว ${r + 1} (${name}): ไม่พบทีม "${badTeam}"`); continue; }
    rows.push({ name, jst_name: cJst >= 0 ? txt(row[cJst]) || null : null, teams,
      active: cAct >= 0 && txt(row[cAct]) ? yes(row[cAct]) : true, note: cNote >= 0 ? txt(row[cNote]) || null : null });
  }
  return { rows, errors };
}
