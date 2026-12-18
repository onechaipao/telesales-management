// TSM: คะแนน QA จากระบบ QAM (สำเนาในฐานข้อมูลนี้ ดึงทุกวัน 19:00 · ดู supabase/migrations/20261224_qam.sql)
//  - หน้า "คะแนน QA" (ผู้ใช้ภายใน): ภาพรวม + ตารางรายคนเรียงได้ · กดแถวดูรายละเอียด
//  - การ์ด "เชื่อม QAM" (ผู้ดูแลระบบ): วางรหัสเชื่อมต่อ QAM1 จาก QAM → ตั้งค่า → เชื่อมระบบอื่น · รหัส API เก็บในฐานข้อมูลเท่านั้น
//  - MyQa: หน้าพนักงาน (my_qa: เฉพาะ staff_view)
import { QaStaffSettings } from "./QaStaffSettings";
import { useEffect, useState, useCallback } from "react";
import { Eye, RefreshCw, Award, AlertTriangle, TrendingUp, Target, ShieldCheck, Link2, Unlink } from "lucide-react";
import { PageHead, Modal } from "../ui";
import SortTable from "../components/SortTable";

export const QUALITY = { EXCELLENT: ["ดีเยี่ยม", "#7C3AED"], GOOD: ["ดี", "#2F6F5E"], IMPROVE: ["ต้องปรับปรุง", "#B2730D"], CRITICAL: ["ต้องแก้ไขด่วน", "#C1443B"], NO_DATA: ["ยังไม่มีผลตรวจ", "#667085"] };
const LEVEL = { "Critical Error": "#C1443B", "Risk Case": "#B2730D", Excellent: "#7C3AED", Normal: "#2F6F5E" };
const CASE = { OPEN: "เปิดเคส", IN_PROGRESS: "กำลังดำเนินการ", FOLLOW_UP: "ติดตามผล", CLOSED: "ปิดแล้ว" };
const pct = (v) => (v == null ? "–" : `${(Number(v) * 100).toFixed(1)}%`);
const bkkToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const offsetOf = (kind) => (kind === "prev" ? 1 : kind === "this" ? 0 : +kind || 0);
const monthOf = (kind) => { const [y, m] = bkkToday().split("-").map(Number); return new Date(Date.UTC(y, m - 1 - offsetOf(kind), 1)).toISOString().slice(0, 10); };
const monthName = (iso) => new Date(iso).toLocaleDateString("th-TH", { month: "long", year: "numeric" });
const asOf = (t) => (t ? new Date(t).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }) : "");

const Badge = ({ label, color }) => <span className="pill" style={{ background: color + "1A", color }}>{label}</span>;
export const QualityBadge = ({ q }) => { const [l, c] = QUALITY[q] || QUALITY.NO_DATA; return <Badge label={l} color={c} />; };
const LevelBadge = ({ level }) => (level ? <Badge label={level} color={LEVEL[level] || "#667085"} /> : <span className="muted small">–</span>);
const Tile = ({ label, value, sub, color = "var(--ink)" }) => <div className="qa-tile" style={{ borderTopColor: color }}><div className="qa-tile-l">{label}</div><div className="qa-tile-v">{value}</div>{sub && <div className="qa-tile-s">{sub}</div>}</div>;
// เดือนนี้ / เดือนก่อน เป็นปุ่ม · ย้อนหลังได้ถึง 12 เดือนจากรายการ
const MonthSeg = ({ value, onChange }) => {
  const o = offsetOf(value);
  return <div className="seg" style={{ margin: 0 }}>
    {[["this", "เดือนนี้"], ["prev", "เดือนก่อน"]].map(([k, l]) => <button key={k} type="button" className={"seg-btn" + (o === offsetOf(k) ? " on" : "")} onClick={() => onChange(k)}>{l}</button>)}
    <select className={"seg-sel" + (o >= 2 ? " on" : "")} value={o >= 2 ? o : ""} onChange={(e) => e.target.value && onChange(+e.target.value)} aria-label="เดือนย้อนหลัง">
      <option value="">ย้อนหลัง…</option>{Array.from({ length: 10 }, (_, i) => i + 2).map((i) => <option key={i} value={i}>{monthName(monthOf(i))}</option>)}
    </select>
  </div>;
};

// รายละเอียดหนึ่งคน · sup = false แสดงเฉพาะส่วนที่พนักงานเห็นได้
export function PersonView({ staffView, supView = null }) {
  const v = staffView || {}, x = supView || {};
  if (!v.evaluations) return <p className="muted">ยังไม่มีผลตรวจ QA ในเดือนนี้</p>;
  const list = (items, render, empty) => (items?.length ? <ul className="qa-list">{items.map(render)}</ul> : <p className="muted small">{empty}</p>);
  return (
    <>
      <div className="qa-tiles">
        <Tile label="คะแนน QA เฉลี่ย" value={pct(v.qa_score)} sub={`เป้า ${pct(v.target)} · ${v.passed ? "ผ่านเป้า" : "ยังไม่ถึงเป้า"}${x.qa_score_change != null ? ` · ${x.qa_score_change >= 0 ? "+" : ""}${(x.qa_score_change * 100).toFixed(1)} จากเดือนก่อน` : ""}`} color={v.passed ? "var(--jade)" : "var(--amber)"} />
        <Tile label="คุณภาพการขาย" value={<QualityBadge q={v.quality} />} sub="จากคะแนน QA และระดับพฤติกรรม" />
        <Tile label="ระดับพฤติกรรม" value={<LevelBadge level={v.behaviour_level} />} sub={supView ? `คะแนนความเสี่ยง ${x.risk_score ?? 0} · Critical ${x.counts?.critical_error ?? 0} · Risk ${x.counts?.risk_case ?? 0}` : ""} />
        <Tile label={supView ? "เคสที่ถูกตรวจ / เคสเปิด" : "เคสที่ถูกตรวจ"} value={supView ? `${v.evaluations} / ${(x.open_cases || []).length}` : v.evaluations} sub={x.sales?.close_rate != null ? `ปิดการขาย ${pct(x.sales.close_rate)}` : "เดือนนี้"} />
      </div>
      <div className="grid-2">
        <div className="card"><h4><Target size={15} /> ส่วนที่ต้องปรับปรุง</h4>{list(v.to_improve, (c) => <li key={c.code}><b>{c.code}</b> {c.title}<span>{Number(c.avg).toFixed(2)} / 5</span></li>, "ทุกหัวข้อถึงเป้าแล้ว")}</div>
        <div className="card"><h4><TrendingUp size={15} /> ส่วนที่ดีขึ้นจากเดือนก่อน</h4>{list(v.improved, (c) => <li key={c.code}><b>{c.code}</b> {c.title}<span className="up">+{Number(c.change).toFixed(2)}</span></li>, "ยังไม่มีหัวข้อที่ดีขึ้นชัดเจน")}</div>
        <div className="card"><h4><AlertTriangle size={15} /> พฤติกรรมเสี่ยง</h4>{list(v.risky_behaviours, (r) => <li key={r.code}><LevelBadge level={r.level} /> <b>{r.code}</b> {r.name_th}<span>{r.count} ครั้ง</span>{r.definition && <small>{r.definition}</small>}</li>, "ไม่พบพฤติกรรมเสี่ยงในเดือนนี้")}</div>
        <div className="card"><h4><Award size={15} /> พฤติกรรมดีเยี่ยม</h4>{list(v.excellent, (r) => <li key={r.code}><b>{r.code}</b> {r.name_th}<span>{r.count} ครั้ง</span></li>, "ยังไม่มีในเดือนนี้")}</div>
        {supView && <div className="card"><h4>เคสที่ยังไม่ปิด</h4>{list(x.open_cases, (c, i) => <li key={i}><LevelBadge level={c.risk_level} /> <b>{c.risk_code}</b> {c.risk_name}<span>{CASE[c.status] || c.status}</span><small>ตรวจเมื่อ {c.evaluated_on}</small></li>, "ไม่มี")}</div>}
        {supView && <div className="card"><h4>คะแนนรายหัวข้อ (เฉลี่ย 0–5)</h4>{list(x.criteria, (c) => <li key={(c.channel || "") + c.code}><b>{c.code}</b> {c.title}<span>{Number(c.avg).toFixed(2)}{c.change != null ? ` (${c.change >= 0 ? "+" : ""}${Number(c.change).toFixed(2)})` : ""}</span></li>, "–")}</div>}
      </div>
    </>
  );
}

// รหัสเชื่อมต่อ "QAM1." + base64url(JSON {u: ลิงก์ QAM, a: anon key, k: API key})
export function decodeQamCode(code) {
  const s = String(code || "").trim();
  if (!s.startsWith("QAM1.")) throw new Error("รหัสต้องขึ้นต้นด้วย QAM1. คัดลอกจาก QAM → ตั้งค่า → เชื่อมระบบอื่น");
  let b = s.slice(5).replace(/-/g, "+").replace(/_/g, "/"); b += "=".repeat((4 - (b.length % 4)) % 4);
  let o; try { o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0)))); } catch { throw new Error("รหัสไม่ครบหรือคัดลอกมาไม่หมด"); }
  if (!o?.u || !o?.a || !o?.k) throw new Error("รหัสไม่ครบหรือคัดลอกมาไม่หมด");
  return o;
}

// หน้าต่างตั้งค่าการเชื่อม QAM (ผู้ดูแล) · เปิดจากปุ่ม "เชื่อม QAM" บนหัวหน้า เหมือนระบบ Sale chat · ไม่แสดงที่อยู่ระบบ QAM
function ConnectModal({ supabase, flash, fail, status, reload, onClose }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const connect = async () => {
    let o; try { o = decodeQamCode(code); } catch (e) { return fail(e.message); }
    setBusy(true); const { data, error } = await supabase.rpc("qam_connect", { p_url: o.u, p_anon: o.a, p_key: o.k }); setBusy(false);
    if (error) { fail(error.message); return; }
    flash(data); reload(); onClose();
  };
  const disconnect = async () => { if (!window.confirm("หยุดดึงคะแนนจาก QAM? คะแนนที่ดึงมาแล้วยังอยู่")) return; const { error } = await supabase.rpc("qam_disconnect"); if (error) return fail(error.message); flash("หยุดการเชื่อมต่อแล้ว"); reload(); onClose(); };
  return (
    <Modal title="เชื่อม QAM" onClose={onClose}>
      <p className="small" style={{ margin: "0 0 10px" }}>{status?.connected ? <><b style={{ color: "var(--jade)" }}>เชื่อมอยู่</b> · ตั้งค่าเมื่อ {asOf(status.updated_at)}{status.cron ? " · ดึงอัตโนมัติทุกวัน 19:00" : " · ยังไม่ได้เปิดดึงอัตโนมัติ: ใช้ปุ่มดึงข้อมูลตอนนี้"}</> : <span className="muted">ยังไม่ได้เชื่อม</span>}</p>
      <p className="small muted" style={{ margin: "0 0 8px" }}>ที่ QAM: ตั้งค่า → เชื่อมระบบอื่น → ออกรหัสเชื่อมต่อให้ TSM → คัดลอกมาวางที่นี่{status?.connected ? " (วางรหัสใหม่เพื่อเปลี่ยน)" : ""} · รหัสเก็บในฐานข้อมูลเท่านั้น อ่านกลับไม่ได้</p>
      <div style={{ display: "flex", gap: 8 }}><input type="password" value={code} onChange={(e) => setCode(e.target.value)} placeholder="QAM1.…" aria-label="รหัสเชื่อมต่อ QAM" style={{ flex: 1, fontFamily: "monospace" }} autoComplete="off" />
        <button className="btn-primary" onClick={connect} disabled={busy || !code.trim()}>{busy ? "กำลังเชื่อม…" : "เชื่อม"}</button></div>
      {status && status.net === false && <div className="banner-error" style={{ marginTop: 8 }}>ฐานข้อมูลยังไม่ได้เปิด pg_net (Supabase → Database → Extensions) จึงยังดึงคะแนนไม่ได้</div>}
      {status?.connected && <div style={{ marginTop: 14, textAlign: "right" }}><button className="btn-ghost" onClick={disconnect}><Unlink size={14} /> หยุดการเชื่อมต่อ</button></div>}
    </Modal>
  );
}

export default function QaScores({ app }) {
  const { supabase, perms, flash, fail } = app;
  const teams = (app.m.teams || []).filter((t) => t.code !== "P");
  const [kind, setKind] = useState("this");
  const [team, setTeam] = useState("");
  const [rows, setRows] = useState(null);
  const [last, setLast] = useState(null);
  const [status, setStatus] = useState(null);
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const [conn, setConn] = useState(false);
  const [staffSet, setStaffSet] = useState(false);
  const month = monthOf(kind);
  const canSync = perms.manageUsers || perms.manageSales;

  const load = useCallback(async () => {
    setRows(null);
    // เก็บคำตอบที่มาถึงแล้วก่อน (กรณียังไม่ได้เปิด Cron)
    await supabase.rpc("qam_collect");
    const [p, l, s] = await Promise.all([supabase.from("qam_people").select("*").eq("month", month), supabase.from("qam_sync_log").select("*").order("requested_at", { ascending: false }).limit(1), supabase.rpc("qam_status")]);
    if (p.error) { fail("โหลดคะแนน QA ไม่สำเร็จ: " + p.error.message); setRows([]); return; }
    setRows(p.data || []); setLast(l.data?.[0] || null); setStatus(s.data || null);
  }, [supabase, month, fail]);
  useEffect(() => { load(); }, [load]);

  const syncBack = async () => {
    setBusy(true); const { error } = await supabase.rpc("qam_sync_months", { p_months: 12 }); setBusy(false);
    if (error) return fail("สั่งดึงข้อมูลไม่สำเร็จ: " + error.message);
    flash("ขอข้อมูล 12 เดือนจาก QAM แล้ว ระบบดึงทีละเดือน เดือนละราว 1 นาที (กดโหลดใหม่เพื่อดูความคืบหน้า)");
  };
  const syncNow = async () => {
    setBusy(true); const { error } = await supabase.rpc("qam_sync_now"); setBusy(false);
    if (error) return fail("สั่งดึงข้อมูลไม่สำเร็จ: " + error.message);
    flash("ส่งคำขอไปที่ QAM แล้ว ข้อมูลจะเข้ามาภายในไม่กี่นาที (กดโหลดใหม่)");
  };
  const emp = Object.fromEntries((app.m.employees || []).map((e) => [e.id, e]));
  const people = (rows || []).map((r) => ({ ...r, e: emp[r.employee_id] || {} })).filter((r) => !team || r.e.team === team);
  const sv = (r) => r.staff_view || {}, su = (r) => r.supervisor_view || {};
  const evaluated = people.filter((r) => sv(r).evaluations > 0), evals = evaluated.reduce((a, r) => a + sv(r).evaluations, 0);
  const avg = evals ? evaluated.reduce((a, r) => a + Number(sv(r).qa_score || 0) * sv(r).evaluations, 0) / evals : null;
  const count = (q) => people.filter((r) => sv(r).quality === q).length;
  const sum = (f) => people.reduce((a, r) => a + Number(f(r) || 0), 0);
  const cols = [
    { key: "name", label: "พนักงาน", value: (r) => r.e.nickname || r.emp_code, render: (r) => <><b>{r.e.nickname || r.emp_code}</b> <span className="muted small">{r.emp_code}</span></> },
    { key: "team", label: "ทีม", value: (r) => r.e.team || "" },
    { key: "qa", label: "คะแนน QA", num: true, value: (r) => (sv(r).qa_score == null ? null : +sv(r).qa_score), render: (r) => pct(sv(r).qa_score) },
    { key: "quality", label: "คุณภาพการขาย", value: (r) => ["CRITICAL", "IMPROVE", "GOOD", "EXCELLENT", "NO_DATA"].indexOf(sv(r).quality), render: (r) => <QualityBadge q={sv(r).quality} /> },
    { key: "level", label: "ระดับพฤติกรรม", value: (r) => sv(r).behaviour_level || "", render: (r) => <LevelBadge level={sv(r).behaviour_level} /> },
    { key: "risk", label: "คะแนนความเสี่ยง", num: true, value: (r) => su(r).risk_score ?? 0 },
    { key: "crit", label: "Critical", num: true, value: (r) => su(r).counts?.critical_error ?? 0 },
    { key: "riskc", label: "Risk", num: true, value: (r) => su(r).counts?.risk_case ?? 0 },
    { key: "open", label: "เคสเปิด", num: true, value: (r) => (su(r).open_cases || []).length },
    { key: "evals", label: "เคสที่ตรวจ", num: true, value: (r) => sv(r).evaluations ?? 0 },
    { key: "improve", label: "ต้องปรับปรุง", sortable: false, value: (r) => (sv(r).to_improve || []).map((c) => c.code).join(", "), render: (r) => (sv(r).to_improve || []).map((c) => c.code).join(", ") || "–" },
  ];
  return (
    <section>
      <PageHead title="คะแนน QA" sub="คะแนน QA ความเสี่ยง และคุณภาพการขาย จากระบบ QAM · อัปเดตทุกวัน 19:00">
        <MonthSeg value={kind} onChange={setKind} />
        <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="ทีม"><option value="">ทุกทีม</option>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
        <button className="btn-secondary" onClick={load}><RefreshCw size={14} /> โหลดใหม่</button>
        {canSync && status?.connected && <button className="btn-secondary" onClick={syncNow} disabled={busy}>ดึงข้อมูลตอนนี้</button>}
        {canSync && status?.connected && <button className="btn-ghost" onClick={syncBack} disabled={busy}>ดึงย้อนหลัง 12 เดือน</button>}
        {perms.manageUsers && <button className="btn-secondary" onClick={() => setStaffSet(true)}><Eye size={14} /> สิ่งที่พนักงานเห็น</button>}
        {perms.manageUsers && <button className="btn-secondary" onClick={() => setConn(true)}><Link2 size={14} /> เชื่อม QAM</button>}
      </PageHead>
      {staffSet && <QaStaffSettings supabase={supabase} flash={flash} fail={fail} onClose={() => setStaffSet(false)} />}
      {conn && <ConnectModal supabase={supabase} flash={flash} fail={fail} status={status} reload={load} onClose={() => setConn(false)} />}
      {last?.status === "ERROR" && <div className="banner-error">ดึงข้อมูลจาก QAM ครั้งล่าสุดไม่สำเร็จ ({asOf(last.requested_at)}): {last.http_status === 401 || last.http_status === 403 ? "รหัสเชื่อมต่อใช้ไม่ได้แล้ว ให้ออกรหัสใหม่ที่ QAM แล้ววางที่นี่" : last.error || `HTTP ${last.http_status}`}</div>}
      {rows === null ? <div className="card muted">กำลังโหลด…</div> : !rows.length ? (
        <div className="card" style={{ display: "flex", gap: 12 }}><ShieldCheck size={24} color="#2D4A85" /><p className="muted" style={{ margin: 0 }}>ยังไม่มีข้อมูล QA ของ{monthName(month)}{status?.connected ? ` ระบบดึงจาก QAM ทุกวัน 19:00${canSync ? " หรือกด \"ดึงข้อมูลตอนนี้\"" : ""}` : " · ผู้ดูแลระบบต้องเชื่อม QAM ก่อน"}</p></div>
      ) : <>
        <div className="qa-tiles">
          <Tile label="คะแนน QA เฉลี่ย" value={pct(avg)} sub={`${evaluated.length} จาก ${people.length} คนถูกตรวจ · ${evals} เคส`} color="var(--jade)" />
          <Tile label="ต้องแก้ไขด่วน / ต้องปรับปรุง" value={`${count("CRITICAL")} / ${count("IMPROVE")}`} sub={`ดีเยี่ยม ${count("EXCELLENT")} · ดี ${count("GOOD")}`} color="var(--amber)" />
          <Tile label="Critical / Risk" value={`${sum((r) => su(r).counts?.critical_error)} / ${sum((r) => su(r).counts?.risk_case)}`} sub={`คะแนนความเสี่ยงรวม ${sum((r) => su(r).risk_score)}`} />
          <Tile label="เคสที่ยังเปิดอยู่" value={sum((r) => (su(r).open_cases || []).length)} sub={rows[0] ? `ข้อมูล ณ ${asOf(rows[0].fetched_at)}` : ""} />
        </div>
        <div className="card" style={{ padding: 0, overflowX: "auto" }}>
          <SortTable columns={cols} rows={people} rowKey={(r) => r.emp_code} onRowClick={(r) => setOpen(r)} initialSort={{ key: "qa", dir: 1 }} minWidth={1000} />
        </div>
      </>}
      {open && <Modal wide="xl" title={`${open.e.nickname || open.emp_code} · ${open.emp_code} · ${monthName(month)}`} onClose={() => setOpen(null)}><PersonView staffView={open.staff_view} supView={open.supervisor_view} /></Modal>}
    </section>
  );
}

// หน้าพนักงาน: QA ของฉัน (เฉพาะส่วนที่พนักงานเห็นได้)
export function MyQa({ supabase }) {
  const [kind, setKind] = useState("this");
  const [d, setD] = useState(undefined);
  const [err, setErr] = useState("");
  const month = monthOf(kind);
  useEffect(() => { setD(undefined); supabase.rpc("my_qa", { p_month: month }).then(({ data, error }) => (error ? setErr(error.message) : setD(data || null))); }, [supabase, month]);
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 10 }}><MonthSeg value={kind} onChange={setKind} />{d?.fetched_at && <span className="muted small">ข้อมูล ณ {asOf(d.fetched_at)}</span>}</div>
      {err ? <div className="banner-error">{err}</div> : d === undefined ? <div className="card muted">กำลังโหลด…</div> : !d ? <div className="card muted">ยังไม่มีผลตรวจ QA ของ{monthName(month)}</div> : <PersonView staffView={d.staff_view} />}
    </div>
  );
}
