// เมนู "Ticket ออเดอร์" ของหัวหน้า / ผู้ดูแล: Ticket ที่พนักงานเปิดจากหน้าสถานะออเดอร์ (ทุกทีม กรองตามทีมได้)
// Ticket ที่ยังไม่ปิดแสดงเสมอ · Ticket ที่ปิดแล้วแสดงตามช่วงวันที่เปิด
import { useState, useEffect, useMemo, useCallback } from "react";
import { Ticket, RefreshCw, X, Settings2, ArrowUp, ArrowDown, Plus } from "lucide-react";
import SortTable from "../components/SortTable";
import DateRangeBar, { monthRange } from "../components/DateRangeBar";
import { URG, TST, Pill, tkRef, fmtDT, TicketBody, CatChip } from "../components/TicketThread";
import { thb, todayIso, fmtDMY, errText } from "../lib/helpers";

const URANK = { critical: 3, urgent: 2, normal: 1 }, SRANK = { open: 3, doing: 2, closed: 1 };

export default function TicketsPage({ app, onBadge }) {
  const { supabase } = app, today = todayIso();
  const [rg, setRg] = useState(() => monthRange(today));
  const [d, setD] = useState(null);
  const [st, setSt] = useState("active");
  const [team, setTeam] = useState("");
  const [urg, setUrg] = useState("");
  const [cat, setCat] = useState("");
  const [cats, setCats] = useState([]);
  const [catEdit, setCatEdit] = useState(null);
  const loadCats = useCallback(() => supabase.from("ticket_categories").select("id,label,active,sort_order").order("sort_order").then(({ data }) => setCats(data || [])), [supabase]);
  useEffect(() => { loadCats(); }, [loadCats]);
  const [q, setQ] = useState("");
  const [cur, setCur] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => supabase.rpc("ticket_list", { p_from: rg.from, p_to: rg.to }).then(({ data, error }) => setD(error ? { err: errText(error) } : data)), [supabase, rg]);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);

  const all = useMemo(() => d?.tickets || [], [d]);
  const view = useMemo(() => { const s = q.trim().toLowerCase(); return all.filter((t) =>
    (st === "active" ? t.status !== "closed" : !st || t.status === st) && (!team || t.team === team) && (!urg || t.urgency === urg) && (!cat || (cat === "-" ? !t.category_id : t.category_id === cat))
    && (!s || t.emp_code?.toLowerCase().includes(s) || t.nickname?.toLowerCase().includes(s) || tkRef(t.ref).toLowerCase().includes(s) || (t.subject || "").toLowerCase().includes(s) || t.items.some((x) => String(x[1] || x[0]).toLowerCase().includes(s)))); }, [all, st, team, cat, urg, q]);
  const c = useMemo(() => { const x = { open: 0, doing: 0, closed: 0, crit: 0, unread: 0, byTeam: new Map() };
    for (const t of all) { x[t.status]++; if (t.status !== "closed") { if (t.urgency === "critical") x.crit++; x.byTeam.set(t.team || "-", (x.byTeam.get(t.team || "-") || 0) + 1); } if (t.unread && t.status !== "closed") x.unread++; }
    return x; }, [all]);
  const sel = all.find((t) => t.id === cur) || null;
  useEffect(() => { if (!cur) return; const k = (e) => { if (e.key === "Escape" && !document.querySelector(".modal-panel")) setCur(null); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [cur]);
  const pick = (t) => {
    if (cur === t.id) { setCur(null); return; }
    setCur(t.id);
    if (t.unread) supabase.rpc("ticket_seen", { p_id: t.id }).then(() => { setD((x) => ({ ...x, tickets: x.tickets.map((y) => (y.id === t.id ? { ...y, unread: false } : y)) })); onBadge?.(); }, () => {});
  };
  const save = async (t, { body, status }) => {
    setBusy(true);
    const { error } = await supabase.rpc("ticket_update", { p_id: t.id, p_status: status || null, p_body: body || null });
    setBusy(false);
    if (error) { app.fail(errText(error)); return false; }
    app.flash(`บันทึก ${tkRef(t.ref)} แล้ว`); load(); onBadge?.(); return true;
  };
  const teamName = (code) => app.m.teams.find((x) => x.code === code)?.name || (code ? `ทีม ${code}` : "-");
  const tiles = [["เปิด", TST.open[1], c.open, "open"], ["กำลังดำเนินการ", TST.doing[1], c.doing, "doing"], ["ด่วนมากที่ยังไม่ปิด", URG.critical[1], c.crit, "crit"], ["มีข้อความใหม่จากพนักงาน", "#8B5E83", c.unread, "unread"], ["ปิดแล้ว (ในช่วงนี้)", TST.closed[1], c.closed, "closed"]];

  return (
    <div className="sx-stack os-page">
      <div className="card">
        <div className="card-head-row"><h3 style={{ margin: 0 }}><Ticket size={18} style={{ verticalAlign: -3 }} /> Ticket ออเดอร์</h3>
          <DateRangeBar value={rg} onChange={setRg} max={today} />
          <button type="button" className="btn-ghost" onClick={load}><RefreshCw size={14} /> รีเฟรช</button>
          {app.perms?.ticketCategories && <button type="button" className="btn-ghost" onClick={() => setCatEdit(catEdit ? null : cats.map((x) => ({ ...x })))}><Settings2 size={14} /> ตั้งค่าหมวดหมู่</button>}</div>
        <p className="muted small" style={{ margin: "6px 0 10px" }}>พนักงานติ๊กเลือกออเดอร์ในเมนูสถานะออเดอร์แล้วเปิด Ticket ถึงหัวหน้า · Ticket ที่ยังไม่ปิดแสดงทุกใบ · ใบที่ปิดแล้วแสดงตามวันที่เปิดในช่วงที่เลือก{d && !d.err && !d.can_edit ? " · บัญชีนี้ดูได้อย่างเดียว" : ""}</p>
        <div className="os-tiles">{tiles.map(([l, col, n, k]) => <button type="button" key={k} className="os-tile" style={{ borderTopColor: col, cursor: "pointer", textAlign: "left" }}
          onClick={() => { if (k === "crit") { setSt("active"); setUrg("critical"); } else if (k === "unread") { setSt("active"); setUrg(""); } else { setSt(k); setUrg(""); } }}><span>{l}</span><b style={{ color: col }}>{thb(n)}</b></button>)}</div>
        {c.byTeam.size > 0 && <p className="small" style={{ margin: "10px 0 0" }}>ยังไม่ปิดแยกตามทีม: {[...c.byTeam].sort((a, b) => b[1] - a[1]).map(([k, n]) => <button key={k} type="button" className={"chip-btn" + (team === k ? " on" : "")} onClick={() => setTeam(team === k ? "" : k)}>{teamName(k)} {n}</button>)}</p>}
      </div>
      {catEdit && <div className="card">
        <div className="card-head-row"><h3 style={{ margin: 0 }}>หมวดหมู่ปัญหาของ Ticket</h3>
          <span className="muted small">พนักงานต้องเลือก 1 หมวดตอนเปิด Ticket · ปิดใช้แทนการลบ เพื่อให้ Ticket เก่ายังแสดงหมวดเดิม</span></div>
        <div className="tk-cat-edit">{catEdit.map((x, i) => (
          <div key={x.id || "n" + i} className={"tk-cat-row" + (x.active === false ? " off" : "")}>
            <span className="muted small" style={{ width: 22, textAlign: "right" }}>{i + 1}</span>
            <input type="text" maxLength={80} value={x.label} aria-label={`ชื่อหมวดหมู่ลำดับ ${i + 1}`} onChange={(e) => setCatEdit((l) => l.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} />
            <label className="small"><input type="checkbox" checked={x.active !== false} onChange={(e) => setCatEdit((l) => l.map((y, j) => (j === i ? { ...y, active: e.target.checked } : y)))} /> เปิดใช้</label>
            <button type="button" className="btn-ghost" aria-label="เลื่อนขึ้น" disabled={!i} onClick={() => setCatEdit((l) => { const n = [...l]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })}><ArrowUp size={14} /></button>
            <button type="button" className="btn-ghost" aria-label="เลื่อนลง" disabled={i === catEdit.length - 1} onClick={() => setCatEdit((l) => { const n = [...l]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return n; })}><ArrowDown size={14} /></button>
            {!x.id && <button type="button" className="btn-ghost" onClick={() => setCatEdit((l) => l.filter((_, j) => j !== i))}>นำออก</button>}
          </div>))}</div>
        <div style={{ display: "flex", gap: 8, justifyContent: "space-between", marginTop: 10, flexWrap: "wrap" }}>
          <button type="button" className="btn-secondary" onClick={() => setCatEdit((l) => [...l, { label: "", active: true }])}><Plus size={14} /> เพิ่มหมวดหมู่</button>
          <span style={{ display: "flex", gap: 8 }}><button type="button" className="btn-ghost" onClick={() => setCatEdit(null)}>ยกเลิก</button>
            <button type="button" className="btn-primary" disabled={busy} onClick={async () => {
              setBusy(true);
              const { error } = await supabase.rpc("ticket_categories_save", { p_rows: catEdit.map((x) => ({ id: x.id || null, label: x.label, active: x.active !== false })) });
              setBusy(false);
              if (error) return app.fail(errText(error));
              app.flash("บันทึกหมวดหมู่แล้ว"); setCatEdit(null); loadCats(); load();
            }}>{busy ? "กำลังบันทึก…" : "บันทึกหมวดหมู่"}</button></span>
        </div>
      </div>}
      {d?.err ? <div className="card"><p className="muted">โหลด Ticket ไม่สำเร็จ: {d.err}</p></div> : !d ? <div className="card"><p className="muted">กำลังโหลด…</p></div> :
      <div className="tk-split">
        <div className="card">
          <div className="tk-filters">
            <span className="seg" style={{ margin: 0 }}>{[["active", "ยังไม่ปิด"], ["open", "เปิด"], ["doing", "กำลังดำเนินการ"], ["closed", "ปิดแล้ว"], ["", "ทั้งหมด"]].map(([k, l]) =>
              <button key={k} type="button" className={"seg-btn" + (st === k ? " on" : "")} onClick={() => setSt(k)}>{l}</button>)}</span>
            <select value={urg} onChange={(e) => setUrg(e.target.value)}><option value="">ทุกระดับความเร่งด่วน</option>{Object.entries(URG).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
            <select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">ทุกทีม</option>{app.m.teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
            <select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">ทุกหมวดหมู่</option>{cats.map((x) => <option key={x.id} value={x.id}>{x.label}{x.active ? "" : " (ปิดใช้)"}</option>)}<option value="-">ไม่ระบุหมวดหมู่ (Ticket เก่า)</option></select>
            <input type="search" placeholder="ค้นหาหัวข้อ / เลขออเดอร์ / Ticket / พนักงาน" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <SortTable rows={view} rowKey={(t) => t.id} selectedKey={cur} onRowClick={pick} minWidth={820} initialSort={{ key: "st", dir: -1 }}
            emptyText={all.length ? "ไม่มี Ticket ตามตัวกรองนี้" : "ยังไม่มี Ticket"} columns={[
              { key: "ref", label: "Ticket", value: (t) => t.ref, render: (t) => <span><b>{tkRef(t.ref)}</b>{t.unread && <i className="tk-dot" aria-label="มีข้อความใหม่" />}</span> },
              { key: "subj", label: "เรื่อง", value: (t) => t.subject || "", render: (t) => <span className="tk-subj-cell">{t.subject ? <b>{t.subject}</b> : <span className="muted small">ไม่มีหัวข้อ</span>}<CatChip t={t} /></span> },
              { key: "created_at", label: "วันที่เปิด", render: (t) => fmtDT(t.created_at) },
              { key: "emp", label: "พนักงาน", value: (t) => t.emp_code, render: (t) => <span>{t.nickname || "-"} <span className="muted small">{t.emp_code}</span></span> },
              { key: "team", label: "ทีม", render: (t) => teamName(t.team) },
              { key: "u", label: "ความเร่งด่วน", value: (t) => URANK[t.urgency], render: (t) => <Pill m={URG} k={t.urgency} /> },
              { key: "n", label: "ออเดอร์", num: true, value: (t) => t.items.length, render: (t) => !t.items.length ? <span className="muted">—</span> : <span title={t.items.map((x) => x[1] || x[0]).join(", ")}>{thb(t.items.length)} <span className="muted small">{t.items[0]?.[1] || t.items[0]?.[0]}{t.items.length > 1 ? " …" : ""}</span></span> },
              { key: "st", label: "สถานะ", value: (t) => SRANK[t.status] * 10 + URANK[t.urgency], render: (t) => <Pill m={TST} k={t.status} /> },
              { key: "updated_at", label: "อัปเดตล่าสุด", render: (t) => fmtDT(t.updated_at) },
            ]} />
        </div>
        <div className="card tk-detail">
          {!sel ? <p className="muted">เลือก Ticket ทางซ้ายเพื่อดูรายละเอียด ตอบกลับ เปลี่ยนสถานะ หรือปิด Ticket</p> : <>
            <div className="card-head-row"><h4 style={{ margin: 0 }}>{tkRef(sel.ref)} · {sel.nickname} <span className="muted small">{sel.emp_code} · {teamName(sel.team)}</span></h4>
              <Pill m={TST} k={sel.status} /><Pill m={URG} k={sel.urgency} />
              <button type="button" className="btn-ghost tk-x" aria-label="ปิดหน้าต่างนี้" title="ปิด (Esc)" onClick={() => setCur(null)}><X size={16} /> ปิดการดู</button></div>
            {(sel.subject || sel.category) && <p className="tk-detail-subj">{sel.subject && <b>{sel.subject}</b>}<CatChip t={sel} /></p>}
            <p className="muted small" style={{ margin: "4px 0 8px" }}>เปิดเมื่อ {fmtDT(sel.created_at)} · {sel.items.length ? <>{thb(sel.items.length)} ออเดอร์ (วันที่สั่งซื้อ {fmtDMY(sel.items[0]?.[2])}{sel.items.length > 1 && sel.items[sel.items.length - 1][2] !== sel.items[0][2] ? ` ถึง ${fmtDMY(sel.items[sel.items.length - 1][2])}` : ""})</> : "ไม่ได้แนบออเดอร์"}</p>
            <TicketBody key={sel.id} t={sel} mgr canReply={!!d.can_edit} busy={busy} onSend={(x) => save(sel, x)} />
          </>}
        </div>
      </div>}
    </div>
  );
}
