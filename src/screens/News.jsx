import { useState, useEffect } from "react";
import { Plus, Pencil, Trash2, Save, Pin, AlertTriangle, Megaphone } from "lucide-react";
import { Modal, Field, PageHead } from "../ui";
import KnowledgeAdmin from "./Knowledge";
import { RichEditor, RichView } from "../lib/richText";
import { errText } from "../lib/helpers";

const when = (t) => (t ? new Date(t).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }) : "");
const toLocal = (t) => { if (!t) return ""; const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fromLocal = (v) => (v ? new Date(v).toISOString() : null);

function Editor({ app, row, onClose, onSaved }) {
  const [v, setV] = useState(() => ({
    title: row?.title || "", body: row?.body || "", audience: row?.audience || "all", teams: row?.teams || [], employee_ids: row?.employee_ids || [],
    pinned: !!row?.pinned, important: !!row?.important, starts_at: toLocal(row?.starts_at || new Date().toISOString()), ends_at: toLocal(row?.ends_at),
  }));
  const [q, setQ] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const activeSt = new Set(app.m.statuses.filter((s) => s.is_active).map((s) => s.name));
  const staff = app.m.employees.filter((e) => activeSt.has(e.status));
  const toggle = (k, x) => setV({ ...v, [k]: v[k].includes(x) ? v[k].filter((y) => y !== x) : [...v[k], x] });
  const save = async () => {
    if (!v.title.trim()) { setErr("ใส่หัวข้อประกาศ"); return; }
    if (v.audience === "teams" && !v.teams.length) { setErr("เลือกอย่างน้อย 1 ทีม"); return; }
    if (v.audience === "people" && !v.employee_ids.length) { setErr("เลือกพนักงานอย่างน้อย 1 คน"); return; }
    if (v.ends_at && v.starts_at && v.ends_at <= v.starts_at) { setErr("เวลาสิ้นสุดต้องหลังเวลาเริ่ม"); return; }
    setBusy(true); setErr("");
    const out = { title: v.title.trim(), body: v.body, audience: v.audience, teams: v.audience === "teams" ? v.teams : [], employee_ids: v.audience === "people" ? v.employee_ids : [],
      pinned: v.pinned, important: v.important, starts_at: fromLocal(v.starts_at) || new Date().toISOString(), ends_at: fromLocal(v.ends_at), updated_at: new Date().toISOString() };
    const { error } = row ? await app.supabase.from("announcements").update(out).eq("id", row.id)
      : await app.supabase.from("announcements").insert({ ...out, created_by: app.profile.email });
    setBusy(false);
    if (error) { setErr(errText(error)); return; }
    onSaved(row ? "บันทึกประกาศแล้ว" : "ส่งประกาศแล้ว");
  };
  return (
    <Modal title={row ? "แก้ไขประกาศ" : "เขียนประกาศใหม่"} wide onClose={onClose}>
      <Field label="หัวข้อ"><input aria-label="news title" value={v.title} maxLength={140} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="เช่น แจ้งวันหยุดปีใหม่ / สินค้าใหม่ที่ต้องเสนอ" /></Field>
      <div style={{ height: 10 }} />
      <Field plain label="รายละเอียด"><RichEditor label="news body" value={v.body} onChange={(h) => setV((x) => ({ ...x, body: h }))} placeholder="ข้อความถึงพนักงาน · แทรกรูป วิดีโอ หรือลิงก์ได้จากแถบเครื่องมือ" /></Field>
      <div className="aa-conds" style={{ marginTop: 12 }}>
        <label>ส่งถึง <select aria-label="news audience" value={v.audience} onChange={(e) => setV({ ...v, audience: e.target.value })}>
          <option value="all">พนักงานทุกคน</option><option value="teams">เลือกทีม</option><option value="people">เลือกรายคน</option></select></label>
        <label className="inline-check"><input type="checkbox" checked={v.pinned} onChange={(e) => setV({ ...v, pinned: e.target.checked })} /> <Pin size={13} /> ปักหมุดไว้บนสุด</label>
        <label className="inline-check"><input type="checkbox" aria-label="news important" checked={v.important} onChange={(e) => setV({ ...v, important: e.target.checked })} /> <AlertTriangle size={13} /> สำคัญ — เด้งขึ้นเมื่อเปิดระบบจนกว่าจะกดรับทราบ</label>
      </div>
      {v.audience === "teams" && <div className="chip-row">{app.m.teams.map((t) => (
        <label key={t.code} className="inline-check pill"><input type="checkbox" aria-label={`team ${t.code}`} checked={v.teams.includes(t.code)} onChange={() => toggle("teams", t.code)} /> {t.name}</label>))}</div>}
      {v.audience === "people" && (
        <div>
          <input aria-label="news people search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหา ชื่อเล่น / รหัสพนักงาน" style={{ marginBottom: 6 }} />
          <div className="news-people">{staff.filter((e) => !q || `${e.nickname} ${e.emp_code} ${e.first_name}`.toLowerCase().includes(q.toLowerCase())).map((e) => (
            <label key={e.id} className="inline-check"><input type="checkbox" checked={v.employee_ids.includes(e.id)} onChange={() => toggle("employee_ids", e.id)} /> {e.nickname} <span className="muted small">{e.emp_code}</span></label>))}</div>
          <div className="muted small">เลือกแล้ว {v.employee_ids.length} คน</div>
        </div>
      )}
      <div className="aa-conds" style={{ marginTop: 10 }}>
        <label>เริ่มแสดง <input type="datetime-local" value={v.starts_at} onChange={(e) => setV({ ...v, starts_at: e.target.value })} /></label>
        <label>หยุดแสดง <input type="datetime-local" value={v.ends_at} onChange={(e) => setV({ ...v, ends_at: e.target.value })} /></label>
        <span className="muted small">เว้นว่าง = แสดงไปเรื่อยๆ</span>
      </div>
      {err && <div className="banner-error">{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={busy} onClick={save}><Save size={15} /> {row ? "บันทึก" : "ส่งประกาศ"}</button>
      </div>
    </Modal>
  );
}

export default function News({ app }) {
  const [view, setView] = useState("news");
  return (
    <section>
      <PageHead title="ข่าวสาร / คลังความรู้" sub="ส่งข่าวถึงบัญชีพนักงาน และเก็บความรู้ให้พนักงานเปิดดู" />
      <div className="org-tabs">
        <button className={"org-tab" + (view === "news" ? " active" : "")} onClick={() => setView("news")}>ประกาศ</button>
        <button className={"org-tab" + (view === "kb" ? " active" : "")} onClick={() => setView("kb")}>คลังความรู้</button>
      </div>
      {view === "news" ? <NewsAdmin app={app} /> : <KnowledgeAdmin app={app} />}
    </section>
  );
}

function NewsAdmin({ app }) {
  const [rows, setRows] = useState(null);
  const [stats, setStats] = useState({});
  const [edit, setEdit] = useState(null);
  const can = app.perms.postNews;
  const load = async () => {
    const [a, b] = await Promise.all([app.supabase.from("announcements").select("*").order("pinned", { ascending: false }).order("starts_at", { ascending: false }).limit(200),
      app.supabase.rpc("news_read_stats")]);
    if (a.error) { app.fail("โหลดประกาศไม่สำเร็จ", a.error); return; }
    setRows(a.data || []); setStats(Object.fromEntries((b.data || []).map((x) => [x.id, x])));
  };
  useEffect(() => { load(); }, []);
  const del = async (r) => {
    if (!window.confirm(`ลบประกาศ "${r.title}"?`)) return;
    const { error } = await app.supabase.from("announcements").delete().eq("id", r.id);
    if (error) app.fail("ลบไม่สำเร็จ", error); else load();
  };
  const teamName = (c) => app.m.teams.find((t) => t.code === c)?.name || c;
  const now = new Date().toISOString();
  const state = (r) => (r.starts_at > now ? ["ตั้งเวลาไว้", "#3E5C9A"] : r.ends_at && r.ends_at <= now ? ["หมดเวลาแล้ว", "#667085"] : ["กำลังแสดง", "#2F6F5E"]);
  return (
    <>
      <div className="aa-conds"><span className="muted small">ส่งถึงทุกคน รายทีม หรือรายคน · ดูได้ว่าอ่านแล้วกี่คน</span>
        {can && <button className="btn-primary" style={{ marginLeft: "auto" }} onClick={() => setEdit("new")}><Plus size={15} /> เขียนประกาศ</button>}</div>
      {!rows ? <div className="card muted">กำลังโหลด…</div> : !rows.length ? <div className="card muted"><Megaphone size={16} style={{ verticalAlign: -3 }} /> ยังไม่มีประกาศ</div> : (
        <div className="req-list">{rows.map((r) => {
          const [lbl, color] = state(r); const st = stats[r.id];
          return (
            <div key={r.id} className="card req-card">
              <div className="req-top">
                <div>{r.pinned && <Pin size={13} style={{ verticalAlign: -2, marginRight: 4 }} />}{r.important && <AlertTriangle size={13} style={{ verticalAlign: -2, marginRight: 4, color: "#C1443B" }} />}<b>{r.title}</b></div>
                <div className="row-actions">
                  <span className="pill" style={{ background: color + "1A", color }}>{lbl}</span>
                  {can && <><button className="icon-btn" aria-label={`แก้ไข ${r.title}`} onClick={() => setEdit(r)}><Pencil size={14} /></button>
                    <button className="icon-btn danger" aria-label={`ลบ ${r.title}`} onClick={() => del(r)}><Trash2 size={14} /></button></>}
                </div>
              </div>
              {r.body && <RichView html={r.body} />}
              <div className="muted small">
                ถึง {r.audience === "all" ? "พนักงานทุกคน" : r.audience === "teams" ? r.teams.map(teamName).join(", ") : `${r.employee_ids.length} คนที่เลือก`}
                {" · "}เริ่ม {when(r.starts_at)}{r.ends_at ? ` ถึง ${when(r.ends_at)}` : ""} · โดย {r.created_by || "-"}
                {st && <> · <b>อ่านแล้ว {st.readers} / {st.audience_size} คน</b></>}
              </div>
            </div>
          );
        })}</div>
      )}
      {edit && <Editor app={app} row={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={(m) => { setEdit(null); app.flash(m); load(); }} />}
    </>
  );
}
