// TSM: ภาพรวมผลงานทีม Telesale รายเดือน (คะแนนแบบเดียวกับ Trainer Analysis)
import { useState, useEffect, useMemo } from "react";
import { ResponsiveContainer, ComposedChart, Line, Bar, XAxis, YAxis, Tooltip, CartesianGrid, BarChart } from "recharts";
import { AlertTriangle, GitCompareArrows } from "lucide-react";
import { PageHead, Kpi } from "../ui";
import { thb, fmtDate, todayIso } from "../lib/helpers";
import { fetchAll } from "../lib/db";
import { monthScores } from "../lib/scores";
import SortTable from "../components/SortTable";
import SheetCompare from "../components/SheetCompare";
import { summarizeTargets } from "../lib/metrics";

const money = (v) => `฿${thb(v || 0)}`;
const pct = (v, d = 1) => `${((v || 0) * 100).toFixed(d)}%`;
const monthEnd = (m) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); };
const shiftM = (m, n) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm - 1 + n, 1)).toISOString().slice(0, 7); };
const BANDS = ["สูง", "กลาง", "ต่ำ"];
const GROUP_COLOR = { Star: "#0F766E", "High Performer": "#2F6F5E", "High Potential": "#3E5C9A", "Core Performer": "#667085", "Trusted Professional": "#5FA8A0", "Inconsistent Player": "#B2730D", Enigma: "#8B5E83", "Developing Talent": "#C98A3A", Underperformer: "#C1443B" };
import { GROUP } from "../lib/scores";
import OrderStatusHome from "./OrderStatusHome";

export default function TsmDashboard({ app }) {
  const [ym, setYm] = useState(todayIso().slice(0, 7));
  const [team, setTeam] = useState("");
  const [rows, setRows] = useState([]);
  const [prev, setPrev] = useState([]);
  const [targets, setTargets] = useState([]);
  const [tgRows, setTgRows] = useState([]);
  const [openFlags, setOpenFlags] = useState(0);
  const [loading, setLoading] = useState(false);
  const [compare, setCompare] = useState(false);
  const from = ym + "-01", to = monthEnd(ym), pFrom = shiftM(ym, -1) + "-01";

  useEffect(() => {
    let live = true; setLoading(true);
    const cols = "work_date,employee_id,emp_code,team,sales,orders,answered,leads_called,talk_hours";
    Promise.all([
      fetchAll(() => app.supabase.from("tls_daily").select(cols).gte("work_date", pFrom).lte("work_date", to).order("id")),
      app.supabase.rpc("tsm_daily_targets", { p_from: from, p_to: to }),
      app.supabase.rpc("tsm_targets", { p_month: from, p_team: null }),
      app.supabase.from("tls_flags").select("id", { count: "exact", head: true }).eq("status", "open"),
    ]).then(([a, b, t, c]) => {
      if (!live) return;
      if (b.error || t.error) app.fail("โหลดเป้าไม่สำเร็จ", b.error || t.error);
      const all = (a.data || []).filter((r) => r.employee_id);
      setRows(all.filter((r) => r.work_date >= from)); setPrev(all.filter((r) => r.work_date < from));
      setTargets(b.data || []); setTgRows(t.data || []); setOpenFlags(c.count || 0); setLoading(false);
    });
    return () => { live = false; };
  }, [ym]);

  const empBy = useMemo(() => new Map(app.m.employees.map((e) => [e.id, e])), [app.m.employees]);
  const teamOf = (id, r) => empBy.get(id)?.team || r?.team;
  // คะแนนคิดจากทุกคนในเดือน (เหมือนชีต) แล้วค่อยกรองทีมตอนแสดงผล
  const scores = useMemo(() => monthScores(rows, from), [rows, from]);
  const inTeam = (id) => !team || teamOf(id) === team;
  const view = scores.filter((p) => inTeam(p.employee_id));
  const R = rows.filter((r) => inTeam(r.employee_id)), P = prev.filter((r) => inTeam(r.employee_id));
  const tot = (a) => {
    const s = (k) => a.reduce((x, r) => x + (+r[k] || 0), 0);
    const days = new Set(a.filter((r) => r.sales != null).map((r) => r.work_date)).size, pd = a.filter((r) => r.sales != null).length;
    return { sales: s("sales"), orders: s("orders"), answered: s("answered"), called: s("leads_called"), hours: s("talk_hours"), days, personDays: pd,
      salesTalk: a.filter((r) => r.talk_hours > 0).reduce((x, r) => x + (+r.sales || 0), 0) };
  };
  const T = tot(R), TP = tot(P);
  const perDay = (t) => (t.personDays ? t.sales / t.personDays : 0);
  const delta = (a, b) => (b ? `${a >= b ? "▲" : "▼"} ${Math.abs((a / b - 1) * 100).toFixed(1)}% จากเดือนก่อน` : "");
  const lastDate = rows.reduce((m, r) => (r.work_date > m ? r.work_date : m), "");
  const tg = targets.filter((t) => inTeam(t.employee_id));
  const TG = summarizeTargets(tgRows.filter((r) => !team || r.team === team)), tgMonth = TG.target;

  const daily = useMemo(() => {
    const m = new Map();
    R.forEach((r) => { const x = m.get(r.work_date) || { d: r.work_date, sales: 0, orders: 0 }; x.sales += +r.sales || 0; x.orders += +r.orders || 0; m.set(r.work_date, x); });
    tg.forEach((t) => { const x = m.get(t.work_date) || { d: t.work_date, sales: 0, orders: 0 }; x.target = (x.target || 0) + +t.target; m.set(t.work_date, x); });
    return [...m.values()].sort((a, b) => (a.d < b.d ? -1 : 1)).map((x) => ({ ...x, label: +x.d.slice(8) }));
  }, [rows, targets, team]);
  const byTeam = app.m.teams.map((t) => { const a = rows.filter((r) => teamOf(r.employee_id, r) === t.code), x = tot(a); return { name: t.name, color: t.color, perDay: perDay(x), conv: x.answered ? (x.orders / x.answered) * 100 : 0, people: new Set(a.map((r) => r.employee_id)).size }; }).filter((t) => t.people);

  return (
    <section>
      <PageHead title="ภาพรวมผลงาน" sub={lastDate ? `ข้อมูลถึง ${fmtDate(lastDate)} · คะแนนคำนวณแบบเดียวกับแท็บ Trainer Analysis` : "ยังไม่มีข้อมูล — นำเข้าจากชีต Runrat ที่เมนู นำเข้าข้อมูล"}>
        <button className="btn-secondary" onClick={() => setCompare(true)}><GitCompareArrows size={15} /> เทียบกับชีต</button>
      </PageHead>
      <div className="filter-bar card">
        <input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} />
        <select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">ทุกทีม</option>{app.m.teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
        {openFlags > 0 && <button className="btn-link" onClick={() => app.setTab("imports")}><AlertTriangle size={13} /> มีข้อมูลรอตรวจ {openFlags} แถว</button>}
      </div>
      <div className="kpi-row" style={{ opacity: loading ? 0.6 : 1 }}>
        <Kpi label="ยอดขาย" value={money(T.sales)} sub={`เฉลี่ย ${money(perDay(T))} ต่อคนต่อวัน · ${delta(perDay(T), perDay(TP))}`} tone="jade" />
        <Kpi label="ออเดอร์ · Conversion" value={`${thb(T.orders)} · ${pct(T.answered ? T.orders / T.answered : 0)}`} sub={`ออเดอร์ ÷ สายที่ลูกค้ารับ · Basket ${money(T.orders ? T.sales / T.orders : 0)}`} />
        <Kpi label="ยอดขายต่อชั่วโมงสนทนา" value={money(T.hours ? T.salesTalk / T.hours : 0)} sub={`สนทนารวม ${thb(T.hours, 0)} ชม. · ${delta(T.hours ? T.salesTalk / T.hours : 0, TP.hours ? TP.salesTalk / TP.hours : 0)}`} />
        {/* อ่านง่าย: % = ยอดที่ขายได้ ÷ เป้าที่ควรได้ถึงวันล่าสุดที่มีข้อมูล · บรรทัดล่าง = ภาพทั้งเดือน */}
        <Kpi label={tgMonth ? `ยอดเทียบเป้า ถึง ${fmtDate(TG.dataTo)}` : "ยอดเทียบเป้า"} value={tgMonth ? pct(TG.pctToDate || 0, 0) : "ยังไม่ตั้งเป้า"}
          sub={tgMonth ? <>
            <div>ขายได้ {money(TG.sales)} · ควรได้ {money(TG.toDate)}</div>
            <div>{TG.sales >= TG.toDate ? `เกินเป้า ${money(TG.sales - TG.toDate)}` : `ขาดอีก ${money(TG.toDate - TG.sales)}`}</div>
            <div className="muted">เป้าทั้งเดือน {money(tgMonth)} · ทำได้แล้ว {pct(TG.pctMonth || 0, 0)}</div>
            {TG.withTarget < TG.people && <div className="muted">นับเฉพาะ {TG.withTarget} จาก {TG.people} คนที่ตั้งเป้าแล้ว</div>}
          </> : "ตั้งเป้าที่เมนู เป้าหมาย"}
          tone={tgMonth && TG.pctToDate < 1 ? "amber" : "ink"} />
      </div>

      <div className="grid-2">
        <div className="card"><h4>ยอดขายรายวัน{tgMonth ? " เทียบเป้า" : ""}{tgMonth && TG.withTarget < TG.people ? <span className="muted small"> · เส้นเป้ารวมเฉพาะ {TG.withTarget} จาก {TG.people} คนที่ตั้งเป้าแล้ว</span> : ""}</h4>
          <ResponsiveContainer width="100%" height={260}><ComposedChart data={daily}>
            <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : v)} />
            <Tooltip formatter={(v, n) => [money(v), n]} labelFormatter={(l) => `วันที่ ${l}`} />
            <Bar isAnimationActive={false} dataKey="sales" name="ยอดขาย" fill="#0F766E" radius={[3, 3, 0, 0]} />
            {tgMonth > 0 && <Line isAnimationActive={false} dataKey="target" name="เป้า" stroke="#C98A3A" strokeDasharray="4 3" dot={false} />}
          </ComposedChart></ResponsiveContainer>
        </div>
        <div className="card"><h4>เทียบทีม</h4>
          <div className="grid-2" style={{ marginBottom: 0 }}>
            <div><div className="small muted">ยอดต่อคนต่อวัน</div>
              <ResponsiveContainer width="100%" height={230}><BarChart data={byTeam}>
                <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                <Tooltip formatter={(v) => [money(v), "ยอด/คน/วัน"]} /><Bar isAnimationActive={false} dataKey="perDay" fill="#3E7CB1" radius={[4, 4, 0, 0]} />
              </BarChart></ResponsiveContainer></div>
            <div><div className="small muted">Conversion</div>
              <ResponsiveContainer width="100%" height={230}><BarChart data={byTeam}>
                <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 11 }} unit="%" />
                <Tooltip formatter={(v) => [`${v.toFixed(1)}%`, "Conversion"]} /><Bar isAnimationActive={false} dataKey="conv" fill="#0E8A6A" radius={[4, 4, 0, 0]} />
              </BarChart></ResponsiveContainer></div>
          </div>
          <button className="btn-link" onClick={() => app.setTab("deep")}>ดูการวิเคราะห์เชิงลึก 8 มุม →</button>
        </div>
      </div>

      <OrderStatusHome supabase={app.supabase} from={ym + "-01"} team={team} onMore={() => app.setTab("orders")} moreLabel="ดูรายคน รายวัน เลขออเดอร์ →" />

      <div className="card"><h4>ตาราง 9 ช่อง: ผลงาน × ศักยภาพ</h4>
        <div className="nine-box">
          <div className="nb-ylab">ผลงาน →</div>
          {BANDS.map((pf) => BANDS.slice().reverse().map((pt) => {
            const g = GROUP[pf + "|" + pt], ppl = view.filter((p) => p.perfBand === pf && p.potBand === pt);
            return <div key={pf + pt} className="nb-cell" style={{ "--c": GROUP_COLOR[g] }}><div className="nb-h">{g} <b>{ppl.length}</b></div>
              <div className="nb-names">{ppl.map((p) => empBy.get(p.employee_id)?.nickname || p.employee_id).join(", ")}</div></div>;
          }))}
          <div className="nb-xlab">ศักยภาพ →</div>
        </div>
      </div>

      <div className="card no-pad">
        <div style={{ padding: "16px 20px 0" }}><h4>คะแนนรายคน</h4></div>
        {/* กดหัวคอลัมน์เพื่อเรียงได้ · ดูแผนพัฒนารายคนที่หน้าวิเคราะห์เชิงลึก */}
        <SortTable rowKey={(p) => p.employee_id} initialSort={{ key: "sales", dir: -1 }} emptyText="ยังไม่มีข้อมูลเดือนนี้"
          rows={view.map((p) => { const e = empBy.get(p.employee_id); return { ...p, nickname: e?.nickname || "", code: e?.emp_code || "", team: e?.team || "" }; })} columns={[
            { key: "nickname", label: "พนักงาน", render: (p) => <><b>{p.nickname}</b> <span className="muted small">{p.code}</span></> },
            { key: "team", label: "ทีม" },
            { key: "sales", label: "ยอดขาย", num: true, render: (p) => money(p.sales) }, { key: "orders", label: "ออเดอร์", num: true, render: (p) => thb(p.orders) },
            { key: "conversion", label: "Conversion", num: true, render: (p) => pct(p.conversion) }, { key: "perHour", label: "ยอด/ชม.สนทนา", num: true, render: (p) => money(p.perHour) },
            { key: "overall", label: "ผลงาน", num: true, render: (p) => <b>{p.overall.toFixed(1)}</b> }, { key: "potential", label: "ศักยภาพ", num: true, render: (p) => p.potential.toFixed(1) },
            { key: "group", label: "กลุ่ม", render: (p) => <span className="pill" style={{ background: GROUP_COLOR[p.group], color: "#fff" }}>{p.group}</span> },
            { key: "gap", label: "จุดที่ควรพัฒนา", render: (p) => <span className="small" title={p.tip}>{p.gap}: {p.tip}</span> },
          ]} />
      </div>
      {compare && <SheetCompare app={app} rows={rows} onClose={() => setCompare(false)} />}
    </section>
  );
}
