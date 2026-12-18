// ภาพหน้าจอ Ticket ของฉัน (พนักงาน) ด้วยข้อมูลตัวอย่าง: node test/browser-tk/shoot.mjs
import React from "react";
import ReactDOM from "react-dom/client";
import "../../src/styles.css";
import StaffTickets, { TicketForm } from "../../src/screens/StaffTickets";
import TicketsPage from "../../src/screens/TicketsPage";
const now = Date.now(), iso = (h) => new Date(now - h * 3600e3).toISOString();
const tks = [
  { id: "t1", ref: 12, subject: "ลูกค้าถามสถานะพัสดุ ยังไม่ได้รับของ 5 วัน", category: "ติดตามการจัดส่ง", urgency: "urgent", status: "doing", unread: true, created_at: iso(30), updated_at: iso(1),
    items: [["D1", "4588142", "2026-12-10", "tr", 990], ["D2", "4588150", "2026-12-11", "tr", 1290]],
    msgs: [[true, "ดา", "ลูกค้าโทรตามของค่ะ", null, iso(30)], [false, "หัวหน้า", "รับเรื่องแล้ว กำลังประสานขนส่ง", "doing", iso(1)]] },
  { id: "t2", ref: 15, subject: "ขอโปรสำหรับลูกค้าประจำ", category: "ขอโปร", urgency: "normal", status: "open", unread: false, created_at: iso(5), updated_at: iso(5), items: [], msgs: [[true, "ดา", "ลูกค้าซื้อ 3 ครั้งแล้ว", null, iso(5)]] },
  { id: "t3", ref: 9, subject: null, category: null, urgency: "normal", status: "closed", unread: false, created_at: iso(100), updated_at: iso(80), closed_at: iso(80), closed_by: "หัวหน้า",
    items: [["D3", "4580001", "2026-12-01", "rt", 500]], msgs: [[false, "หัวหน้า", "", "closed", iso(80)]] },
];
const q = () => { const o = { select: () => o, eq: () => o, order: () => Promise.resolve({ data: [{ id: "c1", label: "ติดตามการจัดส่ง" }, { id: "c2", label: "ขอโปร" }] }) }; return o; };
const supabase = { from: q, rpc: async (fn) => fn === "ticket_list" ? { data: { can_edit: true, tickets: tks.map((t) => ({ ...t, nickname: "ดา", emp_code: "CTLS_0002", team: "C", category_id: t.category ? "c1" : null })) } } : fn === "my_tickets" ? { data: tks } : fn === "my_order_status" ? { data: { orders: [["D1", "2026-12-10", "tr", 990, "", "", "", "", "", "4588142"], ["D9", "2026-12-12", "dl", 500, "", "", "", "", "", "4588199"]] } } : { data: null } };
const m = new URLSearchParams(location.search).get("m");
ReactDOM.createRoot(document.getElementById("root")).render(<div className="ts-root"><main className="content" style={{ padding: 24 }}>
  {m === "sup" ? <TicketsPage app={{ supabase, perms: { ticketCategories: true }, m: { teams: [{ code: "C", name: "ทีม C" }] }, flash: () => {}, fail: () => {} }} /> : m === "form" ? <TicketForm supabase={supabase} initial={[{ id: "D1", no: "4588142" }]} onClose={() => {}} onDone={() => {}} /> : <StaffTickets supabase={supabase} openId={m === "sel" ? "t1" : null} />}
</main></div>);
