import { useState, useEffect, useMemo } from "react";
import { Lock, Unlock, Save } from "lucide-react";
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceLine } from "recharts";
import { Modal, Seg, SortTable } from "../ui";
import { thb, fmtShort, errText } from "../lib/helpers";
import { GRADE_METRICS, DEFAULT_GRADING, gradePages, gradeReason, CAPACITY_LEVELS, effectiveCapacity, LOGICS } from "../lib/autoAssign";
import { loadSettings, loadStats, saveSetting } from "../lib/assignData";
import { GradeChip } from "./AutoAssign";

const n = (v) => Number(v) || 0;
const fmtMetric = (k, v) => (v == null ? "–" : k === "close" || k === "consistency" || k === "growth" ? `${(v * 100).toFixed(1)}%` : k === "leads" ? thb(v, 1) : k === "spl" ? thb(v, 1) : `฿${thb(v)}`);

function GradeTab({ app, ctx, settings, onSaved }) {
  const [cfg, setCfg] = useState(settings.grading);
  const [q, setQ] = useState("");
  const [locks, setLocks] = useState(settings.locks);
  const [busy, setBusy] = useState(false);
  const can = app.perms.managePages;
  const grades = useMemo(() => gradePages(ctx.stats, app.m.pages, cfg, locks), [cfg, locks]);
  const wsum = Object.values(cfg.weights).reduce((a, b) => a + n(b), 0);
  const ssum = cfg.grades.reduce((a, g) => a + n(g.share), 0);
  const dist = {}; grades.forEach((g) => { dist[g.grade || "-"] = (dist[g.grade || "-"] || 0) + 1; });
  const before = useMemo(() => gradePages(ctx.stats, app.m.pages, settings.grading, locks), [locks]);
  const changed = [...grades.entries()].filter(([id, g]) => before.get(id)?.grade !== g.grade).length;
  const pageBy = new Map(app.m.pages.map((p) => [p.id, p]));
  const rows = [...grades.entries()].map(([id, g]) => ({ id, g, p: pageBy.get(id) })).filter((r) => r.p && (!q || r.p.name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (b.g.score ?? -1) - (a.g.score ?? -1));

  const save = async () => {
    if (wsum !== 100) return;
    setBusy(true);
    const { error } = await saveSetting(app, "grading", cfg);
    setBusy(false);
    if (error) app.fail("บันทึกไม่สำเร็จ", error); else { app.flash("บันทึกเกณฑ์เกรดเพจแล้ว"); onSaved(); }
  };
  const lock = async (id, grade) => {
    const note = grade ? window.prompt(`ล็อกเกรด ${grade} ให้ ${pageBy.get(id)?.name} — หมายเหตุ (ไม่บังคับ)`, "") : null;
    if (grade && note === null) return;
    const r = grade ? await app.supabase.from("page_grade_locks").upsert({ page_id: id, grade, note: note || null, locked_by: app.profile?.email || null, locked_at: new Date().toISOString() }, { onConflict: "page_id" })
      : await app.supabase.from("page_grade_locks").delete().eq("page_id", id);
    if (r.error) { app.fail("บันทึกไม่สำเร็จ", r.error); return; }
    setLocks(grade ? [...locks.filter((l) => l.page_id !== id), { page_id: id, grade, note }] : locks.filter((l) => l.page_id !== id));
  };
  const setMin = async (p, v) => {
    const { error } = await app.supabase.from("pages").update({ min_admins: Math.max(1, Math.min(5, +v || 1)) }).eq("id", p.id);
    if (error) app.fail("บันทึกไม่สำเร็จ", error); else await app.reload("pages");
  };

  return (
    <>
      <p className="muted small" style={{ marginTop: 0 }}>แต่ละตัวชี้วัดให้คะแนน 0–100 โดยเทียบกับเพจอื่น (เปอร์เซ็นไทล์) จึงไม่มีเกณฑ์ตัวเลขตายตัว — ถ้าภาพรวมดีขึ้น เกณฑ์ก็ขยับตาม · ตั้งแค่น้ำหนัก (รวม 100%) และสัดส่วนเกรด</p>
      <div className="grid-2">
        <div>
          <table className="tbl">
            <thead><tr><th>ตัวชี้วัด</th><th className="num">น้ำหนัก %</th></tr></thead>
            <tbody>{GRADE_METRICS.map((m) => (
              <tr key={m.key}><td title={m.hint}>{m.label} <span className="muted small">{m.hint}</span></td>
                <td className="num"><input aria-label={`gw ${m.key}`} type="number" min="0" max="100" step="5" disabled={!can} value={n(cfg.weights[m.key])} style={{ width: 70 }}
                  onChange={(e) => setCfg({ ...cfg, weights: { ...cfg.weights, [m.key]: Math.max(0, +e.target.value || 0) } })} /></td></tr>
            ))}
              <tr><td><b>รวม</b></td><td className="num"><b style={{ color: wsum === 100 ? "var(--jade)" : "var(--coral)" }}>{wsum}%</b></td></tr>
            </tbody>
          </table>
          {wsum !== 100 && <div className="banner-warn small">น้ำหนักรวมต้องเท่ากับ 100% ก่อนบันทึก</div>}
        </div>
        <div>
          <div className="aa-conds">
            <label>เทียบกับ <select disabled={!can} value={cfg.group} onChange={(e) => setCfg({ ...cfg, group: e.target.value })}><option value="all">ทุกเพจในบริษัท</option><option value="team">เพจในทีมเดียวกัน</option></select></label>
            <label>ข้อมูลย้อนหลัง <select disabled={!can} value={cfg.window} onChange={(e) => setCfg({ ...cfg, window: +e.target.value })}>{[14, 30, 60, 90].map((d) => <option key={d} value={d}>{d} วัน</option>)}</select></label>
            <label>ขั้นต่ำก่อนจัดเกรด <input disabled={!can} type="number" min="1" value={cfg.minDays} style={{ width: 60 }} onChange={(e) => setCfg({ ...cfg, minDays: Math.max(1, +e.target.value || 1) })} /> วัน</label>
          </div>
          <table className="tbl" style={{ marginTop: 8 }}>
            <thead><tr><th>เกรด</th><th className="num">สัดส่วน %</th><th className="num">จำนวนเพจ</th><th className="num">ปัจจุบัน</th></tr></thead>
            <tbody>{cfg.grades.map((g, i) => {
              const now = [...before.values()].filter((x) => x.grade === g.g).length;
              return (
                <tr key={g.g}><td><GradeChip g={g.g} /></td>
                  <td className="num"><input aria-label={`gs ${g.g}`} type="number" min="0" max="100" disabled={!can} value={g.share} style={{ width: 60 }} onChange={(e) => setCfg({ ...cfg, grades: cfg.grades.map((x, j) => (j === i ? { ...x, share: Math.max(0, +e.target.value || 0) } : x)) })} /></td>
                  <td className="num"><b>{dist[g.g] || 0}</b></td><td className="num muted">{now}</td></tr>
              );
            })}
              <tr><td style={{ whiteSpace: "nowrap" }}>ยังไม่จัดเกรด</td><td className="num muted">{ssum !== 100 ? <span style={{ color: "var(--coral)" }}>รวม {ssum}%</span> : ""}</td><td className="num">{dist["-"] || 0}</td><td></td></tr>
            </tbody>
          </table>
          <p className="muted small">ตอนปรับค่า: {changed ? <b>{changed} เพจจะเปลี่ยนเกรด</b> : "ยังไม่มีเพจเปลี่ยนเกรด"} · ข้อมูล {fmtShort(ctx.win.from)}–{fmtShort(ctx.win.to)}</p>
          {can && <div style={{ display: "flex", gap: 8 }}>
            <button className="btn-primary" disabled={busy || wsum !== 100} onClick={save}><Save size={14} /> บันทึกเกณฑ์</button>
            <button className="btn-ghost" onClick={() => setCfg(DEFAULT_GRADING)}>ค่าเริ่มต้น</button>
          </div>}
        </div>
      </div>
      <div className="card-head-row" style={{ marginTop: 14 }}><h4>เกรดรายเพจ</h4><input aria-label="grade search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาเพจ" /></div>
      <div className="tbl-wrap deep-scroll">
        <SortTable className="tbl">
          <thead><tr><th>เพจ</th><th>เกรด</th><th className="num">คะแนน</th>{GRADE_METRICS.filter((m) => n(cfg.weights[m.key]) > 0).map((m) => <th key={m.key} className="num">{m.label}</th>)}<th className="num" title="จำนวนแอดมินขั้นต่ำต่อวัน">คนขั้นต่ำ</th><th data-nosort>ล็อก</th></tr></thead>
          <tbody>{rows.map(({ id, g, p }) => (
            <tr key={id}><td title={gradeReason(g, cfg)}>{p.name}</td><td><GradeChip g={g.grade} title={gradeReason(g, cfg)} />{g.locked && <Lock size={11} style={{ marginLeft: 4 }} />}</td>
              <td className="num">{g.score ?? "–"}</td>
              {GRADE_METRICS.filter((m) => n(cfg.weights[m.key]) > 0).map((m) => <td key={m.key} className="num" title={`เปอร์เซ็นไทล์ ${g.parts?.[m.key]?.pct ?? "–"}`}>{fmtMetric(m.key, g.parts?.[m.key]?.value)}</td>)}
              <td className="num">{can ? <input aria-label={`min ${p.name}`} type="number" min="1" max="5" defaultValue={p.min_admins || 1} style={{ width: 48 }} onBlur={(e) => +e.target.value !== (p.min_admins || 1) && setMin(p, e.target.value)} /> : p.min_admins || 1}</td>
              <td>{can && (g.locked
                ? <button className="sidebar-link-btn" onClick={() => lock(id, null)}><Unlock size={12} /> ปลด</button>
                : <select aria-label={`lock ${p.name}`} value="" onChange={(e) => e.target.value && lock(id, e.target.value)}><option value="">ล็อก…</option>{cfg.grades.map((x) => <option key={x.g} value={x.g}>{x.g}</option>)}</select>)}</td></tr>
          ))}</tbody>
        </SortTable>
      </div>
    </>
  );
}

function CapacityTab({ app, ctx, settings, onSaved }) {
  const [cfg, setCfg] = useState(settings.capacity);
  const [log, setLog] = useState([]);
  const can = app.perms.managePages;
  const rec = ctx.rec;
  const eff = effectiveCapacity(cfg, rec);
  useEffect(() => { app.supabase.from("assign_settings_log").select("*").eq("key", "capacity").order("changed_at", { ascending: false }).limit(20).then((r) => setLog(r.data || [])); }, []);
  const save = async () => {
    const { error } = await saveSetting(app, "capacity", cfg);
    if (error) app.fail("บันทึกไม่สำเร็จ", error); else { app.flash("บันทึกค่าความจุแล้ว"); onSaved(); }
  };
  const far = rec.ok && cfg.mode === "manual" && (Math.abs(cfg.target - rec.target) / rec.target > 0.2 || Math.abs(cfg.ceiling - rec.ceiling) / rec.ceiling > 0.2);
  const desc = (v) => (v ? (v.mode === "manual" ? `ตั้งเอง ${v.target}/${v.ceiling}` : `อัตโนมัติ (${CAPACITY_LEVELS.find((l) => l.value === v.level)?.label || "ปกติ"})`) : "–");
  return (
    <>
      <p className="muted small" style={{ marginTop: 0 }}>ลีดต่อแอดมินต่อวัน: <b>เป้าหมาย</b> = ระบบพยายามเกลี่ยให้ใกล้ค่านี้ · <b>เพดาน</b> = เกินนี้ระบบจะเพิ่มคนให้เพจหรือย้ายเพจออก</p>
      <div className="grid-2">
        <div>
          <div className="aa-conds">
            <label>วิธีตั้ง <Seg value={cfg.mode} onChange={(v) => can && setCfg({ ...cfg, mode: v })} options={[{ value: "auto", label: "อัตโนมัติตามข้อมูล" }, { value: "manual", label: "ตั้งตัวเลขเอง" }]} /></label>
          </div>
          {cfg.mode === "auto" ? (
            <div className="aa-conds"><label>ระดับ <select aria-label="cap level" disabled={!can} value={cfg.level} onChange={(e) => setCfg({ ...cfg, level: e.target.value })}>{CAPACITY_LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label} (×{l.f})</option>)}</select></label></div>
          ) : (
            <div className="aa-conds">
              <label>เป้าหมาย <input aria-label="cap target" disabled={!can} type="number" value={cfg.target} style={{ width: 80 }} onChange={(e) => setCfg({ ...cfg, target: +e.target.value || 0 })} /></label>
              <label>เพดาน <input aria-label="cap ceiling" disabled={!can} type="number" value={cfg.ceiling} style={{ width: 80 }} onChange={(e) => setCfg({ ...cfg, ceiling: +e.target.value || 0 })} /></label>
            </div>
          )}
          <div className="aa-conds"><label>ข้อมูลย้อนหลัง <select disabled={!can} value={cfg.window} onChange={(e) => setCfg({ ...cfg, window: +e.target.value })}>{[30, 60, 90].map((d) => <option key={d} value={d}>{d} วัน</option>)}</select></label></div>
          <div className="dash-tiles" style={{ marginTop: 10 }}>
            <div className="dash-tile"><div className="dash-tile-k">ค่าที่จะใช้</div><div className="dash-tile-v">{eff.target} / {eff.ceiling}</div><div className="dash-tile-s">เป้าหมาย / เพดาน</div></div>
            <div className="dash-tile"><div className="dash-tile-k">ค่าแนะนำจากข้อมูล</div><div className="dash-tile-v">{rec.ok ? `${rec.target} / ${rec.ceiling}` : "–"}</div>
              <div className="dash-tile-s">{rec.ok ? `${rec.n} คน-วัน · เกินเป้า ${rec.heavy} · ความเชื่อมั่น${rec.confidence}` : rec.reason}</div></div>
          </div>
          {far && <div className="banner-warn small">ค่าที่ตั้งเองต่างจากค่าแนะนำเกิน 20%</div>}
          {can && <div style={{ display: "flex", gap: 8 }}>
            <button className="btn-primary" onClick={save}><Save size={14} /> บันทึก</button>
            {rec.ok && <button className="btn-ghost" onClick={() => setCfg({ ...cfg, mode: "manual", target: rec.target, ceiling: rec.ceiling })}>ใช้ค่าแนะนำเป็นตัวเลขตายตัว</button>}
          </div>}
        </div>
        <div>
          {rec.ok && (
            <div style={{ width: "100%", height: 240 }}>
              <ResponsiveContainer>
                <ComposedChart data={rec.bands.map((b) => ({ x: Math.round(b.leads), orders: Math.round(b.orders), conv: +(b.conv * 100).toFixed(1), n: b.n }))} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#EEE" vertical={false} />
                  <XAxis dataKey="x" type="number" domain={["dataMin", "dataMax"]} tick={{ fontSize: 11 }} label={{ value: "ลีด/คน/วัน", position: "insideBottomRight", offset: -2, fontSize: 11 }} />
                  <YAxis yAxisId="o" tick={{ fontSize: 11 }} width={36} />
                  <YAxis yAxisId="c" orientation="right" tick={{ fontSize: 11 }} width={34} unit="%" />
                  <Tooltip formatter={(v, name) => [name === "Conversion" ? `${v}%` : thb(v), name]} labelFormatter={(v) => `~${v} ลีด`} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar isAnimationActive={false} yAxisId="o" dataKey="orders" name="ออเดอร์/คน/วัน" fill="#9FC9C3" />
                  <Line isAnimationActive={false} yAxisId="c" dataKey="conv" name="Conversion" stroke="#C1443B" dot={{ r: 2 }} />
                  <ReferenceLine yAxisId="o" x={eff.target} stroke="#C98A3A" strokeDasharray="4 3" label={{ value: "เป้า", fontSize: 11, position: "top" }} />
                  <ReferenceLine yAxisId="o" x={eff.ceiling} stroke="#C1443B" strokeDasharray="4 3" label={{ value: "เพดาน", fontSize: 11, position: "top" }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
          <p className="muted small">วิธีคิดค่าแนะนำ: แบ่งคน-วันตามจำนวนลีด ดูว่าลีดที่เพิ่มขึ้นได้ออเดอร์เพิ่มเท่าไร · เป้าหมาย = จุดที่ลีดส่วนเพิ่มปิดได้ไม่ถึงครึ่งของ Conversion เฉลี่ย · เพดาน = จุดที่ออเดอร์แทบไม่เพิ่มแล้ว · ลีดรายคนเป็นค่าประมาณ (ลีดของเพจแบ่งเท่ากันระหว่างคนที่ดูเพจ)</p>
          {log.length > 0 && <>
            <h4 style={{ marginTop: 10 }}>ประวัติการเปลี่ยน</h4>
            <ul className="aa-log">{log.map((l) => <li key={l.id}><span className="muted">{new Date(l.changed_at).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })}</span> {l.changed_by || "?"}: {desc(l.old_value)} → <b>{desc(l.new_value)}</b></li>)}</ul>
          </>}
        </div>
      </div>
    </>
  );
}

function LogicsTab({ app, settings, onSaved }) {
  const [on, setOn] = useState(settings.logics);
  const save = async () => {
    const { error } = await app.supabase.from("app_settings").upsert({ key: "assign_logics", value: on, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) app.fail("บันทึกไม่สำเร็จ", error); else { app.flash("บันทึกแล้ว"); onSaved(); }
  };
  return (
    <>
      <p className="muted small" style={{ marginTop: 0 }}>เลือกว่าลอจิกพื้นฐานแบบไหนให้ Supervisor ใช้ได้ (สูตรผสมใช้ได้เสมอ)</p>
      {LOGICS.map((l) => <label key={l.key} className="aa-logic on" style={{ marginBottom: 6 }}><input type="checkbox" aria-label={`logic ${l.key}`} checked={on[l.key] !== false} onChange={(e) => setOn({ ...on, [l.key]: e.target.checked })} /><b>{l.label}</b><span className="muted small">{l.desc}</span></label>)}
      <button className="btn-primary" onClick={save}><Save size={14} /> บันทึก</button>
    </>
  );
}

export default function AssignSettings({ app, from, onClose }) {
  const [tab, setTab] = useState("grade");
  const [settings, setSettings] = useState(null);
  const [ctx, setCtx] = useState(null);
  const [err, setErr] = useState("");
  const [tick, setTick] = useState(0);
  const [ver, setVer] = useState(0);      // bumps after fresh settings arrive, so the tabs restart from saved values
  useEffect(() => {
    (async () => {
      const s = await loadSettings(app); if (s.error) { setErr(errText(s.error)); return; }
      const c = await loadStats(app, from, s); if (c.error) { setErr(errText(c.error)); return; }
      setSettings(s); setCtx(c); setVer((v) => v + 1);
    })();
  }, [tick]);
  const reload = () => setTick((t) => t + 1);
  return (
    <Modal title="ตั้งค่าการจัดเพจอัตโนมัติ" wide="xl" onClose={onClose}>
      <Seg value={tab} onChange={setTab} options={[{ value: "grade", label: "เกรดเพจ" }, { value: "cap", label: "ความจุต่อคน" }, ...(app.perms.manageUsers ? [{ value: "logic", label: "ลอจิกที่เปิดใช้" }] : [])]} />
      <div style={{ marginTop: 14 }}>
        {err && <div className="banner-error">{err}</div>}
        {!err && (!settings || !ctx) && <div className="muted">กำลังคำนวณ…</div>}
        {ctx?.empty && <div className="banner-warn">ยังไม่มีข้อมูลยอดขาย BC</div>}
        {settings && ctx && !ctx.empty && tab === "grade" && <GradeTab key={ver} app={app} ctx={ctx} settings={settings} onSaved={reload} />}
        {settings && ctx && !ctx.empty && tab === "cap" && <CapacityTab key={ver} app={app} ctx={ctx} settings={settings} onSaved={reload} />}
        {settings && tab === "logic" && app.perms.manageUsers && <LogicsTab app={app} settings={settings} onSaved={reload} />}
      </div>
    </Modal>
  );
}
