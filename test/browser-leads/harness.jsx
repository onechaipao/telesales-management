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
import LevelAdmin from "../../src/screens/LevelAdmin";
import ChatAdmin from "../../src/screens/ChatAdmin";
import MissionAdmin from "../../src/screens/MissionAdmin";
import StockPage from "../../src/screens/Stock";
import { SideNav } from "../../src/App";
import { Home, Upload as Up, Package as Pk } from "lucide-react";
import DailyReport from "../../src/screens/DailyReport";
import Arena from "../../src/screens/Arena";
import { QaStaffSettings } from "../../src/screens/QaStaffSettings";
import { ReturnsImport } from "../../src/screens/ReturnsImport";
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
    const T = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10), M = T.slice(0, 8);
    const days = Array.from({ length: Math.min(+T.slice(8), 14) }, (_, i) => M + String(i + 1).padStart(2, "0"));
    if (fn === "my_day_people") { const off = a.p_date.endsWith("0"); return { data: [{ employee_id: "e1", nickname: "ดา", emp_code: "CTLS_0002", is_me: true, shift_code: off ? null : "D", leave_code: off ? "OFF" : null, leave_name: off ? "วันหยุด" : null }, { employee_id: "e2", nickname: "แอน", emp_code: "CTLS_0005", is_me: false, shift_code: "D" }], error: null }; }
    if (fn === "submit_request") { window.__req = a; return { data: "r1", error: null }; }
    if (fn === "my_requests" || fn === "my_incoming_requests") return { data: [], error: null };
    if (fn === "stock_lookup" || fn === "stock_overview") { const S = (sku, name, available, status, days) => ({ sku, name, image: "/favicon.svg", available, on_hand: available + 5, locked: 2, pending: 3, days_left: days, sales_7: 12, sales_30: 50, incoming: 0, status, in_latest: true });
      const all = [S("MR-HB-04-0010", "ยาหม่องสมุนไพร", 418, "ok", 120), S("MR-HK-02-0014", "เตาแก๊ส 2 หัว LUXI", 3, "low", 2), S("PP-TE-01-0126", "Wireless Power Inverter", 0, "out", 0)];
      if (fn === "stock_lookup") return { data: { codes: Object.fromEntries(all.map((x) => [x.sku, x])), names: { "กรรไกรตัดกิ่ง ยืดได้ 4 เมตร": S("MR-OE-02-0005", "กรรไกรตัดกิ่ง ยืดได้ 4 เมตร", 139, "ok", 30) } }, error: null };
      return { data: { updated_at: new Date().toISOString(), file: "SkuInventory.xlsx", all, in_leads: all.map((x, i) => ({ code: x.sku, product: x.name, open_leads: 20 - i * 5, mine: 5 - i, sold_30: 4, stock: x })) }, error: null }; }
    if (fn === "daily_sales_feed") return { data: [["ปิงปอง", "C", "สว่านไร้สาย 3 ระบบ", 790], ["รูกซ์", "B", "เตาแก๊ส 2 หัว LUXI", 590], ["พู่กัน", "A", "ยาหม่องสมุนไพร", 199], ["ออย", "B", "ถังน้ำมันสแตนเลสพกพา", 890]].map(([nickname, team, product, amt], i) => ({ at: new Date(Date.now() - i * 7 * 6e4).toISOString(), nickname, team, product, amt, emp_code: nickname })), error: null };
    if (fn === "daily_report") { const N = ["เอื้อง","ซีน","เมย์","เชน","น้อยหน่า","พู่กัน","นุช","ส้ม","ฝ้าย","แอ๊ด","รูกซ์","ออย","โอ้","เอ๋","เฟย","แนท","ปุ๊กลุ๊ก","แอ๋ว","ดา","พี่อั๋น","ปิคนิค","แม็กร่ำ","พี่อู๊ด","แอน","โบว์","แอ๊ม","ปิงปอง"];
      return { data: N.map((nickname, i) => { const team = i < 10 ? "A" : i < 18 ? "B" : "C", leave = [1, 3, 7, 14, 17, 23, 24, 25].includes(i) ? (i === 17 ? "SL" : "OFF") : null, orders = leave ? 0 : (i * 7) % 26 + 3;
        return { employee_id: "e" + i, emp_code: `${team}TLS_${String(i + 1).padStart(4, "0")}`, nickname, team, leave, target: leave ? null : team === "A" ? 9286 : 10833, orders, amt: orders * (380 + (i % 5) * 60), held: 380, called: leave ? 0 : 80 + i * 4, contact: leave ? 0 : 60 + i * 2, answered: leave ? null : 70 + i, talk_hours: leave ? null : 2.4 }; }), error: null }; }
    if (fn === "arena_today") return { data: [{ team: "C", pct: 71.2, orders: 94, people: 6, mine: true }, { team: "B", pct: 61.7, orders: 89, people: 6 }, { team: "A", pct: 58.9, orders: 77, people: 7 }], error: null };
    if (fn === "arena_league") return { data: { from: "2026-12-14", to: "2026-12-20", win_points: 3, second_points: 1, my_team: "C", teams: [{ team: "C", points: 7, wins: 2, pct: 92.1, orders: 410 }, { team: "B", points: 5, wins: 1, pct: 88.4, orders: 380 }, { team: "A", points: 1, wins: 0, pct: 80.2, orders: 350 }],
      days: [["2026-12-14", "C"], ["2026-12-15", "B"], ["2026-12-16", "C"]].map(([day, t]) => ({ day, ranking: [{ team: t, pct: 101, place: 1 }] })), champions: [{ week: "2026-12-07", team: "B", points: 12 }, { week: "2026-11-30", team: "C", points: 13 }] }, error: null };
    if (fn === "arena_board") return { data: ["เอื้อง:A:25:129", "ดา:C:22:125", "ออย:B:28:114", "เอ๋:B:16:83", "แม็กร่ำ:C:20:81", "แอ๊ด:A:14:93", "เมย์:A:17:92", "รูกซ์:B:21:74"].map((x, i) => { const [nickname, team, orders, pct] = x.split(":");
      return { nickname, emp_code: "X" + i, team, is_me: nickname === "ดา", orders: +orders, pct_target: +pct, conversion: 20 + i, qa_score: 60 + i, return_rate: 5 + i, level: 3 + i, rank: "Bronze" }; }), error: null };
    if (fn === "arena_feed") return { data: [{ id: 1, kind: "league_champion", team: "*", at: new Date().toISOString(), body: { team: "B", points: 12 }, claps: 4 }, { id: 2, kind: "kudos", team: "A", nickname: "เอื้อง", at: new Date().toISOString(), body: { to_nickname: "ดา", note: "สู้ๆ ข้ามทีม" }, claps: 0 },
      { id: 3, kind: "duel_won", team: "*", at: new Date().toISOString(), body: { winner: "a", a: "ดา", b: "ออย", a_value: 12, b_value: 9 }, claps: 2, clapped: true }], error: null };
    if (fn === "arena_people") return { data: [["e2", "ออย", "B"], ["e3", "เอื้อง", "A"], ["e4", "แอน", "C"]].map(([employee_id, nickname, team]) => ({ employee_id, nickname, team, emp_code: nickname, level: 5 })), error: null };
    if (fn === "arena_duels") return { data: [{ id: "d1", kind: "person", metric: "orders", d_from: "2026-12-18", d_to: "2026-12-18", status: "active", exp: 30, a_name: "ดา", a_team: "C", b_name: "ออย", b_team: "B", a_value: 9, b_value: 7, me: "a", note: "ใครแพ้เลี้ยงชานม" },
      { id: "d2", kind: "person", metric: "pct_target", d_from: "2026-12-19", d_to: "2026-12-21", status: "pending", exp: 30, a_name: "เอื้อง", a_team: "A", b_name: "ดา", b_team: "C", me: "b" }], error: null };
    if (fn === "duel_create") { window.__duel = a.p; return { data: "d9", error: null }; }
    if (fn === "game_get_setting" && a.p_key === "arena") return { data: { enabled: true, duels: { enabled: true, exp: 30, metrics: ["orders", "pct_target", "conversion"] }, league: { win_points: 3 } }, error: null };
    if (fn === "my_today_leads") return { data: { date: "2026-12-18", called: 14, sold: 3, amt: 2370, last_tls: "2026-12-14" }, error: null };
    if (fn === "my_game") return { data: { level: { level: 7, rank: "Silver", exp: 3050, floor: 2400, next: 3200, rank_start_level: 6 }, streak: 4, month_gain: 1820, today_gain: 120, week_gain: 520, prev_week_gain: 440,
      ranks: [], ledger: [{ day: T, kind: "perf", points: 96, note: "ยอดขาย 96% ของเป้าวันนี้" }, { day: T, kind: "conv", points: 20, note: "Conversion 31.2% สูงกว่าค่าเฉลี่ยทีม 24.0%" }, { day: M + "01", kind: "qa_risk", points: -100, note: "เคส QA ระดับ Risk 1 เคส" }] }, error: null };
    if (fn === "my_tls_rows") return { data: days.flatMap((d, i) => [{ who: "me", work_date: d, sales: 4000 + (i % 5) * 900, orders: 8 + (i % 4), answered: 32, leads_called: 70, talk_hours: 2.5 },
      { who: "x1", work_date: d, sales: 5000, orders: 10, answered: 40, leads_called: 80, talk_hours: 3 }, { who: "x2", work_date: d, sales: 3000, orders: 6, answered: 30, leads_called: 60, talk_hours: 2 }]), error: null };
    if (fn === "my_daily_targets") return { data: days.map((d) => ({ work_date: d, target: 5000 })), error: null };
    if (fn === "my_roster") return { data: days.map((d, i) => ({ work_date: d, shift_code: i % 7 === 6 ? null : "M08", leave_code: i % 7 === 6 ? "OFF" : null, leave_name: i % 7 === 6 ? "วันหยุด" : null })), error: null };
    if (fn === "my_callbacks") return { data: [{ round_id: "r1", order_no: "9100032", cb: T, product: "เตาแก๊ส", done: false }, { round_id: "r2", order_no: "9100035", cb: M + "03", product: "สว่าน", done: true }], error: null };
    if (fn === "my_qa_detail") { const C = [["C1", "ตรวจสอบและยืนยัน", 2.54, 2.99, 2.7], ["C2", "แนะนำตัว", 2.9, 2.8, 2.6], ["C8", "Upsell & Cross-sell", 2.63, 2.12, 2.5], ["C10", "Condition", 1.0, 1.4, 2.2], ["C12", "ปิดการขาย", 1.8, 2.3, 2.4]];
      return { data: { month: a.p_month, fetched_at: new Date().toISOString(), settings: { show_criteria: true, min_cases: 5, show_team_avg: true, show_prev: true }, advice: { C10: "แจ้งเงื่อนไขรับประกันและการคืนสินค้าทุกสายก่อนสรุปยอด" },
        view: { evaluations: 26, qa_score: 0.52, target: 0.6, passed: false, quality: "IMPROVE", behaviour_level: "Normal", behaviour_mix: { normal: 25, excellent: 0, risk_case: 1, critical_error: 0 },
          trend: [["2026-09", 0.34], ["2026-10", 0.58], ["2026-11", 0.61], ["2026-12", 0.52]].map(([month, qa_score]) => ({ month, qa_score, evaluations: 50 })),
          team: { trend: [["2026-09", 0.36], ["2026-10", 0.6], ["2026-11", 0.6], ["2026-12", 0.57]].map(([month, qa_score]) => ({ month, qa_score })) },
          risky_behaviours: [{ code: "R10", count: 1, name_th: "การปิดการขายไม่เหมาะสม", definition: "ใช้วิธีหรือจังหวะปิดการขายไม่สอดคล้องกับความพร้อมของลูกค้า", example: "ลูกค้ายังไม่เข้าใจสินค้า แต่รีบขอข้อมูลเพื่อสร้าง Order" }],
          qa_notes: [{ text: "ไม่ทวนชื่อลูกค้าตอนต้นสาย", risk_code: "N3" }, { text: "ปิดการขายเร็วไป ลูกค้ายังไม่พร้อม", risk_code: "R10" }],
          to_improve: [{ code: "C10", title: "Condition", avg: 1.0 }, { code: "C12", title: "ปิดการขาย", avg: 1.8 }],
          improved: [{ code: "C8", title: "Upsell & Cross-sell", avg: 2.63, avg_prev_month: 2.12, description: "เสนอสินค้าเพิ่มเติมที่เหมาะสม" }],
          excellent: [{ code: "E1", name_th: "ให้ข้อมูลเกินความคาดหวัง", count: 2 }] },
        criteria: C.map(([code, title, avg, prev, t]) => ({ code, title, avg, avg_prev_month: prev, change: +(avg - prev).toFixed(2), description: title + " ให้ครบ", evaluations: 26, ok: Math.round(avg * 6) })),
        team_avg: Object.fromEntries(C.map((c) => [c[0], c[4]])), team_score: 0.57, team_risk: { R10: 0.02 } }, error: null }; }
    if (fn === "promo_list") return { data: [{ id: "p1", name: "4", kind: "set", price: 490, items: [{ sku: "PP-HK-02-0046", name: "กระทะหินอ่อน", qty: 1 }, { sku: "PP-HK-02-0001", name: "กระทะเหล็กเผา", qty: 1 }], active: true, live: true, description: "ซื้อคู่ถูกกว่า" }], error: null };
    if (fn === "product_search") return { data: [{ sku: "MR-OE-02-0005", name: "กรรไกรตัดกิ่ง ยืดได้ 4 เมตร", image: "/favicon.svg", available: 139, status: "ok" }, { sku: "MR-OE-01-0011", name: "หัวตัดกิ่งที่สูง", image: "", available: 3, status: "low" }], error: null };
    if (fn === "lead_sales_of") return { data: window.__sales || [], error: null };
    if (fn === "lead_sale_save") { window.__saleArg = a; window.__sales = [{ id: "s1", jst_order: a.p.jst_order, pay_type: a.p.pay_type, items: a.p.items, total: a.p.items.reduce((x, i) => x + i.qty * i.price, 0), note_text: "ขายได้-COD/CTLS_0002 ดา/MR-OE-02-0005/กรรไกรตัดกิ่ง ยืดได้ 4 เมตร/2/จาก4306727/฿598.00", created_at: new Date().toISOString(), by: "ดา" }]; return { data: { id: "s1" }, error: null }; }
    if (fn === "my_compare") return { data: [["orders_per_day", 9.5, 8.2, 3, 10], ["conversion", 28.4, 24.1, 2, 10], ["basket", 452, 498, 7, 10], ["answered_per_day", 33, 35, 6, 10], ["calls_per_day", 70, 64, 4, 10], ["talk_hours_per_day", 2.5, 2.9, 8, 10]].map(([metric, mine, team_median, my_rank, people]) => ({ metric, mine, team_median, my_rank, people })), error: null };
    if (fn === "my_leaderboard") return { data: [["ปิคนิค", "CTLS_0001", false, 160, 104, 27.1, 82.5, 6.2], ["ดา", "CTLS_0002", true, 142, 96, 28.4, 78, 8.1], ["แอน", "CTLS_0005", false, 120, 88, 22.3, 71, 16.4], ["โบว์", "CTLS_0007", false, 98, null, 21.3, null, null]]
      .map(([nickname, emp_code, is_me, orders, pct_target, conversion, qa_score, return_rate]) => ({ nickname, emp_code, is_me, orders, pct_target, conversion, qa_score: a.p_period === "day" ? null : qa_score, return_rate: a.p_period === "day" ? null : return_rate })), error: null };
    if (fn === "my_feed") return { data: [{ id: 1, kind: "rank_up", at: new Date(Date.now() - 36e5).toISOString(), nickname: "ปิคนิค", body: { level: 11, rank: "Gold" }, claps: 3, clapped: true },
      { id: 2, kind: "kudos", at: new Date(Date.now() - 72e5).toISOString(), nickname: "แอน", body: { to_nickname: "ดา", note: "วันนี้ปิดสวยมาก 👏" }, claps: 1, clapped: false },
      { id: 3, kind: "team_target", at: new Date(Date.now() - 864e5).toISOString(), body: { pct: 104 }, claps: 5, clapped: false }], error: null };
    if (fn === "my_teammates") return { data: [{ employee_id: "e2", nickname: "แอน", emp_code: "CTLS_0005" }, { employee_id: "e3", nickname: "ปิคนิค", emp_code: "CTLS_0001" }], error: null };
    if (fn === "kudos_send" || fn === "feed_clap" || fn === "chat_mark_read") { window.__acc = [fn, a]; return { data: true, error: null }; }
    if (fn === "game_get_setting" && a.p_key === "missions") return { data: { enabled: true, max_exp: 100, max_exp_month: 300, default_exp: 50, suggest_pct: 10, lookback_days: 30,
      metrics: ["sales", "orders", "pct_target", "conversion", "basket", "answered", "called", "talk_hours", "per_hour", "days_hit", "callbacks", "lead_called", "lead_sold", "lead_amt", "lead_close", "lead_sold_pct"] }, error: null };
    if (fn === "mission_suggest") { window.__sug = a; return { data: { base: 72, suggest: 80, lookback_days: 30 }, error: null }; }
    if (fn === "mission_products") return { data: [{ product: "ยาหม่องสมุนไพร", code: "P01", held: 40, open: 12 }, { product: "น้ำมันเหลือง", code: "P02", held: 22, open: 5 }], error: null };
    if (fn === "mission_create") { window.__created = a.p; return { data: "m9", error: null }; }
    if (fn === "my_missions_seen") { window.__seen = 1; return { data: null, error: null }; }
    if (fn === "my_missions" || fn === "mission_list") { const t = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
      const mem = [{ employee_id: "e1", nickname: "ดา", emp_code: "CTLS_0002", value: 34, done: false, settled: false, is_me: true }, { employee_id: "e2", nickname: "แอน", emp_code: "CTLS_0005", value: 52, done: true, settled: true }];
      const L = [
        { id: "m1", title: "ปิด 50 ออเดอร์สัปดาห์นี้", note: "สู้ๆ เน้นเสนอสินค้าคู่", metric: "orders", target: 50, compare: ">=", d_from: t, d_to: t, mode: "each", team: null, exp: 80, by: "ซุปเอ", status: "active", members: mem, me: mem[0], new: true, params: {} },
        { id: "m2", title: "ทีมขายยาหม่อง 30 ลีด", metric: "lead_sold", target: 30, compare: ">=", d_from: t, d_to: t, mode: "team_sum", team: "C", exp: 50, by: "ซุปเอ", status: "active", team_value: 21, members: mem, me: mem[0], params: { product: "ยาหม่อง" } },
        ...[0, 1, 2].map((i) => ({ id: "d" + i, group_id: "g1", title: "วันละ 10 ออเดอร์", metric: "orders", target: 10, compare: ">=", d_from: t, d_to: t, mode: "each", exp: 10, by: "ซุปเอ", status: i ? "upcoming" : "active", members: [mem[0]], me: mem[0], params: {} })),
      ];
      return { data: fn === "my_missions" ? L.slice(0, 3) : L, error: null }; }
    if (fn === "game_get_setting" && a.p_key === "game_rules") return { data: { daily: { perf_per_pct: 1, perf_cap: 150 }, monthly: { month_target: 500 }, instant: { qa_risk: -100 }, kudos_per_day: 5,
      ranks: [{ name: "Bronze", levels: 5, exp: 400 }, { name: "Silver", levels: 5, exp: 800 }, { name: "Grandmaster", levels: 0, exp: 2800 }] }, error: null };
    if (fn === "game_get_setting" && a.p_key !== "chat") return { data: { show_criteria: true, mode: "number", min_cases: 5 }, error: null };
    if (fn === "game_set_setting" || fn === "game_nightly") { window.__acc = [fn, a]; return { data: null, error: null }; }
    if (fn === "game_get_setting") return { data: { rooms: { team: true, consult: true, dm: true, all: false }, admin_read: {}, report: true, warn_phone: true }, error: null };
    if (fn === "chat_unread_total") return { data: 2, error: null };
    if (fn === "chat_my_rooms") return { data: [{ id: "rc", kind: "consult", title: "ปรึกษาซุป", subtitle: "", unread: 0, readers: "คุณ + ซุปของทีม" }, { id: "rt", kind: "team", title: "ห้องทีม ทีม C", subtitle: "สวัสดีทีม", unread: 2, readers: "สมาชิกทีม + ซุปของทีม" }], error: null };
    if (fn === "chat_list") return { data: a.p_room === "rt" ? [{ id: 1, sender_name: "แอน", mine: false, body: "สวัสดีทีม วันนี้สู้ๆ", created_at: new Date().toISOString() }, { id: 2, sender_name: "ดา", mine: true, body: "สู้ๆ ค่ะ", created_at: new Date().toISOString() }] : (window.__sent || []), error: null };
    if (fn === "chat_send") { window.__sent = [...(window.__sent || []), { id: 9, sender_name: "ดา", mine: true, body: a.p_body, created_at: new Date().toISOString() }]; return { data: 9, error: null }; }
    if (fn === "my_news") return { data: [{ id: "n1", title: "ประกาศโปรโมชันใหม่", body: "รายละเอียด", pinned: false, important: false, is_read: false }], error: null };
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
  vals: { p: ["ยาหม่องสมุนไพร", "เตาแก๊ส 2 หัว", "ประแจแหวน YETI", "กระทะเหล็ก"][i % 4], code: ["MR-HB-04-0010", "MR-HK-02-0014", "PP-TE-01-0126", "XX-NONE"][i % 4], pr: [99, 490, 999, 350][i % 4], abprod: i % 3 ? "กรรไกรตัดกิ่ง ยืดได้ 4 เมตร" : undefined, hist: i % 3 ? "AB ขายได้" : "ไม่เคยโทร",
    od: `2026-${i % 2 ? "10" : "11"}-${String(1 + (i % 27)).padStart(2, "0")}`, age: 30 + i, ...(i % 6 === 0 ? { last: "ไม่รับสาย" } : {}), ...(i % 10 === 1 ? { last: "นัดติดต่อกลับ", cb: i < 20 ? "2026-12-10" : "2027-01-05" } : {}) } }));
const app = { supabase, profiles: [{ id: "u1", display_name: "ซุปเอ" }], setTab: (t) => console.log('tab', t), perms: { manageLeads: true, manageUsers: true, manageSales: true }, profile: {}, m: { employees: [{ id: "e1", emp_code: "CTLS_0002", nickname: "ดา", team: "C" }, { id: "e2", emp_code: "CTLS_0005", nickname: "แอน", team: "C" }, { id: "e3", emp_code: "CTLS_0007", nickname: "โบว์", team: "C" }], roles: [{ code: "ADMIN", name: "ผู้ดูแลระบบ" }, { code: "SUP", name: "ซุป" }, { code: "MGR", name: "ผู้บริหาร" }, { code: "STAFF", name: "พนักงาน" }], teams: [{ code: "A", name: "ทีม A" }, { code: "B", name: "ทีม B" }, { code: "C", name: "ทีม C" }] },
  flash: (m) => { window.__flash = m; console.log("flash", m); }, fail: (...x) => { window.__fail = String(x[0]); console.error("fail", ...x); } };
const appE = { ...app, perms: { manageEmployees: true, manageUsers: true }, reload: async () => {}, reloadProfiles: async () => { window.__reloadedProfiles = true; },
  profiles: [{ id: "p1", employee_id: "e1", role: "STAFF", active: true, must_change_password: true, display_name: "ดา" }, { id: "p2", employee_id: "e2", role: "STAFF", active: true, must_change_password: false }, { id: "p3", employee_id: "e4", role: "STAFF", active: false }],
  m: { ...app.m, shifts: [], statuses: [{ name: "ทำงานอยู่", is_active: true }, { name: "ลาออก", is_active: false }],
    employees: [["e1", "CTLS_0002", "ดา"], ["e2", "CTLS_0005", "แอน"], ["e3", "CTLS_0007", "โบว์"], ["e4", "CTLS_0009", "เอ"], ["e5", "CTLS_0011", "ออกแล้ว", "ลาออก"]].map(([id, emp_code, nickname, status], i) => ({ id, emp_code, nickname, team: i === 3 ? "A" : "C", status: status || "ทำงานอยู่", start_date: ["2026-11-20", "2025-09-01", "2026-03-10", "2024-05-01", "2026-08-01"][i], end_date: status ? "2026-11-30" : null })) } };
function NavDemo() { const [tab, setTab] = React.useState("daily"); const mk = (n, k) => Array.from({ length: n }, (_, i) => ({ key: k + i, icon: Pk, label: `เมนู ${k}${i + 1}` }));
  const groups = [["ภาพรวม", mk(4, "o")], ["งานประจำวัน", [{ key: "daily", icon: Up, label: "รายงานประจำวัน" }, ...mk(2, "d"), { key: "req", icon: Home, label: "คำขอ", badge: 3 }]], ["ลีดและสินค้า", mk(7, "l")], ["ยอดและค่าตอบแทน", mk(2, "y")], ["สื่อสารกับทีม", mk(5, "s")], ["จัดการ", mk(6, "m")]];
  return <aside className="sidebar" style={{ width: 230 }}><div className="brand"><div className="brand-title">TSM</div></div><SideNav groups={groups} tab={tab} setTab={setTab} /><div className="sidebar-user"><div className="sidebar-user-name">ผู้ดูแล</div></div></aside>; }
ReactDOM.createRoot(document.getElementById("root")).render(<div className="ts-root"><main className="content" style={{ padding: 24 }}>{{ alloc: <LeadAllocate app={app} />, staff: <StaffLeads supabase={supabase} />, fields: <LeadFields app={app} />, rules: <LeadRules app={app} />, track: <LeadTrack app={app} />, list: <LeadList app={app} />, qa: <QaScores app={app} />, myqa: <MyQa supabase={supabase} />, emps: <Employees app={{ ...appE, canViewAs: (e) => e.team === "C", viewAsStaff: (e) => { window.__viewAs = e.emp_code; } }} />, game: <LevelAdmin app={{ ...app, flash: (m) => { window.__flash = m; }, fail: (m) => { window.__fail = m; } }} />, nav: <div className="ts-root" style={{ margin: -24 }}><NavDemo /><div style={{ flex: 1 }} /></div>, arena: <Arena supabase={supabase} canTeam canSettings />, stock: <StockPage supabase={supabase} canImport />, daily: <DailyReport app={{ ...app, m: { ...app.m, leaves: [{ code: "OFF", name: "วันหยุด" }, { code: "SL", name: "ลาป่วย" }] } }} />, missions: <MissionAdmin app={{ ...appE, perms: { assignMissions: true, manageUsers: true }, flash: (m) => { window.__flash = m; }, fail: (m) => { window.__fail = m; } }} />, chatadmin: <ChatAdmin app={{ ...app, perms: { chatSup: true, manageUsers: true }, flash: () => {}, fail: () => {} }} />, qaset: <QaStaffSettings supabase={supabase} flash={() => {}} fail={() => {}} onClose={() => {}} />, ret: <ReturnsImport supabase={supabase} flash={() => {}} fail={() => {}} />, staff: <StaffApp supabase={supabase} onLogout={() => {}} />, viewas: <StaffApp supabase={supabase} viewAs={{ id: "e1", emp_code: "CTLS_0002", nickname: "ดา" }} onLogout={() => { window.__out = 1; }} /> }[new URLSearchParams(location.search).get("m")] || <LeadImport app={app} />}</main></div>);
