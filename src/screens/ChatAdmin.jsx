// ระบบหลัก: แชทพนักงาน · ห้องแชท (ซุปที่มีสิทธิ์ตอบแชท) + ตั้งค่าแชทและข้อความที่ถูกรายงาน (ผู้ดูแล)
import { useState, useEffect } from "react";
import { Save } from "lucide-react";
import { PageHead, Seg } from "../ui";
import { Chat } from "./Chat";
import { errText } from "../lib/helpers";
import { useSetting, saveSetting, num } from "../lib/settings";

const KINDS = [["team", "ห้องทีม"], ["consult", "ปรึกษาซุป"], ["dm", "แชทส่วนตัว 1:1"], ["all", "ห้องรวมทุกทีม"]];

export default function ChatAdmin({ app }) {
  const { supabase, flash, fail, perms } = app;
  const tabs = [...(perms.chatSup ? [{ value: "rooms", label: "ห้องแชท" }] : []), ...(perms.manageUsers ? [{ value: "settings", label: "ตั้งค่าแชท" }, { value: "reported", label: "ข้อความที่ถูกรายงาน" }] : [])];
  const [tab, setTab] = useState(tabs[0]?.value);
  return (
    <div>
      <PageHead title="แชทพนักงาน" sub="ห้องทีม · ปรึกษาซุป · แชทส่วนตัว" />
      {tabs.length > 1 && <div style={{ marginBottom: 14 }}><Seg value={tab} onChange={setTab} options={tabs} /></div>}
      {tab === "rooms" && <Chat supabase={supabase} staff={false} />}
      {tab === "settings" && <ChatSettings supabase={supabase} flash={flash} fail={fail} />}
      {tab === "reported" && <Reported supabase={supabase} fail={fail} />}
    </div>
  );
}

function ChatSettings({ supabase, flash, fail }) {
  const [c, setC] = useSetting(supabase, "chat");
  if (!c) return <p className="muted">กำลังโหลด…</p>;
  const set = (g, k, v) => setC({ ...c, [g]: { ...c[g], [k]: v } });
  const hours = c.hours || {};
  return (
    <div className="sx-stack">
      <div className="card"><h4>ห้องแชท</h4>
        <table className="rp-tbl"><thead><tr><th>ห้อง</th><th>เปิดใช้</th><th>ผู้ดูแลระบบอ่านได้</th><th className="num">เก็บข้อความ (วัน)</th></tr></thead>
          <tbody>{KINDS.map(([k, l]) => <tr key={k}><td>{l}</td>
            <td><input type="checkbox" checked={!!c.rooms?.[k]} onChange={(e) => set("rooms", k, e.target.checked)} aria-label={`เปิด ${l}`} /></td>
            <td><input type="checkbox" checked={!!c.admin_read?.[k]} onChange={(e) => set("admin_read", k, e.target.checked)} aria-label={`ผู้ดูแลอ่าน ${l}`} /></td>
            <td className="num"><input type="number" value={c.keep_days?.[k] ?? 180} onChange={(e) => set("keep_days", k, num(e.target.value))} style={{ width: 80 }} /></td></tr>)}</tbody></table>
        <p className="muted small">ห้องทีมและปรึกษาซุป: ซุปที่มีสิทธิ์ "ตอบแชทพนักงาน" ในบทบาท อ่านได้ตามทีมที่ตั้งไว้ · ถ้าติ๊กให้ผู้ดูแลอ่านห้องไหนได้ ห้องนั้นจะขึ้นข้อความแจ้งทุกคนเสมอ</p>
      </div>
      <div className="card"><h4>อื่นๆ</h4>
        <label className="inline-check"><input type="checkbox" checked={c.report !== false} onChange={(e) => setC({ ...c, report: e.target.checked })} /> ปุ่มรายงานข้อความ</label>
        <label className="inline-check"><input type="checkbox" checked={c.warn_phone !== false} onChange={(e) => setC({ ...c, warn_phone: e.target.checked })} /> เตือนเมื่อพิมพ์เบอร์โทร / ข้อมูลลูกค้า</label>
        <label className="inline-check"><input type="checkbox" checked={!!c.hours} onChange={(e) => setC({ ...c, hours: e.target.checked ? { from: "08:00", to: "22:00" } : null })} /> แชทได้เฉพาะช่วงเวลา</label>
        {c.hours && <div style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="time" value={hours.from || ""} onChange={(e) => setC({ ...c, hours: { ...hours, from: e.target.value } })} /> ถึง <input type="time" value={hours.to || ""} onChange={(e) => setC({ ...c, hours: { ...hours, to: e.target.value } })} /></div>}
        <p className="muted small">ส่งรูป/ไฟล์ในแชท: ยังไม่เปิดใช้</p>
      </div>
      <div><button className="btn-primary" onClick={() => saveSetting(supabase, "chat", c, flash, fail)}><Save size={15} /> บันทึกตั้งค่าแชท</button></div>
    </div>
  );
}
function Reported({ supabase, fail }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { supabase.rpc("chat_reported").then(({ data, error }) => (error ? fail(errText(error)) : setRows(data || []))); }, []);
  if (!rows) return <p className="muted">กำลังโหลด…</p>;
  return (
    <div className="card"><h4>ข้อความที่ถูกรายงาน</h4>
      <p className="muted small">ผู้ดูแลเห็นเฉพาะข้อความที่มีคนกดรายงาน ไม่เห็นข้อความอื่นในห้องส่วนตัว</p>
      {!rows.length ? <p className="muted small">ยังไม่มีข้อความที่ถูกรายงาน</p> : (
        <table className="rp-tbl"><thead><tr><th>เวลา</th><th>ห้อง</th><th>ผู้ส่ง</th><th>ข้อความ</th><th>ผู้รายงาน</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td>{new Date(r.created_at).toLocaleString("th-TH")}</td><td>{Object.fromEntries(KINDS)[r.room_kind]}</td><td>{r.sender_name}</td><td>{r.body}</td><td>{r.reporter}</td></tr>)}</tbody></table>)}
    </div>
  );
}

// นำเข้าตีกลับจาก BC: ไฟล์ที่มี รหัสพนักงาน · จำนวนออเดอร์ · จำนวนตีกลับ (ต่อคน ต่อเดือน)
const pick = (hs, re) => hs.findIndex((h) => re.test(String(h || "").replace(/\s+/g, "")));