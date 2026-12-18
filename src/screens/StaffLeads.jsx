// ลีดของฉัน (พนักงาน): ตารางเรียง/กรองได้ · วางแผนโทรเองได้ (☆) ระบบแค่เตือน · กดแถวเปิดป๊อปอัปบันทึกผล
import { useStockLookup, stockOf } from "../lib/stock";
import { StockBadge, StockThumb, StockCard } from "./Stock";
import LeadSales, { PromoSuggest } from "./LeadSales";
import { LeadAdvice } from "./LeadProducts";
// คอลัมน์และสิทธิ์มาจาก my_lead_fields (ซ่อน / ดูอย่างเดียว / แก้ได้) · บันทึกผ่าน lead_update_round ซึ่งตรวจสิทธิ์ซ้ำ
import { useState, useEffect, useMemo, useCallback, Fragment } from "react";
import { Star, ChevronLeft, ChevronRight, Save, Search } from "lucide-react";
import { Seg, Modal } from "../ui";
import SortTable from "../components/SortTable";
import { thb, todayIso, fmtShort } from "../lib/helpers";

const STAR_KEY = "tsm-lead-stars";
const loadStars = () => { try { return JSON.parse(localStorage.getItem(STAR_KEY) || "{}"); } catch { return {}; } };
const saveStars = (s) => { try { localStorage.setItem(STAR_KEY, JSON.stringify(s)); } catch { /* ไม่มีที่เก็บก็ใช้ในหน้านี้อย่างเดียว */ } };
const KIND_LABEL = { sale_add: "เพิ่มออเดอร์", sale_edit: "แก้ออเดอร์", sale_delete: "ลบออเดอร์", assign: "ได้รับลีด", import: "นำเข้า", update: "บันทึกผล", move: "ย้ายผู้ถือ", unassign: "คืนเข้าคลัง", release: "ครบวันรอ เข้าคลัง", close: "ปิดรอบ" };

export function fmtVal(f, v) {
  if (v == null || v === "") return "";
  if (f?.kind === "money") return "฿" + thb(v);
  if (f?.kind === "number") return thb(v);
  if (f?.kind === "date") return fmtShort(String(v));
  return String(v);
}

export default function StaffLeads({ supabase }) {
  const [me, setMe] = useState("");
  useEffect(() => { supabase.rpc("my_info").then(({ data }) => { const x = Array.isArray(data) ? data[0] : data; if (x) setMe(`${x.emp_code} ${x.nickname || ""}`.trim()); }); }, [supabase]);
  const [fields, setFields] = useState(null);
  const [view, setView] = useState("open");
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [only, setOnly] = useState(""); // "" | todo | cb | star | ผลการโทร
  const [stars, setStars] = useState(loadStars);
  const [open, setOpen] = useState(null); // round_id

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_leads", { p_view: view });
    if (error) return setErr(error.message);
    setRows(data || []); setErr("");
  }, [supabase, view]);
  useEffect(() => { supabase.rpc("my_lead_fields").then(({ data, error }) => (error ? setErr(error.message) : setFields(data || []))); }, [supabase]);
  useEffect(() => { setRows(null); load(); }, [load]);

  const F = useMemo(() => Object.fromEntries((fields || []).map((f) => [f.key, f])), [fields]);
  const today = todayIso();
  const isCb = (r) => r.vals.cb && r.vals.cb <= today;
  const list = useMemo(() => (rows || []).filter((r) => {
    if (q) { const s = q.toLowerCase(); if (!r.order_no.includes(s) && !Object.values(r.vals).some((v) => String(v).toLowerCase().includes(s))) return false; }
    if (only === "todo") return !r.vals.last;
    if (only === "cb") return isCb(r);
    if (only === "star") return !!stars[r.round_id];
    if (only) return r.vals.last === only;
    return true;
  }), [rows, q, only, stars, today]);
  const count = (fn) => (rows || []).filter(fn).length;
  const stock = useStockLookup(supabase, [...new Set((rows || []).map((r) => r.vals.code).filter(Boolean))], [...new Set((rows || []).map((r) => r.vals.abprod).filter(Boolean))]);
  const toggleStar = (id) => setStars((s) => { const n = { ...s }; if (n[id]) delete n[id]; else n[id] = 1; saveStars(n); return n; });

  if (err) return <div className="banner-error">{err}</div>;
  if (!fields || !rows) return <div className="card muted">กำลังโหลดลีด…</div>;
  const optColor = (key, v) => F[key]?.options?.find((o) => o.label === v)?.color;
  const cols = [
    { key: "star", label: "☆", sortable: true, value: (r) => (stars[r.round_id] ? 1 : 0), render: (r) => <button className="icon-btn" aria-label={stars[r.round_id] ? "เอาออกจากแผน" : "ใส่ในแผนโทร"} aria-pressed={!!stars[r.round_id]} onClick={(e) => { e.stopPropagation(); toggleStar(r.round_id); }}><Star size={16} fill={stars[r.round_id] ? "#E2A400" : "none"} color={stars[r.round_id] ? "#E2A400" : "currentColor"} /></button> },
    { key: "order_no", label: "เลขออเดอร์", value: (r) => r.order_no, render: (r) => <span className="mono">{r.order_no}</span> },
    { key: "_stock", label: "สต็อก", value: (r) => stockOf(stock, r.vals.code)?.available ?? -1e9, render: (r) => { const s = stockOf(stock, r.vals.code);
      return r.vals.code ? <span className="stk-cell"><StockThumb src={s?.image} size={30} alt={r.vals.p} /><StockBadge s={s} compact /></span> : ""; } },
    ...fields.filter((f) => f.key !== "o").map((f) => ({ key: f.key, label: f.label, num: ["money", "number"].includes(f.kind), value: (r) => r.vals[f.key] ?? null,
      render: (r) => { const v = r.vals[f.key]; if (v == null) return f.key === "last" ? <span className="muted small">ยังไม่โทร</span> : ""; const c = f.kind === "list" && optColor(f.key, v);
        return c ? <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><i style={{ width: 8, height: 8, borderRadius: 4, background: c, display: "inline-block" }} />{v}</span>
          : f.key === "cb" && v <= today ? <b style={{ color: "#B42318" }}>{fmtVal(f, v)}</b> : <span title={String(v)}>{String(fmtVal(f, v)).slice(0, 40)}</span>; } })),
  ];
  const chips = [["", `ทั้งหมด ${rows.length}`], ["todo", `ยังไม่โทร ${count((r) => !r.vals.last)}`], ["cb", `นัดโทรกลับถึงวันนี้ ${count(isCb)}`], ["star", `☆ แผนของฉัน ${count((r) => stars[r.round_id])}`],
    ...(F.last?.options || []).map((o) => [o.label, `${o.label} ${count((r) => r.vals.last === o.label)}`]).filter(([, l]) => !l.endsWith(" 0"))];

  return (
    <div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
        <Seg value={view} onChange={(v) => { setView(v); setOnly(""); }} options={[{ value: "open", label: "ลีดในมือ" }, { value: "done", label: "ปิดแล้ว (30 วัน)" }]} />
        <label style={{ display: "flex", alignItems: "center", gap: 6, flex: "1 1 220px" }}><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาเลขออเดอร์ สินค้า หมายเหตุ" aria-label="ค้นหาลีด" style={{ flex: 1 }} /></label>
      </div>
      {view === "open" && count(isCb) > 0 && <div className="banner-ok" style={{ marginBottom: 10, cursor: "pointer" }} onClick={() => setOnly("cb")}>มีลีดนัดโทรกลับถึงวันนี้ {count(isCb)} รายการ · กดเพื่อดู</div>}
      <div className="chip-row" style={{ marginBottom: 10 }}>{chips.map(([k, l]) => <button key={k || "all"} className={"chip" + (only === k ? " chip-on" : "")} onClick={() => setOnly(k)}>{l}</button>)}</div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <SortTable columns={cols} rows={list} rowKey={(r) => r.round_id} onRowClick={(r) => setOpen(r.round_id)} selectedKey={open} minWidth={900}
          initialSort={view === "open" ? { key: "cb", dir: 1 } : { key: "order_no", dir: -1 }} emptyText={view === "open" ? "ไม่มีลีดในมือ" : "ยังไม่มีลีดที่ปิดใน 30 วัน"} />
      </div>
      <p className="muted small">กดแถวเพื่อบันทึกผล · ☆ ใส่ลีดในแผนโทรของคุณเอง โทรตามลำดับที่สะดวกได้ · คอลัมน์ที่เห็นและแก้ได้ตั้งโดยผู้ดูแลระบบ</p>
      {open && <LeadPopup me={me} stock={stock} supabase={supabase} fields={fields} F={F} list={list} roundId={open} setRoundId={setOpen} readOnly={view === "done"}
        onSaved={load} onClose={() => setOpen(null)} />}
    </div>
  );
}

function LeadPopup({ me, stock, supabase, fields, F, list, roundId, setRoundId, readOnly, onSaved, onClose }) {
  const ix = list.findIndex((r) => r.round_id === roundId), row = list[ix];
  const [vals, setVals] = useState({});
  const [hist, setHist] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [pressed, setPressed] = useState(false); // กดผลการโทรในรอบนี้ (โทรซ้ำได้ผลเดิมก็นับเป็นการโทร 1 ครั้ง)
  // เลขออเดอร์ใหม่ / ยอดขาย / ข้อความปิดการขาย มาจาก "ออเดอร์ที่ขายได้" (ไม่ให้พิมพ์ทับ)
  const editable = fields.filter((f) => f.access === "edit" && !readOnly && !["newo", "amt"].includes(f.key) && !(f.key === "note" && row?.vals.newo));
  useEffect(() => {
    if (!row) return;
    setVals(Object.fromEntries(editable.map((f) => [f.key, row.vals[f.key] ?? ""]))); setMsg(""); setPressed(false);
    supabase.rpc("my_lead_history", { p_round: row.round_id }).then(({ data }) => setHist(data || []));
  }, [roundId]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (d) => { const t = list[ix + d]; if (t) setRoundId(t.round_id); };
  const lastOpt = (F.last?.options || []).find((o) => o.label === vals.last);
  useEffect(() => {
    const k = (e) => {
      if (e.target.matches("input, textarea, select")) return;
      if (e.key === "ArrowLeft") go(-1); else if (e.key === "ArrowRight") go(1); else if (e.key === "Escape") onClose();
      else if (!readOnly && F.last?.access === "edit" && /^[1-9]$/.test(e.key)) { const o = F.last.options[+e.key - 1]; if (o) { setVals((v) => ({ ...v, last: o.label })); setPressed(true); } }
    };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  });
  if (!row) return null;

  const save = async (next) => {
    const changed = Object.fromEntries(Object.entries(vals).filter(([k, v]) => String(v ?? "") !== String(row.vals[k] ?? "") || (k === "last" && pressed && v)));
    if (!Object.keys(changed).length) { if (next) go(1); return; }
    setBusy(true); setMsg("");
    const { error } = await supabase.rpc("lead_update_round", { p_round: row.round_id, p_values: changed });
    setBusy(false);
    if (error) return setMsg(error.message);
    setPressed(false);
    const nextId = list[ix + 1]?.round_id;
    await onSaved();
    if (next && nextId) setRoundId(nextId); else if (next) onClose(); else setMsg("บันทึกแล้ว");
  };
  const input = (f) => {
    const v = vals[f.key] ?? "", set = (x) => { setVals((o) => ({ ...o, [f.key]: x })); setMsg(""); };
    if (f.kind === "list") return <select value={v} onChange={(e) => set(e.target.value)}><option value="">—</option>{f.options.map((o) => <option key={o.label}>{o.label}</option>)}</select>;
    if (f.kind === "date") return <input type="date" value={v} onChange={(e) => set(e.target.value)} />;
    if (f.kind === "money" || f.kind === "number") return <input type="number" min="0" value={v} onChange={(e) => set(e.target.value)} />;
    if (f.kind === "text") return <textarea rows={2} value={v} onChange={(e) => set(e.target.value)} />;
    return <input value={v} onChange={(e) => set(e.target.value)} />;
  };
  const needOrder = lastOpt?.flags?.needs_order, needCb = lastOpt?.flags?.callback;
  return (
    <Modal title={`ลีด ${row.order_no}`} onClose={onClose} wide="xl">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 }}>
        <span className="muted small">{ix + 1} / {list.length} · ← → เลื่อนลีด · Esc ปิด{F.last?.access === "edit" && !readOnly ? " · กด 1–9 เลือกผลการโทร" : ""}</span>
        <div style={{ display: "flex", gap: 6 }}><button className="btn-ghost" onClick={() => go(-1)} disabled={ix <= 0}><ChevronLeft size={15} /> ก่อนหน้า</button><button className="btn-ghost" onClick={() => go(1)} disabled={ix >= list.length - 1}>ถัดไป <ChevronRight size={15} /></button></div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.4fr) minmax(0, 1fr)", gap: 16 }}>
        <div>
          {F.last?.access === "edit" && !readOnly && <>
            <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>ผลการโทร</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>{F.last.options.map((o, i) => { const on = vals.last === o.label;
              return <button key={o.label} type="button" aria-pressed={on} onClick={() => { setVals((v) => ({ ...v, last: o.label })); setMsg(""); setPressed(true); }}
                style={{ border: `1.5px solid ${o.color}`, background: on ? o.color : "#fff", color: on ? "#fff" : "inherit", borderRadius: 8, padding: "7px 10px", fontSize: 13, cursor: "pointer" }}>
                <kbd style={{ opacity: 0.7, marginRight: 4 }}>{i + 1}</kbd>{o.label}</button>; })}</div></>}
          {(needOrder || needCb) && <div className="banner-ok small" style={{ marginBottom: 10 }}>{needOrder ? "ผลนี้ต้องเพิ่มออเดอร์ที่ขายได้อย่างน้อย 1 ออเดอร์ (เลขออเดอร์ JST) ก่อนกดบันทึก" : "ผลนี้ต้องใส่วันนัดโทรกลับ"}</div>}
          {(needOrder || row.vals.newo) && F.last && <LeadSales supabase={supabase} roundId={row.round_id} outcome={vals.last} readOnly={readOnly}
            payOptions={(F.last.options || []).filter((o) => o.flags?.needs_order).map((o) => o.label)} me={me} origOrder={row.order_no} onChanged={onSaved} />}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0,1fr))", gap: 10 }}>
            {editable.filter((f) => f.key !== "last" && (f.key !== "cb" || needCb || vals.cb)).map((f) => <label key={f.key} className="field" style={{ gridColumn: f.kind === "text" ? "1 / -1" : undefined,
              outline: (needOrder && ["newo", "amt"].includes(f.key) && !vals[f.key]) || (needCb && f.key === "cb" && !vals.cb) ? "2px solid #E2A400" : undefined, borderRadius: 8 }}>{f.label}{input(f)}</label>)}
          </div>
          {msg && <div className={msg === "บันทึกแล้ว" ? "banner-ok" : "banner-error"} style={{ marginTop: 10 }}>{msg}</div>}
          {!readOnly && editable.length > 0 && <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
            <button className="btn-secondary" onClick={() => save(false)} disabled={busy}><Save size={14} /> บันทึก</button>
            <button className="btn-primary" onClick={() => save(true)} disabled={busy}>{busy ? "กำลังบันทึก…" : "บันทึกแล้วไปลีดถัดไป"}</button></div>}
        </div>
        <div>
          {(row.vals.code || row.vals.abprod) && <div className="stk-pop">
            {row.vals.code && <StockCard s={stockOf(stock, row.vals.code)} label="สินค้าเดิมของลูกค้า" />}
            {row.vals.abprod && <StockCard s={stockOf(stock, null, row.vals.abprod)} label="สินค้าที่ทีม AB ขายได้" />}
          </div>}
          <LeadAdvice supabase={supabase} roundId={row.round_id} />
          <PromoSuggest supabase={supabase} roundId={row.round_id} />
          <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>ข้อมูลลีด</div>
          <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 10px", margin: "0 0 14px", fontSize: 13 }}>
            {fields.filter((f) => f.access === "view" || readOnly).map((f) => row.vals[f.key] != null && <Fragment key={f.key}><dt className="muted">{f.label}</dt><dd style={{ margin: 0 }}>{fmtVal(f, row.vals[f.key])}</dd></Fragment>)}
          </dl>
          <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>ประวัติลีด</div>
          <ol style={{ listStyle: "none", padding: 0, margin: 0, fontSize: 12.5, display: "flex", flexDirection: "column", gap: 6 }}>
            {hist.map((h, i) => <li key={i}><span className="muted">{new Date(h.at).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}</span> · ทีม {h.team} รอบ {h.round_no} · {KIND_LABEL[h.kind] || h.kind}{h.outcome ? `: ${h.outcome}` : ""}{h.detail && h.kind !== "update" ? ` · ${h.detail}` : h.detail && !h.outcome ? ` · ${h.detail}` : ""}{h.who ? ` · ${h.who}` : ""}</li>)}
            {!hist.length && <li className="muted">ยังไม่มีประวัติ</li>}
          </ol>
        </div>
      </div>
    </Modal>
  );
}
