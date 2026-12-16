// TSM: เป้ายอดขาย (แหล่งเดียวของทั้งระบบ = sales_targets)
// ตั้งได้ 3 ระดับ: ทั้งหมด (ทุกทีม) · ทีละทีม (เป้าต่อคนของทีม ใช้ต่อไปจนกว่าจะตั้งใหม่) · ทีละคน (เฉพาะเดือนนั้น ชนะเป้าทีม)
// ตัวเลขเทียบเป้าคิดในฐานข้อมูล (rpc tsm_targets) ให้ตรงกับหน้าภาพรวม ค่าคอม และแอปพนักงาน
import { useState, useEffect, useMemo } from "react";
import { Save, Wand2 } from "lucide-react";
import SortTable from "../components/SortTable";
import { PageHead, Seg, Kpi } from "../ui";
import { thb, money, todayIso, fmtMonth, fmtDate } from "../lib/helpers";
import { summarizeTargets } from "../lib/metrics";

const pct = (v) => (v == null ? "–" : `${Math.round(v * 100)}%`);
const tone = (v) => (v == null ? undefined : v >= 1 ? "#2F6F5E" : v < 0.8 ? "#C1443B" : "#B2730D");

export default function Targets({ app }) {
  const can = app.perms.manageCommission;
  const [ym, setYm] = useState(todayIso().slice(0, 7));
  const [scope, setScope] = useState("all");      // all | team code | person
  const [person, setPerson] = useState("");
  const [rows, setRows] = useState(null);
  const [own, setOwn] = useState([]);              // แถว sales_targets ของเดือนนี้ (รายคน + รายทีม)
  const [teamT, setTeamT] = useState({});          // เป้าทีมที่มีผลเดือนนี้ (อาจตั้งไว้เดือนก่อน)
  const [edit, setEdit] = useState({});            // employee_id -> เป้ารายคน (string) · "" = กลับไปใช้เป้าทีม
  const [teamEdit, setTeamEdit] = useState({});    // team -> เป้าต่อคน
  const [bulk, setBulk] = useState("");
  const [busy, setBusy] = useState(false);
  const m1 = ym + "-01";

  const load = async () => {
    setRows(null);
    const [a, b] = await Promise.all([
      app.supabase.rpc("tsm_targets", { p_month: m1, p_team: null }),
      app.supabase.from("sales_targets").select("*").lte("month", m1).order("month", { ascending: false }),
    ]);
    if (a.error || b.error) { app.fail("โหลดเป้าไม่สำเร็จ", a.error || b.error); return; }
    const st = b.data || [];
    setOwn(st.filter((x) => x.month === m1));
    setTeamT(Object.fromEntries(app.m.teams.map((t) => [t.code, st.find((x) => x.team === t.code) || null])));
    setRows(a.data || []); setEdit({}); setTeamEdit({}); setBulk("");
  };
  useEffect(() => { load(); }, [ym]);

  const inScope = (r) => scope === "all" || (scope === "person" ? r.employee_id === person : r.team === scope);
  const view = useMemo(() => (rows || []).filter(inScope), [rows, scope, person]);
  const S = summarizeTargets(view);
  const changes = Object.keys(edit).length + Object.keys(teamEdit).length;
  const teams = app.m.teams.filter((t) => (rows || []).some((r) => r.team === t.code));

  // ใส่เป้าครั้งเดียวทั้งขอบเขตที่เลือก
  const applyBulk = () => {
    if (!(+bulk > 0)) return;
    if (scope === "person") setEdit({ ...edit, [person]: bulk });
    else {
      const codes = scope === "all" ? teams.map((t) => t.code) : [scope];
      setTeamEdit({ ...teamEdit, ...Object.fromEntries(codes.map((c) => [c, bulk])) });
      // เป้ารายคนที่ตั้งไว้ในขอบเขตนี้ให้กลับไปใช้เป้าทีมใหม่
      const clear = view.filter((r) => r.target_source === "person").map((r) => [r.employee_id, ""]);
      if (clear.length) setEdit({ ...edit, ...Object.fromEntries(clear) });
    }
  };

  const saveAll = async () => {
    setBusy(true);
    const now = new Date().toISOString();
    try {
      for (const [code, v] of Object.entries(teamEdit)) {
        const cur = own.find((x) => x.team === code);
        const r = cur ? await app.supabase.from("sales_targets").update({ sales: Number(v), updated_at: now }).eq("id", cur.id)
          : await app.supabase.from("sales_targets").insert({ month: m1, team: code, sales: Number(v) });
        if (r.error) throw r.error;
      }
      for (const [eid, v] of Object.entries(edit)) {
        const cur = own.find((x) => x.employee_id === eid);
        let r = { error: null };
        if (v === "" || v == null) { if (cur) r = await app.supabase.from("sales_targets").delete().eq("id", cur.id); }
        else if (cur) r = await app.supabase.from("sales_targets").update({ sales: Number(v), updated_at: now }).eq("id", cur.id);
        else r = await app.supabase.from("sales_targets").insert({ month: m1, employee_id: eid, sales: Number(v) });
        if (r.error) throw r.error;
      }
      app.flash(`บันทึกเป้าแล้ว (ทีม ${Object.keys(teamEdit).length} · รายคน ${Object.keys(edit).length})`);
      await load();
    } catch (e) { app.fail("บันทึกเป้าไม่สำเร็จ", e); }
    setBusy(false);
  };

  const shownTarget = (r) => {
    if (edit[r.employee_id] !== undefined) return edit[r.employee_id] === "" ? +(teamEdit[r.team] ?? teamT[r.team]?.sales ?? 0) : +edit[r.employee_id];
    if (teamEdit[r.team] !== undefined && r.target_source !== "person") return +teamEdit[r.team];
    return +r.target_month || 0;
  };
  const to = S.dataTo ? fmtDate(S.dataTo) : "–";

  return (
    <div className="page">
      <PageHead title="เป้าหมาย" sub="เป้ายอดขายชุดเดียวของทั้งระบบ · เป้ารายวัน = เป้าเดือน ÷ จำนวนวันในเดือน (นับทุกวัน เหมือนแท็บ Daily ในชีต)" />
      <div className="filter-bar card" style={{ flexWrap: "wrap", gap: 10 }}>
        <input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} />
        <Seg value={scope} onChange={(v) => { setScope(v); setBulk(""); }} options={[{ value: "all", label: "ทั้งหมด" }, ...teams.map((t) => ({ value: t.code, label: t.name })), { value: "person", label: "รายคน" }]} />
        {scope === "person" && <select value={person} onChange={(e) => setPerson(e.target.value)}><option value="">เลือกพนักงาน</option>
          {(rows || []).map((r) => <option key={r.employee_id} value={r.employee_id}>{r.nickname} · {r.emp_code}</option>)}</select>}
        {can && (scope !== "person" || person) && <span className="inline-row" style={{ gap: 6 }}>
          <input type="number" min={0} step={1000} placeholder={scope === "person" ? "เป้าเดือนนี้" : "เป้าต่อคนต่อเดือน"} value={bulk} onChange={(e) => setBulk(e.target.value)} style={{ width: 150 }} />
          <button className="btn-secondary" disabled={!(+bulk > 0)} onClick={applyBulk}><Wand2 size={14} /> {scope === "all" ? "ใส่ให้ทุกทีม" : scope === "person" ? "ใส่ให้คนนี้" : "ใส่ให้ทั้งทีม"}</button>
        </span>}
        {can && <span style={{ marginLeft: "auto", display: "inline-flex", gap: 8, alignItems: "center" }}>
          {changes > 0 && <span className="small" style={{ color: "#B2730D" }}>แก้ไข {changes} รายการ ยังไม่บันทึก</span>}
          <button className="btn-primary" disabled={busy || !changes} onClick={saveAll}><Save size={15} /> บันทึกทั้งหมด</button>
        </span>}
      </div>

      {!rows ? <div className="card muted">กำลังโหลด…</div> : <>
        <div className="kpi-row">
          <Kpi label="เป้าทั้งเดือน" value={money(S.target)} sub={`ตั้งเป้าแล้ว ${S.withTarget} จาก ${S.people} คน`} />
          <Kpi label={`เทียบเป้าถึง ${to}`} value={pct(S.pctToDate)} sub={`ยอด ${money(S.sales)} จากเป้า ${money(S.toDate)} · ${S.gap >= 0 ? "เกิน" : "ขาด"} ${money(Math.abs(S.gap))}`} tone={S.pctToDate != null && S.pctToDate < 1 ? "amber" : "jade"} />
          <Kpi label="ทำได้ของเป้าทั้งเดือน" value={pct(S.pctMonth)} sub={`ผ่านไปแล้ว ${view[0]?.days_elapsed || 0} จาก ${view[0]?.days_in_month || 0} วัน`} />
          <Kpi label="คาดการณ์สิ้นเดือน" value={pct(S.pctProjected)} sub={`${money(S.projected)} · ยอดเฉลี่ยต่อวันทำงาน × วันทำงานที่เหลือ (วันที่ยังไม่ลงตารางวันหยุด คิดตามสัดส่วนวันทำงานจริงของเดือนนี้)`} />
        </div>

        <div className="card">
          <h4>รายคน · {fmtMonth(+ym.slice(0, 4), +ym.slice(5))}</h4>
          <p className="muted small">เป้าทีม = เป้าต่อคนของทุกคนในทีม ใช้ต่อไปทุกเดือนจนกว่าจะตั้งใหม่ · เป้ารายคนใช้เฉพาะเดือนที่ตั้งและมาก่อนเป้าทีม · ลบช่องให้ว่างเพื่อกลับไปใช้เป้าทีม</p>
          {/* กดหัวคอลัมน์เพื่อเรียงได้ */}
          <SortTable rowKey={(r) => r.employee_id} rows={view.map((r) => {
              const T = shownTarget(r), per = T / (r.days_in_month || 30), td = per * (r.days_elapsed || 0), s = +r.sales_to_date || 0;
              const src = edit[r.employee_id] !== undefined ? (edit[r.employee_id] === "" ? "team" : "person") : r.target_source;
              return { ...r, T, per: T ? per : null, td: T ? td : null, s, pTd: T && td ? s / td : null, pMonth: T ? s / T : null, pProj: T ? r.projected_sales / T : null, src };
            })} columns={[
              { key: "nickname", label: "พนักงาน", render: (r) => <>{r.nickname} <span className="muted small mono">{r.emp_code}</span></> },
              { key: "team", label: "ทีม" },
              { key: "T", label: "เป้าทั้งเดือน", num: true, render: (r) => <>{can ? <input type="number" min={0} step={1000} value={edit[r.employee_id] ?? (r.target_source === "person" ? Math.round(r.target_month) : "")}
                  placeholder={r.T ? `${thb(r.T)} ตามทีม` : "ยังไม่ตั้ง"} onChange={(e) => setEdit({ ...edit, [r.employee_id]: e.target.value })} onClick={(e) => e.stopPropagation()} style={{ width: 165, textAlign: "right" }} className={edit[r.employee_id] !== undefined ? "changed" : ""} />
                  : money(r.T)}{r.src === "person" && <div className="muted small">ตั้งรายคน</div>}</> },
              { key: "per", label: "เป้าต่อวัน", num: true, render: (r) => (r.T ? money(r.per) : "–") },
              { key: "td", label: `เป้าถึง ${to}`, num: true, render: (r) => (r.T ? money(r.td) : "–") },
              { key: "s", label: `ยอดถึง ${to}`, num: true, render: (r) => money(r.s) },
              { key: "pTd", label: `% ถึง ${to}`, num: true, render: (r) => <span style={{ color: tone(r.pTd) }}>{r.pTd != null ? pct(r.pTd) : "–"}</span> },
              { key: "pMonth", label: "% ทั้งเดือน", num: true, render: (r) => (r.pMonth != null ? pct(r.pMonth) : "–") },
              { key: "projected_sales", label: "คาดการณ์", num: true, value: (r) => +r.projected_sales, render: (r) => <span style={{ color: tone(r.pProj) }}>{money(r.projected_sales)}{r.T ? ` · ${pct(r.pProj)}` : ""}</span> },
            ]} />
          {can && scope !== "person" && <div className="inline-row" style={{ gap: 14, marginTop: 10, flexWrap: "wrap" }}>
            {(scope === "all" ? teams : teams.filter((t) => t.code === scope)).map((t) => <span key={t.code} className="small">
              {t.name}: เป้าต่อคน <b>{teamEdit[t.code] ? money(+teamEdit[t.code]) + " (ยังไม่บันทึก)" : teamT[t.code] ? money(teamT[t.code].sales) : "ยังไม่ตั้ง"}</b>
              {teamT[t.code] && teamT[t.code].month !== m1 && !teamEdit[t.code] ? ` · ใช้ต่อจาก ${fmtDate(teamT[t.code].month)}` : ""}</span>)}
          </div>}
        </div>
      </>}
    </div>
  );
}
