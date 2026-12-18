// สินค้าขายดีจากลีด (v1.31.3): ของฉัน / รายคน (หัวหน้า) / ทั้งทีม (หัวหน้า) + คำแนะนำรายลีด + สินค้าใกล้เคียง/ที่เกี่ยวข้อง
// พนักงานเห็นยอดเงินของตัวเองเท่านั้น · ของทีมเป็นชิ้น/ออเดอร์
import { useState, useEffect, useMemo } from "react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts";
import { Package, Lightbulb, AlertTriangle, CheckCircle2, Clock, MessageSquareText, Pin, Trash2, Sparkles } from "lucide-react";
import { thb, todayIso, addDays } from "../lib/helpers";
import SortTable from "../components/SortTable";
import { useLeadStats } from "./LeadDeep";
import { StockBadge } from "./Stock";

const pct = (v) => (v == null ? "–" : `${(+v).toFixed(0)}%`);
const cut = (s, n = 22) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");
const trend = (u, p) => (+p ? Math.round((100 * (+u - +p)) / +p) : null);
const Trend = ({ u, p }) => { const t = trend(u, p); return t == null ? <span className="muted small">ใหม่</span> : <span className={t >= 0 ? "lp-up" : "lp-down"}>{t >= 0 ? "▲" : "▼"} {Math.abs(t)}%</span>; };
const ICON = { warn: AlertTriangle, improve: Lightbulb, good: CheckCircle2 };

// คำแนะนำจากสินค้า: ทีมขายดีแต่เรายังไม่ขาย · ขายน้อยกว่าค่าเฉลี่ยทีม · ลีดสินค้าเดิมที่เราปิดได้ดี/แย่กว่าทีม · สินค้าหลักยอดตก
export function productTips(d) {
  const mine = d?.mine || [], team = d?.team || [], tips = [];
  const my = Object.fromEntries(mine.map((p) => [p.sku, p]));
  team.slice(0, 10).forEach((p) => {
    const m = my[p.sku], avg = +p.units / Math.max(1, +p.sellers);
    if (!m && +p.sellers >= 2) tips.push({ k: "improve", t: `ทีมขายดีแต่คุณยังไม่ได้ขาย: ${p.name} (ทีมขาย ${thb(p.units)} ชิ้น จาก ${p.sellers} คน) ลองเสนอให้ลูกค้าที่ซื้อสินค้าใกล้เคียง` });
    else if (m && +p.sellers >= 3 && +m.units < avg * 0.5) tips.push({ k: "improve", t: `${p.name}: คุณขาย ${thb(m.units)} ชิ้น ค่าเฉลี่ยทีม ${avg.toFixed(1)} ชิ้นต่อคน` });
  });
  const tOff = Object.fromEntries((d?.team_offer || []).map((o) => [o.product, o]));
  (d?.offer || []).filter((o) => +o.called >= 5 && tOff[o.product]).forEach((o) => {
    const t = tOff[o.product];
    if (+o.conv < +t.conv - 10) tips.push({ k: "improve", t: `ลีดที่เคยซื้อ ${o.product}: คุณปิดได้ ${pct(o.conv)} ทีมปิดได้ ${pct(t.conv)} ลองดูว่าเพื่อนเสนอสินค้าอะไรต่อ` });
    else if (+o.conv > +t.conv + 10) tips.push({ k: "good", t: `ลีดที่เคยซื้อ ${o.product}: คุณปิดได้ ${pct(o.conv)} สูงกว่าทีม (${pct(t.conv)}) ขอลีดกลุ่มนี้เพิ่มได้` });
  });
  const top = mine[0];
  if (top && +top.prev_units && trend(top.units, top.prev_units) <= -30) tips.unshift({ k: "warn", t: `${top.name} ขายได้ลดลง ${Math.abs(trend(top.units, top.prev_units))}% จากช่วงก่อน ดูสต็อกและโปรที่ใช้ได้` });
  if (mine.length && +mine[0].share >= 60) tips.push({ k: "improve", t: `ยอดชิ้นกว่า ${pct(mine[0].share)} มาจาก ${mine[0].name} สินค้าเดียว ลองเสนอสินค้าคู่กันเพื่อเพิ่มชิ้นต่อออเดอร์` });
  if (!tips.length && mine.length) tips.push({ k: "good", t: `สินค้าหลักของคุณคือ ${mine[0].name} ทำต่อได้เลย` });
  return tips.slice(0, 6);
}

function Tiles({ rows, staff }) {
  const u = rows.reduce((x, p) => x + +p.units, 0), o = rows.reduce((x, p) => x + +p.orders, 0), pu = rows.reduce((x, p) => x + +p.prev_units, 0);
  const promo = rows.reduce((x, p) => x + +p.promo_orders, 0), sales = rows.reduce((x, p) => x + (+p.sales || 0), 0);
  return (
    <div className="sx-tiles">
      <div className="sx-tile"><span>สินค้าที่ขายได้</span><b>{rows.length}</b><small>รายการ</small></div>
      <div className="sx-tile"><span>จำนวนชิ้น</span><b>{thb(u)}</b><small>ช่วงก่อน {thb(pu)} · <Trend u={u} p={pu} /></small></div>
      <div className="sx-tile"><span>ขายดีอันดับ 1</span><b style={{ fontSize: 16 }}>{cut(rows[0]?.name, 26) || "–"}</b><small>{rows[0] ? `${thb(rows[0].units)} ชิ้น · ${pct(rows[0].share)} ของทั้งหมด` : ""}</small></div>
      <div className="sx-tile"><span>รายการที่ใช้โปร</span><b>{thb(promo)}</b><small>จากรายการสินค้าในออเดอร์ {thb(o)}</small></div>
      {!staff && rows.some((p) => p.sales != null) && <div className="sx-tile"><span>ยอดขายจากสินค้า</span><b>฿{thb(sales)}</b><small>ไม่รวมของแถม</small></div>}
    </div>
  );
}

// p_emp ว่าง (พนักงาน) = ของฉัน · emp = รายคน · team = ทั้งทีม (หัวหน้า)
export default function LeadProducts({ supabase, emp = null, team = null, range = 30, staff = false }) {
  const t = todayIso();
  const { d, err } = useLeadStats(supabase, "lead_products", { p_emp: emp, p_team: team, p_from: addDays(t, -range + 1), p_to: t }, [range, emp, team]);
  const tips = useMemo(() => (d?.scope === "person" ? productTips(d) : []), [d]);
  if (err) return <div className="banner-error">{err}</div>;
  if (!d) return <p className="muted">กำลังโหลดสินค้าขายดี…</p>;
  const isTeam = d.scope === "team";
  const rows = isTeam ? d.team : d.mine;
  const my = Object.fromEntries((d.mine || []).map((p) => [p.sku, +p.units]));
  const chartMine = rows.slice(0, 10).map((p) => ({ n: cut(p.name), units: +p.units, prev: +p.prev_units }));
  const chartTeam = (d.team || []).slice(0, 10).map((p) => ({ n: cut(p.name), team: +p.units, me: my[p.sku] || 0 }));
  const tOff = Object.fromEntries((d.team_offer || []).map((o) => [o.product, o]));
  const cols = [
    { key: "name", label: "สินค้า", render: (p) => <><b>{p.name}</b><div className="mono small muted">{p.sku}</div></> },
    { key: "units", label: "ชิ้น", num: true, value: (p) => +p.units }, { key: "orders", label: "ออเดอร์", num: true, value: (p) => +p.orders },
    { key: "share", label: "สัดส่วน", num: true, value: (p) => +p.share, render: (p) => pct(p.share) },
    { key: "trend", label: "เทียบช่วงก่อน", num: true, value: (p) => trend(p.units, p.prev_units) ?? 999, render: (p) => <Trend u={p.units} p={p.prev_units} /> },
    { key: "promo_orders", label: "ใช้โปร", num: true, value: (p) => +p.promo_orders },
    ...(isTeam ? [{ key: "sellers", label: "คนขาย", num: true, value: (p) => +p.sellers }, { key: "top_name", label: "ขายมากสุด", render: (p) => p.top_name ? `${p.top_name} (${thb(p.top_units)})` : "–" }] : []),
    ...(rows.some((p) => p.sales != null) ? [{ key: "sales", label: "ยอด", num: true, value: (p) => +p.sales, render: (p) => "฿" + thb(p.sales) }] : []),
  ];
  const teamCols = [
    { key: "name", label: "สินค้าที่ทีมขายดี", render: (p) => <><b>{p.name}</b><div className="mono small muted">{p.sku}</div></> },
    { key: "units", label: "ทีม (ชิ้น)", num: true, value: (p) => +p.units }, { key: "sellers", label: "คนขาย", num: true, value: (p) => +p.sellers },
    { key: "avg", label: "เฉลี่ย/คน", num: true, value: (p) => +p.units / Math.max(1, +p.sellers), render: (p) => (+p.units / Math.max(1, +p.sellers)).toFixed(1) },
    { key: "me", label: "ของคุณ", num: true, value: (p) => my[p.sku] || 0, render: (p) => (my[p.sku] ? thb(my[p.sku]) : <span className="lp-down">ยังไม่ขาย</span>) },
    { key: "top_name", label: "ขายมากสุด", render: (p) => p.top_name || "–" },
  ];
  const offRows = (isTeam ? d.team_offer : d.offer) || [];
  const offCols = [
    { key: "product", label: "สินค้าเดิมของลูกค้า" }, { key: "called", label: "ลีดที่โทร", num: true, value: (o) => +o.called },
    { key: "contact_rate", label: "คุยได้", num: true, value: (o) => +o.contact_rate, render: (o) => pct(o.contact_rate) },
    { key: "sold", label: "ขายได้", num: true, value: (o) => +o.sold }, { key: "conv", label: "ปิดได้", num: true, value: (o) => +o.conv, render: (o) => <b>{pct(o.conv)}</b> },
    ...(!isTeam ? [{ key: "tconv", label: "ทีมปิดได้", num: true, value: (o) => +(tOff[o.product]?.conv ?? -1), render: (o) => pct(tOff[o.product]?.conv) }] : []),
  ];
  return (
    <div className="sx-stack lp">
      <h3 className="lp-h"><Package size={17} /> สินค้าขายดีจากลีด {isTeam ? "ของทีม" : ""} <span className="muted small">{range} วันล่าสุด · เทียบกับ {range} วันก่อนหน้า · ไม่รวมของแถม</span></h3>
      <Tiles rows={rows} staff={staff} />
      <div className="ld-grid">
        <div className="card"><h4>{isTeam ? "10 อันดับสินค้าขายดีของทีม" : "สินค้าที่คุณขายดี 10 อันดับ"} (ชิ้น)</h4>
          {chartMine.length ? <ResponsiveContainer width="100%" height={Math.max(180, chartMine.length * 30)}><BarChart data={chartMine} layout="vertical" margin={{ left: 10, right: 16 }}>
            <CartesianGrid stroke="#EEF0F3" horizontal={false} /><XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} /><YAxis type="category" dataKey="n" width={150} tick={{ fontSize: 11 }} />
            <Tooltip formatter={(v, n) => [`${v} ชิ้น`, n === "units" ? "ช่วงนี้" : "ช่วงก่อน"]} /><Legend formatter={(v) => (v === "units" ? "ช่วงนี้" : "ช่วงก่อน")} />
            <Bar dataKey="units" fill="#0F766E" isAnimationActive={false} radius={[0, 4, 4, 0]} /><Bar dataKey="prev" fill="#CBD5E1" isAnimationActive={false} radius={[0, 4, 4, 0]} />
          </BarChart></ResponsiveContainer> : <p className="muted small">ยังไม่มีออเดอร์ในช่วงนี้</p>}</div>
        {isTeam ? <div className="card no-pad"><div className="stk-sec"><h4>สินค้าที่แต่ละคนขายดี (3 อันดับ)</h4></div>
            <SortTable columns={[{ key: "nickname", label: "พนักงาน", render: (r) => <><b>{r.nickname}</b> <span className="muted small">{r.emp_code}</span></> },
              { key: "units", label: "ชิ้น", num: true, value: (r) => +r.units || 0, render: (r) => thb(r.units || 0) }, { key: "products", label: "จำนวนสินค้า", num: true, value: (r) => +r.products },
              { key: "top", label: "ขายดี", render: (r) => r.top.length ? r.top.map((x) => `${cut(x.name, 18)} (${thb(x.units)})`).join(" · ") : <span className="muted">–</span> },
              { key: "sales", label: "ยอด", num: true, value: (r) => +r.sales || 0, render: (r) => "฿" + thb(r.sales || 0) }]}
              rows={d.people || []} rowKey={(r) => r.employee_id} initialSort={{ key: "units", dir: -1 }} emptyText="ไม่มีพนักงาน" /></div>
          : <div className="card"><h4>คุณกับทีม: สินค้าที่ทีมขายดี (ชิ้น)</h4>
            {chartTeam.length ? <ResponsiveContainer width="100%" height={Math.max(180, chartTeam.length * 30)}><BarChart data={chartTeam} layout="vertical" margin={{ left: 10, right: 16 }}>
              <CartesianGrid stroke="#EEF0F3" horizontal={false} /><XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} /><YAxis type="category" dataKey="n" width={150} tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v, n) => [`${v} ชิ้น`, n === "team" ? "ทั้งทีม" : "ของคุณ"]} /><Legend formatter={(v) => (v === "team" ? "ทั้งทีม" : "ของคุณ")} />
              <Bar dataKey="team" fill="#B2DDFF" isAnimationActive={false} radius={[0, 4, 4, 0]} /><Bar dataKey="me" fill="#2E90FA" isAnimationActive={false} radius={[0, 4, 4, 0]} />
            </BarChart></ResponsiveContainer> : <p className="muted small">ทีมยังไม่มีออเดอร์ในช่วงนี้</p>}</div>}
      </div>
      <div className="ld-grid">
        <div className="card no-pad"><div className="stk-sec"><h4>{isTeam ? "สินค้าทั้งหมดของทีม" : "สินค้าที่คุณขายได้"}</h4></div><SortTable columns={cols} rows={rows} rowKey={(p) => p.sku} initialSort={{ key: "units", dir: -1 }} emptyText="ยังไม่มีออเดอร์ในช่วงนี้" /></div>
        {isTeam ? <div className="card no-pad"><div className="stk-sec"><h4>ลีดแยกตามสินค้าเดิม: ลีดสินค้าไหนปิดง่าย</h4></div><SortTable columns={offCols} rows={offRows} rowKey={(o) => o.product} initialSort={{ key: "called", dir: -1 }} emptyText="ยังไม่มีการโทร" /></div>
          : <div className="card"><h4><Sparkles size={15} /> คำแนะนำเรื่องสินค้า</h4>
            <ul className="lp-tips">{tips.map((x, i) => { const I = ICON[x.k]; return <li key={i} className={"k-" + x.k}><I size={14} /> {x.t}</li>; })}{!tips.length && <li className="muted">ยังมีข้อมูลไม่พอ</li>}</ul></div>}
      </div>
      {!isTeam && <div className="ld-grid">
        <div className="card no-pad"><div className="stk-sec"><h4>ลีดแยกตามสินค้าเดิม: คุณกับทีม</h4></div><SortTable columns={offCols} rows={offRows} rowKey={(o) => o.product} initialSort={{ key: "called", dir: -1 }} emptyText="ยังไม่มีการโทร" /></div>
        <div className="card no-pad"><div className="stk-sec"><h4>สินค้าที่ทีมขายดี</h4></div><SortTable columns={teamCols} rows={d.team || []} rowKey={(p) => p.sku} initialSort={{ key: "units", dir: -1 }} limit={20} emptyText="ทีมยังไม่มีออเดอร์" /></div>
      </div>}
    </div>
  );
}

// สินค้าใกล้เคียง/ที่เกี่ยวข้อง (ใช้ทั้งคำแนะนำรายลีดและหน้าสต็อก) · ผู้ดูแลปักหมุด/เอาออกได้
export function RelatedList({ title, rows, edit, onUnpin }) {
  if (!rows?.length) return null;
  return (
    <div className="lp-rel"><div className="small" style={{ fontWeight: 600 }}>{title}</div>
      {rows.map((p) => <div key={p.sku} className="lp-rel-i"><div><b className="small">{p.name || p.sku}</b> <span className="mono muted small">{p.sku}</span>
        <div className="muted small">{p.pinned && <Pin size={11} />} {p.why}{p.note ? ` · ${p.note}` : ""}</div></div>
        <StockBadge s={p.status ? p : null} compact />
        {edit && p.pinned && <button type="button" className="btn-ghost small" title="เอาออก" onClick={() => onUnpin(p.sku)}><Trash2 size={13} /></button>}</div>)}
    </div>
  );
}

export function ProductRelated({ supabase, sku }) {
  const [d, setD] = useState(null);
  const [v, setV] = useState({ related: "", kind: "similar", note: "" });
  const [err, setErr] = useState("");
  const load = () => supabase.rpc("product_related", { p_sku: sku }).then(({ data, error }) => (error ? setErr(error.message) : setD(data)));
  useEffect(() => { if (sku) load(); }, [sku]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sku || !d) return null;
  const unpin = async (o) => { const { error } = await supabase.rpc("product_link_delete", { p_sku: sku, p_related: o }); if (error) setErr(error.message); else load(); };
  const pin = async () => { const { error } = await supabase.rpc("product_link_save", { p_sku: sku, p_related: v.related.trim(), p_kind: v.kind, p_note: v.note }); if (error) setErr(error.message); else { setErr(""); setV({ ...v, related: "", note: "" }); load(); } };
  return (
    <div className="card sx-stack">
      <h4 style={{ margin: 0 }}>สินค้าใกล้เคียงและที่เกี่ยวข้อง</h4>
      <RelatedList title="ใกล้เคียง (เสนอแทนได้)" rows={d.similar} edit={d.can_edit} onUnpin={unpin} />
      <RelatedList title="ขายคู่กัน" rows={d.related} edit={d.can_edit} onUnpin={unpin} />
      {!d.similar.length && !d.related.length && <p className="muted small" style={{ margin: 0 }}>ยังไม่มีข้อมูลสินค้าที่เกี่ยวข้อง</p>}
      {d.can_edit && <div className="ms-row">
        <label className="field"><span>รหัสสินค้า (SKU)</span><input value={v.related} onChange={(e) => setV({ ...v, related: e.target.value })} placeholder="เช่น MR-HB-04-0011" /></label>
        <label className="field"><span>แบบ</span><select value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}><option value="similar">ใกล้เคียง (แทนกันได้)</option><option value="related">ขายคู่กัน</option></select></label>
        <label className="field"><span>หมายเหตุ</span><input value={v.note} maxLength={80} onChange={(e) => setV({ ...v, note: e.target.value })} /></label>
        <button className="btn-secondary" style={{ alignSelf: "end" }} disabled={!v.related.trim()} onClick={pin}><Pin size={14} /> ปักหมุด</button></div>}
      {err && <div className="banner-error">{err}</div>}
    </div>
  );
}

// คำแนะนำรายลีด (หน้าจัดการลีดของพนักงาน)
export function LeadAdvice({ supabase, roundId }) {
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(true);
  useEffect(() => { setD(null); supabase.rpc("lead_advice", { p_round: roundId }).then(({ data }) => setD(data || {})); }, [roundId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <div className="lp-adv muted small">กำลังเตรียมคำแนะนำ…</div>;
  const c = d.ctx || {}, s = d.sim || {}, st = d.stock || {};
  const conv = +s.leads ? Math.round((100 * +s.sold) / +s.leads) : null;
  const hrs = (d.hours || []).slice(0, 2);
  const withStock = (rows) => (rows || []).map((p) => ({ ...p, ...(st[p.sku] ? { status: st[p.sku].status, available: st[p.sku].available, days_left: st[p.sku].days_left } : {}) }));
  const bought = withStock(d.bought).slice(0, 3).map((p) => ({ ...p, why: `ลูกค้าแบบเดียวกันซื้อ ${p.orders} ออเดอร์` }));
  const mine = withStock(d.mine).slice(0, 3).map((p) => ({ ...p, why: `คุณขายได้ ${p.orders} ออเดอร์ใน 60 วัน` }));
  const sim = (d.products?.similar || []).slice(0, 4), rel = (d.products?.related || []).slice(0, 4);
  const okRel = rel.find((p) => p.status !== "out"), okBuy = bought.find((p) => p.status !== "out");
  const promo = d.promos?.[0]?.name;
  const lines = [
    `สวัสดี${c.product ? `ค่ะ/ครับ ขอบคุณที่เคยสั่ง ${c.product}${d.age_days != null ? ` เมื่อ ${d.age_days} วันก่อน` : ""} ใช้แล้วเป็นอย่างไรบ้างคะ/ครับ` : "ค่ะ/ครับ"}`,
    okRel ? `ลูกค้าที่ใช้ ${c.product || "สินค้านี้"} ส่วนใหญ่จะใช้ ${okRel.name} คู่กัน ช่วยให้ได้ผลดีขึ้น` : okBuy ? `ช่วงนี้ลูกค้าที่เคยซื้อแบบเดียวกันนิยมสั่ง ${okBuy.name} เพิ่ม` : null,
    promo ? `ตอนนี้มีโปร "${promo}" สำหรับลูกค้าเดิมโดยเฉพาะ` : null,
  ].filter(Boolean);
  return (
    <div className="lp-adv">
      <button type="button" className="lp-adv-h" onClick={() => setOpen(!open)}><Lightbulb size={15} /> คำแนะนำสำหรับลีดนี้ <span className="muted small">(แนะนำจากข้อมูลจริง ใช้ประกอบการตัดสินใจ)</span><span className="muted small" style={{ marginLeft: "auto" }}>{open ? "ซ่อน" : "แสดง"}</span></button>
      {open && <div className="sx-stack" style={{ gap: 8 }}>
        <ul className="lp-tips">
          <li><b>ลูกค้าคนนี้:</b> {c.lead_kind === "new" ? "ลีดใหม่" : `ลีดเก่า รอบที่ ${c.round_no}`}{d.age_days != null ? ` · ซื้อครั้งก่อน ${d.age_days} วัน` : ""} · รอบนี้โทรแล้ว {d.this_calls || 0} ครั้ง
            {(d.past || []).map((p) => <div key={p.round_no} className="muted small">รอบ {p.round_no} ทีม {p.team}: {p.outcome || "ไม่มีผล"}{p.bought?.length ? ` · ซื้อ ${p.bought.join(", ")}` : ""}</div>)}
            {d.hist && <div className="muted small">ประวัติ: {d.hist}</div>}</li>
          {+s.leads > 0 && <li><b>ลีดที่เคยซื้อสินค้าเดียวกัน (180 วัน):</b> โทร {thb(s.leads)} ลีด ขายได้ {thb(s.sold)} ({conv}%){+s.my_leads ? ` · คุณปิดได้ ${s.my_sold}/${s.my_leads}` : ""}{s.avg_calls_to_sell ? ` · ที่ขายได้โทรเฉลี่ย ${s.avg_calls_to_sell} ครั้ง` : ""}</li>}
          {hrs.length > 0 && <li><Clock size={13} /> <b>ช่วงที่คุยได้ง่าย:</b> {hrs.map((h) => `${h.h}:00–${+h.h + 1}:00 (คุยได้ ${h.contact_rate}%)`).join(" · ")}</li>}
          {d.abprod && <li><b>ทีม AB เคยขายได้:</b> {d.abprod}</li>}
        </ul>
        <RelatedList title="สินค้าที่ลูกค้าแบบเดียวกันซื้อ" rows={bought} />
        <RelatedList title="สินค้าใกล้เคียง (เสนอแทนได้ ถ้าตัวเดิมหมดหรือลูกค้าอยากเปลี่ยน)" rows={sim} />
        <RelatedList title="สินค้าที่ขายคู่กัน" rows={rel} />
        <RelatedList title="สินค้าที่คุณขายเก่ง" rows={mine} />
        {d.promos?.length > 0 && <div className="small"><b>โปรที่เข้าเงื่อนไข:</b> {d.promos.map((p) => p.name).join(" · ")} (ดูรายละเอียดด้านล่าง)</div>}
        <div className="lp-say"><div className="small" style={{ fontWeight: 600 }}><MessageSquareText size={13} /> ตัวอย่างประโยคเปิดการสนทนา</div>{lines.map((l, i) => <p key={i} className="small" style={{ margin: "2px 0" }}>{l}</p>)}</div>
      </div>}
    </div>
  );
}
