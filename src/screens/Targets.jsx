// TSM: ตั้งเป้ายอดขาย รายคนรายเดือน แล้วกระจายเป็นเป้ารายวันตามวันทำงานในตารางวันหยุด
import { useState, useEffect, useMemo } from "react";
import { Save, Wand2 } from "lucide-react";
import { PageHead } from "../ui";
import { thb, todayIso, fmtMonth } from "../lib/helpers";
import { fetchAll } from "../lib/db";
import { chunk } from "../lib/parsers";

const monthEnd = (m) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); };
const daysOf = (m) => { const out = [], end = monthEnd(m); for (let d = m + "-01"; d <= end; d = new Date(Date.parse(d + "T00:00:00Z") + 86400000).toISOString().slice(0, 10)) out.push(d); return out; };

export default function Targets({ app }) {
  const can = app.perms.manageCommission;
  const [ym, setYm] = useState(todayIso().slice(0, 7));
  const [roster, setRoster] = useState([]);
  const [cur, setCur] = useState([]);
  const [actual, setActual] = useState([]);
  const [edit, setEdit] = useState({});   // employee_id -> monthly target (string)
  const [teamVal, setTeamVal] = useState({});
  const [busy, setBusy] = useState(false);
  const days = useMemo(() => daysOf(ym), [ym]);
  const from = days[0], to = days.at(-1);

  const load = async () => {
    const [a, b, c] = await Promise.all([
      fetchAll(() => app.supabase.from("roster").select("work_date,employee_id,shift_code,leave_code").gte("work_date", from).lte("work_date", to).order("id")),
      fetchAll(() => app.supabase.from("daily_targets").select("*").gte("work_date", from).lte("work_date", to).order("work_date")),
      fetchAll(() => app.supabase.from("tls_daily").select("employee_id,sales").gte("work_date", from).lte("work_date", to).order("id")),
    ]);
    setRoster(a.data || []); setCur(b.data || []); setActual(c.data || []); setEdit({}); setTeamVal({});
  };
  useEffect(() => { load(); }, [ym]);

  const active = new Set(app.m.statuses.filter((s) => s.is_active).map((s) => s.name));
  const emps = app.m.employees.filter((e) => active.has(e.status)).sort((a, b) => (a.team || "").localeCompare(b.team || "") || a.emp_code.localeCompare(b.emp_code));
  // วันทำงาน = ทุกวันในเดือน ยกเว้นวันที่ลงวันหยุด/ลาไว้ (ถ้ายังไม่จัดตาราง ถือว่าทำงานทุกวัน)
  const workDays = (id) => { const off = new Set(roster.filter((r) => r.employee_id === id && r.leave_code).map((r) => r.work_date)); return days.filter((d) => !off.has(d)); };
  const monthOf = (id) => cur.filter((t) => t.employee_id === id).reduce((s, t) => s + +t.target, 0);
  const srcOf = (id) => { const s = new Set(cur.filter((t) => t.employee_id === id).map((t) => t.source)); return s.size ? [...s].map((x) => (x === "manual" ? "ตั้งใน TSM" : "จากชีต")).join(" + ") : ""; };
  const sold = (id) => actual.filter((r) => r.employee_id === id).reduce((s, r) => s + (+r.sales || 0), 0);
  const val = (id) => (edit[id] !== undefined ? edit[id] : monthOf(id) ? String(Math.round(monthOf(id))) : "");
  const changed = Object.keys(edit).filter((id) => String(Math.round(monthOf(id))) !== edit[id] && !(edit[id] === "" && !monthOf(id)));

  const save = async () => {
    setBusy(true);
    try {
      const who = app.profile?.email || "", now = new Date().toISOString();
      for (const id of changed) {
        const total = edit[id] === "" ? 0 : Math.max(0, +edit[id] || 0), wd = workDays(id);
        const { error: de } = await app.supabase.from("daily_targets").delete().eq("employee_id", id).gte("work_date", from).lte("work_date", to);
        if (de) throw de;
        if (!total || !wd.length) continue;
        // กระจายเท่า ๆ กัน เศษไปลงวันสุดท้าย ให้รวมได้ตรงยอดเดือน
        const each = Math.floor(total / wd.length);
        const rows = wd.map((d, i) => ({ work_date: d, employee_id: id, target: i === wd.length - 1 ? total - each * (wd.length - 1) : each, source: "manual", updated_by: who, updated_at: now }));
        for (const part of chunk(rows, 500)) { const { error } = await app.supabase.from("daily_targets").insert(part); if (error) throw error; }
      }
      app.flash(`บันทึกเป้า ${changed.length} คนแล้ว`);
      await load();
    } catch (e) { app.fail("บันทึกเป้าไม่สำเร็จ", e); }
    setBusy(false);
  };

  const teams = [...new Set(emps.map((e) => e.team || ""))];
  return (
    <section>
      <PageHead title="เป้าหมาย" sub="ตั้งเป้ายอดขายรายเดือนของแต่ละคน ระบบกระจายเป็นเป้ารายวันตามวันทำงานในตารางวันหยุด">
        {can && <button className="btn-primary" disabled={busy || !changed.length} onClick={save}><Save size={15} /> {busy ? "กำลังบันทึก…" : `บันทึก${changed.length ? ` (${changed.length} คน)` : ""}`}</button>}
      </PageHead>
      <div className="filter-bar card"><input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} /><strong>{fmtMonth(+ym.slice(0, 4), +ym.slice(5))}</strong>
        <span className="muted small">ถ้าแก้ตารางวันหยุดภายหลัง ให้กดบันทึกเป้าใหม่ เป้ารายวันจะกระจายตามวันทำงานล่าสุด</span></div>
      {teams.map((t) => { const tm = app.m.teams.find((x) => x.code === t); const mem = emps.filter((e) => (e.team || "") === t); return (
        <div key={t} className="card no-pad" style={{ marginBottom: 14 }}>
          <div className="inline-row" style={{ padding: "14px 20px 0", gap: 10 }}><h4 style={{ margin: 0 }}>{tm?.name || "ไม่มีทีม"}</h4>
            {can && <span className="inline-row" style={{ gap: 6 }}><input type="number" min={0} placeholder="เป้าต่อคน" value={teamVal[t] || ""} onChange={(e) => setTeamVal({ ...teamVal, [t]: e.target.value })} style={{ width: 120 }} />
              <button className="btn-secondary" disabled={!teamVal[t]} onClick={() => setEdit({ ...edit, ...Object.fromEntries(mem.map((e) => [e.id, teamVal[t]])) })}><Wand2 size={14} /> ใส่ให้ทุกคนในทีม</button></span>}</div>
          <table className="tbl"><thead><tr><th>พนักงาน</th><th className="num">เป้าทั้งเดือน</th><th className="num">วันทำงาน</th><th className="num">เป้าต่อวัน</th><th className="num">ยอดจริงเดือนนี้</th><th className="num">ทำได้</th><th>ที่มา</th></tr></thead>
            <tbody>{mem.map((e) => { const v = +val(e.id) || 0, wd = workDays(e.id).length, s = sold(e.id); return (
              <tr key={e.id} className={edit[e.id] !== undefined ? "row-dirty" : ""}><td><b>{e.nickname}</b> <span className="muted small">{e.emp_code}</span></td>
                <td className="num">{can ? <input type="number" min={0} value={val(e.id)} onChange={(ev) => setEdit({ ...edit, [e.id]: ev.target.value })} style={{ width: 120, textAlign: "right" }} /> : `฿${thb(v)}`}</td>
                <td className="num">{wd}</td><td className="num">{v && wd ? `฿${thb(v / wd)}` : "–"}</td><td className="num">฿{thb(s)}</td>
                <td className="num">{v ? `${((s / v) * 100).toFixed(0)}%` : "–"}</td><td className="muted small">{srcOf(e.id)}</td></tr>); })}</tbody></table>
        </div>); })}
    </section>
  );
}
