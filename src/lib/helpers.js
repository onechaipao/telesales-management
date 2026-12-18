export const PERMISSION_FIELDS = [
  { key: "manageEmployees", label: "จัดการพนักงาน", hint: "เพิ่ม/แก้ไข/ลบพนักงาน ทีม สถานะ และนำเข้าจาก Excel" },
  { key: "manageRoster", label: "จัดตารางวันหยุด", hint: "ตารางวันหยุดรายเดือน วันลา กติกาวันหยุด และอนุมัติคำขอลา/สลับวันหยุด" },
  { key: "viewRosterStats", label: "ดูกราฟสถิติวันหยุด / การลา", hint: "เห็นกราฟสรุปและกราฟเชิงลึกเรื่องวันหยุด การลา ลาครึ่งวัน ทำงานในวันหยุด และการผิดกติกา ในหน้าตารางวันหยุด" },
  { key: "managePages", label: "จัดลีด (ยังไม่เปิดใช้)", hint: "สำรองไว้สำหรับฟังก์ชันจัดลีดที่จะวางแผนภายหลัง" },
  { key: "manageLeads", label: "ระบบแบ่งลีด", hint: "นำเข้าลีด แบ่งลีด ย้ายผู้ถือ และตั้งวันรอก่อนโทรรอบใหม่" },
  { key: "manageSales", label: "นำเข้าข้อมูล (Runrat / BC)", hint: "ดึงข้อมูลจากชีต Runrat นำเข้าไฟล์ BC ยืนยันรายการรอตรวจ และลบไฟล์ที่นำเข้า" },
  { key: "postNews", label: "เขียนข่าวสาร / ประกาศถึงพนักงาน", hint: "สร้าง แก้ไข ลบประกาศ เลือกส่งถึงทุกคน รายทีม หรือรายคน และดูว่าใครอ่านแล้ว" },
  { key: "manageCommission", label: "ตั้งเป้าและค่าคอมมิชชั่น", hint: "สร้าง/แก้ไขแผนค่าคอม (ขั้นบันได / คงที่ %) กำหนดแผนให้ทีมหรือรายคน และดูประมาณการค่าคอมของทุกคน" },
  { key: "chatSup", label: "ตอบแชทพนักงาน", hint: "เห็นห้องทีมและห้องปรึกษาซุปของพนักงาน เลือกได้ว่าทุกทีมหรือบางทีม" },
  { key: "manageDuels", label: "จัดการท้าดวล", hint: "เสนอท้าดวลให้พนักงาน (คน ทีม กลุ่ม) อนุมัติคำท้าของพนักงาน และยกเลิกดวลก่อนจบช่วงดวล" },
  { key: "assignMissions", label: "มอบหมายภารกิจ", hint: "ตั้งภารกิจให้พนักงานรายคนหรือทั้งทีม จากผลงาน Telesale ยอดขาย และลีด เลือกได้ว่าทุกทีมหรือบางทีม" },
  { key: "viewAsStaff", label: "ดูในมุมมองพนักงาน", hint: "เปิดแอปพนักงานของแต่ละคนดูได้ (ดูอย่างเดียว) เลือกได้ว่าดูได้ทุกทีมหรือบางทีม · ระบบบันทึกว่าใครดูใคร" },
  { key: "ticketView", label: "ดู Ticket ออเดอร์ และรับแจ้งเตือน", hint: "เห็นเมนู Ticket ออเดอร์ที่พนักงานเปิด และตัวเลขแจ้งเตือนเมื่อมี Ticket ใหม่หรือพนักงานตอบกลับ เลือกได้ว่ารับทุกทีมหรือบางทีม" },
  { key: "ticketManage", label: "ตอบ / เปลี่ยนสถานะ / ปิด Ticket", hint: "ตอบกลับพนักงาน เปลี่ยนสถานะเป็นกำลังดำเนินการ และปิด Ticket ในทีมที่รับ (ต้องเปิดสิทธิ์ดู Ticket ด้วย)" },
  { key: "ticketCategories", label: "ตั้งค่าหมวดหมู่ Ticket", hint: "เพิ่ม แก้ชื่อ ปิดใช้ และเรียงลำดับหมวดหมู่ปัญหาที่พนักงานเลือกตอนเปิด Ticket" },
  { key: "manageUsers", label: "จัดการผู้ใช้งานระบบ", hint: "กำหนดสิทธิ์ ระงับผู้ใช้ และดูประวัติการแก้ไข" },
];
// สิทธิ์ของบทบาทพนักงาน (แอปพนักงาน)
export const STAFF_PERMISSION_FIELDS = [
  { key: "ticketOpen", label: "เปิด Ticket ติดตามออเดอร์", hint: "ติ๊กเลือกออเดอร์ในเมนูสถานะออเดอร์แล้วเปิด Ticket ถึงหัวหน้า ระบุหมายเหตุและความเร่งด่วนได้" },
  { key: "ticketClose", label: "ปิด Ticket ของตัวเอง", hint: "กดปิด Ticket ที่ตัวเองเปิดไว้เมื่อเรื่องจบแล้ว ใส่หมายเหตุตอนปิดได้ หัวหน้าเห็นว่าใครปิดและเมื่อไร" },
  { key: "duelCreate", label: "ท้าดวลเพื่อน", hint: "ท้าดวลพนักงานคนอื่นเองในหน้า Telesale Arena (ตัววัดและจำนวนวันตั้งได้ที่ตั้งค่า Arena)" },
];
export const noPerms = () => Object.fromEntries(PERMISSION_FIELDS.map((p) => [p.key, false]));
export const ROLE_PRESETS = {
  supervisor: { label: "Supervisor (ทำได้ทุกอย่าง)", perms: Object.fromEntries(PERMISSION_FIELDS.map((p) => [p.key, true])) },
  viewer: { label: "ผู้บริหาร (ดูอย่างเดียว)", perms: noPerms() },
};

export const thb = (n, d = 0) => (Number(n) || 0).toLocaleString("th-TH", { minimumFractionDigits: d, maximumFractionDigits: d });
export const money = (v) => (v == null || !Number.isFinite(+v) ? "–" : `฿${thb(v)}`);
export const pct = (a, b, d = 1) => (b ? `${((a / b) * 100).toFixed(d)}%` : "–");

const TH_MONTHS_SHORT = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
export const TH_MONTHS_FULL = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
export const TH_DOW = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const pad2 = (n) => String(n).padStart(2, "0");
export const isoDate = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;
export const todayIso = () => { const t = new Date(); return isoDate(t.getFullYear(), t.getMonth() + 1, t.getDate()); };
export const addDays = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return isoDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); };
export const dowOf = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const monthStart = (iso) => iso.slice(0, 8) + "01";
export const monthEnd = (iso) => { const [y, m] = iso.split("-").map(Number); return isoDate(y, m, daysInMonth(y, m)); };
export const fmtDate = (iso) => { if (!iso) return "-"; const [y, m, d] = iso.split("-").map(Number); return `${d} ${TH_MONTHS_SHORT[m - 1]} ${y + 543}`; };
export const fmtDateDow = (iso) => (iso ? `${TH_DOW[dowOf(iso)]} ${fmtDate(iso)}` : "-");
// วัน/เดือน/ปี พ.ศ. ครบ เช่น 09/12/2569 (ใช้กับวันที่จาก BC ทุกจุดของสถานะออเดอร์)
export const fmtDM = (iso) => (iso ? `${+String(iso).slice(8, 10)}/${+String(iso).slice(5, 7)}` : "");
// ป้ายตอนชี้กราฟรายวัน: วันที่เต็มจากข้อมูลของแท่งนั้น (แกนย่อได้ ตอนชี้เห็นเต็ม)
export const tipDate = (l, p) => { const x = p?.[0]?.payload || {}; const d = [x.d, x.k].find((v) => /^\d{4}-\d\d-\d\d$/.test(String(v || ""))); return `${d ? fmtDMY(d) : l}${x.fresh ? " (ยังไม่นิ่ง)" : ""}`; };
export const fmtDMY = (iso) => { if (!iso) return ""; const [y, m, d] = String(iso).slice(0, 10).split("-"); return `${d}/${m}/${+y + 543}`; };
export const fmtShort = (iso) => { if (!iso) return ""; const [, m, d] = iso.split("-").map(Number); return `${d} ${TH_MONTHS_SHORT[m - 1]}`; };
export const fmtMonth = (y, m) => `${TH_MONTHS_FULL[m - 1]} ${y + 543}`;
export const fmtTime = (t) => (t ? String(t).slice(0, 5).replace(/^00:00$/, "24:00") : "");

export const empLabel = (e) => (e ? (e.nickname ? `${e.nickname} (${e.emp_code})` : `${e.first_name} ${e.last_name} (${e.emp_code})`) : "-");
export const empFull = (e) => (e ? `${e.first_name || ""} ${e.last_name || ""}`.trim() : "");
export const byKey = (list, k = "id") => Object.fromEntries((list || []).map((x) => [x[k], x]));
export const contrastText = (hex) => {
  const h = (hex || "#667085").replace("#", ""); const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? "#1B2A4C" : "#FFFFFF";
};
export const errText = (err) => {
  const m = err?.message || String(err || "");
  if (/duplicate key/.test(m)) return "ข้อมูลนี้มีอยู่แล้ว (รหัส/ชื่อซ้ำ)";
  if (/violates foreign key/.test(m)) return "ยังมีข้อมูลอื่นใช้รายการนี้อยู่ จึงลบไม่ได้";
  if (/permission denied|row-level security/.test(m)) return "คุณไม่มีสิทธิ์ทำรายการนี้";
  if (/roster_one_kind/.test(m)) return "ช่องหนึ่งต้องเป็นวันทำงาน หรือวันหยุด/ลา อย่างใดอย่างหนึ่ง";
  return m;
};

// search an employee (or a report row about one) by nickname, first / last / full name or code
export const matchEmp = (e, q) => {
  const t = (q || "").trim().toLowerCase(); if (!t) return true;
  return [e.nickname, e.first_name, e.last_name, e.full_name, e.emp_code, `${e.first_name || ""} ${e.last_name || ""}`]
    .some((v) => v && String(v).toLowerCase().includes(t));
};
