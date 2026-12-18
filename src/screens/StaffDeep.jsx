// แอปพนักงาน: วิเคราะห์เชิงลึกของฉัน + กระดานอันดับในทีม (ไม่มียอดขายของคนอื่น และไม่มีเลเวล/ยศ)
import { useState, useEffect, useMemo } from "react";
import { ResponsiveContainer, ComposedChart, BarChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Cell, ReferenceLine } from "recharts";
import { TrendingUp as Climb } from "lucide-react";
import { thb, todayIso, addDays } from "../lib/helpers";
import { MyLeadDeep } from "./LeadDeep";
import SalesAnalytics from "./SalesAnalytics";

const METRICS = {
  orders_per_day: ["ออเดอร์ต่อวัน", (v) => (v == null ? "–" : (+v).toFixed(1)), "ปิดการขายได้กี่ออเดอร์ต่อวันทำงาน"],
  conversion: ["Conversion", (v) => (v == null ? "–" : `${(+v).toFixed(1)}%`), "ออเดอร์ ÷ สายที่ลูกค้ารับ"],
  basket: ["ยอดต่อออเดอร์", (v) => (v == null ? "–" : `฿${thb(+v)}`), "ยิ่งสูง ยิ่งเสนอขายเพิ่มได้ดี"],
  answered_per_day: ["สายที่ลูกค้ารับต่อวัน", (v) => (v == null ? "–" : (+v).toFixed(1)), "จำนวนลูกค้าที่ได้คุยจริง"],
  calls_per_day: ["โทรออกต่อวัน", (v) => (v == null ? "–" : (+v).toFixed(1)), "ความขยันในการโทร"],
  talk_hours_per_day: ["ชั่วโมงสนทนาต่อวัน", (v) => (v == null ? "–" : (+v).toFixed(2)), "เวลาที่ได้คุยกับลูกค้า"],
};
const ADVICE = {
  orders_per_day: "เพิ่มจำนวนสายที่ได้คุยจริง และโทรลีดที่มีโอกาสสูงก่อน",
  conversion: "ฝึกถามความต้องการให้ชัด รับมือข้อโต้แย้ง และชวนปิดการขายทุกสาย",
  basket: "เสนอสินค้าคู่หรือโปรเซ็ตทุกครั้งที่ลูกค้าตกลงซื้อ",
  answered_per_day: "โทรในช่วงเวลาที่ลูกค้ารับสายบ่อย และโทรซ้ำลีดที่ยังไม่รับ",
  calls_per_day: "วางแผนโทรต่อชั่วโมง ลดเวลาว่างระหว่างสาย",
  talk_hours_per_day: "ยืดบทสนทนาด้วยคำถามปลายเปิด สร้างความสัมพันธ์ก่อนเสนอขาย",
};
const DOW = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

export function MyDeep({ supabase }) {
  const [view, setView] = useState("lead");
  return (
    <div className="sx-stack">
      <div className="sx-row"><div className="seg">{[["lead", "การจัดการลีด (เรียลไทม์)"], ["perf", "ผลงานจากชีตยอดขาย"]].map(([v, l]) => <button key={v} type="button" className={"seg-btn" + (view === v ? " on" : "")} onClick={() => setView(v)}>{l}</button>)}</div></div>
      {view === "lead" ? <MyLeadDeep supabase={supabase} /> : <MyPerfDeep supabase={supabase} />}
    </div>
  );
}

function MyPerfDeep({ supabase }) {
  const t = todayIso();
  const [range, setRange] = useState(30);
  const [cmp, setCmp] = useState(null);
  const [rows, setRows] = useState(null);
  useEffect(() => {
    setCmp(null); setRows(null);
    const from = addDays(t, -range + 1);
    supabase.rpc("my_compare", { p_from: from, p_to: t }).then(({ data }) => setCmp(data || []));
    supabase.rpc("my_tls_rows", { p_from: from, p_to: t }).then(({ data }) => setRows((data || []).filter((r) => r.who === "me")));
  }, [range]);
  const daily = useMemo(() => (rows || []).filter((r) => r.orders != null).sort((a, b) => (a.work_date < b.work_date ? -1 : 1))
    .map((r) => ({ d: `${+r.work_date.slice(8)}/${+r.work_date.slice(5, 7)}`, orders: +r.orders || 0, conv: r.answered ? +((r.orders / r.answered) * 100).toFixed(1) : null, sales: +r.sales || 0 })), [rows]);
  const dow = useMemo(() => {
    const a = DOW.map((l) => ({ l, s: 0, o: 0, n: 0 }));
    for (const r of rows || []) { if (r.orders == null) continue; const i = new Date(r.work_date + "T00:00:00").getDay(); a[i].s += +r.sales || 0; a[i].o += +r.orders || 0; a[i].n += 1; }
    return [1, 2, 3, 4, 5, 6, 0].map((i) => ({ l: a[i].l, avg: a[i].n ? Math.round(a[i].s / a[i].n) : 0, orders: a[i].n ? +(a[i].o / a[i].n).toFixed(1) : 0 }));
  }, [rows]);
  const scored = (cmp || []).filter((c) => c.team_median != null && c.mine != null).map((c) => ({ ...c, gap: c.team_median ? ((c.mine - c.team_median) / Math.abs(c.team_median)) * 100 : 0 }));
  const strong = scored.filter((c) => c.gap >= 5).sort((a, b) => b.gap - a.gap), weak = scored.filter((c) => c.gap <= -5).sort((a, b) => a.gap - b.gap);
  const bestDow = dow.filter((x) => x.avg > 0).sort((a, b) => b.avg - a.avg)[0];
  return (
    <div className="sx-stack">
      <div className="sx-row"><div className="seg">{[[30, "30 วัน"], [60, "60 วัน"], [90, "90 วัน"]].map(([v, l]) => <button key={v} className={"seg-btn" + (range === v ? " on" : "")} onClick={() => setRange(v)}>{l}</button>)}</div></div>
      {!cmp || !rows ? <p className="muted">กำลังโหลด…</p> : <>
        <div className="card"><h4>จุดแข็ง จุดอ่อน เทียบค่ากลางทีม</h4>
          {scored.length ? <>
            <ResponsiveContainer width="100%" height={Math.max(160, scored.length * 36)}>
              <BarChart data={scored.map((c) => ({ name: METRICS[c.metric]?.[0] || c.metric, gap: +c.gap.toFixed(1) }))} layout="vertical" margin={{ left: 10, right: 20 }}>
                <CartesianGrid stroke="#EEF0F3" horizontal={false} /><XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v) => `${v}%`} />
                <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 12 }} /><ReferenceLine x={0} stroke="#9AA3AE" />
                <Tooltip formatter={(v) => [`${v > 0 ? "+" : ""}${v}% จากค่ากลางทีม`, ""]} />
                <Bar isAnimationActive={false} dataKey="gap" radius={3}>{scored.map((c, i) => <Cell key={i} fill={c.gap >= 0 ? "#0F766E" : "#C2410C"} />)}</Bar>
              </BarChart>
            </ResponsiveContainer>
            <table className="rp-tbl"><thead><tr><th>ตัวชี้วัด</th><th className="num">ของฉัน</th><th className="num">ค่ากลางทีม</th><th className="num">อันดับในทีม</th></tr></thead>
              <tbody>{scored.map((c) => { const [l, f] = METRICS[c.metric] || [c.metric, (x) => x]; return <tr key={c.metric}><td>{l}</td><td className="num"><b style={{ color: c.gap >= 0 ? "#0F766E" : "#C2410C" }}>{f(c.mine)}</b></td><td className="num muted">{f(c.team_median)}</td><td className="num">{c.my_rank} / {c.people}</td></tr>; })}</tbody></table>
          </> : <p className="muted small">ยังไม่มีข้อมูลในช่วงนี้</p>}
        </div>
        {(strong.length > 0 || weak.length > 0) && <div className="qa-two">
          <div className="card good-card"><h4>จุดแข็งของคุณ</h4>{strong.length ? strong.map((c) => <p key={c.metric}><b>{METRICS[c.metric]?.[0]}</b> ดีกว่าค่ากลางทีม {c.gap.toFixed(0)}%</p>) : <p className="muted small">ยังไม่มีด้านที่โดดเด่นกว่าทีม</p>}</div>
          <div className="card warn-card"><h4>จุดที่ต้องปรับปรุง</h4>{weak.length ? weak.map((c) => <p key={c.metric}><b>{METRICS[c.metric]?.[0]}</b> ต่ำกว่าค่ากลางทีม {Math.abs(c.gap).toFixed(0)}% · {ADVICE[c.metric]}</p>) : <p className="muted small">ทุกด้านไม่ต่ำกว่าทีม เยี่ยมมาก</p>}</div>
        </div>}
        <div className="card"><h4>ออเดอร์และ Conversion รายวัน</h4>
          {daily.length ? <ResponsiveContainer width="100%" height={230}><ComposedChart data={daily}><CartesianGrid stroke="#EEF0F3" vertical={false} />
            <XAxis dataKey="d" tick={{ fontSize: 10 }} interval="preserveStartEnd" /><YAxis yAxisId="o" tick={{ fontSize: 11 }} width={28} />
            <YAxis yAxisId="c" orientation="right" tick={{ fontSize: 11 }} tickFormatter={(v) => `${v}%`} width={36} />
            <Tooltip /><Bar yAxisId="o" isAnimationActive={false} dataKey="orders" name="ออเดอร์" fill="#0F766E" radius={[3, 3, 0, 0]} />
            <Line yAxisId="c" isAnimationActive={false} dataKey="conv" name="Conversion %" stroke="#C98A3A" dot={false} strokeWidth={2} connectNulls />
          </ComposedChart></ResponsiveContainer> : <p className="muted small">ยังไม่มีข้อมูล</p>}
        </div>
        <div className="card"><h4>ขายดีวันไหนของสัปดาห์ (ยอดเฉลี่ยต่อวัน)</h4>
          <ResponsiveContainer width="100%" height={190}><BarChart data={dow}><CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="l" tick={{ fontSize: 12 }} />
            <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} width={34} /><Tooltip formatter={(v, n) => (n === "avg" ? [`฿${thb(v)}`, "ยอดเฉลี่ย"] : [v, n])} />
            <Bar isAnimationActive={false} dataKey="avg" radius={[3, 3, 0, 0]}>{dow.map((x, i) => <Cell key={i} fill={bestDow && x.l === bestDow.l ? "#0F766E" : "#9FC9C2"} />)}</Bar></BarChart></ResponsiveContainer>
          {bestDow && <p className="small muted">วันที่ขายดีที่สุดของคุณคือวัน{bestDow.l} · ใช้วันนี้โทรลีดสำคัญ</p>}
        </div>
         <div className="deep-sec-h" style={{ marginTop: 12 }}><div><h3>วิเคราะห์ยอดขายเชิงสถิติของคุณ</h3><p className="muted small">แนวโน้ม ความผันผวน วันลา ตีกลับ ค่าคอมคาดการณ์ และเทียบค่ากลางทีม (ไม่แสดงยอดบาทของคนอื่น)</p></div></div>
        <SalesAnalytics supabase={supabase} from={addDays(t, -range + 1)} to={t} staff />
      </>}
      <Leaderboard supabase={supabase} />
    </div>
  );
}

const BOARD = [
  ["orders", "จำนวนออเดอร์", (v) => (v == null ? "–" : thb(v)), true],
  ["pct_target", "% เทียบเป้า", (v) => (v == null ? "–" : `${(+v).toFixed(0)}%`), true],
  ["conversion", "Conversion", (v) => (v == null ? "–" : `${(+v).toFixed(1)}%`), true],
  ["qa_score", "คะแนน QA", (v) => (v == null ? "–" : `${(+v).toFixed(1)}%`), true],
  ["return_rate", "ตีกลับ % ออเดอร์", (v) => (v == null ? "–" : `${(+v).toFixed(1)}%`), false],
  ["return_rate_amt", "ตีกลับ % ยอดเงิน", (v) => (v == null ? "–" : `${(+v).toFixed(1)}%`), false],
];

export function Leaderboard({ supabase, podium = false }) {
  const [period, setPeriod] = useState("month");
  const [key, setKey] = useState("orders");
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { setRows(null); supabase.rpc("my_leaderboard", { p_period: period }).then(({ data, error }) => (error ? setErr(error.message) : setRows(data || []))); }, [period]);
  const def = BOARD.find((b) => b[0] === key), monthOnly = key === "qa_score" || key === "return_rate" || key === "return_rate_amt";
  const list = (rows || []).filter((r) => r[key] != null).sort((a, b) => (def[3] ? b[key] - a[key] : a[key] - b[key]));
  const noData = (rows || []).filter((r) => r[key] == null);
  const meI = list.findIndex((r) => r.is_me), ahead = meI > 0 ? list[meI - 1] : null;
  const gap = ahead ? Math.abs(ahead[key] - list[meI][key]) : null;
  const chase = meI === 0 ? "คุณอยู่อันดับ 1 รักษาไว้!" : ahead ? `ไล่อันดับ ${meI} อีก ${def[2](gap)}${key === "orders" ? " ออเดอร์" : ""}` : "";
  const top = podium ? list.slice(0, 3) : [], rest = podium ? list.slice(3) : list;
  return (
    <div className="card leaderboard"><div className="lb-head"><h4><Climb size={16} /> ไต่อันดับ</h4>{chase && <span className="lb-chase">{chase}</span>}</div>
      <div className="sx-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <div className="seg">{[["day", "วันนี้"], ["month", "เดือนนี้ (สะสม)"]].map(([v, l]) => <button key={v} className={"seg-btn" + (period === v ? " on" : "")} onClick={() => setPeriod(v)}>{l}</button>)}</div>
        <div className="seg wrap">{BOARD.map(([k, l]) => <button key={k} className={"seg-btn" + (key === k ? " on" : "")} onClick={() => setKey(k)}>{l}</button>)}</div>
      </div>
      {err ? <div className="banner-error">{err}</div> : !rows ? <p className="muted">กำลังโหลด…</p> : period === "day" && monthOnly ? <p className="muted small">{def[1]} ดูได้เฉพาะรายเดือน</p> : (
        <>{top.length > 0 && <div className="podium">{[1, 0, 2].filter((i) => top[i]).map((i) => (
          <div key={top[i].emp_code} className={"pod p" + (i + 1) + (top[i].is_me ? " me" : "")}>
            <b>{top[i].nickname}{top[i].is_me ? " (คุณ)" : ""}</b><span>{def[2](top[i][key])}</span><div className="pod-bar">{i + 1}</div>
          </div>))}</div>}
        <ol className="board-list" start={top.length + 1}>
          {rest.map((r, j) => { const i = j + top.length; return (
            <li key={r.emp_code} className={(r.is_me ? "me " : "") + (i < 3 ? `top top${i + 1}` : "")}>
              <span className="board-rank">{i + 1}</span>
              <span className="board-name"><b>{r.nickname}</b> <small className="muted">{r.emp_code}</small>{r.is_me && <em> คุณ</em>}</span>
              <span className="board-val">{def[2](r[key])}</span>
            </li>); })}
          {!list.length && <li className="muted small">ยังไม่มีข้อมูล</li>}
          {noData.length > 0 && list.length > 0 && <li className="muted small board-nodata">ยังไม่มีข้อมูล: {noData.map((r) => r.nickname).join(", ")}</li>}
        </ol></>
      )}
      <p className="muted small">กระดานนี้ไม่แสดงยอดขายของแต่ละคน{period === "day" && (key === "orders" || key === "pct_target") ? " · วันนี้ ข้อมูลดึงจากลีดภายในวัน" : ""}{key.startsWith("return_rate") ? " · ตีกลับยิ่งต่ำยิ่งดี" : ""}</p>
    </div>
  );
}
