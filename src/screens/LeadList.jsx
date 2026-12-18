// รายการลีด (ผู้ใช้ภายใน): กรอง · เรียง · ดูประวัติทุกรอบ · ส่งออกเป็นไฟล์ 13 คอลัมน์แบบ Sup Assign เดิม
import { useStockLookup, stockOf } from "../lib/stock";
import { StockBadge } from "./Stock";
import { useState, useEffect, useCallback, useMemo, Fragment } from "react";
import * as XLSX from "xlsx";
import { Download, Search, ChevronLeft, ChevronRight } from "lucide-react";
import { PageHead, Modal } from "../ui";
import SortTable from "../components/SortTable";
import { thb } from "../lib/helpers";
import { toSupAssignAoa } from "../lib/leadExport";
import { fmtVal } from "./StaffLeads";

const PAGE = 200;
const STATUS = { pool: "ในคลังรอแบ่ง", waiting: "รอครบวัน", assigned: "อยู่ในมือพนักงาน", closed: "ปิดแล้ว" };
const KIND = { import: "นำเข้า", assign: "แบ่งให้", update: "บันทึกผล", move: "ย้ายผู้ถือ", unassign: "คืนเข้าคลัง", release: "ครบวันรอ เข้าคลัง", close: "ปิดรอบ" };

export default function LeadList({ app }) {
  const { supabase, fail, flash } = app;
  const teams = (app.m.teams || []).filter((t) => t.code !== "P");
  const [f, setF] = useState({ team: "", status: "", outcome: null, hist: null, q: "", od_from: "", od_to: "" });
  const [page, setPage] = useState(0);
  const [res, setRes] = useState(null);
  const [fields, setFields] = useState([]);
  const [opts, setOpts] = useState({});
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);

  const filter = useMemo(() => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== "" && v != null)), [f]);
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("lead_list", { p_filter: filter, p_limit: PAGE, p_offset: page * PAGE });
    if (error) return fail("โหลดรายการลีดไม่ได้: " + error.message);
    setRes(data);
  }, [supabase, filter, page, fail]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(0); }, [filter]);
  useEffect(() => { (async () => {
    const [a, b] = await Promise.all([supabase.from("lead_fields").select("key,label,kind").is("archived_at", null).order("sort_order"),
      supabase.from("lead_field_options").select("field_key,label,color").in("field_key", ["last", "hist"]).is("archived_at", null).order("sort_order")]);
    setFields(a.data || []); const by = {}; for (const o of b.data || []) (by[o.field_key] ||= []).push(o); setOpts(by);
  })(); }, [supabase]);

  const exportAll = async () => {
    setBusy(true);
    try {
      const all = [];
      for (let off = 0; ; off += 2000) {
        const { data, error } = await supabase.rpc("lead_list", { p_filter: filter, p_limit: 2000, p_offset: off });
        if (error) throw error;
        all.push(...data.rows); if (data.rows.length < 2000) break;
      }
      const ws = XLSX.utils.aoa_to_sheet(toSupAssignAoa(all));
      ws["!cols"] = [16, 18, 16, 34, 18, 28, 10, 13, 18, 24, 12, 14, 24].map((w) => ({ wch: w }));
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "ลีด");
      XLSX.writeFile(wb, `ลีด ${f.team ? "ทีม " + f.team + " " : ""}${new Date().toISOString().slice(0, 10)}.xlsx`);
      flash(`ส่งออก ${thb(all.length)} ลีด`);
    } catch (e) { fail("ส่งออกไม่สำเร็จ: " + e.message); }
    setBusy(false);
  };

  const F = Object.fromEntries(fields.map((x) => [x.key, x]));
  const color = (k, v) => opts[k]?.find((o) => o.label === v)?.color;
  const dot = (k, v) => v ? <span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}><i style={{ width: 8, height: 8, borderRadius: 4, background: color(k, v) || "#C7CDD4", display: "inline-block" }} />{v}</span> : null;
  const stock = useStockLookup(app.supabase, [...new Set((res?.rows || []).map((r) => r.vals.code).filter(Boolean))], []);
  const cols = [
    { key: "order_no", label: "เลขออเดอร์", value: (r) => r.order_no, render: (r) => <span className="mono">{r.order_no}</span> },
    { key: "p", label: "สินค้า", value: (r) => r.vals.p, render: (r) => <span title={r.vals.p}>{String(r.vals.p || "").slice(0, 32)}</span> },
    { key: "_stock", label: "สต็อก", value: (r) => stockOf(stock, r.vals.code)?.available ?? -1e9, render: (r) => (r.vals.code ? <StockBadge s={stockOf(stock, r.vals.code)} compact /> : "") },
    { key: "team", label: "ทีม", value: (r) => r.team }, { key: "round_no", label: "รอบ", num: true, value: (r) => r.round_no },
    { key: "status", label: "สถานะ", value: (r) => r.status, render: (r) => STATUS[r.status] || r.status },
    { key: "nickname", label: "ผู้ถือ", value: (r) => r.emp_code || "", render: (r) => r.nickname || r.emp_code ? <><b>{r.nickname}</b> <span className="muted small">{r.emp_code}</span></> : "" },
    { key: "outcome", label: "ผลการโทร", value: (r) => r.outcome || "", render: (r) => dot("last", r.outcome) || <span className="muted small">ยังไม่โทร</span> },
    { key: "hist", label: "ประวัติลีด", value: (r) => r.vals.hist || "", render: (r) => dot("hist", r.vals.hist) },
    { key: "amt", label: "ยอดขาย", num: true, value: (r) => (r.vals.amt == null ? null : +r.vals.amt), render: (r) => (r.vals.amt == null ? "" : "฿" + thb(r.vals.amt)) },
    { key: "od", label: "วันที่ออเดอร์เดิม", value: (r) => r.vals.od, render: (r) => fmtVal({ kind: "date" }, r.vals.od) },
  ];
  const pages = res ? Math.ceil(res.total / PAGE) : 0;
  const sel = (k, list, label) => <label className="field">{label}<select value={f[k] ?? "__all"} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value === "__all" ? null : e.target.value }))}>
    <option value="__all">ทั้งหมด</option>{list}</select></label>;
  return (
    <div>
      <PageHead title="รายการลีด" sub="ลีดทุกใบพร้อมรอบล่าสุด · กดแถวดูประวัติทุกรอบทุกทีม · ส่งออกเป็นไฟล์ 13 คอลัมน์แบบ Sup Assign เดิม (นำกลับเข้าระบบได้)">
        <button className="btn-primary" onClick={exportAll} disabled={busy || !res?.total}><Download size={15} /> {busy ? "กำลังส่งออก…" : `ส่งออก Excel (${thb(res?.total || 0)})`}</button>
      </PageHead>
      <section className="card" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 14 }}>
        <label className="field">ทีม<select value={f.team} onChange={(e) => setF((x) => ({ ...x, team: e.target.value }))}><option value="">ทุกทีม</option>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></label>
        <label className="field">สถานะ<select value={f.status} onChange={(e) => setF((x) => ({ ...x, status: e.target.value }))}><option value="">ทุกสถานะ</option>{Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        {sel("outcome", [<option key="none" value="">ยังไม่โทร</option>, ...(opts.last || []).map((o) => <option key={o.label}>{o.label}</option>)], "ผลการโทร")}
        {sel("hist", [<option key="none" value="">ไม่มีประวัติ</option>, ...(opts.hist || []).map((o) => <option key={o.label}>{o.label}</option>)], "ประวัติลีด")}
        <label className="field">วันที่ออเดอร์ ตั้งแต่<input type="date" value={f.od_from} onChange={(e) => setF((x) => ({ ...x, od_from: e.target.value }))} /></label>
        <label className="field">ถึง<input type="date" value={f.od_to} onChange={(e) => setF((x) => ({ ...x, od_to: e.target.value }))} /></label>
        <label className="field">ค้นหา<span style={{ display: "flex", alignItems: "center", gap: 6 }}><Search size={14} /><input value={f.q} onChange={(e) => setF((x) => ({ ...x, q: e.target.value.trim() }))} placeholder="เลขออเดอร์ / สินค้า" style={{ flex: 1 }} /></span></label>
      </section>
      <section className="card" style={{ padding: 0, overflowX: "auto" }}>
        {!res ? <div className="muted" style={{ padding: 16 }}>กำลังโหลด…</div> :
          <SortTable columns={cols} rows={res.rows} rowKey={(r) => r.round_id} onRowClick={(r) => setOpen(r)} minWidth={1000} initialSort={{ key: "order_no", dir: 1 }} emptyText="ไม่มีลีดตามตัวกรอง" />}
      </section>
      {pages > 1 && <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, marginTop: 8 }}>
        <span className="small muted">หน้า {page + 1} / {pages} · ลีด {thb(res.total)} ใบ (เรียงในหน้านี้)</span>
        <button className="btn-ghost" onClick={() => setPage((p) => p - 1)} disabled={page === 0}><ChevronLeft size={15} /></button>
        <button className="btn-ghost" onClick={() => setPage((p) => p + 1)} disabled={page >= pages - 1}><ChevronRight size={15} /></button></div>}
      {open && <LeadDetail supabase={supabase} row={open} F={F} fields={fields} onClose={() => setOpen(null)} />}
    </div>
  );
}

function LeadDetail({ supabase, row, F, fields, onClose }) {
  const [hist, setHist] = useState(null);
  useEffect(() => { supabase.rpc("lead_history", { p_lead: row.lead_id }).then(({ data }) => setHist(data || [])); }, [supabase, row.lead_id]);
  const say = (h) => { const d = h.detail || {};
    if (h.kind === "update") return Object.entries(d.values || {}).map(([k, v]) => `${F[k]?.label || k}: ${v ?? "—"}`).join(" · ");
    if (h.kind === "import") return [d.action && `วิธี: ${d.action}`, d.status && `สถานะ: ${STATUS[d.status] || d.status}`].filter(Boolean).join(" · ");
    return d.reason || ""; };
  return (
    <Modal title={`ลีด ${row.order_no}`} onClose={onClose} wide="xl">
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1.3fr)", gap: 18 }}>
        <div>
          <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>ตอนนี้: ทีม {row.team} รอบ {row.round_no} · {STATUS[row.status]}{row.nickname || row.emp_code ? ` · ${row.nickname || ""} (${row.emp_code || "—"})` : ""}</div>
          <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 10px", margin: 0, fontSize: 13 }}>
            {fields.filter((x) => x.key !== "o" && x.key !== "emp" && row.vals[x.key] != null && row.vals[x.key] !== "").map((x) => <Fragment key={x.key}><dt className="muted">{x.label}</dt><dd style={{ margin: 0 }}>{fmtVal(x, row.vals[x.key])}</dd></Fragment>)}
          </dl>
        </div>
        <div>
          <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>ประวัติทุกรอบ</div>
          {hist == null ? <span className="muted small">กำลังโหลด…</span> :
            <ol style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8, fontSize: 12.5 }}>{hist.map((h, i) => <li key={i} style={{ borderLeft: "3px solid var(--border)", paddingLeft: 8 }}>
              <span className="muted">{new Date(h.at).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}</span> · ทีม {h.team || "—"} รอบ {h.round_no || "—"} · <b>{KIND[h.kind] || h.kind}</b>{h.who ? ` · ${h.who}` : ""}
              {say(h) && <div>{say(h)}</div>}</li>)}</ol>}
        </div>
      </div>
    </Modal>
  );
}
