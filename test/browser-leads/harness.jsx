// หน้านำเข้าลีดในเบราว์เซอร์จริง · ฐานข้อมูลจำลอง (ค่าเริ่มต้นตาม migration 20261218/20261219)
import React from "react";
import ReactDOM from "react-dom/client";
import "../../src/styles.css";
import LeadImport from "../../src/screens/LeadImport";
const P = (ab, c) => ({ ADMIN: "edit", SUP: "edit", "team:A": ab, "team:B": ab, "team:C": c });
const fields = [["o", "เลขออเดอร์", "order", ["หมายเลขคำสั่งซื้อภายใน", "หมายเลขออเดอร์"], P("view", "view")], ["emp", "ผู้ถือ (รหัสพนักงาน)", "text", ["รหัสพนักงาน"], {}],
  ["code", "รหัสสินค้า", "text", ["รหัสสินค้า"], P("view", "view")], ["p", "ชื่อสินค้า", "text", ["ชื่อสินค้า"], P("view", "view")], ["pr", "ราคา", "money", ["ราคา"], P("view", "view")],
  ["last", "เหตุผลการโทร", "list", ["เหตุผลการโทร"], P("edit", "edit")], ["abprod", "สินค้าที่ทีม AB ขายได้", "text", [], P("hide", "view")], ["note", "ข้อความปิดการขาย/หมายเหตุ", "text", ["หมายเหตุจากผู้ขาย"], P("edit", "edit")],
  ["amt", "ยอดขาย", "money", ["ยอดขาย"], P("edit", "edit")], ["newo", "New Order", "order", ["เลขที่ออร์เดอร์ใหม่", "New Order"], P("edit", "edit")], ["ost", "สถานะออเดอร์", "list", ["สถานะออเดอร์"], P("edit", "hide")],
  ["fb", "Feedback", "text", ["Feedback"], P("hide", "edit")], ["hist", "ประวัติลีด (ประเภทลีด)", "list", ["ผลการโทร", "ประวัติลีด"], P("hide", "edit")], ["od", "วันที่ออเดอร์เดิม", "date", ["วันที่ขาย"], P("view", "view")],
  ["gnote", "หมายเหตุทั่วไป", "text", ["หมายเหต", "หมายเหตุ"], P("hide", "edit")], ["chk", "เช็คออร์เดอร์/สรุปการจัดส่ง", "list", ["เช็คออร์เดอร์", "เช็คออร์เดอร์ /สรุปการจัดส่ง"], {}]]
  .map(([key, label, kind, aliases, perms], i) => ({ key, label, kind, aliases, perms, calc: false, sort_order: i }));
const options = [["last", "ขายได้-COD", ["ขายได้/COD"]], ["last", "ขายได้-นัดจัดส่ง", []], ["last", "ไม่รับสาย", []], ["hist", "AB ขายได้", []], ["hist", "ไม่เคยโทร", ["Lead Team A&B ไม่ได้โทร"]], ["chk", "นัดจัดส่ง OK", []]]
  .map(([field_key, label, synonyms]) => ({ field_key, label, synonyms }));
const templates = [{ id: "t1", name: "ไฟล์ซุปเตรียมจาก JST (Sup Assign)", team: "C", mapping: { "หมายเหตุจากผู้ขาย": "abprod" } }, { id: "t2", name: "ลีดทีม A/B (สด)", team: "A", mapping: {} }];
const q = (data) => { let d = data; const o = { select: () => o, order: () => o, eq: () => o, is: () => o, in: () => o, limit: () => o,
  range: (a, b) => { d = data.slice(a, b + 1); return o; }, then: (a, b) => Promise.resolve({ data: d, error: null }).then(a, b) }; return o; };
window.__calls = [];
const supabase = {
  from: (t) => q(t === "lead_fields" ? fields : t === "lead_field_options" ? options : t === "lead_import_templates" ? templates : []),
  rpc: async (fn, a) => { window.__calls.push([fn, fn === "lead_import_commit" ? { batch: a.p_batch, n: a.p_rows.length, actions: a.p_actions, first: a.p_rows[0] } : a.p_orders?.length]);
    if (fn === "lead_import_preview") return { data: a.p_orders.map((o, i) => ({ order_no: o, lead_case: i % 7 === 0 ? "open_same" : i % 11 === 0 ? "waiting" : "new", available_from: "2027-01-20" })), error: null };
    if (fn === "lead_import_commit") return { data: { batch_id: "b1", imported: a.p_rows.length - 5, skipped: 5, unknown_holders: [] }, error: null };
    return { data: null, error: null }; },
};
const app = { supabase, perms: { manageLeads: true }, profile: {}, m: { teams: [{ code: "A", name: "ทีม A" }, { code: "B", name: "ทีม B" }, { code: "C", name: "ทีม C" }] },
  flash: (m) => console.log("flash", m), fail: (...x) => console.error("fail", ...x) };
ReactDOM.createRoot(document.getElementById("root")).render(<div className="ts-root"><main className="content" style={{ padding: 24 }}><LeadImport app={app} /></main></div>);
