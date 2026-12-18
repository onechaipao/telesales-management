// ระบบหลัก: ภารกิจ · ซุป/ผู้ดูแลมอบหมายภารกิจรายคน หรือทั้งทีม อิงผลงาน Telesale ยอดขาย และลีด · ตั้งค่าเพดาน EXP
import { useState, useEffect, useMemo, useCallback } from "react";
import { Plus, Save, Target, Users, User, XCircle, Wand2 } from "lucide-react";
import { PageHead, Seg, Modal, Field } from "../ui";
import { errText, todayIso, addDays } from "../lib/helpers";
import { useSetting, saveSetting, num } from "../lib/settings";
import { METRICS, METRIC_GROUPS, metricName, fmtMetric, pctOf, dShort, isLead } from "../lib/missions";

const STATUS = { active: "กำลังทำ", upcoming: "ยังไม่เริ่ม", ended: "จบแล้ว", cancelled: "ยกเลิก" };

export default function MissionAdmin({ app }) {
  const { supabase, flash, fail, perms } = app;
  const tabs = [{ value: "active", label: "กำลังดำเนินการ" }, { value: "ended", label: "จบแล้ว" }, ...(perms.manageUsers ? [{ value: "settings", label: "ตั้งค่า" }] : [])];
  const [tab, setTab] = useState("active");
  const [rows, setRows] = useState(null);
  const [edit, setEdit] = useState(null);
  const load = useCallback(() => {
    if (tab === "settings") return;
    setRows(null);
    supabase.rpc("mission_list", { p_status: tab }).then(({ data, error }) => { if (error) fail(errText(error)); setRows(data || []); });
  }, [tab]);
  useEffect(() => { load(); }, [load]);
  // ภารกิจรายวัน (group_id เดียวกัน) แสดงเป็นการ์ดเดียว: วันนี้ (หรือวันแรกที่ยังไม่ถึง) + สรุปทุกวัน
  const cards = useMemo(() => {
    if (!rows) return null;
    const t = todayIso(), out = [], groups = new Map();
    for (const m of rows) {
      if (!m.group_id) { out.push({ m }); continue; }
      if (!groups.has(m.group_id)) { const g = { m, days: [] }; groups.set(m.group_id, g); out.push(g); }
      groups.get(m.group_id).days.push(m);
    }
    for (const g of groups.values()) {
      g.days.sort((a, b) => (a.d_from < b.d_from ? -1 : 1));
      g.m = g.days.find((d) => d.d_from === t) || g.days.find((d) => d.d_from > t) || g.days.at(-1);
    }
    return out;
  }, [rows]);
  const cancel = async (g) => {
    const list = (g.days || [g.m]).filter((d) => d.status === "active" || d.status === "upcoming");
    if (!window.confirm(`ยกเลิกภารกิจ "${g.m.title}"${g.days ? ` (ทุกวันที่ยังไม่จบ ${list.length} วัน)` : ""}?\nคนที่สำเร็จไปแล้วยังได้ EXP เดิม`)) return;
    for (const d of list) { const { error } = await supabase.rpc("mission_cancel", { p_id: d.id }); if (error) { fail(errText(error)); return; } }
    flash("ยกเลิกภารกิจแล้ว"); load();
  };
  return (
    <div>
      <PageHead title="ภารกิจ" sub="มอบหมายเป้าให้พนักงานรายคนหรือทั้งทีม จากผลงาน Telesale ยอดขาย และลีด">
        <button className="btn-primary" onClick={() => setEdit({})}><Plus size={15} /> มอบหมายภารกิจ</button>
      </PageHead>
      <div style={{ marginBottom: 14 }}><Seg value={tab} onChange={setTab} options={tabs} /></div>
      {tab === "settings" ? <MissionSettings supabase={supabase} flash={flash} fail={fail} />
        : !rows ? <p className="muted">กำลังโหลด…</p>
        : !cards.length ? <div className="card empty-card"><Target size={22} /><p>{tab === "active" ? "ยังไม่มีภารกิจที่กำลังทำ · กด \"มอบหมายภารกิจ\" เพื่อเริ่ม" : "ยังไม่มีภารกิจที่จบในช่วง 120 วัน"}</p></div>
        : <div className="ms-list">{cards.map((g) => <MissionCard key={g.m.id} m={g.m} days={g.days} onCancel={tab === "active" ? () => cancel(g) : null} onCopy={() => setEdit({ copy: { ...g.m, repeat: g.days ? "daily" : "" } })} />)}</div>}
      {edit && <MissionModal app={app} copy={edit.copy} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setTab("active"); load(); }} />}
    </div>
  );
}

function MissionCard({ m, days, onCancel, onCopy }) {
  const done = m.members.filter((x) => x.done).length;
  const teamPct = m.mode === "team_sum" ? pctOf(m.team_value, m.target, m.compare) : null;
  return (
    <div className="card ms-card">
      <div className="ms-head">
        <div><b>{m.title}</b>
          <span className="muted small">{metricName(m.metric)}{m.params?.product ? ` · สินค้า "${m.params.product}"` : ""} {m.compare === "<=" ? "ไม่เกิน" : "อย่างน้อย"} {fmtMetric(m.metric, m.target)}
            {" · "}{days ? `รายวัน ${dShort(days[0].d_from)}–${dShort(days.at(-1).d_to)} (${days.length} วัน) · แสดงวันที่ ${dShort(m.d_from)}` : `${dShort(m.d_from)}–${dShort(m.d_to)}`} · {m.exp} EXP{days ? "/วัน" : ""} · โดย {m.by || "-"}</span></div>
        <span className={"ms-status s-" + m.status}>{STATUS[m.status]}</span>
      </div>
      {m.note && <p className="ms-note">“{m.note}”</p>}
      {m.mode === "team_sum" ? (
        <div className="ms-team"><Users size={15} /> {m.team === "*" ? "ทั้งบริษัท" : `ทีม ${m.team}`} ({m.members.length} คน) · ยอดรวม <b>{fmtMetric(m.metric, m.team_value)}</b>
          <div className="level-bar small"><i style={{ width: `${teamPct}%`, background: teamPct >= 100 ? "#0F766E" : "#2563EB" }} /></div></div>
      ) : (
        <table className="rp-tbl ms-tbl"><tbody>{m.members.map((x) => { const p = pctOf(x.value, m.target, m.compare); return (
          <tr key={x.employee_id}><td>{x.nickname} <span className="muted small">{x.emp_code}</span></td>
            <td className="num">{fmtMetric(m.metric, x.value)}</td>
            <td style={{ width: "40%" }}><div className="level-bar small"><i style={{ width: `${p}%`, background: x.done || p >= 100 ? "#0F766E" : "#2563EB" }} /></div></td>
            <td className="small">{x.done ? "สำเร็จ" : x.settled ? "ไม่สำเร็จ" : `${Math.round(p)}%`}</td></tr>); })}</tbody></table>
      )}
      {days && <div className="ms-days" aria-label="ผลรายวัน">{days.map((d) => { const ok = d.members.filter((x) => x.done).length;
        return <span key={d.id} className={"ms-day" + (d.status === "ended" ? (ok ? " ok" : " no") : "") + (d.id === m.id ? " cur" : "")} title={`${dShort(d.d_from)} · สำเร็จ ${ok}/${d.members.length}`}>{+d.d_from.slice(8)}</span>; })}</div>}
      <div className="ms-foot"><span className="muted small">{m.mode === "team_sum" ? (m.members.some((x) => x.done) ? "ทีมสำเร็จ" : "") : `สำเร็จ ${done}/${m.members.length} คน`}</span>
        <span style={{ display: "flex", gap: 8 }}><button className="btn-ghost" onClick={onCopy}>ใช้ซ้ำ</button>
          {onCancel && <button className="btn-ghost" onClick={onCancel}><XCircle size={14} /> ยกเลิก</button>}</span></div>
    </div>
  );
}

const PRESETS = [["วันนี้", 0, 0], ["พรุ่งนี้", 1, 1], ["7 วัน", 0, 6], ["สัปดาห์นี้", "w", "w"], ["เดือนนี้", "m", "m"]];
function presetRange(k) {
  const t = todayIso(), d = new Date(t + "T00:00:00Z"), dow = (d.getUTCDay() + 6) % 7;
  if (k[1] === "w") return [t, addDays(t, 6 - dow)];
  if (k[1] === "m") { const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10); return [t, end]; }
  return [addDays(t, k[1]), addDays(t, k[2])];
}

function MissionModal({ app, copy, onClose, onSaved }) {
  const { supabase, m: master, fail } = app;
  const [cfg] = useSetting(supabase, "missions");
  const activeStatus = new Set(master.statuses.filter((s) => s.is_active).map((s) => s.name));
  const emps = master.employees.filter((e) => activeStatus.has(e.status));
  const teams = master.teams.filter((t) => emps.some((e) => e.team === t.code));
  const [v, setV] = useState(() => {
    const [f, t] = presetRange(PRESETS[3]);
    return copy ? { ...copy, d_from: f, d_to: t, employee_ids: copy.mode === "each" && !copy.team ? copy.members.map((x) => x.employee_id) : [], product: copy.params?.product || "", who: copy.team === "*" ? "all_sum" : copy.mode === "team_sum" ? "team_sum" : copy.team ? "team" : "people" }
      : { title: "", note: "", metric: "orders", target: "", compare: ">=", d_from: f, d_to: t, who: "people", team: teams[0]?.code || "", employee_ids: [], exp: "", product: "", repeat: "" };
  });
  const [sug, setSug] = useState(null);
  const [products, setProducts] = useState([]);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const set = (k, x) => setV((o) => ({ ...o, [k]: x }));
  const mode = v.who === "team_sum" || v.who === "all_sum" ? "team_sum" : "each";
  const pickEmps = v.who === "people" ? v.employee_ids : null;
  const teamOf = v.who === "people" ? null : v.who === "all_sum" ? "*" : v.team;
  const enabled = new Set(cfg?.metrics || Object.keys(METRICS));
  useEffect(() => {
    setSug(null);
    if ((v.who === "people" && !v.employee_ids.length) || !v.d_from || !v.d_to) return;
    const t = setTimeout(() => supabase.rpc("mission_suggest", { p_emps: pickEmps, p_team: teamOf, p_metric: v.metric, p_from: v.d_from, p_to: v.repeat ? v.d_from : v.d_to, p_mode: mode,
      p_params: isLead(v.metric) && v.product ? { product: v.product } : {} }).then(({ data }) => setSug(data)), 350);
    return () => clearTimeout(t);
  }, [v.metric, v.who, v.team, v.employee_ids.join(","), v.d_from, v.d_to, v.product, v.repeat]);
  useEffect(() => {
    if (!isLead(v.metric)) return;
    supabase.rpc("mission_products", { p_emps: pickEmps, p_team: teamOf }).then(({ data }) => setProducts(data || []));
  }, [v.metric, v.who, v.team, v.employee_ids.join(",")]);
  const toggleEmp = (id) => set("employee_ids", v.employee_ids.includes(id) ? v.employee_ids.filter((x) => x !== id) : [...v.employee_ids, id]);
  const days = v.d_from && v.d_to ? Math.round((new Date(v.d_to) - new Date(v.d_from)) / 864e5) + 1 : 0;
  const autoTitle = `${metricName(v.metric)}${v.product ? ` ${v.product}` : ""} ${v.compare === "<=" ? "ไม่เกิน" : ""} ${v.target ? fmtMetric(v.metric, v.target) : ""}`.replace(/\s+/g, " ").trim();
  const submit = async () => {
    setErr(""); setBusy(true);
    const { error } = await supabase.rpc("mission_create", { p: {
      title: v.title.trim() || autoTitle, note: v.note, repeat: v.repeat || null, metric: v.metric, target: num(v.target), compare: v.compare, d_from: v.d_from, d_to: v.d_to, mode,
      team: v.who === "people" ? null : v.who === "all_sum" ? "*" : v.team, employee_ids: v.who === "people" ? v.employee_ids : [], exp: v.exp === "" ? null : num(v.exp),
      params: isLead(v.metric) && v.product ? { product: v.product } : {} } });
    setBusy(false);
    if (error) setErr(errText(error)); else onSaved();
  };
  if (!cfg) return null;
  const unit = METRICS[v.metric]?.[1];
  return (
    <Modal title="มอบหมายภารกิจ" onClose={onClose} wide>
      <div className="ms-form">
        <Field label="มอบหมายให้">
          <Seg value={v.who} onChange={(x) => set("who", x)} options={[{ value: "people", label: "เลือกรายคน" }, { value: "team", label: "ทั้งทีม · วัดรายคน" }, { value: "team_sum", label: "ทั้งทีม · นับยอดรวม" }, { value: "all_sum", label: "ทั้งบริษัท · นับยอดรวม" }]} />
        </Field>
        {v.who === "people" ? (
          <div className="ms-people">{teams.map((t) => (
            <div key={t.code}><div className="ms-team-h"><b>ทีม {t.code}</b>
              <button type="button" className="link-btn" onClick={() => { const ids = emps.filter((e) => e.team === t.code).map((e) => e.id); const all = ids.every((i) => v.employee_ids.includes(i));
                set("employee_ids", all ? v.employee_ids.filter((i) => !ids.includes(i)) : [...new Set([...v.employee_ids, ...ids])]); }}>เลือกทั้งทีม</button></div>
              <div className="ms-chips">{emps.filter((e) => e.team === t.code).map((e) => (
                <button type="button" key={e.id} className={"ms-chip" + (v.employee_ids.includes(e.id) ? " on" : "")} aria-pressed={v.employee_ids.includes(e.id)} onClick={() => toggleEmp(e.id)}>
                  <User size={12} /> {e.nickname || e.emp_code} <small>{e.emp_code}</small></button>))}</div></div>))}
            <p className="muted small">เลือกแล้ว {v.employee_ids.length} คน · แต่ละคนวัดผลของตัวเอง</p></div>
        ) : v.who === "all_sum" ? <p className="small muted" style={{ margin: 0 }}>ทุกคนทุกทีมช่วยกันดันตัวเลขเดียว ถึงเป้าแล้วได้ EXP ทุกคน · ใช้ได้เฉพาะคนที่มอบหมายได้ทุกทีม</p> : (
          <Field label="ทีม"><select value={v.team} onChange={(e) => set("team", e.target.value)}>{teams.map((t) => <option key={t.code} value={t.code}>ทีม {t.code} ({emps.filter((e) => e.team === t.code).length} คน)</option>)}</select>
            <span className="muted small">{v.who === "team_sum" ? "รวมยอดของทุกคนในทีม ถึงเป้าแล้วทุกคนได้ EXP · พนักงานเห็นแค่ยอดรวมทีม" : "ทุกคนในทีมได้ภารกิจเดียวกัน วัดผลแยกรายคน"}</span></Field>
        )}
        <div className="ms-row">
          <Field label="ตัววัด"><select value={v.metric} onChange={(e) => setV((o) => ({ ...o, metric: e.target.value, target: "" }))}>
            {METRIC_GROUPS.map(([g, ks]) => <optgroup key={g} label={g}>{ks.filter((k) => enabled.has(k)).map((k) => <option key={k} value={k}>{METRICS[k][0]}</option>)}</optgroup>)}</select></Field>
          <Field label="เงื่อนไข"><select value={v.compare} onChange={(e) => set("compare", e.target.value)}><option value=">=">อย่างน้อย</option><option value="<=">ไม่เกิน</option></select></Field>
          <Field label={`เป้า${unit ? ` (${unit})` : ""}`}><input type="number" min="0" value={v.target} onChange={(e) => set("target", e.target.value)} /></Field>
        </div>
        {isLead(v.metric) && <Field label="เฉพาะสินค้า (ไม่ใส่ = ทุกสินค้า)">
          <input list="ms-products" value={v.product} onChange={(e) => set("product", e.target.value)} placeholder="พิมพ์ชื่อหรือรหัสสินค้า" />
          <datalist id="ms-products">{products.map((p) => <option key={p.product} value={p.product}>{`${p.code || ""} · ถืออยู่ ${p.open} ลีด`}</option>)}</datalist>
          {v.product && (() => { const p = products.find((x) => x.product === v.product); return p ? <span className="muted small">ลีดสินค้านี้ที่ถืออยู่ตอนนี้ {p.open} ลีด (60 วันล่าสุดได้รับ {p.held})</span> : null; })()}</Field>}
        {sug?.base != null && <div className="ms-sug"><Wand2 size={15} />
          <span>ค่าย้อนหลัง {sug.lookback_days} วัน {mode === "team_sum" ? "ของทั้งทีม" : "ต่อคน"} ≈ <b>{fmtMetric(v.metric, sug.base)}</b>{METRICS[v.metric]?.[2] ? (v.repeat ? " ต่อวัน" : ` (ปรับตามจำนวน ${days} วัน)`) : ""}</span>
          {sug.suggest != null && <button type="button" className="btn-ghost" onClick={() => set("target", String(sug.suggest))}>ใช้เป้าแนะนำ {fmtMetric(v.metric, sug.suggest)}</button>}</div>}
        <Field label="ระยะเวลา">
          <div className="ms-presets">{PRESETS.map((p) => <button type="button" key={p[0]} className="ms-chip" onClick={() => { const [f, t] = presetRange(p); setV((o) => ({ ...o, d_from: f, d_to: t })); }}>{p[0]}</button>)}</div>
          <div className="ms-row"><label className="field"><span>เริ่ม</span><input type="date" value={v.d_from} onChange={(e) => set("d_from", e.target.value)} /></label>
            <label className="field"><span>สิ้นสุด</span><input type="date" value={v.d_to} min={v.d_from} onChange={(e) => set("d_to", e.target.value)} /></label>
            <span className="muted small" style={{ alignSelf: "end", paddingBottom: 10 }}>{days > 0 ? `${days} วัน` : ""}</span></div>
          <label className="ms-repeat"><input type="checkbox" checked={!!v.repeat} onChange={(e) => set("repeat", e.target.checked ? "daily" : "")} />
            <span><b>ทำซ้ำทุกวัน (ภารกิจรายวัน)</b> · เป้านี้ใช้ต่อ 1 วัน ตัดสินผลแยกทุกวัน ได้ EXP ทุกวันที่สำเร็จ · ตั้งได้ไม่เกิน 31 วัน</span></label>
          <span className="muted small">{METRICS[v.metric]?.[2] ? "ตัววัดแบบสะสม: ถึงเป้าเมื่อไหร่ สำเร็จทันที (ระบบตรวจทุกคืน)" : "ตัววัดแบบอัตรา: ตัดสินผลหลังวันสิ้นสุด"}</span>
        </Field>
        <div className="ms-row">
          <Field label="ชื่อภารกิจ"><input value={v.title} onChange={(e) => set("title", e.target.value)} placeholder={autoTitle} maxLength={80} /></Field>
          <Field label={`EXP เมื่อสำเร็จ${v.repeat ? " ต่อวัน" : ""} (ไม่เกิน ${cfg.max_exp})`}><input type="number" min="0" max={cfg.max_exp} value={v.exp} placeholder={String(cfg.default_exp)} onChange={(e) => set("exp", e.target.value)} /></Field>
        </div>
        <Field label="ข้อความถึงพนักงาน (ไม่บังคับ)"><input value={v.note} onChange={(e) => set("note", e.target.value)} maxLength={200} placeholder="เช่น สัปดาห์นี้เน้นเสนอสินค้าคู่ สู้ๆ" /></Field>
        <p className="muted small">EXP ต่อคนต่อเดือนจากภารกิจรวมกันไม่เกิน {cfg.max_exp_month} · ไม่สำเร็จไม่หัก EXP</p>
        {err && <p className="error">{err}</p>}
        <div className="modal-actions"><button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
          <button className="btn-primary" disabled={busy || !num(v.target) || (v.who === "people" && !v.employee_ids.length)} onClick={submit}><Target size={15} /> มอบหมายภารกิจ</button></div>
      </div>
    </Modal>
  );
}

function MissionSettings({ supabase, flash, fail }) {
  const [c, setC] = useSetting(supabase, "missions");
  const on = useMemo(() => new Set(c?.metrics || []), [c]);
  if (!c) return <p className="muted">กำลังโหลด…</p>;
  const set = (k, x) => setC({ ...c, [k]: x });
  const toggle = (k) => set("metrics", on.has(k) ? c.metrics.filter((x) => x !== k) : [...c.metrics, k]);
  return (
    <div className="sx-stack">
      <div className="card"><h4>รางวัลและเป้าแนะนำ</h4>
        <div className="ms-row">
          <label className="field"><span><input type="checkbox" checked={!!c.enabled} onChange={(e) => set("enabled", e.target.checked)} /> เปิดใช้ภารกิจ</span></label>
          <Field label="EXP สูงสุดต่อภารกิจ"><input type="number" value={c.max_exp} onChange={(e) => set("max_exp", num(e.target.value))} /></Field>
          <Field label="EXP สูงสุดต่อคนต่อเดือน"><input type="number" value={c.max_exp_month} onChange={(e) => set("max_exp_month", num(e.target.value))} /></Field>
          <Field label="EXP ค่าเริ่มต้น"><input type="number" value={c.default_exp} onChange={(e) => set("default_exp", num(e.target.value))} /></Field>
          <Field label="เป้าแนะนำ ดีกว่าเดิม (%)"><input type="number" value={c.suggest_pct} onChange={(e) => set("suggest_pct", num(e.target.value))} /></Field>
          <Field label="ดูย้อนหลัง (วัน)"><input type="number" value={c.lookback_days} onChange={(e) => set("lookback_days", num(e.target.value))} /></Field>
        </div></div>
      <div className="card"><h4>ตัววัดที่ให้เลือก</h4>
        {METRIC_GROUPS.map(([g, ks]) => <div key={g} style={{ marginBottom: 10 }}><b className="small">{g}</b>
          <div className="ms-chips">{ks.map((k) => <button type="button" key={k} className={"ms-chip" + (on.has(k) ? " on" : "")} aria-pressed={on.has(k)} onClick={() => toggle(k)}>{METRICS[k][0]}</button>)}</div></div>)}
      </div>
      <div><button className="btn-primary" onClick={() => saveSetting(supabase, "missions", c, flash, fail)}><Save size={15} /> บันทึกการตั้งค่า</button></div>
    </div>
  );
}
