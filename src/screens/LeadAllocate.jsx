// แบ่งลีด: เลือกลีดจากคลังรอแบ่ง → ระบบเสนอจำนวนต่อคน → ซุปปรับและล็อก → ยืนยันครั้งเดียว · ย้อนการแบ่งได้
import { useState, useEffect, useMemo, useCallback } from "react";
import { CheckCircle2, Lock, Unlock, Undo2, RefreshCw } from "lucide-react";
import { PageHead, Kpi, Seg } from "../ui";
import { thb, fmtDate } from "../lib/helpers";
import { allocate } from "../lib/allocate";

const n = (v) => thb(v);
import { DEFAULT_RULES } from "./LeadRules";
const MODES = [{ value: "equal", label: "เท่ากัน" }, { value: "cap", label: "ตามกำลังโทร" }, { value: "mix", label: "ผสม: พื้นฐาน + ผลงาน" }];
const MODE_NOTE = { equal: "ทุกคนที่เลือกได้เท่ากัน แล้วหักลีดที่ค้างในมือ", cap: "แบ่งตามจำนวนสายที่แต่ละคนโทรได้จริง เฉลี่ย 28 วันล่าสุด ไม่ให้ลีดค้างกับคนที่โทรไม่ทัน", mix: "70% แบ่งเท่ากันทุกคน + 30% ตามคะแนนผลงาน (ยอดขายต่อสายที่โทร เทียบในทีม 28 วัน)" };

export default function LeadAllocate({ app }) {
  const { supabase, flash, fail } = app;
  const teams = (app.m.teams || []).filter((t) => t.code !== "P");
  const [team, setTeam] = useState("C");
  const [filter, setFilter] = useState({ batches: [], od_from: "", od_to: "", hist: null });
  const [sum, setSum] = useState(null);
  const [histOpts, setHistOpts] = useState([]);
  const [people, setPeople] = useState([]);
  const [rule, setRule] = useState({ ...DEFAULT_RULES.C });
  const [inc, setInc] = useState({}); // {employee_id: true/false} คนที่ได้รับลีด
  const [locks, setLocks] = useState({});
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState(null);
  const [runs, setRuns] = useState([]);

  const rpcFilter = useMemo(() => {
    const f = {};
    if (filter.batches.length) f.batches = filter.batches;
    if (filter.od_from) f.od_from = filter.od_from;
    if (filter.od_to) f.od_to = filter.od_to;
    if (filter.hist) f.hist = filter.hist;
    return f;
  }, [filter]);

  const loadSummary = useCallback(async () => {
    const { data, error } = await supabase.rpc("lead_pool_summary", { p_team: team, p_filter: rpcFilter });
    if (error) return fail("โหลดคลังลีดไม่ได้: " + error.message);
    setSum(data);
  }, [supabase, team, rpcFilter, fail]);

  const loadRuns = useCallback(async () => {
    const { data } = await supabase.from("allocation_runs").select("*").eq("team", team).order("created_at", { ascending: false }).limit(5);
    setRuns(data || []);
  }, [supabase, team]);

  useEffect(() => { (async () => {
    const [p, h, st] = await Promise.all([supabase.rpc("lead_allocation_people", { p_team: team }),
      supabase.from("lead_field_options").select("label").eq("field_key", "hist").is("archived_at", null).order("sort_order"),
      supabase.from("app_settings").select("value").eq("key", "lead_alloc_rules")]);
    if (p.error) return fail("โหลดรายชื่อพนักงานไม่ได้: " + p.error.message);
    setPeople(p.data || []); setInc(Object.fromEntries((p.data || []).map((x) => [x.employee_id, x.working])));
    setHistOpts((h.data || []).map((x) => x.label)); setLocks({}); setResult(null);
    const saved = st.data?.[0]?.value?.[team] || DEFAULT_RULES[team] || DEFAULT_RULES.A;
    setRule({ mode: saved.mode, min: saved.min, max: saved.max, deductHold: saved.deductHold !== false, halfShare: saved.halfShare ?? 50 });
  })(); loadRuns(); }, [supabase, team, fail, loadRuns]);
  useEffect(() => { loadSummary(); }, [loadSummary]);

  const total = sum?.ready || 0;
  const chosen = people.filter((p) => inc[p.employee_id]);
  const plan = useMemo(() => allocate({ total, people: chosen.map((p) => ({ id: p.employee_id, hold: p.hold, score: +p.score, cap: +p.cap, share: p.day_kind === "half" ? Math.min(100, Math.max(0, +rule.halfShare || 0)) / 100 : 1 })),
    mode: rule.mode, min: +rule.min || 0, max: +rule.max || Infinity, locks, deductHold: rule.deductHold }), [total, chosen, rule, locks]);
  const byId = Object.fromEntries(plan.rows.map((r) => [r.id, r]));

  const setHist = (label, on) => setFilter((f) => { const all = ["", ...histOpts], cur = f.hist || all; const next = on ? [...new Set([...cur, label])] : cur.filter((x) => x !== label);
    return { ...f, hist: next.length === all.length ? null : next }; });

  const commit = async () => {
    if (!window.confirm(`ยืนยันแบ่ง ${n(plan.sum)} ลีด ให้ ${chosen.length} คน? พนักงานจะเห็นลีดทันที`)) return;
    setBusy("commit");
    const { data, error } = await supabase.rpc("lead_allocate_commit", { p_team: team, p_filter: rpcFilter, p_mode: rule.mode,
      p_alloc: plan.rows.filter((r) => r.total > 0).map((r) => ({ employee_id: r.id, n: r.total })), p_params: { min: +rule.min, max: +rule.max, deductHold: rule.deductHold, halfShare: +rule.halfShare, locks } });
    setBusy("");
    if (error) return fail("แบ่งลีดไม่สำเร็จ: " + error.message);
    setResult(data); setLocks({}); flash(`แบ่งแล้ว ${n(data.assigned)} ลีด`);
    await Promise.all([loadSummary(), loadRuns()]);
    const p = await supabase.rpc("lead_allocation_people", { p_team: team }); if (!p.error) setPeople(p.data);
  };

  const undo = async (run) => {
    if (!window.confirm("ย้อนการแบ่งรอบนี้? ลีดที่พนักงานยังไม่ได้บันทึกผลจะกลับเข้าคลัง ลีดที่บันทึกแล้วคงไว้กับคนเดิม")) return;
    const { data, error } = await supabase.rpc("lead_allocate_undo", { p_run: run });
    if (error) return fail(error.message);
    flash(`คืนเข้าคลัง ${n(data.returned)} ลีด · คงไว้ ${n(data.kept)} ลีดที่บันทึกผลแล้ว`); setResult(null);
    await Promise.all([loadSummary(), loadRuns()]);
    const p = await supabase.rpc("lead_allocation_people", { p_team: team }); if (!p.error) setPeople(p.data);
  };

  const name = (id) => { const p = people.find((x) => x.employee_id === id); return p ? `${p.nickname} (${p.emp_code})` : "?"; };
  return (
    <div>
      <PageHead title="แบ่งลีด" sub="เลือกลีดจากคลังรอแบ่ง → ระบบเสนอการแบ่ง → ซุปปรับและล็อก → ยืนยันครั้งเดียว ทุกคนได้รับพร้อมกัน · ย้อนกลับได้ เก็บประวัติทุกรอบ">
        <button className="btn-secondary" onClick={loadSummary}><RefreshCw size={14} /> โหลดคลังใหม่</button>
      </PageHead>

      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(420px, 1fr))", gap: 14, marginBottom: 14 }}>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>เลือกลีดจากคลังรอแบ่ง</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0,1fr))", gap: 10 }}>
            <label className="field">แบ่งให้ทีม<select value={team} onChange={(e) => { setTeam(e.target.value); setFilter({ batches: [], od_from: "", od_to: "", hist: null }); }}>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></label>
            <label className="field">ชุดที่นำเข้า<select value={filter.batches[0] || ""} onChange={(e) => setFilter((f) => ({ ...f, batches: e.target.value ? [e.target.value] : [] }))}>
              <option value="">ทุกชุดที่ยังเหลือในคลัง</option>{(sum?.batches || []).map((b) => <option key={b.id} value={b.id}>{b.file_name}{b.sheet ? ` · ${b.sheet}` : ""} ({n(b.n)})</option>)}</select></label>
            <label className="field">วันที่ออเดอร์เดิม ตั้งแต่<input type="date" value={filter.od_from} min={sum?.od_min || undefined} onChange={(e) => setFilter((f) => ({ ...f, od_from: e.target.value }))} /></label>
            <label className="field">ถึง<input type="date" value={filter.od_to} max={sum?.od_max || undefined} onChange={(e) => setFilter((f) => ({ ...f, od_to: e.target.value }))} /></label>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", margin: "10px 0", fontSize: 13 }}><span className="muted">ประวัติลีด:</span>
            {["", ...histOpts].map((h) => <label key={h || "none"}><input type="checkbox" checked={!filter.hist || filter.hist.includes(h)} onChange={(e) => setHist(h, e.target.checked)} /> {h || "ไม่มีประวัติ"} <span className="muted">({n(sum?.by_hist?.[h] || 0)})</span></label>)}</div>
          <div className="kpi-row" style={{ gridTemplateColumns: "repeat(3, minmax(0,1fr))", marginBottom: 0 }}>
            <Kpi label="ในคลังทั้งหมด" value={n(sum?.pool_all || 0)} />
            <Kpi label="ยังไม่ครบวันรอ" value={n(sum?.waiting || 0)} sub={sum?.waiting_next ? `เข้าคลังเร็วสุด ${fmtDate(sum.waiting_next)}` : "พักไว้ ไม่นำมาแบ่ง"} />
            <Kpi label="พร้อมแบ่ง (ตรงตัวกรอง)" value={n(total)} tone="jade" />
          </div>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>กติกาการแบ่ง</h3>
          <Seg value={rule.mode} onChange={(v) => setRule((r) => ({ ...r, mode: v }))} options={MODES} />
          <p className="muted small">{MODE_NOTE[rule.mode]}</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", gap: 10 }}>
            <label className="field">ขั้นต่ำต่อคน<input type="number" min="0" value={rule.min} onChange={(e) => setRule((r) => ({ ...r, min: e.target.value }))} /></label>
            <label className="field">สูงสุดต่อคน<input type="number" min="0" value={rule.max} onChange={(e) => setRule((r) => ({ ...r, max: e.target.value }))} /></label>
            <label className="field">หักลีดค้างในมือ<select value={rule.deductHold ? "1" : "0"} onChange={(e) => setRule((r) => ({ ...r, deductHold: e.target.value === "1" }))}><option value="1">หัก</option><option value="0">ไม่หัก</option></select></label>
            <label className="field">ลาครึ่งวันได้ลีด (%)<input type="number" min="0" max="100" value={rule.halfShare} onChange={(e) => setRule((r) => ({ ...r, halfShare: e.target.value }))} /></label>
          </div>
          <p className="small" style={{ marginBottom: 0 }}>ได้รับลีด <b>{chosen.length}</b> จาก {people.length} คน · ค่าเริ่มต้นคือคนที่มาทำงานวันนี้ตามตารางวันหยุด</p>
        </div>
      </section>

      <section className="card" style={{ marginBottom: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0 }}>ข้อเสนอการแบ่ง</h3>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span>รวม <b>{n(plan.sum)}</b> / {n(total)} ลีด</span>
            <span className={"chip" + (plan.left ? " chip-warn" : " chip-on")}>{plan.left > 0 ? `เหลือ ${n(plan.left)} ลีด (ทุกคนชนเพดาน)` : plan.left < 0 ? `เกิน ${n(-plan.left)} ลีด` : "✓ ครบพอดี"}</span>
            <button className="btn-ghost" onClick={() => setLocks({})} disabled={!Object.keys(locks).length}><Unlock size={14} /> ปลดล็อกทั้งหมด</button>
          </div>
        </div>
        <div style={{ overflowX: "auto" }}><table className="tbl"><thead><tr><th>ได้รับ</th><th>พนักงาน</th><th>วันนี้</th><th className="num">ค้างในมือ</th><th className="num">โทรได้/วัน</th><th className="num">คะแนนผลงาน</th><th className="num">จำนวนที่ได้</th><th>ล็อก</th><th>เหตุผล</th></tr></thead>
          <tbody>{people.map((p) => { const r = byId[p.employee_id], on = !!inc[p.employee_id], lk = p.employee_id in locks;
            return <tr key={p.employee_id} style={{ background: lk ? "#F0FAF8" : !on ? "#FAFAF7" : undefined, color: on ? undefined : "var(--slate)" }}>
              <td><input type="checkbox" aria-label={`${p.nickname} ได้รับลีด`} checked={on} onChange={(e) => { setInc((x) => ({ ...x, [p.employee_id]: e.target.checked })); setLocks(({ [p.employee_id]: _, ...rest }) => rest); }} /></td>
              <td><b>{p.nickname}</b> <span className="muted small">{p.emp_code}</span></td><td className="small">{p.day_kind === "wo" ? <span className="chip la-wo" title="มาทำงานในวันหยุด ได้ลีดตามปกติ ไม่มีเป้าวันนี้">WO</span>
                : p.day_kind === "half" ? <span className="chip la-half" title={`ได้ลีด ${+rule.halfShare || 0}% ของส่วนแบ่ง`}>ลาครึ่งวัน ({p.half_code})</span>
                : p.working ? "ทำงาน" : p.day_status}</td>
              <td className="num">{p.hold ? n(p.hold) : "—"}</td><td className="num">{+p.cap ? n(p.cap) : "—"}</td><td className="num">{(+p.score).toFixed(0)}</td>
              <td className="num">{on ? <input type="number" min="0" aria-label={`จำนวนลีดของ ${p.nickname}`} value={r?.total ?? 0} style={{ width: 84, textAlign: "right", fontWeight: 700 }}
                onChange={(e) => setLocks((l) => ({ ...l, [p.employee_id]: Math.max(0, Math.round(+e.target.value || 0)) }))} /> : "—"}</td>
              <td>{on && <button className="btn-ghost" aria-pressed={lk} onClick={() => setLocks((l) => { if (lk) { const { [p.employee_id]: _, ...rest } = l; return rest; } return { ...l, [p.employee_id]: r?.total || 0 }; })}>{lk ? <><Lock size={13} /> ล็อกแล้ว</> : <><Unlock size={13} /> ล็อก</>}</button>}</td>
              <td className="small muted">{on ? r?.why : "ไม่ได้รับรอบนี้"}</td></tr>; })}</tbody></table></div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 12, marginTop: 8 }}>
          <span className="muted small">แก้ตัวเลข "จำนวนที่ได้" ได้ · คนที่แก้เองจะล็อกให้อัตโนมัติ ระบบคำนวณคนที่เหลือใหม่ · ลีดแต่ละใบระบบสุ่มให้ตามจำนวน</span>
          <button className="btn-primary" onClick={commit} disabled={!!busy || !plan.sum || plan.left < 0}><CheckCircle2 size={15} /> {busy ? "กำลังแบ่ง…" : `ยืนยันการแบ่ง · ส่งให้ ${plan.rows.filter((r) => r.total > 0).length} คน`}</button>
        </div>
      </section>

      {result && <section className="card banner-ok" style={{ marginBottom: 14 }}>
        <b>แบ่งแล้ว {n(result.assigned)} ลีด</b>{result.short > 0 && <> · ลีดในคลังไม่พอ ขาด {n(result.short)} (มีคนแบ่งไปพร้อมกัน หรือคลังเปลี่ยน)</>}
        <div className="small">{(result.people || []).map((x) => `${name(x.employee_id)} ${n(x.got)}`).join(" · ")}</div>
      </section>}

      {runs.length > 0 && <section className="card">
        <h3 style={{ marginTop: 0 }}>รอบการแบ่งล่าสุด</h3>
        <table className="tbl"><tbody>{runs.map((r) => <tr key={r.id}><td>{new Date(r.created_at).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}</td>
          <td>{MODES.find((m) => m.value === r.mode)?.label || r.mode}</td><td className="num">{n(r.total)} ลีด</td>
          <td>{r.params?.undone_at ? <span className="muted small">ย้อนแล้ว · คืน {n(r.params.undone)} คงไว้ {n(r.params.kept)}</span>
            : <button className="btn-ghost" onClick={() => undo(r.id)} disabled={!r.total}><Undo2 size={14} /> ย้อนการแบ่ง</button>}</td></tr>)}</tbody></table>
      </section>}
    </div>
  );
}
