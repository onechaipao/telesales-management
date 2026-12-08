import { useState, useEffect, useMemo } from "react";
import { Plus, Pencil, Trash2, Save, X } from "lucide-react";
import { Modal, Field, PageHead, Seg, SortTable } from "../ui";
import { thb, todayIso, monthStart, fmtDate, errText } from "../lib/helpers";

const n = (v) => Number(v) || 0;
const money = (v) => (v == null ? "–" : `฿${thb(v)}`);

// same rules as public.commission_amount in the database
export function commissionOf(plan, salesIn) {
  if (!plan) return null;
  const s = Math.max(0, n(salesIn));
  if (plan.kind === "flat") return s >= n(plan.min_sales) ? Math.round(s * n(plan.flat_rate)) / 100 : 0;
  const tiers = [...(plan.tiers || [])].sort((a, b) => n(a.min) - n(b.min));
  const reached = tiers.filter((t) => s >= n(t.min));
  if (!reached.length) return 0;
  const top = reached[reached.length - 1];
  let total = 0;
  if (plan.tier_mode === "marginal") reached.forEach((t, i) => { const hi = i + 1 < tiers.length ? Math.min(s, n(tiers[i + 1].min)) : s; total += (hi - n(t.min)) * n(t.rate) / 100; });
  else total = s * n(top.rate) / 100;
  return Math.round((total + n(top.bonus)) * 100) / 100;
}

export function planSummary(plan) {
  if (!plan) return "";
  if (plan.kind === "flat") return `คงที่ ${n(plan.flat_rate)}% ของยอดขาย${n(plan.min_sales) ? ` (เมื่อยอดถึง ${money(plan.min_sales)})` : ""}`;
  return `ขั้นบันได · ${plan.tier_mode === "whole" ? "ยอดทั้งหมดคิดอัตราของขั้นที่ถึง" : "แต่ละช่วงยอดคิดอัตราของช่วงนั้น (สะสม)"}`;
}

export function TierTable({ plan }) {
  if (!plan || plan.kind !== "tiered") return null;
  const tiers = [...(plan.tiers || [])].sort((a, b) => n(a.min) - n(b.min));
  return (
    <table className="tbl comm-tiers">
      <thead><tr><th>ยอดขายต่อเดือน</th><th className="num">อัตรา</th><th className="num">โบนัส</th></tr></thead>
      <tbody>{tiers.map((t, i) => (
        <tr key={i}><td>{money(t.min)}{tiers[i + 1] ? ` – ${money(n(tiers[i + 1].min) - 1)}` : " ขึ้นไป"}</td><td className="num">{n(t.rate)}%</td><td className="num">{n(t.bonus) ? money(t.bonus) : "–"}</td></tr>
      ))}</tbody>
    </table>
  );
}

function PlanEditor({ app, plan, onClose, onSaved }) {
  const [v, setV] = useState(() => plan ? { ...plan, tiers: plan.tiers?.length ? plan.tiers : [{ min: 0, rate: 0, bonus: 0 }] }
    : { name: "", kind: "tiered", flat_rate: 1, min_sales: 0, tier_mode: "whole", tiers: [{ min: 0, rate: 0, bonus: 0 }, { min: 200000, rate: 1, bonus: 0 }, { min: 400000, rate: 1.5, bonus: 0 }], note: "", active: true });
  const [sample, setSample] = useState(300000);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const setT = (i, k, val) => setV({ ...v, tiers: v.tiers.map((t, j) => (j === i ? { ...t, [k]: val === "" ? "" : Number(val) } : t)) });
  const clean = { ...v, tiers: v.tiers.map((t) => ({ min: n(t.min), rate: n(t.rate), bonus: n(t.bonus) })).sort((a, b) => a.min - b.min) };
  const save = async () => {
    if (!v.name.trim()) { setErr("ตั้งชื่อแผน"); return; }
    if (v.kind === "tiered" && new Set(clean.tiers.map((t) => t.min)).size !== clean.tiers.length) { setErr("ยอดขั้นต่ำของแต่ละขั้นต้องไม่ซ้ำกัน"); return; }
    setBusy(true);
    const out = { name: v.name.trim(), kind: v.kind, flat_rate: n(v.flat_rate), min_sales: n(v.min_sales), tier_mode: v.tier_mode, tiers: v.kind === "tiered" ? clean.tiers : [], note: v.note || null, active: !!v.active, updated_at: new Date().toISOString() };
    const { error } = plan ? await app.supabase.from("commission_plans").update(out).eq("id", plan.id) : await app.supabase.from("commission_plans").insert(out);
    setBusy(false);
    if (error) setErr(errText(error)); else onSaved();
  };
  const levels = [100000, 200000, 300000, 400000, 500000, 700000];
  return (
    <Modal title={plan ? `แก้ไขแผน — ${plan.name}` : "สร้างแผนค่าคอม"} wide onClose={onClose}>
      <div className="form-grid">
        <Field label="ชื่อแผน"><input aria-label="plan name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="เช่น ค่าคอม Telesale 2569" /></Field>
        <Field label="รูปแบบ"><Seg value={v.kind} onChange={(k) => setV({ ...v, kind: k })} options={[{ value: "tiered", label: "ขั้นบันได" }, { value: "flat", label: "คงที่ (%)" }]} /></Field>
      </div>
      {v.kind === "flat" ? (
        <div className="aa-conds" style={{ marginTop: 10 }}>
          <label>อัตรา <input aria-label="flat rate" type="number" step="0.1" min="0" value={v.flat_rate} onChange={(e) => setV({ ...v, flat_rate: e.target.value })} style={{ width: 80 }} /> % ของยอดขาย</label>
          <label>เริ่มได้เมื่อยอดถึง <input aria-label="min sales" type="number" min="0" step="1000" value={v.min_sales} onChange={(e) => setV({ ...v, min_sales: e.target.value })} style={{ width: 120 }} /> บาท/เดือน</label>
        </div>
      ) : (
        <>
          <div className="aa-conds" style={{ marginTop: 10 }}>
            <label>วิธีคิด <select aria-label="tier mode" value={v.tier_mode} onChange={(e) => setV({ ...v, tier_mode: e.target.value })}>
              <option value="whole">ยอดทั้งหมดคิดอัตราของขั้นที่ถึง</option>
              <option value="marginal">สะสมทีละช่วง (แต่ละช่วงยอดคิดอัตราของช่วงนั้น)</option></select></label>
          </div>
          <table className="tbl" style={{ maxWidth: 560 }}>
            <thead><tr><th>ยอดขายตั้งแต่ (บาท/เดือน)</th><th>อัตรา %</th><th>โบนัสเมื่อถึงขั้น (บาท)</th><th></th></tr></thead>
            <tbody>{v.tiers.map((t, i) => (
              <tr key={i}>
                <td><input aria-label={`tier min ${i}`} type="number" min="0" step="1000" value={t.min} onChange={(e) => setT(i, "min", e.target.value)} style={{ width: 130 }} /></td>
                <td><input aria-label={`tier rate ${i}`} type="number" min="0" step="0.1" value={t.rate} onChange={(e) => setT(i, "rate", e.target.value)} style={{ width: 80 }} /></td>
                <td><input aria-label={`tier bonus ${i}`} type="number" min="0" step="100" value={t.bonus} onChange={(e) => setT(i, "bonus", e.target.value)} style={{ width: 110 }} /></td>
                <td>{v.tiers.length > 1 && <button className="icon-btn danger" aria-label="ลบขั้น" onClick={() => setV({ ...v, tiers: v.tiers.filter((_, j) => j !== i) })}><X size={14} /></button>}</td>
              </tr>
            ))}</tbody>
          </table>
          <button className="sidebar-link-btn" onClick={() => { const last = v.tiers.reduce((m, t) => Math.max(m, n(t.min)), 0); setV({ ...v, tiers: [...v.tiers, { min: last + 100000, rate: 0, bonus: 0 }] }); }}><Plus size={13} /> เพิ่มขั้น</button>
          <p className="muted small">โบนัส = เงินก้อนเมื่อยอดถึงขั้นนั้น (ได้เฉพาะของขั้นสูงสุดที่ถึง)</p>
        </>
      )}
      <div className="card comm-preview">
        <div className="aa-conds"><label>ทดลองคำนวณ: ยอดขาย <input aria-label="sample sales" type="number" step="10000" value={sample} onChange={(e) => setSample(e.target.value)} style={{ width: 130 }} /> บาท → ค่าคอม <b>{money(commissionOf(clean, sample))}</b></label></div>
        <div className="comm-levels">{levels.map((l) => <span key={l}>{money(l)} → <b>{money(commissionOf(clean, l))}</b></span>)}</div>
      </div>
      <div className="aa-conds">
        <label className="wide" style={{ flex: 1 }}>หมายเหตุถึงพนักงาน <input value={v.note || ""} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="เช่น คิดจากยอดขาย BC ตามวันที่สั่งซื้อ จ่ายพร้อมเงินเดือน" style={{ flex: 1 }} /></label>
        <label className="inline-check"><input type="checkbox" checked={!!v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> ใช้งาน</label>
      </div>
      {err && <div className="banner-error">{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={busy} onClick={save}><Save size={15} /> บันทึกแผน</button>
      </div>
    </Modal>
  );
}

function Plans({ app }) {
  const [plans, setPlans] = useState([]);
  const [targets, setTargets] = useState([]);
  const [edit, setEdit] = useState(null);
  const [addEmp, setAddEmp] = useState({ emp: "", plan: "" });
  const load = async () => {
    const [a, b] = await Promise.all([app.supabase.from("commission_plans").select("*").order("name"), app.supabase.from("commission_targets").select("*")]);
    setPlans(a.data || []); setTargets(b.data || []);
  };
  useEffect(() => { load(); }, []);
  const setTeam = async (team, planId) => {
    const cur = targets.find((t) => t.team === team);
    if ((cur?.plan_id || "") === planId) return;
    setTargets((l) => [...l.filter((t) => t.team !== team), ...(planId ? [{ ...(cur || { id: "tmp-" + team, team }), plan_id: planId }] : [])]);
    let r = await app.supabase.from("commission_targets").delete().eq("team", team);
    if (!r.error && planId) r = await app.supabase.from("commission_targets").insert({ plan_id: planId, team });
    if (r.error) app.fail("บันทึกไม่สำเร็จ", r.error); else load();
  };
  const addOverride = async () => {
    if (!addEmp.emp || !addEmp.plan) return;
    await app.supabase.from("commission_targets").delete().eq("employee_id", addEmp.emp);
    const { error } = await app.supabase.from("commission_targets").insert({ plan_id: addEmp.plan, employee_id: addEmp.emp });
    if (error) app.fail("บันทึกไม่สำเร็จ", error); else { setAddEmp({ emp: "", plan: "" }); load(); }
  };
  const del = async (p) => {
    if (!window.confirm(`ลบแผน "${p.name}"? ทีม/คนที่ใช้แผนนี้จะไม่มีแผนค่าคอม`)) return;
    const { error } = await app.supabase.from("commission_plans").delete().eq("id", p.id);
    if (error) app.fail("ลบไม่สำเร็จ", error); else load();
  };
  const empBy = Object.fromEntries(app.m.employees.map((e) => [e.id, e]));
  const planBy = Object.fromEntries(plans.map((p) => [p.id, p]));
  return (
    <>
      <div className="card">
        <div className="card-head-row"><h4>แผนค่าคอม</h4><button className="btn-primary" onClick={() => setEdit("new")}><Plus size={15} /> สร้างแผน</button></div>
        {!plans.length ? <p className="muted">ยังไม่มีแผน — กด "สร้างแผน"</p> : (
          <div className="req-list">{plans.map((p) => (
            <div key={p.id} className="comm-plan">
              <div className="req-top"><div><b>{p.name}</b>{!p.active && <span className="pill" style={{ marginLeft: 6 }}>ปิดใช้งาน</span>}<div className="muted small">{planSummary(p)}</div></div>
                <div className="row-actions"><button className="icon-btn" aria-label={`แก้ไขแผน ${p.name}`} onClick={() => setEdit(p)}><Pencil size={14} /></button>
                  <button className="icon-btn danger" aria-label={`ลบแผน ${p.name}`} onClick={() => del(p)}><Trash2 size={14} /></button></div></div>
              <TierTable plan={p} />
            </div>
          ))}</div>
        )}
      </div>
      <div className="card">
        <h4>ใช้แผนไหน</h4>
        <p className="muted small" style={{ marginTop: 0 }}>กำหนดแผนให้ทั้งทีม แล้วกำหนดรายคนเพิ่มได้ (รายคนมาก่อนรายทีม)</p>
        <table className="tbl" style={{ maxWidth: 560 }}><tbody>{app.m.teams.map((t) => (
          <tr key={t.code}><td>{t.name}</td><td>
            <select aria-label={`team plan ${t.code}`} value={targets.find((x) => x.team === t.code)?.plan_id || ""} onChange={(e) => setTeam(t.code, e.target.value)}>
              <option value="">— ไม่มีค่าคอม —</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></td></tr>
        ))}</tbody></table>
        <h4 style={{ marginTop: 14 }}>รายคน (ยกเว้นจากแผนของทีม)</h4>
        <div className="aa-conds">
          <select aria-label="override employee" value={addEmp.emp} onChange={(e) => setAddEmp({ ...addEmp, emp: e.target.value })}><option value="">— พนักงาน —</option>
            {app.m.employees.map((e) => <option key={e.id} value={e.id}>{e.emp_code} {e.nickname}</option>)}</select>
          <select aria-label="override plan" value={addEmp.plan} onChange={(e) => setAddEmp({ ...addEmp, plan: e.target.value })}><option value="">— แผน —</option>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <button className="btn-secondary" disabled={!addEmp.emp || !addEmp.plan} onClick={addOverride}><Plus size={14} /> เพิ่ม</button>
        </div>
        {targets.filter((t) => t.employee_id).map((t) => (
          <div key={t.id} className="master-row" style={{ marginTop: 4 }}>
            <div className="master-main">{empBy[t.employee_id]?.emp_code} {empBy[t.employee_id]?.nickname} → <b>{planBy[t.plan_id]?.name}</b></div>
            <button className="icon-btn danger" aria-label="ลบ" onClick={async () => { await app.supabase.from("commission_targets").delete().eq("id", t.id); load(); }}><Trash2 size={14} /></button>
          </div>
        ))}
      </div>
      {edit && <PlanEditor app={app} plan={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); app.flash("บันทึกแผนแล้ว"); load(); }} />}
    </>
  );
}

function Estimate({ app }) {
  const [month, setMonth] = useState(monthStart(todayIso()).slice(0, 7));
  const [team, setTeam] = useState("");
  const [rows, setRows] = useState(null);
  useEffect(() => {
    setRows(null);
    app.supabase.rpc("commission_report", { p_month: month + "-01", p_team: team || null }).then(({ data, error }) => { if (error) app.fail("โหลดไม่สำเร็จ", error); setRows(data || []); });
  }, [month, team]);
  const tot = useMemo(() => (rows || []).reduce((a, r) => ({ c: a.c + n(r.commission), p: a.p + n(r.projected_commission) }), { c: 0, p: 0 }), [rows]);
  return (
    <>
      <div className="aa-conds">
        <label>เดือน <input type="month" aria-label="commission month" value={month} onChange={(e) => setMonth(e.target.value)} /></label>
        <label>ทีม <select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">ทุกทีม</option>{app.m.teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></label>
        {rows?.[0]?.data_to && <span className="muted small">ยอดขายถึง {fmtDate(rows[0].data_to)} · คาดการณ์ = ยอดเฉลี่ยต่อวันที่ขายได้ × วันทำงานที่เหลือในตารางวันหยุดถึงสิ้นเดือน</span>}
      </div>
      <div className="dash-tiles">
        <div className="dash-tile"><div className="dash-tile-k">ค่าคอมถึงวันนี้ (รวม)</div><div className="dash-tile-v">{money(tot.c)}</div></div>
        <div className="dash-tile"><div className="dash-tile-k">คาดการณ์สิ้นเดือน (รวม)</div><div className="dash-tile-v">{money(tot.p)}</div></div>
      </div>
      <div className="card">
        {!rows ? <p className="muted">กำลังโหลด…</p> : (
          <div className="tbl-wrap deep-scroll">
            <SortTable className="tbl">
              <thead><tr><th>พนักงาน</th><th>ทีม</th><th>แผน</th><th className="num">ยอดขาย</th><th className="num">ค่าคอม</th><th className="num">กะที่เหลือ</th><th className="num">ยอดคาดการณ์</th><th className="num">ค่าคอมคาดการณ์</th><th>ขั้นถัดไป</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.employee_id}><td>{r.nickname} <span className="muted small mono">{r.emp_code}</span></td><td>{r.team}</td><td>{r.plan_name || <span className="muted">ไม่มีแผน</span>}</td>
                  <td className="num">{money(n(r.sales))}</td><td className="num"><b>{r.plan_id ? money(n(r.commission)) : "–"}</b></td><td className="num">{r.remaining_shifts}</td>
                  <td className="num">{money(n(r.projected_sales))}</td><td className="num">{r.plan_id ? money(n(r.projected_commission)) : "–"}</td>
                  <td className="small">{r.next_tier ? `อีก ${money(n(r.next_tier) - n(r.sales))} → ${money(n(r.next_tier_commission))}` : ""}</td></tr>
              ))}</tbody>
            </SortTable>
          </div>
        )}
      </div>
    </>
  );
}

function Targets({ app }) {
  const [month, setMonth] = useState(monthStart(todayIso()).slice(0, 7));
  const m1 = month + "-01";
  const [d, setD] = useState(null);
  const [team, setTeam] = useState({});
  const [edit, setEdit] = useState({});
  const load = async () => {
    setD(null);
    const [a, b, c] = await Promise.all([
      app.supabase.rpc("target_report", { p_month: m1, p_team: null }),
      app.supabase.rpc("commission_report", { p_month: m1, p_team: null }),
      app.supabase.from("sales_targets").select("*").lte("month", m1).order("month", { ascending: false }),
    ]);
    if (a.error || c.error) { app.fail("โหลดเป้าไม่สำเร็จ", a.error || c.error); return; }
    const rows = c.data || [];
    const tt = {};
    app.m.teams.forEach((t) => { const r = rows.find((x) => x.team === t.code); tt[t.code] = { sales: r?.sales ?? "", conv: r?.conv ?? "", aov: r?.aov ?? "", from: r?.month || null, id: r?.month === m1 ? r.id : null }; });
    setTeam(tt);
    setD({ tg: Object.fromEntries((a.data || []).map((x) => [x.employee_id, x])), act: Object.fromEntries((b.data || []).map((x) => [x.employee_id, x])), own: rows.filter((x) => x.employee_id && x.month === m1) });
    setEdit({}); setDirty(new Set());
  };
  useEffect(() => { load(); }, [month]);
  const num = (v) => (v === "" || v == null ? null : Number(v));
  const [dirty, setDirty] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const changeTeam = (code, k, val) => { setTeam({ ...team, [code]: { ...team[code], [k]: val } }); setDirty(new Set([...dirty, code])); };
  // one button saves every changed team target and personal target
  const saveAll = async () => {
    const bad = [...dirty].find((code) => num(team[code]?.sales) == null);
    if (bad) { app.fail(`ใส่เป้ายอดขายของทีม ${bad}`); return; }
    setBusy(true);
    const now = new Date().toISOString();
    for (const code of dirty) {
      const v = team[code];
      const out = { sales: num(v.sales), conv: num(v.conv), aov: num(v.aov), updated_at: now };
      const r = v.id ? await app.supabase.from("sales_targets").update(out).eq("id", v.id) : await app.supabase.from("sales_targets").insert({ ...out, month: m1, team: code });
      if (r.error) { setBusy(false); app.fail(`บันทึกเป้าทีม ${code} ไม่สำเร็จ`, r.error); return; }
    }
    for (const [eid, v] of Object.entries(edit)) {
      const cur = d.own.find((x) => x.employee_id === eid);
      let r = { error: null };
      if (v === "" || v == null) { if (cur) r = await app.supabase.from("sales_targets").delete().eq("id", cur.id); }
      else if (cur) r = await app.supabase.from("sales_targets").update({ sales: Number(v), updated_at: now }).eq("id", cur.id);
      else r = await app.supabase.from("sales_targets").insert({ month: m1, employee_id: eid, sales: Number(v) });
      if (r.error) { setBusy(false); app.fail("บันทึกเป้ารายคนไม่สำเร็จ", r.error); return; }
    }
    const nT = dirty.size, nP = Object.keys(edit).length;
    setBusy(false); setDirty(new Set());
    app.flash(`บันทึกเป้าแล้ว (ทีม ${nT} · รายคน ${nP})`); load();
  };
  const changes = dirty.size + Object.keys(edit).length;
  const emps = app.m.employees.filter((e) => d?.tg[e.id] || d?.act[e.id]).sort((a, b) => (a.team || "").localeCompare(b.team || "") || (a.emp_code || "").localeCompare(b.emp_code || ""));
  return (
    <>
      <div className="aa-conds">
        <label>เดือน <input type="month" aria-label="target month" value={month} onChange={(e) => setMonth(e.target.value)} /></label>
        <span className="muted small">เป้าทีมใช้ต่อไปทุกเดือนจนกว่าจะตั้งใหม่ · เป้ารายคนใช้เฉพาะเดือนที่ตั้ง (มาก่อนเป้าทีม) · ลบช่องรายคนให้ว่างเพื่อกลับไปใช้เป้าทีม</span>
        <span style={{ marginLeft: "auto", display: "inline-flex", gap: 8, alignItems: "center" }}>
          {changes > 0 && <span className="small" style={{ color: "#B2730D" }}>มีการแก้ไข {changes} รายการที่ยังไม่บันทึก</span>}
          <button className="btn-primary" disabled={busy || !changes} onClick={saveAll}><Save size={15} /> บันทึกทั้งหมด</button>
        </span>
      </div>
      {!d ? <div className="card muted">กำลังโหลด…</div> : (
        <>
          <div className="card">
            <h4>เป้าของแต่ละทีม (ต่อคนต่อเดือน)</h4>
            <table className="tbl" style={{ maxWidth: 760 }}>
              <thead><tr><th>ทีม</th><th>ยอดขาย (บาท)</th><th>Conversion %</th><th>AOV (บาท)</th></tr></thead>
              <tbody>{app.m.teams.map((t) => { const v = team[t.code] || {}; const set = (k) => (e) => changeTeam(t.code, k, e.target.value);
                return (
                  <tr key={t.code}><td>{t.name}{v.from && v.from !== m1 && <div className="muted small">ใช้เป้าจาก {fmtDate(v.from)}</div>}</td>
                    <td><input aria-label={`team target ${t.code}`} type="number" min="0" step="10000" value={v.sales} onChange={set("sales")} style={{ width: 130 }} /></td>
                    <td><input aria-label={`team conv ${t.code}`} type="number" min="0" max="100" step="0.5" value={v.conv} onChange={set("conv")} style={{ width: 80 }} placeholder="ไม่บังคับ" /></td>
                    <td><input aria-label={`team aov ${t.code}`} type="number" min="0" step="10" value={v.aov} onChange={set("aov")} style={{ width: 100 }} placeholder="ไม่บังคับ" /></td></tr>
                );
              })}</tbody>
            </table>
          </div>
          <div className="card">
            <h4>รายคน · {month}</h4>
            <div className="tbl-wrap deep-scroll">
              <SortTable className="tbl">
                <thead><tr><th>พนักงาน</th><th>ทีม</th><th className="num">เป้า</th><th className="num">ทำได้</th><th className="num">% เป้า</th><th className="num">คาดการณ์</th><th className="num">% คาดการณ์</th><th>เป้ารายคนเดือนนี้</th></tr></thead>
                <tbody>{emps.map((e) => {
                  const tg = d.tg[e.id] || {}, a = d.act[e.id] || {}; const T = n(tg.target_sales);
                  const own = d.own.find((x) => x.employee_id === e.id);
                  const val = edit[e.id] ?? (own ? own.sales : "");
                  return (
                    <tr key={e.id}><td>{e.nickname} <span className="muted small mono">{e.emp_code}</span></td><td>{e.team}</td>
                      <td className="num">{T ? money(T) : "–"}{tg.source === "person" && <div className="muted small">รายคน</div>}</td>
                      <td className="num">{money(n(a.sales))}</td>
                      <td className="num" style={{ color: T ? (n(a.sales) >= T ? "#2F6F5E" : undefined) : undefined }}>{T ? `${Math.round((n(a.sales) / T) * 100)}%` : "–"}</td>
                      <td className="num">{money(n(a.projected_sales))}</td>
                      <td className="num" style={{ color: T ? (n(a.projected_sales) >= T ? "#2F6F5E" : "#C1443B") : undefined }}>{T ? `${Math.round((n(a.projected_sales) / T) * 100)}%` : "–"}</td>
                      <td><input aria-label={`person target ${e.emp_code}`} type="number" min="0" step="10000" value={val} placeholder="ใช้เป้าทีม" onChange={(x) => setEdit({ ...edit, [e.id]: x.target.value })} style={{ width: 120 }} className={edit[e.id] !== undefined ? "changed" : ""} /></td></tr>
                  );
                })}</tbody>
              </SortTable>
            </div>
          </div>
        </>
      )}
    </>
  );
}

export default function Commission({ app }) {
  const [view, setView] = useState("est");
  return (
    <section>
      <PageHead title="ค่าคอม / เป้ายอดขาย" sub="ประมาณการค่าคอมจากยอดขาย BC · ตั้งแผนค่าคอมและเป้ายอดขายให้ทีมหรือรายคน · ไม่ใช่ยอดจ่ายจริง" />
      <div className="org-tabs">
        <button className={"org-tab" + (view === "est" ? " active" : "")} onClick={() => setView("est")}>ประมาณการ</button>
        <button className={"org-tab" + (view === "plans" ? " active" : "")} onClick={() => setView("plans")}>ตั้งค่าแผน</button>
        <button className={"org-tab" + (view === "targets" ? " active" : "")} onClick={() => setView("targets")}>เป้ายอดขาย</button>
      </div>
      {view === "est" ? <Estimate app={app} /> : view === "plans" ? <Plans app={app} /> : <Targets app={app} />}
    </section>
  );
}
