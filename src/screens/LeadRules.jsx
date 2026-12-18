// ตั้งค่าการแบ่งลีด (ผู้ดูแลและซุป): กติกาการแบ่งต่อทีม · วันรอก่อนโทรรอบใหม่ แยกตามผลรอบก่อนและเส้นทางทีม
import { useState, useEffect, useCallback } from "react";
import { Save, Plus } from "lucide-react";
import { PageHead } from "../ui";

export const DEFAULT_RULES = { A: { mode: "mix", min: 300, max: 620, deductHold: true, returnDays: 3, halfShare: 50 }, B: { mode: "mix", min: 300, max: 620, deductHold: true, returnDays: 3, halfShare: 50 }, C: { mode: "cap", min: 280, max: 520, deductHold: true, returnDays: 7, halfShare: 50 } };
const MODES = [["equal", "เท่ากัน"], ["cap", "ตามกำลังโทร"], ["mix", "ผสม: พื้นฐาน + ผลงาน"]];
const DEF = "\u0000"; // แถวค่ากลางของเส้นทาง (outcome = null)
const ck = (from, to, out) => `${from}|${to}|${out ?? DEF}`;

export default function LeadRules({ app }) {
  const { supabase, flash, fail, perms, setTab } = app;
  const teams = (app.m.teams || []).filter((t) => t.code !== "P");
  const tname = (c) => (c === "*" ? "ทุกทีม" : teams.find((t) => t.code === c)?.name || c);
  const [rules, setRules] = useState(null);
  const [cool, setCool] = useState(null); // {key: days|null(ไม่โทรซ้ำ)} ตามที่บันทึกไว้
  const [draft, setDraft] = useState({}); // {key: "" (ใช้ค่ากลาง) | "never" | ตัวเลข}
  const [routes, setRoutes] = useState([]);
  const [outs, setOuts] = useState([]);
  const [nr, setNr] = useState({ from: "*", to: "C" });
  const [busy, setBusy] = useState("");

  // โหลดแยกส่วน: บันทึกวันรอไม่ทับกติกาการแบ่งที่ยังไม่ได้บันทึก (และกลับกัน)
  useEffect(() => { supabase.from("app_settings").select("value").eq("key", "lead_alloc_rules").then(({ data }) => setRules({ ...DEFAULT_RULES, ...(data?.[0]?.value || {}) })); }, [supabase]);
  const load = useCallback(async () => {
    const [c, o] = await Promise.all([supabase.from("lead_cooldowns").select("*"),
      supabase.from("lead_field_options").select("label, field_key").in("field_key", ["last", "hist"]).is("archived_at", null).order("sort_order")]);
    if (c.error) return fail("โหลดวันรอไม่ได้: " + c.error.message);
    setCool(Object.fromEntries(c.data.map((x) => [ck(x.from_team, x.to_team, x.outcome), x.days])));
    const rs = [...new Set(c.data.map((x) => x.from_team + "|" + x.to_team))];
    setRoutes((prev) => [...new Set([...rs, ...prev])]);
    const last = (o.data || []).filter((x) => x.field_key === "last").map((x) => x.label);
    const extra = [...new Set(c.data.map((x) => x.outcome).filter((x) => x && !last.includes(x)))];
    setOuts([...last, ...extra]); setDraft({});
  }, [supabase, fail]);
  useEffect(() => { load(); }, [load]);

  const saveRules = async () => {
    setBusy("rules");
    const { error } = await supabase.rpc("lead_set_alloc_rules", { p_rules: Object.fromEntries(Object.entries(rules).map(([t, r]) => [t, { ...r, min: +r.min || 0, max: +r.max || 0, returnDays: +r.returnDays || 0, halfShare: Math.min(100, Math.max(0, r.halfShare === "" || r.halfShare == null ? 50 : +r.halfShare)) }])) });
    setBusy(""); if (error) return fail(error.message); flash("บันทึกกติกาการแบ่งแล้ว");
  };
  const saveCool = async () => {
    setBusy("cool");
    try {
      for (const [k, v] of Object.entries(draft)) {
        const [from, to, o] = k.split("|"), out = o === DEF ? null : o;
        const { error } = v === "" ? await supabase.rpc("lead_clear_cooldown", { p_from: from, p_to: to, p_outcome: out })
          : await supabase.rpc("lead_set_cooldown", { p_from: from, p_to: to, p_outcome: out, p_days: v === "never" ? null : Math.max(0, Math.round(+v)) });
        if (error) throw error;
      }
      flash("บันทึกวันรอแล้ว"); await load();
    } catch (e) { fail("บันทึกวันรอไม่สำเร็จ: " + e.message); }
    setBusy("");
  };
  if (!rules || !cool) return <div className="card muted">กำลังโหลด…</div>;
  const cur = (k) => (k in draft ? draft[k] : k in cool ? (cool[k] == null ? "never" : String(cool[k])) : "");
  const setCell = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const setRule = (t, p) => setRules((r) => ({ ...r, [t]: { ...(r[t] || DEFAULT_RULES.A), ...p } }));

  return (
    <div>
      <PageHead title="ตั้งค่าการแบ่งลีด" sub="ผู้ดูแลระบบและซุปปรับได้ · ทุกการเปลี่ยนมีบันทึก">
        {perms.manageUsers && <button className="btn-secondary" onClick={() => setTab("leadfields")}>จัดการคอลัมน์ลีด</button>}
      </PageHead>

      <section className="card" style={{ marginBottom: 14 }}>
        <h3 style={{ marginTop: 0 }}>กติกาการแบ่งต่อทีม</h3>
        <p className="muted small">ใช้เป็นค่าเริ่มต้นในหน้าแบ่งลีด (ปรับเฉพาะรอบนั้นได้อีก) · "คืนลีดอัตโนมัติ" = ลีดที่มอบไปแล้วไม่มีผลการโทรเกินกี่วันให้กลับเข้าคลัง (0 = ไม่คืน)</p>
        <table className="tbl"><thead><tr><th>ทีม</th><th>วิธีแบ่ง</th><th>ขั้นต่ำต่อคน</th><th>สูงสุดต่อคน</th><th>หักลีดค้างในมือ</th><th>ลาครึ่งวันได้ลีด (%)</th><th>คืนลีดอัตโนมัติ (วัน)</th></tr></thead>
          <tbody>{teams.map((t) => { const r = rules[t.code] || DEFAULT_RULES.A; return <tr key={t.code}><td><b>{t.name}</b></td>
            <td><select aria-label={`วิธีแบ่ง ${t.name}`} value={r.mode} onChange={(e) => setRule(t.code, { mode: e.target.value })}>{MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td>
            <td><input type="number" min="0" aria-label={`ขั้นต่ำ ${t.name}`} value={r.min} onChange={(e) => setRule(t.code, { min: e.target.value })} style={{ width: 90 }} /></td>
            <td><input type="number" min="0" aria-label={`สูงสุด ${t.name}`} value={r.max} onChange={(e) => setRule(t.code, { max: e.target.value })} style={{ width: 90 }} /></td>
            <td><input type="checkbox" aria-label={`หักลีดค้าง ${t.name}`} checked={r.deductHold !== false} onChange={(e) => setRule(t.code, { deductHold: e.target.checked })} /></td>
            <td><input type="number" min="0" max="100" aria-label={`ลาครึ่งวันได้ลีด ${t.name}`} value={r.halfShare ?? 50} onChange={(e) => setRule(t.code, { halfShare: e.target.value })} style={{ width: 80 }} /> %</td>
            <td><input type="number" min="0" aria-label={`คืนลีดอัตโนมัติ ${t.name}`} value={r.returnDays ?? 0} onChange={(e) => setRule(t.code, { returnDays: e.target.value })} style={{ width: 90 }} /></td></tr>; })}</tbody></table>
        <div style={{ textAlign: "right", marginTop: 10 }}><button className="btn-primary" onClick={saveRules} disabled={!!busy}><Save size={14} /> {busy === "rules" ? "กำลังบันทึก…" : "บันทึกกติกาการแบ่ง"}</button></div>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>วันรอก่อนโทรรอบใหม่</h3>
        <p className="muted small">ลีดที่รอบก่อนโทรจบแล้ว ถ้ายังไม่ครบวันรอ ตอนนำเข้าจะพักไว้และยังไม่ถูกแบ่ง ครบวันแล้วเข้าคลังเอง · ช่องว่าง = ใช้ค่ากลางของเส้นทาง · 0 = โทรได้ทันที · ไม่มีกติกาเลย = โทรได้ทันที</p>
        <div style={{ overflowX: "auto" }}><table className="tbl" style={{ minWidth: 640 }}><thead><tr><th>ผลการโทรรอบก่อน</th>{routes.map((r) => { const [f, t] = r.split("|"); return <th key={r}>{tname(f)} → {tname(t)}</th>; })}</tr></thead>
          <tbody>{[...outs, DEF].map((o) => <tr key={o}><td><b>{o === DEF ? "ผลอื่น ๆ (ค่ากลาง)" : o}</b></td>
            {routes.map((r) => { const [f, t] = r.split("|"), k = ck(f, t, o === DEF ? null : o), v = cur(k), never = v === "never";
              return <td key={r} style={{ background: k in draft ? "#FFF8EB" : undefined }}><span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                <input type="number" min="0" aria-label={`วันรอ ${o === DEF ? "ค่ากลาง" : o} ${tname(f)} ไป ${tname(t)}`} value={never ? "" : v} disabled={never} placeholder={never ? "—" : "ค่ากลาง"} onChange={(e) => setCell(k, e.target.value)} style={{ width: 104 }} /> วัน
                <label className="small" style={{ whiteSpace: "nowrap" }}><input type="checkbox" checked={never} onChange={(e) => setCell(k, e.target.checked ? "never" : "")} /> ไม่โทรซ้ำ</label></span></td>; })}</tr>)}</tbody></table></div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
          <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }} className="small">เพิ่มเส้นทาง
            <select aria-label="จากทีม" value={nr.from} onChange={(e) => setNr((x) => ({ ...x, from: e.target.value }))}><option value="*">ทุกทีม</option>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select> →
            <select aria-label="ไปทีม" value={nr.to} onChange={(e) => setNr((x) => ({ ...x, to: e.target.value }))}>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
            <button className="btn-ghost" onClick={() => setRoutes((r) => [...new Set([...r, nr.from + "|" + nr.to])])}><Plus size={14} /> เพิ่ม</button></span>
          <button className="btn-primary" onClick={saveCool} disabled={!!busy || !Object.keys(draft).length}><Save size={14} /> {busy === "cool" ? "กำลังบันทึก…" : `บันทึกวันรอ${Object.keys(draft).length ? ` (${Object.keys(draft).length})` : ""}`}</button>
        </div>
      </section>
    </div>
  );
}
