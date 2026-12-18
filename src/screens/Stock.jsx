// สต็อกสินค้า: หน้าสถานะ (สินค้าในลีด + สต็อกทั้งหมด) · การ์ดนำเข้าไฟล์ · ป้าย/รูปที่ใช้ในหน้าลีด
import { ProductRelated } from "./LeadProducts";
import { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import * as XLSX from "xlsx";
import { Upload, Package, Search, ImageOff, X } from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell } from "recharts";
import { errText, thb } from "../lib/helpers";
import SortTable from "../components/SortTable";
import { Modal } from "../ui";
import { STOCK_STATUS, parseStockAoa } from "../lib/stock";

const fmtN = (v) => (v == null ? "–" : thb(v));
const when = (t) => (t ? new Date(t).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "ยังไม่เคยนำเข้า");

// รูปสินค้า: กดเพื่อดูรูปใหญ่ (Esc หรือกดพื้นหลังเพื่อปิด)
export function StockThumb({ src, size = 40, alt = "" }) {
  const [bad, setBad] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const k = (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true);
  }, [open]);
  if (!src || bad) return <span className="stk-thumb empty" style={{ width: size, height: size }} aria-hidden="true"><ImageOff size={size * 0.4} /></span>;
  return (
    <>
      <button type="button" className="stk-thumb-btn" aria-label={`ดูรูป ${alt}`} onClick={(e) => { e.stopPropagation(); setOpen(true); }}>
        <img className="stk-thumb" src={src} alt={alt} width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />
      </button>
      {open && createPortal(
        <div className="stk-lightbox" role="dialog" aria-modal="true" aria-label={alt || "รูปสินค้า"} onClick={(e) => { e.stopPropagation(); setOpen(false); }}>
          <figure onClick={(e) => e.stopPropagation()}>
            <img src={src} alt={alt} referrerPolicy="no-referrer" />
            <figcaption><span>{alt}</span><button type="button" className="btn-ghost" onClick={() => setOpen(false)}><X size={15} /> ปิด</button></figcaption>
          </figure>
        </div>, document.body)}
    </>
  );
}
export function StockBadge({ s, compact = false }) {
  const st = STOCK_STATUS[s?.status || "unknown"];
  return (
    <span className="stk-badge" style={{ color: st[1], background: st[2] }} title={s ? `${s.sku} · ใช้ได้ ${fmtN(s.available)} · ขายได้อีก ${s.days_left ?? "–"} วัน` : "ไม่พบสินค้านี้ในไฟล์สต็อก"}>
      {s ? (compact ? `${st[0]} ${fmtN(s.available)}` : `${st[0]} · ใช้ได้ ${fmtN(s.available)}`) : st[0]}
    </span>
  );
}
// การ์ดสต็อกในหน้าบันทึกผลลีด
export function StockCard({ s, label }) {
  if (!s) return <div className="stk-card muted small"><Package size={15} /> {label}: ไม่พบในไฟล์สต็อก</div>;
  return (
    <div className="stk-card">
      <StockThumb src={s.image} size={64} alt={s.name} />
      <div><span className="muted small">{label}</span><b>{s.name}</b><span className="muted small">{s.sku}</span></div>
      <div className="stk-card-n"><StockBadge s={s} /><span className="small">ขายได้อีก {s.days_left ?? "–"} วัน · ขาย 7 วัน {fmtN(s.sales_7)}</span></div>
    </div>
  );
}

export function StockImport({ supabase, flash, fail, onDone }) {
  const [busy, setBusy] = useState(false);
  const read = async (f) => {
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
      const res = parseStockAoa(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" }));
      if (res.error) { fail(res.error); return; }
      setBusy(true);
      const { data, error } = await supabase.rpc("stock_import", { p_rows: res.rows, p_file: f.name });
      setBusy(false);
      if (error) { fail("นำเข้าไม่สำเร็จ: " + errText(error)); return; }
      flash(`นำเข้าสต็อก ${thb(data.rows)} รายการ (ใหม่ ${data.new})${data.not_in_file ? ` · ไม่อยู่ในไฟล์ล่าสุด ${data.not_in_file}` : ""}`);
      onDone?.();
    } catch (e) { setBusy(false); fail("อ่านไฟล์ไม่สำเร็จ: " + (e.message || e)); }
  };
  return (
    <label className="btn-primary" style={{ cursor: "pointer" }}><Upload size={15} /> {busy ? "กำลังนำเข้า…" : "นำเข้าไฟล์สต็อก"}
      <input type="file" accept=".xlsx,.xls" hidden disabled={busy} onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; f && read(f); }} /></label>
  );
}

const RANK = { out: 0, low: 1, ok: 2, unknown: 3 };
const has = (q, ...v) => !q || v.join(" ").toLowerCase().includes(q.toLowerCase());
const thumbCol = (img, alt) => ({ key: "img", label: "", sortable: false, style: { width: 52 }, render: (r) => <StockThumb src={img(r)} alt={alt(r)} /> });
const nameCol = (name, sku) => ({ key: "name", label: "สินค้า", value: name, render: (r) => <><b>{name(r)}</b><div className="muted small mono">{sku(r)}</div></> });
const statCol = (s) => ({ key: "status", label: "สถานะ", value: (r) => RANK[s(r)?.status || "unknown"], render: (r) => <StockBadge s={s(r)} /> });
const numCol = (key, label, v, bold) => ({ key, label, num: true, value: v, render: (r) => (bold ? <b>{fmtN(v(r))}</b> : fmtN(v(r))) });

// ป๊อปอัปรายละเอียดสินค้า (กดแถวในตาราง)
function StockDetail({ supabase, s, lead, staff, onClose }) {
  const rows = s ? [["คงคลัง", s.on_hand], ["ล็อค/รอส่ง", (s.locked || 0) + (s.pending || 0)], ["ใช้ได้", s.available], ["ขาย 7 วัน", s.sales_7], ["ขาย 30 วัน", s.sales_30], ["ขายได้อีก (วัน)", s.days_left], ["กำลังสั่งซื้อ", s.incoming]] : [];
  return (
    <Modal title={s?.name || lead?.product || "สินค้า"} onClose={onClose}>
      <div className="sx-stack">
        <StockCard s={s} label="สต็อก" />
        {s && <div className="sx-tiles">{rows.map(([k, v]) => <div key={k} className="sx-tile"><span>{k}</span><b>{fmtN(v)}</b></div>)}</div>}
        {lead && <div className="sx-tiles">
          <div className="sx-tile"><span>{staff ? "ลีดที่เปิดอยู่ของฉัน" : "ลีดที่เปิดอยู่"}</span><b>{thb(staff ? lead.mine : lead.open_leads)}</b></div>
          {!staff && <div className="sx-tile"><span>ขายได้จากลีด 30 วัน</span><b>{thb(lead.sold_30)}</b></div>}
        </div>}
        {s && s.status !== "ok" && <div className="banner-warn">{s.status === "out" ? "สินค้าหมด" : "สินค้าใกล้หมด"} · ควรเสนอสินค้าอื่นหรือโปรที่ใช้สินค้าที่พร้อมขายแทน</div>}
        {supabase && <ProductRelated supabase={supabase} sku={s?.sku || lead?.sku} />}
      </div>
    </Modal>
  );
}

export default function StockPage({ supabase, canImport = false, flash = () => {}, fail = () => {}, staff = false }) {
  const [d, setD] = useState(null);
  const [q, setQ] = useState("");
  const [st, setSt] = useState("");
  const [lq, setLq] = useState("");
  const [lst, setLst] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [pick, setPick] = useState(null);
  const [err, setErr] = useState("");
  const load = () => supabase.rpc("stock_overview").then(({ data, error }) => (error ? setErr(errText(error)) : setD(data)));
  useEffect(() => { load(); }, []);
  const all = useMemo(() => (d?.all || []).filter((s) => s.in_latest !== false), [d]);
  const list = useMemo(() => all.filter((s) => (!st || s.status === st) && has(q, s.sku, s.name)), [all, q, st]);
  const lead = d?.in_leads || [];
  const leadList = useMemo(() => lead.filter((x) => (!lst || (x.stock?.status || "unknown") === lst) && (!onlyOpen || (staff ? x.mine : x.open_leads) > 0) && has(lq, x.code, x.product)), [lead, lq, lst, onlyOpen, staff]);
  const leadCols = useMemo(() => [
    thumbCol((x) => x.stock?.image, (x) => x.product), nameCol((x) => x.product, (x) => x.code),
    { key: "open", label: staff ? "ลีดของฉันที่เปิดอยู่" : "ลีดที่เปิดอยู่", num: true, value: (x) => (staff ? x.mine : x.open_leads), render: (x) => thb(staff ? x.mine : x.open_leads) },
    ...(staff ? [] : [{ key: "sold", label: "ขายได้ 30 วัน", num: true, value: (x) => x.sold_30, render: (x) => thb(x.sold_30) }]),
    numCol("avail", "ใช้ได้", (x) => x.stock?.available), numCol("days", "ขายได้อีก (วัน)", (x) => x.stock?.days_left), statCol((x) => x.stock),
  ], [staff]);
  const allCols = useMemo(() => [
    thumbCol((s) => s.image, (s) => s.name), nameCol((s) => s.name, (s) => s.sku),
    numCol("on_hand", "คงคลัง", (s) => s.on_hand), numCol("locked", "ล็อค/รอส่ง", (s) => (s.locked || 0) + (s.pending || 0)), numCol("available", "ใช้ได้", (s) => s.available, true),
    numCol("s7", "ขาย 7 วัน", (s) => s.sales_7), numCol("s30", "ขาย 30 วัน", (s) => s.sales_30), numCol("days", "ขายได้อีก (วัน)", (s) => s.days_left), numCol("inc", "กำลังสั่งซื้อ", (s) => s.incoming), statCol((s) => s),
  ], []);
  if (err) return <div className="banner-error">{err}</div>;
  if (!d) return <p className="muted">กำลังโหลด…</p>;
  const cnt = (k) => all.filter((s) => s.status === k).length;
  const risk = lead.filter((x) => x.stock && x.stock.status !== "ok" && x.open_leads > 0);
  const chart = ["ok", "low", "out"].map((k) => ({ k, name: STOCK_STATUS[k][0], n: cnt(k) }));
  const stOpts = (v, set, withUnknown) => <select value={v} onChange={(e) => set(e.target.value)} aria-label="กรองสถานะ"><option value="">ทุกสถานะ</option>{["ok", "low", "out", ...(withUnknown ? ["unknown"] : [])].map((k) => <option key={k} value={k}>{STOCK_STATUS[k][0]}</option>)}</select>;
  return (
    <div className="sx-stack">
      <div className="stk-head">
        <span className="muted small">ข้อมูลสต็อก ณ {when(d.updated_at)}{d.file ? ` · ไฟล์ ${d.file}` : ""}</span>
        {canImport && <StockImport supabase={supabase} flash={flash} fail={fail} onDone={load} />}
      </div>
      {!all.length ? <div className="card empty-card"><Package size={22} /><p>ยังไม่มีข้อมูลสต็อก{canImport ? " · กด \"นำเข้าไฟล์สต็อก\" แล้วเลือกไฟล์ SkuInventory จากระบบคลัง" : " · รอหัวหน้านำเข้าไฟล์สต็อก"}</p></div> : <>
        <div className="stk-top">
          <div className="sx-tiles">
            <div className="sx-tile"><span>สินค้าทั้งหมด</span><b>{thb(all.length)}</b><small>รายการในไฟล์ล่าสุด</small></div>
            {["ok", "low", "out"].map((k) => <button key={k} type="button" className={"sx-tile stk-tile" + (st === k ? " on" : "")} onClick={() => setSt(st === k ? "" : k)}>
              <span>{STOCK_STATUS[k][0]}</span><b style={{ color: STOCK_STATUS[k][1] }}>{thb(cnt(k))}</b><small>กดเพื่อกรองตารางด้านล่าง</small></button>)}
          </div>
          <div className="card"><h4>สถานะสต็อก</h4>
            <ResponsiveContainer width="100%" height={150}><BarChart data={chart} layout="vertical" margin={{ left: 10, right: 20 }}>
              <CartesianGrid stroke="#EEF0F3" horizontal={false} /><XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} /><YAxis type="category" dataKey="name" tick={{ fontSize: 12 }} width={70} />
              <Tooltip formatter={(v) => [`${thb(v)} รายการ`, "จำนวน"]} cursor={{ fill: "#F2F4F7" }} />
              <Bar dataKey="n" isAnimationActive={false} radius={[0, 4, 4, 0]} maxBarSize={26}>{chart.map((c) => <Cell key={c.k} fill={STOCK_STATUS[c.k][1]} />)}</Bar>
            </BarChart></ResponsiveContainer></div>
        </div>
        {risk.length > 0 && <div className="banner-warn">สินค้าในลีดที่ใกล้หมดหรือหมด {risk.length} รายการ ({risk.reduce((x, r) => x + r.open_leads, 0)} ลีดที่ยังเปิดอยู่) · ควรเลือกเสนอสินค้าอื่นแทน</div>}
      </>}
      <div className="card no-pad"><div className="stk-sec"><h4>สินค้าในลีด{staff ? "ของฉัน" : ""}</h4>
        <label className="stk-search"><Search size={14} /><input value={lq} onChange={(e) => setLq(e.target.value)} placeholder="ค้นหารหัสหรือชื่อสินค้า" aria-label="ค้นหาสินค้าในลีด" /></label>
        {stOpts(lst, setLst, true)}
        <label className="small"><input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> เฉพาะที่มีลีดเปิดอยู่</label>
        <span className="muted small">{thb(leadList.length)} รายการ · กดหัวคอลัมน์เพื่อเรียง · กดแถวเพื่อดูรายละเอียด</span></div>
        <SortTable columns={leadCols} rows={leadList} rowKey={(x) => x.code} initialSort={{ key: "open", dir: -1 }} onRowClick={(x) => setPick({ s: x.stock, lead: x })} emptyText="ยังไม่มีลีดที่ระบุรหัสสินค้า" minWidth={640} /></div>
      {all.length > 0 && <div className="card no-pad"><div className="stk-sec"><h4>สต็อกทั้งหมด</h4>
        <label className="stk-search"><Search size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหารหัสหรือชื่อสินค้า" aria-label="ค้นหาสินค้า" /></label>
        {stOpts(st, setSt)}
        <span className="muted small">{thb(list.length)} รายการ · กดหัวคอลัมน์เพื่อเรียง</span></div>
        <SortTable columns={allCols} rows={list} rowKey={(s) => s.sku} initialSort={{ key: "status", dir: 1 }} onRowClick={(s) => setPick({ s, lead: lead.find((x) => x.code === s.sku) })} limit={500} minWidth={900} /></div>}
      {pick && <StockDetail supabase={supabase} s={pick.s} lead={pick.lead} staff={staff} onClose={() => setPick(null)} />}
    </div>
  );
}
