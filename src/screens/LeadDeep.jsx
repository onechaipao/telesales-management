// วิเคราะห์การจัดการลีดเชิงลึกแบบเรียลไทม์ (รายคน): ใช้ทั้งแอปพนักงาน (ของฉัน) และหัวหน้า (เปิดดูรายคน)
// ข้อมูล: my_lead_stats / lead_stats_person → { me, detail, team: { median, top, rank, ranked, n }, at }
// พนักงานเห็นยอดเงินของตัวเองเท่านั้น · ค่าทีมเป็นค่ากลาง/อันดับ ไม่มียอดเงินของคนอื่น
import { useState, useEffect, useMemo, useCallback } from "react";
import { ResponsiveContainer, ComposedChart, BarChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Cell, Legend } from "recharts";
import { RefreshCw, ArrowUp, ArrowDown, PhoneCall, AlertTriangle, CheckCircle2, Lightbulb } from "lucide-react";
import { thb, todayIso, addDays } from "../lib/helpers";
import { LEAD_METRICS, leadTips, vsTeam, dur } from "../lib/leadCoach";
import SortTable from "../components/SortTable";

const tm = (t) => (t ? new Date(t).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) : "–");
const ago = (t) => { if (!t) return "ยังไม่มี"; const m = Math.round((Date.now() - new Date(t)) / 60000); return m < 1 ? "เมื่อสักครู่" : m < 60 ? `${m} นาทีที่แล้ว` : `${Math.floor(m / 60)} ชม. ${m % 60} นาทีที่แล้ว`; };
const KIND_ICON = { warn: AlertTriangle, improve: Lightbulb, good: CheckCircle2 };
const KIND_TXT = { warn: "ต้องทำตอนนี้", improve: "จุดที่ควรพัฒนา", good: "จุดแข็ง" };
const PERIOD_KEYS = ["calls_per_day", "contact_rate", "conv", "close_rate", "call_cover", "orders_per_day", "fc_med_min", "fc_1h_pct", "attempts", "recall_gap_h", "cb_kept_pct", "upt", "promo_share", "return_rate"];

// โหลด + รีเฟรชอัตโนมัติทุก 60 วินาที (หยุดตอนแท็บถูกซ่อน)
export function useLeadStats(supabase, rpc, args, deps) {
  const [d, setD] = useState(null); const [err, setErr] = useState("");
  const load = useCallback(() => supabase.rpc(rpc, args).then(({ data, error }) => (error ? setErr(error.message) : (setErr(""), setD(data)))), deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setD(null); load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 60000);
    return () => clearInterval(t);
  }, [load]);
  return { d, err, load };
}

function Cmp({ k, me, team }) {
  const m = LEAD_METRICS[k], v = vsTeam(k, me, team), r = team?.rank?.[k], of = team?.ranked?.[k];
  const Icon = v == null ? null : v >= 0 ? ArrowUp : ArrowDown;
  return (
    <div className="sx-tile" title={m.hint}>
      <span>{m.label}</span><b>{m.fmt(me?.[k])}</b>
      <small className="ld-cmp">ทีม {m.fmt(team?.median?.[k])} · ดี {m.fmt(team?.top?.[k])}
        {Icon && <span className={v >= 0 ? " up" : " down"}> <Icon size={11} />{Math.abs(v * 100) >= 1 ? `${Math.round(Math.abs(v * 100))}%` : ""}</span>}
        {r ? ` · อันดับ ${r}/${of}` : ""}</small>
    </div>
  );
}

export function LeadDeepView({ data, showBaht = true, onRefresh, range, setRange, who = "ของฉัน" }) {
  const me = data?.me || {}, det = data?.detail || {}, team = data?.team || {};
  const tips = useMemo(() => leadTips({ me, team, detail: det }), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const hours = useMemo(() => (det.hours || []).filter((h) => +h.calls > 0 || (+h.h >= 8 && +h.h <= 21)).map((h) => ({ ...h, rate: +h.calls ? Math.round((100 * +h.contacts) / +h.calls) : null })), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const days = useMemo(() => (det.days || []).map((x) => ({ ...x, l: `${+x.d.slice(8)}/${+x.d.slice(5, 7)}`, rate: +x.calls ? Math.round((100 * +x.contacts) / +x.calls) : null })), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const fc = det.first_call || {};
  const fcRows = [["≤30 นาที", fc.m30], ["30–60 นาที", fc.h1], ["1–4 ชม.", fc.h4], ["4–24 ชม.", fc.d1], ["เกิน 1 วัน", fc.d1p], ["ยังไม่โทร", fc.never]].map(([l, n]) => ({ l, n: +n || 0 }));
  const age = det.age || {};
  const ageRows = [["วันนี้", age.d0], ["1–3 วัน", age.d1_3], ["4–7 วัน", age.d4_7], ["8 วันขึ้นไป", age.d8]].map(([l, n]) => ({ l, n: +n || 0 }));
  const funnel = [["ลีดที่ได้รับ", me.assigned], ["โทรแล้ว", me.c_called], ["ได้คุย", me.c_contacted], ["ขายได้", me.c_sold]].map(([l, n]) => ({ l, n: +n || 0 }));
  const fmax = Math.max(1, funnel[0].n);
  const outcomes = (det.outcomes || []).slice(0, 12);
  if (!data) return <p className="muted">กำลังโหลด…</p>;
  const prodCols = [
    { key: "name", label: "สินค้า", render: (p) => <><b>{p.name}</b><div className="mono small muted">{p.sku}</div></> },
    { key: "units", label: "ชิ้น", num: true }, { key: "orders", label: "ออเดอร์", num: true },
    ...(showBaht ? [{ key: "sales", label: "ยอด", num: true, value: (p) => +p.sales, render: (p) => "฿" + thb(p.sales) }] : []),
  ];
  const promoCols = [
    { key: "name", label: "โปร" }, { key: "orders", label: "ออเดอร์", num: true },
    ...(showBaht ? [{ key: "sales", label: "ยอด", num: true, value: (p) => +p.sales, render: (p) => "฿" + thb(p.sales) }, { key: "discount", label: "ส่วนลด", num: true, value: (p) => +p.discount, render: (p) => "฿" + thb(p.discount) }] : []),
  ];
  return (
    <div className="sx-stack">
      <div className="stk-head">
        <span className="ld-live"><i /> สถิติลีด{who} อัปเดต {tm(data.at)} · รีเฟรชเองทุก 1 นาที · โทรล่าสุด {ago(me.last_call_at)}</span>
        <span style={{ display: "flex", gap: 8 }}>
          {setRange && <div className="seg">{[[1, "วันนี้"], [7, "7 วัน"], [30, "30 วัน"], [90, "90 วัน"]].map(([v, l]) => <button key={v} type="button" className={"seg-btn" + (range === v ? " on" : "")} onClick={() => setRange(v)}>{l}</button>)}</div>}
          {onRefresh && <button type="button" className="btn-ghost small" onClick={onRefresh}><RefreshCw size={13} /> โหลดใหม่</button>}
        </span>
      </div>

      <div className="sx-tiles">
        <div className="sx-tile"><span>ลีดในมือ</span><b>{thb(me.held || 0)}</b><small>ยังไม่โทร {thb(me.untouched || 0)}{+me.untouched_2d ? ` · ค้างเกิน 2 วัน ${me.untouched_2d}` : ""}</small></div>
        <div className="sx-tile"><span>นัดโทรกลับวันนี้</span><b style={{ color: +me.cb_overdue ? "#B42318" : undefined }}>{thb(me.cb_today || 0)}</b><small>{+me.cb_overdue ? `เลยวันนัด ${me.cb_overdue}` : "ไม่มีนัดค้าง"}</small></div>
        <div className="sx-tile"><span>โทรวันนี้</span><b>{thb(me.calls_today || 0)}</b><small>{thb(me.leads_called_today || 0)} ลีด · ทีม {team.median?.calls_today ?? "–"}{team.rank?.calls_today ? ` · อันดับ ${team.rank.calls_today}/${team.ranked.calls_today}` : ""}</small></div>
        <div className="sx-tile"><span>คุยได้วันนี้</span><b>{thb(me.contacts_today || 0)}</b><small>{+me.calls_today ? Math.round((100 * me.contacts_today) / me.calls_today) : 0}% ของสาย</small></div>
        <div className="sx-tile"><span>ออเดอร์วันนี้</span><b>{thb(me.orders_today || 0)}</b><small>{showBaht ? `฿${thb(me.sales_today || 0)} · ` : ""}ทีม {team.median?.orders_today ?? "–"}</small></div>
        <div className="sx-tile"><span>ลีดรอนานสุด</span><b>{me.oldest_untouched_h != null ? dur(+me.oldest_untouched_h * 60) : "–"}</b><small>นับจากได้รับลีด</small></div>
      </div>

      <div className="ld-grid">
        <div className="card"><h4>คำแนะนำสำหรับ{who === "ของฉัน" ? "คุณ" : who}</h4>
          <div className="sx-stack">{tips.slice(0, 6).map((t) => { const I = KIND_ICON[t.kind]; return (
            <div key={t.id} className={"ld-tip " + t.kind}><b><I size={14} /> {t.title}</b><span className="small muted">{KIND_TXT[t.kind]}{t.detail ? " · " + t.detail : ""}</span>
              {t.actions?.length > 0 && <ul>{t.actions.map((a) => <li key={a}>{a}</li>)}</ul>}</div>); })}</div></div>
        <div className="card"><h4>เส้นทางลีดที่ได้รับในช่วงนี้</h4>
          <div className="ld-funnel">{funnel.map((f, i) => <div key={f.l}><span className="small">{f.l}</span><span className="ld-bar"><i style={{ width: `${(100 * f.n) / fmax}%` }} /></span>
            <span className="small num"><b>{thb(f.n)}</b>{i ? ` · ${funnel[0].n ? Math.round((100 * f.n) / funnel[0].n) : 0}%` : ""}</span></div>)}</div>
          <p className="small muted">ลีดที่ได้รับในช่วงที่เลือก ติดตามผลถึงตอนนี้ · โทรเฉลี่ย {me.attempts ?? "–"} ครั้งต่อลีด · ค่ากลางถึงสายแรก {dur(me.fc_med_min)}</p>
          <h4 style={{ marginTop: 10 }}>เวลาถึงสายแรก</h4>
          <ResponsiveContainer width="100%" height={150}><BarChart data={fcRows} margin={{ left: -10, right: 10 }}>
            <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="l" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip formatter={(v) => [`${v} ลีด`, "จำนวน"]} /><Bar dataKey="n" isAnimationActive={false} radius={[4, 4, 0, 0]}>{fcRows.map((r, i) => <Cell key={r.l} fill={i < 2 ? "#12B76A" : i < 4 ? "#FDB022" : "#F04438"} />)}</Bar>
          </BarChart></ResponsiveContainer></div>
      </div>

      <div className="card"><h4>ตัวชี้วัดในช่วงที่เลือก เทียบค่ากลางทีม {team.n ? `(${team.n} คน)` : ""}</h4>
        <div className="sx-tiles">{PERIOD_KEYS.map((k) => <Cmp key={k} k={k} me={me} team={team} />)}
          <div className="sx-tile"><span>รวมช่วงนี้</span><b>{thb(me.calls || 0)} สาย</b><small>คุยได้ {thb(me.contacts || 0)} · ขาย {thb(me.orders || 0)} ออเดอร์{showBaht ? ` · ฿${thb(me.sales || 0)}` : ""}</small></div>
          {showBaht && <div className="sx-tile"><span>ยอดต่อออเดอร์</span><b>฿{thb(me.aov || 0)}</b><small>ส่วนลดโปรรวม ฿{thb(me.discount || 0)}</small></div>}
        </div></div>

      <div className="ld-grid">
        <div className="card"><h4>รายชั่วโมง: สายที่โทร และ % ที่คุยได้</h4>
          <ResponsiveContainer width="100%" height={220}><ComposedChart data={hours} margin={{ left: -10, right: 0 }}>
            <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="h" tick={{ fontSize: 11 }} tickFormatter={(h) => `${h}:00`} />
            <YAxis yAxisId="a" allowDecimals={false} tick={{ fontSize: 11 }} /><YAxis yAxisId="b" orientation="right" domain={[0, 100]} tick={{ fontSize: 11 }} unit="%" />
            <Tooltip labelFormatter={(h) => `${h}:00–${h}:59`} formatter={(v, n) => [n === "rate" ? `${v}%` : v, { calls: "สายที่โทร", contacts: "คุยได้", sold: "ขายได้", rate: "% คุยได้" }[n]]} />
            <Legend formatter={(n) => ({ calls: "สายที่โทร", contacts: "คุยได้", sold: "ขายได้", rate: "% คุยได้" }[n])} />
            <Bar yAxisId="a" dataKey="calls" fill="#B2DDFF" isAnimationActive={false} /><Bar yAxisId="a" dataKey="contacts" fill="#2E90FA" isAnimationActive={false} /><Bar yAxisId="a" dataKey="sold" fill="#12B76A" isAnimationActive={false} />
            <Line yAxisId="b" dataKey="rate" stroke="#F79009" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
          </ComposedChart></ResponsiveContainer></div>
        <div className="card"><h4>รายวัน: สาย ลีดที่โทร และออเดอร์</h4>
          <ResponsiveContainer width="100%" height={220}><ComposedChart data={days} margin={{ left: -10, right: 0 }}>
            <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="l" tick={{ fontSize: 11 }} minTickGap={8} />
            <YAxis yAxisId="a" allowDecimals={false} tick={{ fontSize: 11 }} /><YAxis yAxisId="b" orientation="right" allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip formatter={(v, n) => [v, { calls: "สาย", contacts: "คุยได้", leads: "ลีดที่โทร", orders: "ออเดอร์" }[n]]} />
            <Legend formatter={(n) => ({ calls: "สาย", contacts: "คุยได้", leads: "ลีดที่โทร", orders: "ออเดอร์" }[n])} />
            <Bar yAxisId="a" dataKey="calls" fill="#B2DDFF" isAnimationActive={false} /><Bar yAxisId="a" dataKey="contacts" fill="#2E90FA" isAnimationActive={false} />
            <Line yAxisId="b" dataKey="orders" stroke="#12B76A" strokeWidth={2} isAnimationActive={false} />
          </ComposedChart></ResponsiveContainer></div>
      </div>

      <div className="ld-grid">
        <div className="card"><h4>ผลการโทร</h4>
          <ResponsiveContainer width="100%" height={Math.max(150, outcomes.length * 26)}><BarChart data={outcomes} layout="vertical" margin={{ left: 10, right: 20 }}>
            <CartesianGrid stroke="#EEF0F3" horizontal={false} /><XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} /><YAxis type="category" dataKey="label" tick={{ fontSize: 11 }} width={130} />
            <Tooltip formatter={(v) => [`${v} สาย`, "จำนวน"]} /><Bar dataKey="n" isAnimationActive={false} radius={[0, 4, 4, 0]}>{outcomes.map((o) => <Cell key={o.label} fill={o.color || "#98A2B3"} />)}</Bar>
          </BarChart></ResponsiveContainer></div>
        <div className="card"><h4>โทรครั้งที่เท่าไรถึงคุยได้</h4>
          <ResponsiveContainer width="100%" height={160}><BarChart data={(det.attempts || []).map((a) => ({ ...a, l: +a.n >= 5 ? "5+ ครั้ง" : `${a.n} ครั้ง` }))} margin={{ left: -10, right: 10 }}>
            <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="l" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip formatter={(v, n) => [`${v} ลีด`, n === "leads" ? "ลีดที่โทรครบเท่านี้" : "ลีดที่คุยได้"]} /><Bar dataKey="leads" fill="#B2DDFF" isAnimationActive={false} /><Bar dataKey="contact" fill="#2E90FA" isAnimationActive={false} />
          </BarChart></ResponsiveContainer>
          <h4>อายุลีดที่อยู่ในมือ</h4>
          <ResponsiveContainer width="100%" height={130}><BarChart data={ageRows} margin={{ left: -10, right: 10 }}>
            <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="l" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip formatter={(v) => [`${v} ลีด`, "จำนวน"]} /><Bar dataKey="n" isAnimationActive={false} radius={[4, 4, 0, 0]}>{ageRows.map((r, i) => <Cell key={r.l} fill={["#12B76A", "#2E90FA", "#FDB022", "#F04438"][i]} />)}</Bar>
          </BarChart></ResponsiveContainer></div>
      </div>

      <div className="ld-grid">
        <div className="card no-pad"><div className="stk-sec"><h4>ลีดที่ยังไม่โทร (นานสุดก่อน)</h4></div>
          <SortTable columns={[{ key: "order_no", label: "ออเดอร์เดิม", render: (r) => <span className="mono">{r.order_no}</span> }, { key: "product", label: "สินค้าเดิม" },
            { key: "round_no", label: "รอบ", num: true }, { key: "assigned_at", label: "ได้รับเมื่อ", render: (r) => ago(r.assigned_at) }]}
            rows={det.untouched || []} rowKey={(r) => r.round_id} emptyText="โทรครบทุกลีดแล้ว" /></div>
        <div className="card no-pad"><div className="stk-sec"><h4>นัดโทรกลับที่ถึงวันแล้ว</h4></div>
          <SortTable columns={[{ key: "order_no", label: "ออเดอร์เดิม", render: (r) => <span className="mono">{r.order_no}</span> }, { key: "product", label: "สินค้าเดิม" },
            { key: "cb", label: "วันนัด" }, { key: "last", label: "ผลล่าสุด" }]} rows={det.cb_overdue || []} rowKey={(r) => r.round_id} emptyText="ไม่มีนัดค้าง" /></div>
        <div className="card no-pad"><div className="stk-sec"><h4><PhoneCall size={14} /> การโทรล่าสุดวันนี้</h4></div>
          <SortTable columns={[{ key: "at", label: "เวลา", render: (r) => tm(r.at) }, { key: "outcome", label: "ผล", render: (r) => <span style={{ color: r.sold ? "#067647" : r.contact ? "#175CD3" : undefined }}>{r.outcome}</span> },
            { key: "product", label: "สินค้าเดิม" }]} rows={det.recent || []} rowKey={(r) => r.at + r.order_no} initialSort={{ key: "at", dir: -1 }} emptyText="วันนี้ยังไม่ได้โทร" /></div>
      </div>

      <div className="ld-grid">
        <div className="card no-pad"><div className="stk-sec"><h4>สินค้าที่ขายได้จากลีด</h4></div><SortTable columns={prodCols} rows={det.products || []} rowKey={(p) => p.sku} initialSort={{ key: "units", dir: -1 }} emptyText="ยังไม่มีออเดอร์ในช่วงนี้" /></div>
        <div className="card no-pad"><div className="stk-sec"><h4>โปรที่ใช้</h4></div><SortTable columns={promoCols} rows={det.promos || []} rowKey={(p) => p.promo_id} initialSort={{ key: "orders", dir: -1 }} emptyText="ยังไม่ได้ใช้โปรในช่วงนี้" /></div>
      </div>
    </div>
  );
}

// แอปพนักงาน: ของฉัน
export function MyLeadDeep({ supabase }) {
  const [range, setRange] = useState(30);
  const t = todayIso();
  const { d, err, load } = useLeadStats(supabase, "my_lead_stats", { p_from: addDays(t, -range + 1), p_to: t }, [range]);
  if (err) return <div className="banner-error">{err}</div>;
  return <LeadDeepView data={d} range={range} setRange={setRange} onRefresh={load} showBaht />;
}
// หัวหน้า: รายคน (ป๊อปอัป)
export function PersonLeadDeep({ supabase, emp, name }) {
  const [range, setRange] = useState(30);
  const t = todayIso();
  const { d, err, load } = useLeadStats(supabase, "lead_stats_person", { p_emp: emp, p_from: addDays(t, -range + 1), p_to: t }, [range, emp]);
  if (err) return <div className="banner-error">{err}</div>;
  return <LeadDeepView data={d} range={range} setRange={setRange} onRefresh={load} showBaht who={name || ""} />;
}
