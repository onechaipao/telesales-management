import { useState, useEffect, useMemo } from "react";
import { Link2, X, Info } from "lucide-react";
import {
  ResponsiveContainer, ComposedChart, BarChart, LineChart, PieChart, Pie, Bar, Line, XAxis, YAxis,
  CartesianGrid, Tooltip, Legend, ReferenceArea, Cell,
} from "recharts";
import { Field, PageHead, Seg, SortTable, SearchSelect } from "../ui";
import { thb, todayIso, monthStart, fmtShort, TH_DOW, dowOf, addDays } from "../lib/helpers";
import { fetchAll } from "../lib/db";

/* ---------- small helpers ---------- */
export const COLORS = ["#0F766E", "#C98A3A", "#3E5C9A", "#C1443B", "#8B5E83", "#5FA8A0", "#E0A43A", "#1B2A4C", "#D98880"];
const MAX = 5;
const LOW_LEADS = 20;
const n = (v) => Number(v) || 0;
export const k = (v) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e3 ? `${Math.round(v / 1e3)}k` : `${Math.round(v)}`);
export const pctS = (v, d = 1) => (v == null || !Number.isFinite(v) ? "–" : `${(v * 100).toFixed(d)}%`);
export const money = (v) => (v == null || !Number.isFinite(v) ? "–" : `฿${thb(v)}`);
const div = (a, b) => (b ? a / b : null);
const median = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); if (!s.length) return null; const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const NA = { isAnimationActive: false };
const dates = (from, to) => { const out = []; for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d); return out; };

// conversion over the 7 calendar days ending on each date (only days that have leads count)
export function roll7(list, getL, getO) {
  return list.map((r, i) => {
    let L = 0, O = 0;
    for (let j = i; j >= 0 && j > i - 7; j--) { L += n(getL(list[j])); O += n(getO(list[j])); }
    return L > 0 ? O / L : null;
  });
}

export function parseDeepHash(hash) {
  if (!hash || !hash.startsWith("#deep")) return null;
  const q = new URLSearchParams(hash.split("?")[1] || "");
  const mode = ["person", "page", "shift"].includes(q.get("mode")) ? q.get("mode") : "person";
  return { mode, ids: (q.get("ids") || "").split(",").filter(Boolean).slice(0, MAX), from: q.get("from") || "", to: q.get("to") || "", team: q.get("team") || "" };
}
export function deepHash({ mode, ids, from, to, team }) {
  const q = new URLSearchParams({ mode, ids: (ids || []).join(","), from: from || "", to: to || "" });
  if (team) q.set("team", team);
  return "#deep?" + q.toString();
}

function Accuracy({ hourlyShare }) {
  if (hourlyShare == null) return null;
  const h = Math.round(hourlyShare * 100);
  return (
    <span className={"deep-acc" + (h >= 50 ? " good" : "")} title="ลีดของแต่ละคนคำนวณจากลีดรายชั่วโมงตามกะที่เข้า (ถ้ามี) หรือแบ่งเท่ากันระหว่างแอดมินที่ดูเพจวันนั้น">
      <Info size={12} /> ลีดตามเวลาจริง {h}% · แบ่งเท่ากัน (ประมาณ) {100 - h}%
    </span>
  );
}

export function Tiles({ items }) {
  return (
    <div className="dash-tiles">
      {items.map((t) => (
        <div key={t.k} className="dash-tile"><div className="dash-tile-k">{t.k}</div><div className="dash-tile-v">{t.v}</div>{t.s && <div className="dash-tile-s">{t.s}</div>}</div>
      ))}
    </div>
  );
}

export function Chart({ title, sub, h = 260, wide, children }) {
  return (
    <div className="card chart-card" style={wide ? { gridColumn: "1 / -1" } : undefined}>
      <h4 style={{ marginBottom: sub ? 2 : 12 }}>{title}</h4>
      {sub && <p className="muted small" style={{ margin: "0 0 10px" }}>{sub}</p>}
      <div style={{ width: "100%", height: h }}><ResponsiveContainer>{children}</ResponsiveContainer></div>
    </div>
  );
}

const fadedDot = (key) => (props) => {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null || payload[key] == null) return null;
  const low = n(payload.leads) < LOW_LEADS;
  return <circle key={`${key}-${payload.d}`} cx={cx} cy={cy} r={3.2} fill="#0F766E" fillOpacity={low ? 0.22 : 0.9} stroke="none" />;
};

export function ConversionChart({ rows, medianKey, sub }) {
  return (
    <Chart title="Conversion รายวัน" sub={sub || `จุดจาง = วันที่ลีดน้อยกว่า ${LOW_LEADS} (ผันผวนสูง) · เส้นทึบ = เฉลี่ย 7 วัน`}>
      <ComposedChart data={rows} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#EEE" vertical={false} />
        <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
        <YAxis tickFormatter={(v) => `${Math.round(v * 100)}%`} tick={{ fontSize: 11 }} width={42} />
        <Tooltip formatter={(v, name) => [pctS(v), name]} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Line {...NA} dataKey="conv" name="รายวัน" stroke="none" dot={fadedDot("conv")} activeDot={{ r: 4 }} connectNulls={false} legendType="circle" />
        <Line {...NA} dataKey="conv7" name="เฉลี่ย 7 วัน" stroke="#0F766E" strokeWidth={2} dot={false} connectNulls />
        {medianKey && <Line {...NA} dataKey={medianKey} name="ค่ากลางทีม" stroke="#98A2B3" strokeDasharray="4 3" dot={false} connectNulls />}
      </ComposedChart>
    </Chart>
  );
}

export function Donut({ title, data }) {
  const total = data.reduce((s, x) => s + x.value, 0);
  return (
    <div className="card chart-card">
      <h4>{title}</h4>
      <div className="deep-donut">
        <div style={{ width: 200, height: 200 }}>
          <ResponsiveContainer>
            <PieChart><Pie {...NA} data={data} dataKey="value" nameKey="name" innerRadius={52} outerRadius={88} paddingAngle={1}>
              {data.map((x, i) => <Cell key={x.name} fill={x.other ? "#D0D5DD" : COLORS[i % COLORS.length]} />)}
            </Pie><Tooltip formatter={(v) => money(v)} /></PieChart>
          </ResponsiveContainer>
        </div>
        <ul className="deep-legend">
          {data.map((x, i) => (
            <li key={x.name}><i style={{ background: x.other ? "#D0D5DD" : COLORS[i % COLORS.length] }} /><span>{x.name}</span><b>{pctS(div(x.value, total), 0)}</b></li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function topN(list, N = 8) {
  const s = [...list].filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  if (s.length <= N) return s;
  const rest = s.slice(N).reduce((t, x) => t + x.value, 0);
  return [...s.slice(0, N), { name: `อื่นๆ (${s.length - N})`, value: rest, other: true }];
}

/* ---------- single-entity profiles ---------- */
function PersonProfile({ app, id, from, to }) {
  const emp = app.m.employees.find((e) => e.id === id);
  const [d, setD] = useState(null);
  useEffect(() => {
    let off = false; setD(null);
    (async () => {
      const [a, b, c] = await Promise.all([
        fetchAll(() => app.supabase.rpc("deep_person", { p_from: from, p_to: to, p_ids: [id] }).order("work_date")),
        fetchAll(() => app.supabase.rpc("dash_person_daily", { p_from: from, p_to: to, p_team: emp?.team || null }).order("work_date").order("employee_id")),
        fetchAll(() => app.supabase.rpc("report_person_pages", { p_from: from, p_to: to, p_emp: id }).order("bc_sales", { ascending: false })),
      ]);
      if (off) return;
      const err = a.error || b.error || c.error;
      if (err) { app.fail(err); setD({ rows: [], team: [], pages: [] }); return; }
      setD({ rows: a.data, team: b.data, pages: c.data });
    })();
    return () => { off = true; };
  }, [id, from, to]);

  const calc = useMemo(() => {
    if (!d) return null;
    const by = Object.fromEntries(d.rows.map((r) => [r.work_date, r]));
    const teamMed = {};
    const tmp = {};
    d.team.forEach((r) => { if (n(r.est_leads) > 0) (tmp[r.work_date] ||= []).push(n(r.est_orders) / n(r.est_leads)); });
    Object.entries(tmp).forEach(([dt, a]) => { teamMed[dt] = median(a); });
    const list = dates(from, to).map((dt) => {
      const r = by[dt] || {};
      return { d: dt, label: fmtShort(dt), sales: n(r.bc_sales), orders: r.bc_orders == null ? null : n(r.bc_orders), leads: n(r.est_leads), eo: n(r.est_orders),
        leave: !!r.leave_code && !n(r.bc_sales), leaveCode: r.leave_code, shift: r.shift_code, mode: r.work_mode, hl: n(r.hourly_leads) };
    });
    const c7 = roll7(list, (r) => r.leads, (r) => r.eo);
    list.forEach((r, i) => { r.conv = r.leads > 0 ? r.eo / r.leads : null; r.conv7 = c7[i]; r.med = teamMed[r.d] ?? null; r.aov = r.orders ? r.sales / r.orders : null; });
    const S = list.reduce((s, r) => s + r.sales, 0);
    const known = list.filter((r) => r.orders != null);
    const O = known.reduce((s, r) => s + r.orders, 0);
    const Sk = known.reduce((s, r) => s + r.sales, 0);
    const L = list.reduce((s, r) => s + r.leads, 0);
    const EO = list.reduce((s, r) => s + r.eo, 0);
    const H = list.reduce((s, r) => s + r.hl, 0);
    const worked = list.filter((r) => r.sales > 0).length;
    // shift / mode breakdown
    const grp = {};
    list.filter((r) => r.shift || r.sales).forEach((r) => {
      const key = `${r.shift || "ไม่มีกะ"}|${r.mode === "WFH" ? "WFH" : "Onsite"}`;
      const g = (grp[key] ||= { shift: r.shift || "ไม่มีกะ", mode: r.mode === "WFH" ? "WFH" : "Onsite", days: 0, sales: 0, orders: 0, ok: 0, sk: 0, leads: 0, eo: 0 });
      g.days += 1; g.sales += r.sales; g.leads += r.leads; g.eo += r.eo;
      if (r.orders != null) { g.orders += r.orders; g.sk += r.sales; g.ok += 1; }
    });
    return { list, S, O, Sk, L, EO, H, worked, leaveDays: list.filter((r) => r.leaveCode).length, groups: Object.values(grp).sort((a, b) => b.days - a.days) };
  }, [d]);

  if (!d || !calc) return <div className="card muted">กำลังโหลด…</div>;
  const { list } = calc;
  const leaveDays = list.filter((r) => r.leave);
  return (
    <>
      <div className="deep-title">
        <h2>{emp?.nickname || "?"} <span className="muted">{emp?.emp_code} · {[emp?.first_name, emp?.last_name].filter(Boolean).join(" ")} · ทีม {emp?.team || "–"}</span></h2>
        <Accuracy hourlyShare={div(calc.H, calc.L)} />
      </div>
      <Tiles items={[
        { k: "ยอดขาย (BC)", v: money(calc.S), s: `ขายได้ ${calc.worked} วัน · เฉลี่ย ${money(div(calc.S, calc.worked))}/วัน` },
        { k: "ออเดอร์", v: thb(calc.O), s: calc.Sk < calc.S ? "เฉพาะวันที่ไฟล์ BC มีออเดอร์" : undefined },
        { k: "AOV", v: money(div(calc.Sk, calc.O)) },
        { k: "ลีดที่ได้รับ (ประมาณ)", v: thb(calc.L, 0) },
        { k: "Conversion", v: pctS(div(calc.EO, calc.L)) },
        { k: "วันลา / หยุด", v: thb(calc.leaveDays) },
      ]} />
      <div className="grid-2">
        <Chart wide title="ยอดขายและออเดอร์รายวัน" sub="แถบเทา = วันลา/หยุด">
          <ComposedChart data={list} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#EEE" vertical={false} />
            {leaveDays.map((r) => <ReferenceArea key={r.d} x1={r.label} x2={r.label} yAxisId="s" fill="#E4E7EC" fillOpacity={0.6} stroke="none" />)}
            <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
            <YAxis yAxisId="s" tickFormatter={k} tick={{ fontSize: 11 }} width={44} />
            <YAxis yAxisId="o" orientation="right" tick={{ fontSize: 11 }} width={34} />
            <Tooltip formatter={(v, name) => [name === "ยอดขาย" ? money(v) : thb(v), name]} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar {...NA} yAxisId="s" dataKey="sales" name="ยอดขาย" fill="#0F766E" radius={[3, 3, 0, 0]} />
            <Line {...NA} yAxisId="o" dataKey="orders" name="ออเดอร์" stroke="#C98A3A" strokeWidth={2} dot={{ r: 2 }} connectNulls={false} />
          </ComposedChart>
        </Chart>
        <ConversionChart rows={list} medianKey="med" sub={`จุดจาง = วันที่ลีดน้อยกว่า ${LOW_LEADS} · เส้นทึบ = เฉลี่ย 7 วัน · เส้นประ = ค่ากลางของทีม ${emp?.team || ""}`} />
        <Chart title="AOV รายวัน" sub="ยอดขาย ÷ ออเดอร์ (เฉพาะวันที่มีออเดอร์)">
          <LineChart data={list} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#EEE" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
            <YAxis tickFormatter={k} tick={{ fontSize: 11 }} width={44} />
            <Tooltip formatter={(v) => money(v)} />
            <Line {...NA} dataKey="aov" name="AOV" stroke="#3E5C9A" strokeWidth={2} dot={{ r: 2 }} connectNulls={false} />
          </LineChart>
        </Chart>
        <Donut title="สัดส่วนยอดขายตามเพจ" data={topN(d.pages.map((p) => ({ name: p.page_name, value: n(p.bc_sales) })))} />
        <div className="card">
          <h4>แยกตามกะ / WFH / Onsite</h4>
          <SortTable className="tbl">
            <thead><tr><th>กะ</th><th>รูปแบบ</th><th className="num">วัน</th><th className="num">ยอด/วัน</th><th className="num">AOV</th><th className="num">Conv.</th></tr></thead>
            <tbody>{calc.groups.map((g) => (
              <tr key={g.shift + g.mode}><td>{g.shift}</td><td>{g.mode}</td><td className="num">{g.days}</td><td className="num">{money(div(g.sales, g.days))}</td>
                <td className="num">{money(div(g.sk, g.orders))}</td><td className="num">{pctS(div(g.eo, g.leads))}</td></tr>
            ))}</tbody>
          </SortTable>
        </div>
      </div>
      <div className="card">
        <h4>รายเพจ — อัตราปิดการขายเทียบกับค่าเฉลี่ยของเพจ</h4>
        <div className="tbl-wrap deep-scroll">
          <SortTable className="tbl">
            <thead><tr><th>เพจ</th><th className="num">วัน</th><th className="num">ลีด (ประมาณ)</th><th className="num">ออเดอร์</th><th className="num">ยอดขาย</th><th className="num">ปิดการขาย</th><th className="num">เพจเฉลี่ย</th><th className="num">ส่วนต่าง</th></tr></thead>
            <tbody>{d.pages.map((p) => {
              const gap = p.close_rate != null && p.page_close_rate != null ? n(p.close_rate) - n(p.page_close_rate) : null;
              return (
                <tr key={p.page_id}><td>{p.page_name}</td><td className="num">{p.days}</td><td className="num">{thb(p.est_leads, 1)}</td><td className="num">{thb(p.est_orders, 1)}</td>
                  <td className="num">{money(n(p.bc_sales))}</td><td className="num">{p.close_rate == null ? "–" : `${p.close_rate}%`}</td><td className="num">{p.page_close_rate == null ? "–" : `${p.page_close_rate}%`}</td>
                  <td className="num" style={{ color: gap == null ? undefined : gap >= 0 ? "#2F6F5E" : "#C1443B" }}>{gap == null ? "–" : `${gap > 0 ? "+" : ""}${gap.toFixed(1)}`}</td></tr>
              );
            })}</tbody>
          </SortTable>
        </div>
      </div>
    </>
  );
}

function PageProfile({ app, id, from, to }) {
  const pg = app.m.pages.find((p) => p.id === id);
  const emps = useMemo(() => Object.fromEntries(app.m.employees.map((e) => [e.id, e])), [app.m.employees]);
  const [d, setD] = useState(null);
  useEffect(() => {
    let off = false; setD(null);
    (async () => {
      const [a, b, c] = await Promise.all([
        fetchAll(() => app.supabase.rpc("deep_page", { p_from: from, p_to: to, p_ids: [id] }).order("work_date")),
        fetchAll(() => app.supabase.from("sales_bc").select("id,work_date,employee_id,sales").eq("page_id", id).gte("work_date", from).lte("work_date", to).order("id")),
        fetchAll(() => app.supabase.rpc("report_page_people", { p_from: from, p_to: to, p_page: id }).order("bc_sales", { ascending: false })),
      ]);
      if (off) return;
      const err = a.error || b.error || c.error;
      if (err) { app.fail(err); setD({ rows: [], bc: [], people: [] }); return; }
      setD({ rows: a.data, bc: b.data, people: c.data });
    })();
    return () => { off = true; };
  }, [id, from, to]);

  const calc = useMemo(() => {
    if (!d) return null;
    const by = Object.fromEntries(d.rows.map((r) => [r.work_date, r]));
    const list = dates(from, to).map((dt) => {
      const r = by[dt] || {};
      const o = r.bc_orders != null ? n(r.bc_orders) : r.orders != null ? n(r.orders) : 0;
      return { d: dt, label: fmtShort(dt), leads: n(r.leads), orders: o, bcOrders: r.bc_orders == null ? null : n(r.bc_orders), sales: n(r.bc_sales), hourly: !!r.hourly, has: !!by[dt] };
    });
    const c7 = roll7(list, (r) => r.leads, (r) => r.orders);
    list.forEach((r, i) => { r.conv = r.leads > 0 ? r.orders / r.leads : null; r.conv7 = c7[i]; r.aov = r.bcOrders ? r.sales / r.bcOrders : null; });
    // stacked sales per admin (top 6 + others)
    const tot = {};
    d.bc.forEach((s) => { if (s.employee_id) tot[s.employee_id] = (tot[s.employee_id] || 0) + n(s.sales); });
    const top = Object.entries(tot).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([eid]) => eid);
    const stackKeys = top.map((eid) => ({ key: "e_" + eid, name: emps[eid]?.nickname || "?" }));
    const idx = Object.fromEntries(list.map((r, i) => [r.d, i]));
    d.bc.forEach((s) => {
      const r = list[idx[s.work_date]]; if (!r) return;
      const key = top.includes(s.employee_id) ? "e_" + s.employee_id : "e_other";
      r[key] = (r[key] || 0) + n(s.sales);
    });
    if (Object.keys(tot).length > 6 || d.bc.some((s) => !s.employee_id)) stackKeys.push({ key: "e_other", name: "อื่นๆ", other: true });
    // weekday
    const wd = TH_DOW.map((name) => ({ name, leads: 0, days: 0 }));
    list.filter((r) => r.has).forEach((r) => { const w = wd[dowOf(r.d)]; w.leads += r.leads; w.days += 1; });
    wd.forEach((w) => { w.avg = w.days ? w.leads / w.days : 0; });
    const L = list.reduce((s, r) => s + r.leads, 0);
    const O = list.reduce((s, r) => s + r.orders, 0);
    const S = list.reduce((s, r) => s + r.sales, 0);
    const known = list.filter((r) => r.bcOrders != null);
    const days = list.filter((r) => r.has).length;
    return { list, stackKeys, wd: [...wd.slice(1), wd[0]], L, O, S, aov: div(known.reduce((s, r) => s + r.sales, 0), known.reduce((s, r) => s + r.bcOrders, 0)), days, hourlyDays: list.filter((r) => r.hourly).length };
  }, [d]);

  if (!d || !calc) return <div className="card muted">กำลังโหลด…</div>;
  return (
    <>
      <div className="deep-title">
        <h2>{pg?.name || "?"} <span className="muted">{pg?.jst_name ? `${pg.jst_name} · ` : ""}ทีม {pg?.team || "–"}</span></h2>
        <Accuracy hourlyShare={div(calc.hourlyDays, calc.days)} />
      </div>
      <Tiles items={[
        { k: "ลีด", v: thb(calc.L), s: `${calc.days} วันที่มีข้อมูล · เฉลี่ย ${thb(div(calc.L, calc.days) || 0, 1)}/วัน` },
        { k: "ออเดอร์", v: thb(calc.O) },
        { k: "Conversion", v: pctS(div(calc.O, calc.L)) },
        { k: "ยอดขาย (BC)", v: money(calc.S) },
        { k: "AOV", v: money(calc.aov) },
        { k: "แอดมินที่ขาย", v: thb(d.people.length) },
      ]} />
      <div className="grid-2">
        <Chart wide title="ลีด · ออเดอร์ · ยอดขาย รายวัน">
          <ComposedChart data={calc.list} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#EEE" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
            <YAxis yAxisId="c" tick={{ fontSize: 11 }} width={40} />
            <YAxis yAxisId="s" orientation="right" tickFormatter={k} tick={{ fontSize: 11 }} width={44} />
            <Tooltip formatter={(v, name) => [name === "ยอดขาย" ? money(v) : thb(v), name]} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar {...NA} yAxisId="c" dataKey="leads" name="ลีด" fill="#9FC9C3" radius={[3, 3, 0, 0]} />
            <Line {...NA} yAxisId="c" dataKey="orders" name="ออเดอร์" stroke="#C98A3A" strokeWidth={2} dot={{ r: 2 }} />
            <Line {...NA} yAxisId="s" dataKey="sales" name="ยอดขาย" stroke="#1B2A4C" strokeWidth={2} dot={false} />
          </ComposedChart>
        </Chart>
        <ConversionChart rows={calc.list} />
        <Chart title="AOV รายวัน" sub="ยอดขาย BC ÷ ออเดอร์ BC">
          <LineChart data={calc.list} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#EEE" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
            <YAxis tickFormatter={k} tick={{ fontSize: 11 }} width={44} />
            <Tooltip formatter={(v) => money(v)} />
            <Line {...NA} dataKey="aov" name="AOV" stroke="#3E5C9A" strokeWidth={2} dot={{ r: 2 }} connectNulls={false} />
          </LineChart>
        </Chart>
        <Chart wide title="ยอดขายรายวันแยกตามแอดมิน" sub="6 คนที่ขายได้มากที่สุด">
          <BarChart data={calc.list} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#EEE" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
            <YAxis tickFormatter={k} tick={{ fontSize: 11 }} width={44} />
            <Tooltip formatter={(v) => money(v)} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {calc.stackKeys.map((s, i) => <Bar {...NA} key={s.key} dataKey={s.key} name={s.name} stackId="a" fill={s.other ? "#D0D5DD" : COLORS[i % COLORS.length]} />)}
          </BarChart>
        </Chart>
        <Chart title="ลีดเฉลี่ยตามวันในสัปดาห์">
          <BarChart data={calc.wd} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#EEE" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 12 }} />
            <YAxis tick={{ fontSize: 11 }} width={40} />
            <Tooltip formatter={(v) => thb(v, 1)} />
            <Bar {...NA} dataKey="avg" name="ลีด/วัน" fill="#0F766E" radius={[3, 3, 0, 0]} />
          </BarChart>
        </Chart>
        <div className="card">
          <h4>แอดมินในเพจนี้</h4>
          <div className="tbl-wrap deep-scroll">
            <SortTable className="tbl">
              <thead><tr><th>แอดมิน</th><th className="num">วัน</th><th className="num">ลีด (ประมาณ)</th><th className="num">ยอดขาย</th><th className="num">ปิดการขาย</th><th className="num">ดัชนี</th></tr></thead>
              <tbody>{d.people.map((p) => (
                <tr key={p.employee_id}><td>{p.nickname} <span className="muted small">{p.emp_code}</span></td><td className="num">{p.days}</td><td className="num">{thb(p.est_leads, 1)}</td>
                  <td className="num">{money(n(p.bc_sales))}</td><td className="num">{p.close_rate == null ? "–" : `${p.close_rate}%`}</td><td className="num">{p.perf_index ?? "–"}</td></tr>
              ))}</tbody>
            </SortTable>
          </div>
        </div>
      </div>
    </>
  );
}

function ShiftProfile({ app, code, from, to, team }) {
  const shift = app.m.shifts.find((s) => s.code === code);
  const allCodes = useMemo(() => app.m.shifts.filter((s) => s.start_time).map((s) => s.code), [app.m.shifts]);
  const [d, setD] = useState(null);
  useEffect(() => {
    let off = false; setD(null);
    (async () => {
      const t = team || null;
      const [a, b, c] = await Promise.all([
        fetchAll(() => app.supabase.rpc("deep_shift", { p_from: from, p_to: to, p_codes: allCodes, p_team: t }).order("work_date").order("shift_code")),
        fetchAll(() => app.supabase.rpc("deep_shift_people", { p_from: from, p_to: to, p_code: code, p_team: t }).order("bc_sales", { ascending: false }).order("employee_id")),
        app.supabase.rpc("lead_hours", { p_from: from, p_to: to, p_team: t }),
      ]);
      if (off) return;
      const err = a.error || b.error || c.error;
      if (err) { app.fail(err); setD({ rows: [], people: [], hours: [] }); return; }
      setD({ rows: a.data, people: b.data, hours: c.data || [] });
    })();
    return () => { off = true; };
  }, [code, from, to, team, allCodes]);

  const calc = useMemo(() => {
    if (!d) return null;
    const mine = d.rows.filter((r) => r.shift_code === code);
    const by = Object.fromEntries(mine.map((r) => [r.work_date, r]));
    const list = dates(from, to).map((dt) => {
      const r = by[dt];
      const pd = r ? n(r.person_days) : 0;
      return { d: dt, label: fmtShort(dt), staff: pd, sales: r ? n(r.bc_sales) : 0, spd: pd ? n(r?.bc_sales) / pd : null,
        aov: r && r.bc_orders ? n(r.bc_sales) / n(r.bc_orders) : null, leads: r ? n(r.est_leads) : 0, eo: r ? n(r.est_orders) : 0 };
    });
    const c7 = roll7(list, (r) => r.leads, (r) => r.eo);
    list.forEach((r, i) => { r.conv = r.leads > 0 ? r.eo / r.leads : null; r.conv7 = c7[i]; });
    // all shifts in this team: summary + weekday heat
    const sh = {};
    d.rows.forEach((r) => {
      const g = (sh[r.shift_code] ||= { code: r.shift_code, pd: 0, wfh: 0, sales: 0, orders: 0, okd: 0, sk: 0, leads: 0, eo: 0, wd: TH_DOW.map(() => ({ s: 0, pd: 0 })) });
      g.pd += n(r.person_days); g.wfh += n(r.wfh_days); g.sales += n(r.bc_sales); g.leads += n(r.est_leads); g.eo += n(r.est_orders);
      if (r.bc_orders != null) { g.orders += n(r.bc_orders); }
      const w = g.wd[dowOf(r.work_date)]; w.s += n(r.bc_sales); w.pd += n(r.person_days);
    });
    const shifts = Object.values(sh).filter((g) => g.pd > 0).sort((a, b) => allCodes.indexOf(a.code) - allCodes.indexOf(b.code));
    const me = sh[code] || { pd: 0, wfh: 0, sales: 0, orders: 0, leads: 0, eo: 0 };
    const H = mine.reduce((s, r) => s + n(r.hourly_leads), 0);
    const wdOrder = [1, 2, 3, 4, 5, 6, 0];
    const maxCell = Math.max(1, ...shifts.flatMap((g) => g.wd.map((w) => (w.pd ? w.s / w.pd : 0))));
    return { list, shifts, me, H, wdOrder, maxCell };
  }, [d]);

  if (!d || !calc) return <div className="card muted">กำลังโหลด…</div>;
  const { me } = calc;
  const wfhShare = div(me.wfh, me.pd);
  const hasHours = d.hours.some((h) => n(h.days) > 0);
  return (
    <>
      <div className="deep-title">
        <h2>กะ {code} <span className="muted">{shift?.name || ""} · {team ? `ทีม ${team}` : "ทุกทีม"}</span></h2>
        <Accuracy hourlyShare={div(calc.H, me.leads)} />
      </div>
      {wfhShare != null && wfhShare >= 0.5 && <div className="banner-warn small">กะนี้ส่วนใหญ่เป็น WFH ({pctS(wfhShare, 0)} ของคน-วัน) — เวลาเทียบกับกะอื่นให้คำนึงถึงรูปแบบการทำงานด้วย</div>}
      <Tiles items={[
        { k: "คน-วัน", v: thb(me.pd), s: `WFH ${pctS(wfhShare, 0)}` },
        { k: "ยอดขาย / คน-วัน", v: money(div(me.sales, me.pd)) },
        { k: "ออเดอร์ / คน-วัน", v: me.orders ? thb(div(me.orders, me.pd), 1) : "–" },
        { k: "AOV", v: money(div(me.sales, me.orders)) },
        { k: "Conversion", v: pctS(div(me.eo, me.leads)) },
        { k: "ยอดขายรวม", v: money(me.sales) },
      ]} />
      <div className="grid-2">
        <Chart wide title="จำนวนคนในกะ vs ยอดขายต่อคน-วัน">
          <ComposedChart data={calc.list} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#EEE" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
            <YAxis yAxisId="s" tickFormatter={k} tick={{ fontSize: 11 }} width={44} />
            <YAxis yAxisId="n" orientation="right" allowDecimals={false} tick={{ fontSize: 11 }} width={30} />
            <Tooltip formatter={(v, name) => [name === "คนในกะ" ? thb(v) : money(v), name]} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar {...NA} yAxisId="s" dataKey="spd" name="ยอด/คน-วัน" fill="#0F766E" radius={[3, 3, 0, 0]} />
            <Line {...NA} yAxisId="n" dataKey="staff" name="คนในกะ" stroke="#C98A3A" strokeWidth={2} dot={{ r: 2 }} />
          </ComposedChart>
        </Chart>
        <ConversionChart rows={calc.list} />
        <Chart title="AOV รายวัน">
          <LineChart data={calc.list} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#EEE" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
            <YAxis tickFormatter={k} tick={{ fontSize: 11 }} width={44} />
            <Tooltip formatter={(v) => money(v)} />
            <Line {...NA} dataKey="aov" name="AOV" stroke="#3E5C9A" strokeWidth={2} dot={{ r: 2 }} connectNulls={false} />
          </LineChart>
        </Chart>
      </div>
      <div className="card">
        <h4>เทียบทุกกะ{team ? ` ในทีม ${team}` : ""} — ยอดขายต่อคน-วัน ตามวันในสัปดาห์</h4>
        <div className="tbl-wrap deep-scroll">
          <SortTable className="tbl deep-heat">
            <thead><tr><th>กะ</th><th className="num">คน-วัน</th><th className="num">WFH</th><th className="num">ยอด/คน-วัน</th><th className="num">AOV</th><th className="num">Conv.</th>
              {calc.wdOrder.map((w) => <th key={w} className="num">{TH_DOW[w]}</th>)}</tr></thead>
            <tbody>{calc.shifts.map((g) => (
              <tr key={g.code} className={g.code === code ? "deep-row-on" : undefined}>
                <td><b>{g.code}</b></td><td className="num">{thb(g.pd)}</td><td className="num">{pctS(div(g.wfh, g.pd), 0)}</td><td className="num">{money(div(g.sales, g.pd))}</td>
                <td className="num">{money(div(g.sales, g.orders))}</td><td className="num">{pctS(div(g.eo, g.leads))}</td>
                {calc.wdOrder.map((w) => { const c = g.wd[w]; const v = c.pd ? c.s / c.pd : null; return (
                  <td key={w} className="num" style={{ background: v == null ? undefined : `rgba(15,118,110,${(0.08 + 0.5 * v / calc.maxCell).toFixed(2)})` }}>{v == null ? "–" : k(v)}</td>
                ); })}
              </tr>
            ))}</tbody>
          </SortTable>
        </div>
      </div>
      <div className="grid-2">
        <div className="card">
          <h4>อันดับในกะ {code}</h4>
          <p className="muted small" style={{ margin: "0 0 8px" }}>นับเฉพาะวันที่อยู่กะนี้</p>
          <div className="tbl-wrap deep-scroll">
            <SortTable className="tbl">
              <thead><tr><th>#</th><th>แอดมิน</th><th className="num">วัน</th><th className="num">WFH</th><th className="num">ยอด/วัน</th><th className="num">AOV</th><th className="num">Conv.</th></tr></thead>
              <tbody>{d.people.map((p, i) => (
                <tr key={p.employee_id}><td>{i + 1}</td><td>{p.nickname} <span className="muted small">{p.emp_code}</span></td><td className="num">{p.days}</td><td className="num">{p.wfh_days}</td>
                  <td className="num">{money(div(n(p.bc_sales), p.days))}</td><td className="num">{money(div(n(p.bc_sales), n(p.bc_orders)))}</td><td className="num">{pctS(div(n(p.est_orders), n(p.est_leads)))}</td></tr>
              ))}</tbody>
            </SortTable>
          </div>
        </div>
        {hasHours ? (
          <Chart title="ลีดรายชั่วโมง vs คนที่อยู่ในกะ" sub={`เฉลี่ยต่อวัน จาก ${d.hours[0]?.days || 0} วันที่มีลีดรายชั่วโมง`}>
            <ComposedChart data={d.hours.map((h) => ({ ...h, label: String(h.hour).padStart(2, "0") }))} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#EEE" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis yAxisId="l" tick={{ fontSize: 11 }} width={40} />
              <YAxis yAxisId="n" orientation="right" tick={{ fontSize: 11 }} width={30} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar {...NA} yAxisId="l" dataKey="leads_per_day" name="ลีด/วัน" fill="#9FC9C3" />
              <Line {...NA} yAxisId="n" dataKey="staff_per_day" name="คนในกะ" stroke="#C98A3A" strokeWidth={2} dot={false} />
            </ComposedChart>
          </Chart>
        ) : (
          <div className="card"><h4>ลีดรายชั่วโมง vs คนที่อยู่ในกะ</h4><p className="muted">ยังไม่มีลีดรายชั่วโมงในช่วงนี้ — เมื่อไฟล์แคมเปญมีคอลัมน์ "ชั่วโมง/เวลา" กราฟนี้จะแสดงเอง</p></div>
        )}
      </div>
    </>
  );
}

/* ---------- comparison (2–5) ---------- */
function Compare({ app, mode, ids, from, to, team, labelOf }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    let off = false; setRows(null);
    (async () => {
      const q = mode === "person" ? () => app.supabase.rpc("deep_person", { p_from: from, p_to: to, p_ids: ids }).order("work_date").order("employee_id")
        : mode === "page" ? () => app.supabase.rpc("deep_page", { p_from: from, p_to: to, p_ids: ids }).order("work_date").order("page_id")
          : () => app.supabase.rpc("deep_shift", { p_from: from, p_to: to, p_codes: ids, p_team: team || null }).order("work_date").order("shift_code");
      const { data, error } = await fetchAll(q);
      if (off) return;
      if (error) { app.fail(error); setRows([]); return; }
      setRows(data);
    })();
    return () => { off = true; };
  }, [mode, ids.join(","), from, to, team]);

  const calc = useMemo(() => {
    if (!rows) return null;
    const keyOf = (r) => (mode === "person" ? r.employee_id : mode === "page" ? r.page_id : r.shift_code);
    const days = dates(from, to);
    const per = ids.map((id) => {
      const by = Object.fromEntries(rows.filter((r) => keyOf(r) === id).map((r) => [r.work_date, r]));
      const list = days.map((dt) => {
        const r = by[dt];
        if (!r) return { d: dt, sales: 0, leads: 0, o: 0, orders: null, units: 0 };
        if (mode === "person") return { d: dt, sales: n(r.bc_sales), leads: n(r.est_leads), o: n(r.est_orders), orders: r.bc_orders == null ? null : n(r.bc_orders), units: n(r.bc_sales) > 0 ? 1 : 0, hl: n(r.hourly_leads) };
        if (mode === "page") { const o = r.bc_orders != null ? n(r.bc_orders) : n(r.orders); return { d: dt, sales: n(r.bc_sales), leads: n(r.leads), o, orders: r.bc_orders == null ? null : n(r.bc_orders), units: 1, hl: r.hourly ? n(r.leads) : 0 }; }
        return { d: dt, sales: n(r.bc_sales), leads: n(r.est_leads), o: n(r.est_orders), orders: r.bc_orders == null ? null : n(r.bc_orders), units: n(r.person_days), hl: n(r.hourly_leads) };
      });
      const c7 = roll7(list, (r) => r.leads, (r) => r.o);
      let cum = 0;
      list.forEach((r, i) => { cum += r.sales; r.cum = cum; r.c7 = c7[i]; r.aov = r.orders ? r.sales / r.orders : null; r.day = mode === "shift" ? (r.units ? r.sales / r.units : null) : (r.units ? r.sales : null); });
      const S = list.reduce((s, r) => s + r.sales, 0);
      const U = list.reduce((s, r) => s + r.units, 0);
      const L = list.reduce((s, r) => s + r.leads, 0);
      const O = list.reduce((s, r) => s + r.o, 0);
      const known = list.filter((r) => r.orders != null);
      const HL = list.reduce((s, r) => s + (r.hl || 0), 0);
      return { id, name: labelOf(id), list, S, U, L, O, aov: div(known.reduce((s, r) => s + r.sales, 0), known.reduce((s, r) => s + r.orders, 0)), hourly: div(HL, L) };
    });
    const chart = days.map((dt, i) => {
      const o = { d: dt, label: fmtShort(dt) };
      per.forEach((p, j) => { const r = p.list[i]; o[`day${j}`] = r.day; o[`c7${j}`] = r.c7; o[`aov${j}`] = r.aov; o[`cum${j}`] = r.cum; });
      return o;
    });
    return { per, chart };
  }, [rows]);

  if (!calc) return <div className="card muted">กำลังโหลด…</div>;
  const unitWord = mode === "shift" ? "คน-วัน" : mode === "page" ? "วันที่มีข้อมูล" : "วันที่ขายได้";
  const lines = (prefix, fmtV) => (
    <LineChart data={calc.chart} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
      <CartesianGrid stroke="#EEE" vertical={false} />
      <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
      <YAxis tickFormatter={fmtV === "pct" ? (v) => `${Math.round(v * 100)}%` : k} tick={{ fontSize: 11 }} width={44} />
      <Tooltip formatter={(v, name) => [fmtV === "pct" ? pctS(v) : money(v), name]} />
      <Legend wrapperStyle={{ fontSize: 12 }} />
      {calc.per.map((p, j) => <Line {...NA} key={p.id} dataKey={`${prefix}${j}`} name={p.name} stroke={COLORS[j]} strokeWidth={2} dot={false} connectNulls={prefix !== "aov"} />)}
    </LineChart>
  );
  return (
    <>
      <div className="card">
        <h4>สรุปเปรียบเทียบ</h4>
        <div className="tbl-wrap deep-scroll">
          <SortTable className="tbl">
            <thead><tr><th>{mode === "person" ? "แอดมิน" : mode === "page" ? "เพจ" : "กะ"}</th><th className="num">{unitWord}</th><th className="num">ยอดขาย</th>
              <th className="num">{mode === "shift" ? "ยอด/คน-วัน" : "ยอด/วัน"}</th><th className="num">ลีด{mode === "page" ? "" : " (ประมาณ)"}</th><th className="num">Conversion</th><th className="num">AOV</th><th className="num">ลีดตามเวลาจริง</th></tr></thead>
            <tbody>{calc.per.map((p, j) => (
              <tr key={p.id}><td><i className="deep-sw" style={{ background: COLORS[j] }} />{p.name}</td><td className="num">{thb(p.U)}</td><td className="num">{money(p.S)}</td>
                <td className="num">{money(div(p.S, p.U))}</td><td className="num">{thb(p.L, 0)}</td><td className="num">{pctS(div(p.O, p.L))}</td><td className="num">{money(p.aov)}</td>
                <td className="num">{p.hourly == null ? "–" : pctS(p.hourly, 0)}</td></tr>
            ))}</tbody>
          </SortTable>
        </div>
      </div>
      <div className="grid-2">
        <Chart title={mode === "shift" ? "ยอดขายต่อคน-วัน" : "ยอดขายรายวัน"}>{lines("day")}</Chart>
        <Chart title="Conversion (เฉลี่ย 7 วัน)" sub="ใช้ค่าเฉลี่ย 7 วันเพื่อให้เทียบกันได้ ไม่ผันผวนตามวันที่ลีดน้อย">{lines("c7", "pct")}</Chart>
        <Chart title="AOV รายวัน">{lines("aov")}</Chart>
        <Chart title="ยอดขายสะสม">{lines("cum")}</Chart>
      </div>
    </>
  );
}

/* ---------- screen ---------- */
export default function DeepDive({ app }) {
  const init = parseDeepHash(window.location.hash) || {};
  const [mode, setMode] = useState(init.mode || "person");
  const [ids, setIds] = useState(init.ids || []);
  const [from, setFrom] = useState(init.from || monthStart(todayIso()));
  const [to, setTo] = useState(init.to || todayIso());
  const [team, setTeam] = useState(init.team || "");
  const [teamTouched, setTeamTouched] = useState(!!init.team);
  const [copied, setCopied] = useState(false);

  // follow links opened while this screen is already showing
  useEffect(() => {
    const on = () => {
      const h = parseDeepHash(window.location.hash); if (!h) return;
      setMode(h.mode); setIds(h.ids); if (h.from) setFrom(h.from); if (h.to) setTo(h.to); setTeam(h.team); setTeamTouched(!!h.team);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // keep the address bar in step so the view can be shared as a link
  useEffect(() => {
    const h = deepHash({ mode, ids, from, to, team: mode === "shift" ? team : "" });
    if (window.location.hash !== h) window.history.replaceState(null, "", window.location.pathname + window.location.search + h);
  }, [mode, ids, from, to, team]);

  // shift mode: compare within the team that mostly works the first chosen shift
  useEffect(() => {
    if (mode !== "shift" || !ids.length || teamTouched) return;
    let off = false;
    (async () => {
      const { data } = await app.supabase.rpc("deep_shift_people", { p_from: from, p_to: to, p_code: ids[0], p_team: null });
      if (off || !data?.length) return;
      const cnt = {};
      data.forEach((p) => { if (p.team) cnt[p.team] = (cnt[p.team] || 0) + n(p.days); });
      const best = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
      if (best) setTeam(best[0]);
    })();
    return () => { off = true; };
  }, [mode, ids[0], from, to, teamTouched]);

  const options = useMemo(() => {
    if (mode === "person") return app.m.employees.map((e) => ({ value: e.id, label: `${e.nickname || "?"} · ${e.emp_code || ""}`, code: e.emp_code,
      search: [e.nickname, e.first_name, e.last_name, e.full_name, e.emp_code, e.team].filter(Boolean).join(" ") }));
    if (mode === "page") return app.m.pages.map((p) => ({ value: p.id, label: p.name, search: [p.name, p.jst_name, p.team].filter(Boolean).join(" ") }));
    return app.m.shifts.filter((s) => s.start_time).map((s) => ({ value: s.code, label: `${s.code} · ${s.name}`, code: s.code, search: `${s.code} ${s.name}` }));
  }, [mode, app.m]);
  const avail = options.filter((o) => !ids.includes(o.value));
  const labelOf = (id) => {
    if (mode === "person") { const e = app.m.employees.find((x) => x.id === id); return e ? `${e.nickname || "?"} ${e.emp_code || ""}`.trim() : "?"; }
    if (mode === "page") return app.m.pages.find((x) => x.id === id)?.name || "?";
    return id;
  };
  const switchMode = (m) => { setMode(m); setIds([]); setTeamTouched(false); setTeam(""); };
  const add = (v) => { if (v && !ids.includes(v) && ids.length < MAX) setIds([...ids, v]); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { app.flash("คัดลอกลิงก์จากแถบที่อยู่ของเบราว์เซอร์ได้เลย"); }
  };
  const valid = from && to && from <= to;

  return (
    <section>
      <PageHead title="รายงานเชิงลึก" sub="ดูโปรไฟล์ทีละ 1 รายการ หรือเลือก 2–5 รายการเพื่อเปรียบเทียบ">
        <button className="btn-ghost" onClick={copy} disabled={!ids.length}><Link2 size={14} /> {copied ? "คัดลอกแล้ว" : "คัดลอกลิงก์"}</button>
      </PageHead>
      <div className="card deep-bar">
        <div className="filter-bar">
          <Field label="ดูราย" plain><Seg value={mode} onChange={switchMode} options={[{ value: "person", label: "คน" }, { value: "page", label: "เพจ" }, { value: "shift", label: "กะ" }]} /></Field>
          <Field label={`เลือก${mode === "person" ? "พนักงาน" : mode === "page" ? "เพจ" : "กะ"} (สูงสุด ${MAX})`} plain>
            <div className="deep-pick">
              <SearchSelect value="" onChange={add} options={avail} ariaLabel="เลือกรายการ"
                placeholder={ids.length >= MAX ? `เลือกครบ ${MAX} แล้ว` : mode === "person" ? "ค้นหา ชื่อเล่น / ชื่อ-นามสกุล / รหัส" : mode === "page" ? "ค้นหาชื่อเพจ" : "ค้นหากะ"} />
            </div>
          </Field>
          <div className="field date-range-group"><span>ช่วงวันที่</span>
            <div className="date-range"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><span className="date-range-sep">ถึง</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          </div>
          {mode === "shift" && (
            <Field label="ทีม">
              <select value={team} onChange={(e) => { setTeam(e.target.value); setTeamTouched(true); }}>
                <option value="">ทุกทีม</option>
                {app.m.teams.map((t) => <option key={t.code} value={t.code}>{t.name || t.code}</option>)}
              </select>
            </Field>
          )}
        </div>
        {ids.length > 0 && (
          <div className="chip-row">
            {ids.map((id, j) => (
              <span key={id} className="deep-chip" style={{ borderColor: ids.length > 1 ? COLORS[j] : undefined }}>
                {ids.length > 1 && <i className="deep-sw" style={{ background: COLORS[j] }} />}{labelOf(id)}
                <button type="button" aria-label="เอาออก" onClick={() => setIds(ids.filter((x) => x !== id))}><X size={12} /></button>
              </span>
            ))}
            {ids.length > 1 && <button type="button" className="sidebar-link-btn" onClick={() => setIds([])}>ล้างทั้งหมด</button>}
          </div>
        )}
      </div>
      {!valid ? <div className="card muted">เลือกช่วงวันที่ให้ถูกต้อง</div>
        : !ids.length ? <div className="card muted deep-empty">เลือก{mode === "person" ? "พนักงาน" : mode === "page" ? "เพจ" : "กะ"}ด้านบน — 1 รายการจะแสดงโปรไฟล์เต็ม, 2–5 รายการจะแสดงกราฟเปรียบเทียบซ้อนกัน</div>
          : ids.length > 1 ? <Compare app={app} mode={mode} ids={ids} from={from} to={to} team={team} labelOf={labelOf} />
            : mode === "person" ? <PersonProfile key={ids[0]} app={app} id={ids[0]} from={from} to={to} />
              : mode === "page" ? <PageProfile key={ids[0]} app={app} id={ids[0]} from={from} to={to} />
                : <ShiftProfile key={ids[0]} app={app} code={ids[0]} from={from} to={to} team={team} />}
    </section>
  );
}
