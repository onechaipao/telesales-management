// หน้านำเข้าลีดในเบราว์เซอร์จริง · ฐานข้อมูลจำลอง (ค่าเริ่มต้นตาม migration 20261218/20261219)
import React from "react";
import ReactDOM from "react-dom/client";
import "../../src/styles.css";
import LeadImport from "../../src/screens/LeadImport";
import LeadAllocate from "../../src/screens/LeadAllocate";
import StaffLeads from "../../src/screens/StaffLeads";
import LeadFields from "../../src/screens/LeadFields";
import LeadRules from "../../src/screens/LeadRules";
import LeadTrack from "../../src/screens/LeadTrack";
import LeadList from "../../src/screens/LeadList";
import StaffApp from "../../src/screens/StaffApp";
import Employees from "../../src/screens/Employees";
import QaScores, { MyQa } from "../../src/screens/QaScores";
const P = (ab, c) => ({ ADMIN: "edit", SUP: "edit", "team:A": ab, "team:B": ab, "team:C": c });
const fields = [["o", "เลขออเดอร์", "order", ["หมายเลขคำสั่งซื้อภายใน", "หมายเลขออเดอร์"], P("view", "view")], ["emp", "ผู้ถือ (รหัสพนักงาน)", "text", ["รหัสพนักงาน"], {}],
  ["code", "รหัสสินค้า", "text", ["รหัสสินค้า"], P("view", "view")], ["p", "ชื่อสินค้า", "text", ["ชื่อสินค้า"], P("view", "view")], ["pr", "ราคา", "money", ["ราคา"], P("view", "view")],
  ["last", "เหตุผลการโทร", "list", ["เหตุผลการโทร"], P("edit", "edit")], ["abprod", "สินค้าที่ทีม AB ขายได้", "text", [], P("hide", "view")], ["note", "ข้อความปิดการขาย/หมายเหตุ", "text", ["หมายเหตุจากผู้ขาย"], P("edit", "edit")],
  ["amt", "ยอดขาย", "money", ["ยอดขาย"], P("edit", "edit")], ["newo", "New Order", "order", ["เลขที่ออร์เดอร์ใหม่", "New Order"], P("edit", "edit")], ["ost", "สถานะออเดอร์", "list", ["สถานะออเดอร์"], P("edit", "hide")],
  ["fb", "Feedback", "text", ["Feedback"], P("hide", "edit")], ["hist", "ประวัติลีด (ประเภทลีด)", "list", ["ผลการโทร", "ประวัติลีด"], P("hide", "edit")], ["od", "วันที่ออเดอร์เดิม", "date", ["วันที่ขาย"], P("view", "view")],
  ["gnote", "หมายเหตุทั่วไป", "text", ["หมายเหต", "หมายเหตุ"], P("hide", "edit")], ["chk", "เช็คออร์เดอร์/สรุปการจัดส่ง", "list", ["เช็คออร์เดอร์", "เช็คออร์เดอร์ /สรุปการจัดส่ง"], {}]]
  .map(([key, label, kind, aliases, perms], i) => ({ key, label, kind, aliases, perms, calc: false, core: ["o", "emp", "last"].includes(key), scope: "round", sort_order: i }));
const options = [["last", "ขายได้-COD", ["ขายได้/COD"]], ["last", "ขายได้-นัดจัดส่ง", []], ["last", "ไม่รับสาย", []], ["hist", "AB ขายได้", []], ["hist", "ไม่เคยโทร", ["Lead Team A&B ไม่ได้โทร"]], ["chk", "นัดจัดส่ง OK", []]]
  .map(([field_key, label, synonyms]) => ({ field_key, label, synonyms }));
const templates = [{ id: "t1", name: "ไฟล์ซุปเตรียมจาก JST (Sup Assign)", team: "C", mapping: { "หมายเหตุจากผู้ขาย": "abprod" } }, { id: "t2", name: "ลีดทีม A/B (สด)", team: "A", mapping: {} }];
const q = (data) => { let d = data; const o = { select: () => o, order: () => o, eq: () => o, is: () => o, in: () => o, limit: () => o,
  range: (a, b) => { d = data.slice(a, b + 1); return o; }, then: (a, b) => Promise.resolve({ data: d, error: null }).then(a, b) }; return o; };
window.__calls = [];
const supabase = {
  from: (t) => q(t === "lead_fields" ? fields : t === "lead_field_options" ? options : t === "lead_import_templates" ? templates
    : t === "lead_cooldowns" ? [["*", "C", "ไม่รับสาย", 3], ["*", "C", "ขายได้-COD", 30], ["*", "C", null, 7], ["*", "C", "สั่งแล้วไม่รับ", null], ["C", "C", null, 14]].map(([from_team, to_team, outcome, days]) => ({ from_team, to_team, outcome, days }))
    : t === "app_settings" ? [{ value: { C: { mode: "equal", min: 100, max: 400, deductHold: false, returnDays: 5 } } }]
    : t === "qam_people" ? window.__qa : t === "qam_sync_log" ? [{ status: "DONE", requested_at: "2026-12-17T12:00:00Z" }]
    : t === "lead_batches" ? [{ id: "b1", created_at: "2026-12-17T05:30:00Z", file_name: "TSM-ลีดจำลอง.xlsx", sheet: "ลีดทีม C (ทดลอง)", team: "C", total: 62, imported: 57, skipped: 5, created_by: "u1", summary: { counts: { new: { import: 53 }, open_same: { skip: 5 }, waiting: { wait: 4 } }, unknown_holders: [] } }]
    : t === "allocation_runs" ? [{ id: "r0", created_at: "2026-12-16T02:00:00Z", mode: "cap", total: 735, params: {} }] : []),
  rpc: async (fn, a = {}) => { window.__calls.push([fn, fn === "lead_import_commit" ? { batch: a.p_batch, n: a.p_rows.length, actions: a.p_actions, first: a.p_rows[0] } : a.p_orders?.length]);
    if (fn === "lead_import_preview") return { data: a.p_orders.map((o, i) => ({ order_no: o, lead_case: i % 7 === 0 ? "open_same" : i % 11 === 0 ? "waiting" : "new", available_from: "2027-01-20" })), error: null };
    if (fn === "qam_collect") return { data: 0, error: null };
    if (fn === "qam_status") return { data: window.__qamStatus, error: null };
    if (fn === "qam_connect") { window.__qamArgs = a; window.__qamStatus = { connected: true, host: a.p_url.split("//")[1].split(".")[0], updated_at: "2026-12-17T08:00:00Z", net: true, cron: true }; return { data: "เชื่อมแล้ว: ดึงคะแนน QA ทุกวัน 19:00", error: null }; }
    if (fn === "my_qa") return { data: { month: "2026-12-01", staff_view: window.__qa[0].staff_view, fetched_at: "2026-12-17T12:05:00Z" }, error: null };
    if (fn === "lead_track") return { data: "ดา แอน โบว์ พี่อั๋น ปิงปอง".split(" ").map((nk, i) => ({ employee_id: "e" + i, emp_code: "CTLS_000" + (i + 2), nickname: nk, hold: 147 - i * 9, untouched: 60 - i * 7, stale: i === 3 ? 12 : 0, cb_due: i % 2 ? 3 : 0,
      touched_today: 40 + i * 5, closed_today: 20 + i, sold_today: 4 + (i % 3), sales_today: (4 + (i % 3)) * 690 })), error: null };
    if (fn === "lead_list") { const all = window.__leads.map((r, i) => ({ lead_id: "l" + i, round_id: r.round_id, order_no: r.order_no, team: "C", round_no: 2, status: r.closed ? "closed" : "assigned", emp_code: "CTLS_0002", nickname: "ดา", outcome: r.vals.last || null, vals: r.vals }));
      const rows = a.p_filter.status ? all.filter((x) => x.status === a.p_filter.status) : all; return { data: { total: rows.length, rows: rows.slice(a.p_offset, a.p_offset + a.p_limit) }, error: null }; }
    if (fn === "lead_history") return { data: [{ at: "2026-12-17T04:00:00+00:00", kind: "update", round_no: 2, team: "C", detail: { values: { last: "ไม่รับสาย" } }, who: "ดา" }, { at: "2026-12-17T02:00:00+00:00", kind: "assign", round_no: 2, team: "C", detail: {}, who: "ซุป" }, { at: "2026-12-16T09:00:00+00:00", kind: "import", round_no: 2, team: "C", detail: { action: "reopen", status: "pool" }, who: "ซุป" }], error: null };
    if (fn === "my_info") return { data: [{ employee_id: "e1", emp_code: "CTLS_0002", nickname: "ดา", full_name: "ดา ทดสอบ", team: "C", team_name: "ทีม C", must_change_password: false }], error: null };
    if (["admin_create_staff", "admin_set_password", "admin_set_user"].includes(fn)) { window.__acc = [fn, a]; return { data: null, error: null }; }
    if (fn === "lead_auto_return_now") return { data: 12, error: null };
    if (fn === "lead_batch_cancel") return { data: null, error: { message: "ยกเลิกไม่ได้: ลีดในชุดนี้ถูกแบ่ง บันทึกผล หรือย้ายไปแล้ว 57 รายการ" } };
    if (fn === "lead_field_values") return { data: [{ value: "พอใจสั่งซื้อเพิ่ม", n: 12 }, { value: "สอบถามการใช้สินค้า", n: 3 }, { value: "ไม่พอใจขนส่งช้า", n: 1 }], error: null };
    if (["lead_set_field", "lead_set_cooldown", "lead_clear_cooldown", "lead_set_alloc_rules"].includes(fn)) { window.__saved = (window.__saved || []).concat([[fn, a]]); return { data: null, error: null }; }
    if (fn === "my_lead_fields") return { data: [["o", "เลขออเดอร์", "order", "view"], ["p", "ชื่อสินค้า", "text", "view"], ["pr", "ราคา", "money", "view"], ["last", "เหตุผลการโทร", "list", "edit"], ["cb", "วันนัดโทรกลับ", "date", "edit"],
      ["abprod", "สินค้าที่ทีม AB ขายได้", "text", "view"], ["note", "ข้อความปิดการขาย/หมายเหตุ", "text", "edit"], ["amt", "ยอดขาย", "money", "edit"], ["newo", "New Order", "order", "edit"], ["hist", "ประวัติลีด", "list", "view"], ["od", "วันที่ออเดอร์เดิม", "date", "view"], ["age", "อายุลีด (วัน)", "number", "view"]]
      .map(([key, label, kind, access], i) => ({ key, label, kind, access, sort_order: i, options: key === "last" ? [["ขายได้-COD", "#0E8A6A", { close: true, needs_order: true }], ["ขายได้-นัดจัดส่ง", "#2F6F5E", { close: true, needs_order: true }], ["นัดติดต่อกลับ", "#3E7CB1", { callback: true }], ["อัฟไม่สำเร็จ", "#B8791F", { close: true }], ["ไม่รับสาย", "#98A2B3", {}], ["ไม่มีสัญญาณ", "#C7CDD4", {}], ["ปฏิเสธก่อนนำเสนอ/ตัดสาย", "#C1443B", { close: true }]].map(([label, color, flags]) => ({ label, color, flags }))
        : key === "hist" ? [{ label: "AB ขายได้", color: "#0E8A6A", flags: {} }, { label: "ไม่เคยโทร", color: "#98A2B3", flags: {} }] : [] })), error: null };
    if (fn === "my_leads") return { data: window.__leads.filter((r) => a.p_view === "done" ? r.closed : !r.closed), error: null };
    if (fn === "my_lead_history") return { data: [{ at: "2026-12-17T03:10:00+00:00", kind: "assign", round_no: 2, team: "C", outcome: null, who: "ซุป" }, { at: "2026-11-02T05:00:00+00:00", kind: "update", round_no: 1, team: "A", outcome: "ขายได้-COD", who: "เอื้อง" }], error: null };
    if (fn === "lead_update_round") { const r = window.__leads.find((x) => x.round_id === a.p_round), m = { ...r.vals, ...a.p_values };
      if (["ขายได้-COD", "ขายได้-นัดจัดส่ง"].includes(m.last) && (!m.newo || !m.amt)) return { data: null, error: { message: `"${m.last}" ต้องใส่ New Order และยอดขาย` } };
      r.vals = m; if (["ขายได้-COD", "ขายได้-นัดจัดส่ง", "อัฟไม่สำเร็จ", "ปฏิเสธก่อนนำเสนอ/ตัดสาย"].includes(m.last)) r.closed = true; return { data: {}, error: null }; }
    if (fn === "lead_pool_summary") return { data: { ready: a.p_filter.hist ? 2400 : 9602, pool_all: 9690, waiting: 88, waiting_next: "2026-12-20", by_hist: { "": 7202, "AB ขายได้": 2400 },
      batches: [{ id: "b1", file_name: "ลีด 16-12-69.xlsx", n: 9602 }], od_min: "2026-09-12", od_max: "2026-12-16" }, error: null };
    if (fn === "lead_allocation_people") return { data: "ส้ม เชน ซีน เมย์ พู่กัน น้อยหน่า กบ แอ๊ด นุช ฝ้าย รุทธ์ ออย เฟย แนท โอ๋ ปุ๊กลุ๊ก เอ๋ ดา วุ้นเส้น".split(" ").map((nk, i) => ({
      employee_id: "e" + i, emp_code: "CTLS_" + String(i + 1).padStart(4, "0"), nickname: nk, working: i !== 4 && i !== 11, day_status: i === 4 ? "ลาป่วย" : i === 11 ? "OFF" : "M08",
      hold: i % 5 === 0 ? 40 + i * 3 : 0, cap: 80 + (i * 37) % 70, score: (i * 53) % 100 })), error: null };
    if (fn === "lead_allocate_commit") return { data: { run_id: "r1", assigned: a.p_alloc.reduce((s, x) => s + x.n, 0), short: 0, people: a.p_alloc.map((x) => ({ ...x, got: x.n })) }, error: null };
    if (fn === "lead_import_commit") return { data: { batch_id: "b1", imported: a.p_rows.length - 5, skipped: 5, unknown_holders: [] }, error: null };
    return { data: null, error: null }; },
};
window.confirm = () => true;
window.__qamStatus = { connected: false, net: true, cron: false };
const SV = (q, s, ev, lvl) => ({ qa_score: s, target: 0.85, passed: s >= 0.85, quality: q, behaviour_level: lvl, evaluations: ev,
  to_improve: s < 0.85 ? [{ code: "C6", title: "FABE", avg: 3.2 }, { code: "C9", title: "ปิดการขาย", avg: 3.5 }] : [], improved: [{ code: "C3", title: "Response & Engagement", change: 0.4 }],
  risky_behaviours: lvl === "Risk Case" ? [{ code: "R04", name_th: "ให้ข้อมูลสินค้าไม่ครบ", level: "Risk Case", count: 2 }] : [], excellent: [] });
window.__qa = [["e1", "CTLS_0002", SV("GOOD", 0.91, 6, "Normal"), 0], ["e2", "CTLS_0005", SV("IMPROVE", 0.78, 5, "Risk Case"), 6], ["e3", "CTLS_0007", SV("CRITICAL", 0.62, 4, "Critical Error"), 15]]
  .map(([employee_id, emp_code, staff_view, risk]) => ({ employee_id, emp_code, month: "2026-12-01", staff_view, fetched_at: "2026-12-17T12:05:00Z",
    supervisor_view: { risk_score: risk, counts: { critical_error: risk > 10 ? 1 : 0, risk_case: risk ? 2 : 0 }, open_cases: risk ? [{ risk_level: "Risk Case", risk_code: "R04", risk_name: "ให้ข้อมูลไม่ครบ", status: "OPEN", evaluated_on: "2026-12-10" }] : [], criteria: [{ code: "C1", title: "ตรวจสอบลูกค้า", avg: 4.6, change: 0.2 }] } }));
window.__leads = Array.from({ length: 40 }, (_, i) => ({ round_id: "r" + i, order_no: String(4306727 + i * 13), round_no: 2, status: "assigned", closed: false,
  vals: { p: ["ยาหม่องสมุนไพร", "เตาแก๊ส 2 หัว", "ประแจแหวน YETI", "กระทะเหล็ก"][i % 4], pr: [99, 490, 999, 350][i % 4], abprod: i % 3 ? "กรรไกรตัดกิ่ง" : undefined, hist: i % 3 ? "AB ขายได้" : "ไม่เคยโทร",
    od: `2026-${i % 2 ? "10" : "11"}-${String(1 + (i % 27)).padStart(2, "0")}`, age: 30 + i, ...(i % 6 === 0 ? { last: "ไม่รับสาย" } : {}), ...(i % 10 === 1 ? { last: "นัดติดต่อกลับ", cb: i < 20 ? "2026-12-10" : "2027-01-05" } : {}) } }));
const app = { supabase, profiles: [{ id: "u1", display_name: "ซุปเอ" }], setTab: (t) => console.log('tab', t), perms: { manageLeads: true, manageUsers: true, manageSales: true }, profile: {}, m: { employees: [{ id: "e1", emp_code: "CTLS_0002", nickname: "ดา", team: "C" }, { id: "e2", emp_code: "CTLS_0005", nickname: "แอน", team: "C" }, { id: "e3", emp_code: "CTLS_0007", nickname: "โบว์", team: "C" }], roles: [{ code: "ADMIN", name: "ผู้ดูแลระบบ" }, { code: "SUP", name: "ซุป" }, { code: "MGR", name: "ผู้บริหาร" }, { code: "STAFF", name: "พนักงาน" }], teams: [{ code: "A", name: "ทีม A" }, { code: "B", name: "ทีม B" }, { code: "C", name: "ทีม C" }] },
  flash: (m) => { window.__flash = m; console.log("flash", m); }, fail: (...x) => { window.__fail = String(x[0]); console.error("fail", ...x); } };
const appE = { ...app, perms: { manageEmployees: true, manageUsers: true }, reload: async () => {}, reloadProfiles: async () => { window.__reloadedProfiles = true; },
  profiles: [{ id: "p1", employee_id: "e1", role: "STAFF", active: true, must_change_password: true, display_name: "ดา" }, { id: "p2", employee_id: "e2", role: "STAFF", active: true, must_change_password: false }, { id: "p3", employee_id: "e4", role: "STAFF", active: false }],
  m: { ...app.m, shifts: [], statuses: [{ name: "ทำงานอยู่", is_active: true }, { name: "ลาออก", is_active: false }],
    employees: [["e1", "CTLS_0002", "ดา"], ["e2", "CTLS_0005", "แอน"], ["e3", "CTLS_0007", "โบว์"], ["e4", "CTLS_0009", "เอ"], ["e5", "CTLS_0011", "ออกแล้ว", "ลาออก"]].map(([id, emp_code, nickname, status]) => ({ id, emp_code, nickname, team: "C", status: status || "ทำงานอยู่" })) } };
ReactDOM.createRoot(document.getElementById("root")).render(<div className="ts-root"><main className="content" style={{ padding: 24 }}>{{ alloc: <LeadAllocate app={app} />, staff: <StaffLeads supabase={supabase} />, fields: <LeadFields app={app} />, rules: <LeadRules app={app} />, track: <LeadTrack app={app} />, list: <LeadList app={app} />, qa: <QaScores app={app} />, myqa: <MyQa supabase={supabase} />, emps: <Employees app={{ ...appE, canViewAs: (e) => e.team === "C", viewAsStaff: (e) => { window.__viewAs = e.emp_code; } }} />, viewas: <StaffApp supabase={supabase} viewAs={{ id: "e1", emp_code: "CTLS_0002", nickname: "ดา" }} onLogout={() => { window.__out = 1; }} /> }[new URLSearchParams(location.search).get("m")] || <LeadImport app={app} />}</main></div>);
