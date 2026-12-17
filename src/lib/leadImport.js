// นำเข้าลีด: จับคู่หัวคอลัมน์ → แปลงค่าตามชนิดคอลัมน์ → แยกค่าที่ไม่รู้จัก / ออเดอร์ซ้ำในไฟล์ / แถวที่ข้อมูลไม่ครบ
// ใช้กับไฟล์ที่อ่านด้วย XLSX (header: 1, raw: true) · วันที่ใน Excel มาเป็นเลขซีเรียล
import { parseDate, splitName } from "./runrat.js";

export const normKey = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const isEmpty = (v) => v == null || String(v).trim() === "";

// เลขออเดอร์: ตัด .0 ท้าย ช่องว่าง และตัวเลขแบบ 4.30E+06
export function normalizeOrderNo(v) {
  if (isEmpty(v)) return "";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v));
  return String(v).trim().replace(/\s+/g, "").replace(/\.0+$/, "");
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const isSerialDate = (v) => typeof v === "number" && v >= 20000 && v < 80000; // ค.ศ. 1954–2119
// วันที่: เลขซีเรียล Excel (มีเวลาได้) · ข้อความ ว/ด/ป, ป-ด-ว, พ.ศ. · Date
export function toIsoDate(v) {
  if (isEmpty(v)) return null;
  if (isSerialDate(v)) return new Date(EXCEL_EPOCH + Math.floor(v) * 86400000).toISOString().slice(0, 10);
  if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  return parseDate(String(v).trim().split(/[ T]/)[0]);
}

export function toNumber(v) {
  if (typeof v === "number") return v;
  const s = String(v ?? "").trim().replace(/[฿,\s]/g, "");
  return s !== "" && Number.isFinite(+s) ? +s : null;
}

export const colLetter = (i) => { let s = ""; for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

// จับคู่หัวคอลัมน์กับคอลัมน์ของระบบ
// fields: [{key, label, kind, aliases}] (เฉพาะที่ยังไม่เก็บเข้าคลัง) · template: {หัวคอลัมน์: key | ""} (จำจากครั้งก่อน, "" = ไม่ใช้)
// คืน [{col, letter, header, key, by: 'template'|'alias'|'value'|null}] · คอลัมน์ระบบหนึ่งตัวจับคู่ได้คอลัมน์เดียว
export function mapHeaders(headers, rows, fields, template = {}) {
  const used = new Set(), out = headers.map((h, col) => ({ col, letter: colLetter(col), header: String(h ?? "").trim(), key: null, by: null }));
  const tpl = Object.fromEntries(Object.entries(template).map(([h, k]) => [normKey(h), k]));
  const byName = new Map();
  for (const f of fields) for (const n of [f.label, ...(f.aliases || [])]) if (!byName.has(normKey(n))) byName.set(normKey(n), f.key);
  for (const m of out) {
    const t = tpl[normKey(m.header)];
    if (t !== undefined && m.header) { if (t && !used.has(t) && fields.some((f) => f.key === t)) { m.key = t; used.add(t); } m.by = "template"; }
  }
  for (const m of out) {
    if (m.by || !m.header) continue;
    const k = byName.get(normKey(m.header));
    // ผู้ถือ (รหัสพนักงาน): ปกติไฟล์นำเข้าไม่ระบุ ลีดเข้าคลังแล้วแบ่งในระบบ · ใช้เมื่อซุปเลือกเอง หรือรูปแบบไฟล์ที่จำไว้ระบุ
    if (k && !used.has(k) && k !== "emp") { m.key = k; m.by = "alias"; used.add(k); }
  }
  // หัวคอลัมน์ว่างหรือเป็นตัวเลข (เช่น K = "0"): ดูจากค่า ถ้าเป็นวันที่เกือบทั้งหมด → คอลัมน์วันที่ที่ยังว่าง
  const dateField = fields.find((f) => f.kind === "date" && !used.has(f.key));
  for (const m of out) {
    if (m.by || !dateField || used.has(dateField.key) || !(m.header === "" || /^-?\d+(\.\d+)?$/.test(m.header))) continue;
    const vals = rows.slice(0, 200).map((r) => r[m.col]).filter((v) => !isEmpty(v));
    if (vals.length && vals.filter((v) => toIsoDate(v)).length / vals.length >= 0.8) { m.key = dateField.key; m.by = "value"; used.add(dateField.key); }
  }
  return out;
}

// ค่าในไฟล์ → ตัวเลือกของคอลัมน์ (ชื่อ หรือคำพ้อง, ไม่สนตัวพิมพ์/ช่องว่าง) · ตัวเลือกที่เก็บเข้าคลังแล้วไม่จับคู่
export function matchOption(value, options) {
  const k = normKey(value);
  const o = (options || []).find((x) => !x.archived_at && (normKey(x.label) === k || (x.synonyms || []).some((s) => normKey(s) === k)));
  return o ? o.label : null;
}

// แปลงแถว · optionsBy: {fieldKey: [options]} · คืน {items, unknown, dups, bad, holders}
// items: [{row, order_no, holder, values, raw}] (row = เลขแถวใน Excel) · raw = ค่าที่แปลงไม่ได้ เก็บไว้ไม่ทิ้ง
export function buildRows(rows, mapping, fields, optionsBy, { firstRow = 2 } = {}) {
  const F = Object.fromEntries(fields.map((f) => [f.key, f]));
  const cols = mapping.filter((m) => m.key && F[m.key]);
  const items = [], bad = [], unk = new Map(), seen = new Map(), holders = new Set();
  rows.forEach((r, i) => {
    if (!r || r.every(isEmpty)) return;
    const it = { row: firstRow + i, order_no: "", holder: null, values: {}, raw: {} };
    for (const m of cols) {
      const v = r[m.col], f = F[m.key];
      if (isEmpty(v)) continue;
      if (f.key === "o") { it.order_no = normalizeOrderNo(v); continue; }
      if (f.key === "emp") { const s = splitName(v); if (s) { it.holder = s.emp_code; holders.add(s.emp_code); } else it.raw.emp = String(v).trim(); continue; }
      let out = null;
      if (f.kind === "list") out = matchOption(v, optionsBy[f.key]);
      else if (f.kind === "date") out = toIsoDate(v);
      else if (f.kind === "number" || f.kind === "money") out = toNumber(v);
      else if (f.kind === "order") out = normalizeOrderNo(v);
      else out = String(v).trim();
      if (out == null || out === "") {
        it.raw[f.key] = String(v).trim();
        if (f.kind === "list") { const k = f.key + "\u0000" + normKey(v); const u = unk.get(k) || { key: f.key, label: f.label, value: String(v).trim(), n: 0 }; u.n++; unk.set(k, u); }
      } else it.values[f.key] = out;
    }
    if (!it.order_no) { bad.push({ row: it.row, reason: "ไม่มีเลขออเดอร์" }); return; }
    (seen.get(it.order_no) || seen.set(it.order_no, []).get(it.order_no)).push(items.length);
    items.push(it);
  });
  const dups = [...seen].filter(([, ix]) => ix.length > 1).map(([order_no, ix]) => ({ order_no, rows: ix.map((j) => items[j].row) }));
  return { items, unknown: [...unk.values()].sort((a, b) => b.n - a.n), dups, bad, holders: [...holders] };
}

// ค่าที่ไม่รู้จัก: choices[`${key}\u0000${value}`] = {action:'map', to} | {action:'raw'} | {action:'drop'}
// map → ย้ายจาก raw เข้า values · drop → ทิ้งค่านั้น · raw (ค่าเริ่มต้น) → เก็บค่าดิบ ติดธงให้ตรวจ
export function applyUnknown(items, choices) {
  return items.map((it) => {
    let { values, raw } = it, changed = false;
    for (const [k, v] of Object.entries(it.raw)) {
      const c = choices[k + "\u0000" + v];
      if (!c || c.action === "raw") continue;
      if (!changed) { values = { ...values }; raw = { ...raw }; changed = true; }
      delete raw[k];
      if (c.action === "map" && c.to) values[k] = c.to;
    }
    return changed ? { ...it, values, raw } : it;
  });
}

// ออเดอร์ซ้ำในไฟล์: เก็บแถวที่เลือก (ค่าเริ่มต้น = แถวล่างสุด) · pick: {order_no: row}
export function resolveDups(items, pick = {}) {
  const last = new Map();
  items.forEach((it) => last.set(it.order_no, it.row));
  return items.filter((it) => it.row === (pick[it.order_no] ?? last.get(it.order_no)));
}

// กรณีของลีดที่มีในระบบแล้ว (ชื่อ + ตัวเลือก + ค่าเริ่มต้น) · ตรงกับ lead_import_commit
export const CASES = {
  new: { label: "ลีดใหม่ ไม่เคยมีในระบบ", actions: [["import", "นำเข้า"]] },
  open_same: { label: "ยังเปิดอยู่ ทีมเดียวกัน (กำลังโทร)", note: "ผลที่พนักงานกรอกไว้ยังอยู่", actions: [["skip", "ข้าม ให้คนเดิมทำต่อ"], ["update_base", "อัปเดตเฉพาะข้อมูลตั้งต้น (สินค้า ราคา วันที่)"], ["pool", "ดึงกลับเข้าคลังแล้วแบ่งใหม่"]] },
  held_other: { label: "ทีมนี้ถืออยู่แล้วกับอีกคน", note: "ย้ายแล้วมีบันทึกทุกครั้ง", actions: [["keep", "คงคนเดิมไว้"], ["move", "ย้ายให้คนตามไฟล์"]] },
  open_other_team: { label: "ยังเปิดอยู่ที่ทีมอื่น", note: "ปิดรอบเดิมว่า \"ย้ายทีม\" แล้วเปิดรอบใหม่", actions: [["move", "ย้ายมาทีมนี้"], ["skip", "ข้าม"]] },
  reopen: { label: "เคยโทรจบแล้ว → เปิดรอบโทรใหม่", note: "ประวัติรอบก่อนยังอยู่", actions: [["reopen", "เปิดรอบใหม่"], ["skip", "ข้าม"]] },
  waiting: { label: "ยังไม่ครบวันรอ (เพิ่งโทร)", note: "วันรอตั้งได้ที่หน้าตั้งค่า", actions: [["wait", "พักไว้ เข้าคลังเองเมื่อครบวัน"], ["now", "นำเข้าเลย ไม่ต้องรอ"], ["skip", "ข้าม"]] },
  never: { label: "ตั้งไว้ว่าไม่โทรซ้ำ", note: "เช่น สั่งแล้วไม่รับ", actions: [["skip", "ข้าม"], ["now", "นำเข้าเลย"]] },
};
export const defaultActions = () => Object.fromEntries(Object.entries(CASES).map(([k, c]) => [k, c.actions[0][0]]));
// ลีดที่จะถูกนำเข้า/เปลี่ยน ตามตัวเลือก (ไว้แสดงยอดรวมก่อนยืนยัน)
export const IMPORTING = { import: 1, update_base: 1, pool: 1, move: 1, reopen: 1, wait: 1, now: 1 };
