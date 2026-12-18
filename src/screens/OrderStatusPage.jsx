// เมนู "สถานะออเดอร์" (ผู้ดูแลเท่านั้น · พนักงานไม่มีเมนูนี้ และ RPC ปฏิเสธพนักงาน)
// ภาพรวม/รายคน/ยกเลิก ใช้ตัวเลขรวมรายวันเดิม (returns_daily_stats) · รายวัน + เลขออเดอร์ + Export ใช้รายออเดอร์ (order_status_list)
import { useState, useEffect, useMemo } from "react";
import { Download, Package } from "lucide-react";
import SortTable from "../components/SortTable";
import { thb, todayIso, monthEnd, fmtDateDow, errText } from "../lib/helpers";
import { downloadXlsx } from "../lib/io";
import { OrderStatus, statusOf } from "./SalesAnalytics";

const ST = [["dl", "จัดส่งสำเร็จ", "#0E8A6A"], ["tr", "อยู่ระหว่างขนส่ง", "#3E7CB1"], ["rt", "ตีกลับ", "#B8791F"], ["cn", "ยกเลิก", "#667085"]];
const STN = Object.fromEntries(ST.map(([k, l, c]) => [k, { l, c }]));
const money = (v) => (v == null || !Number.isFinite(+v) ? "—" : `฿${thb(Math.round(v))}`);
const pc = (v) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1)}%`);
const dshort = (s) => (s ? `${+s.slice(8)}/${+s.slice(5, 7)}` : "");
const Badge = ({ s }) => <span className="os-badge" style={{ background: STN[s]?.c || "#999" }}>{STN[s]?.l || s}</span>;

export default function OrderStatusPage({ app }) {
  const { supabase, fail } = app;
  const [ym, setYm] = useState(todayIso().slice(0, 7));
  const [team, setTeam] = useState("");
  const [emp, setEmp] = useState("");
  const [rd, setRd] = useState(null); // ตัวเลขรวมรายวัน
  const [L, setL] = useState(null); // รายออเดอร์
  const [day, setDay] = useState("");
  const [st, setSt] = useState("");
  const [q, setQ] = useState("");
  const [by, setBy] = useState("o");
  const from = ym + "-01", to = monthEnd(from);

  useEffect(() => { // เปิดครั้งแรก: ไปเดือนล่าสุดที่มีข้อมูล ถ้าเดือนนี้ยังไม่มี
    let live = true;
    supabase.rpc("returns_daily_stats", { p_from: from, p_to: to, p_team: null, p_emp: null }).then(({ data }) => {
      if (live && data?.last_date && data.last_date < from) setYm(data.last_date.slice(0, 7));
    });
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true; setRd(null); setL(null);
    Promise.all([
      supabase.rpc("returns_daily_stats", { p_from: from, p_to: to, p_team: team || null, p_emp: emp || null }),
      supabase.rpc("order_status_list", { p_from: from, p_to: to, p_team: team || null, p_emp: emp || null }),
    ]).then(([a, b]) => {
      if (!live) return;
      if (a.error) fail?.("โหลดสถานะออเดอร์ไม่สำเร็จ: " + errText(a.error));
      if (b.error) fail?.("โหลดรายการออเดอร์ไม่สำเร็จ: " + errText(b.error));
      setRd(a.error ? { days: [] } : a.data || { days: [] });
      setL(b.error ? { orders: [], people: [], missing: [], err: true } : b.data || { orders: [], people: [], missing: [] });
    });
    return () => { live = false; };
  }, [supabase, from, to, team, emp, fail]);
  useEffect(() => { setDay(""); }, [ym, team, emp]);

  const people = useMemo(() => new Map((L?.people || []).map((p) => [p.id, p])), [L]);
  const orders = useMemo(() => (L?.orders || []).map(([no, d, e, s, amt, bs, pf, rdt, rs, sd]) => {
    const p = people.get(e); return { id: no + "|" + e, no, d, e, s, amt: +amt || 0, bs: bs || "", pf: pf || "", rdt: rdt || "", rs: rs || "", sd: sd || "", name: p ? `${p.emp_code} ${p.nickname}` : "", team: p?.team || "" };
  }), [L, people]);
  const hasRs = orders.some((o) => o.rs), hasSd = orders.some((o) => o.sd);
  const view = useMemo(() => {
    const t = q.trim().toLowerCase();
    return orders.filter((o) => (!day || o.d === day) && (!st || o.s === st) && (!t || o.no.toLowerCase().includes(t) || o.pf.toLowerCase().includes(t)));
  }, [orders, day, st, q]);
  // รายวันจากตัวเลขรวม (ตรงกับหน้าแรก/วิเคราะห์เชิงลึก) · วันที่มีรายออเดอร์แล้วกดดูเลขออเดอร์ได้
  const missing = useMemo(() => new Set(L?.missing || []), [L]);
  const days = useMemo(() => (rd?.days || []).filter((x) => x.d >= from && x.d <= to).map((x) => {
    const s = statusOf({ sold: +x.sold || 0, ret: +x.ret || 0, sa: +x.sold_amt || 0, ra: +x.ret_amt || 0, pe: +x.pend || 0, pa: +x.pend_amt || 0, cn: +x.canc || 0, ca: +x.canc_amt || 0 });
    return { id: x.d, d: x.d, s, miss: missing.has(x.d) };
  }).filter((x) => x.s.to > 0), [rd, from, to, missing]);
  const dayTot = useMemo(() => { if (!days.length) return null; const T = statusOf((rd?.days || []).filter((x) => x.d >= from && x.d <= to).reduce((t, x) => ({ sold: t.sold + (+x.sold || 0), ret: t.ret + (+x.ret || 0), sa: t.sa + (+x.sold_amt || 0), ra: t.ra + (+x.ret_amt || 0), pe: t.pe + (+x.pend || 0), pa: t.pa + (+x.pend_amt || 0), cn: t.cn + (+x.canc || 0), ca: t.ca + (+x.canc_amt || 0) }), { sold: 0, ret: 0, sa: 0, ra: 0, pe: 0, pa: 0, cn: 0, ca: 0 })); return { id: "_t", d: "", s: T }; }, [days, rd, from, to]);
  const stCount = useMemo(() => { const c = { "": 0 }; for (const o of orders) if (!day || o.d === day) { c[""]++; c[o.s] = (c[o.s] || 0) + 1; } return c; }, [orders, day]);

  const exportXlsx = () => {
    const sel = [day && `วันที่ ${day}`, st && STN[st].l, emp && people.get(emp)?.emp_code, team && `ทีม ${team}`].filter(Boolean).join(" ");
    const head = ["วันที่สั่งซื้อ", "เลขออเดอร์ (Document No.)", "Platform Order No.", "รหัสพนักงาน", "ชื่อเล่น", "ทีม", "สถานะ", "สถานะใน BC", "ยอดเงิน (รวม VAT)", "วันที่ตีกลับ (ใบ SR)", ...(hasRs ? ["สาเหตุ / หมายเหตุ"] : []), ...(hasSd ? ["วันที่จัดส่ง"] : [])];
    const rows = [...view].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.no < b.no ? -1 : 1)).map((o) => { const p = people.get(o.e); return [o.d, o.no, o.pf, p?.emp_code || "", p?.nickname || "", o.team, STN[o.s]?.l || o.s, o.bs, o.amt, o.rdt, ...(hasRs ? [o.rs] : []), ...(hasSd ? [o.sd] : [])]; });
    const sum = (list, k) => { const m = new Map(); for (const o of list) { const key = k(o); const x = m.get(key) || { n: 0, a: 0, dl: 0, tr: 0, rt: 0, cn: 0, adl: 0, atr: 0, art: 0, acn: 0 }; x.n++; x.a += o.amt; x[o.s]++; x["a" + o.s] += o.amt; m.set(key, x); } return m; };
    const line = (x) => [x.n, x.dl, x.tr, x.rt, x.cn, Math.round(x.a * 100) / 100, Math.round(x.adl * 100) / 100, Math.round(x.atr * 100) / 100, Math.round(x.art * 100) / 100, Math.round(x.acn * 100) / 100];
    const sh = ["ออเดอร์ทั้งหมด", "จัดส่งสำเร็จ", "อยู่ระหว่างขนส่ง", "ตีกลับ", "ยกเลิก", "ยอดเงินทั้งหมด", "ยอด จัดส่งสำเร็จ", "ยอด อยู่ระหว่างขนส่ง", "ยอด ตีกลับ", "ยอด ยกเลิก"];
    const base = orders.filter((o) => !day || o.d === day);
    const byP = [...sum(base, (o) => o.e)].map(([e, x]) => { const p = people.get(e); return [p?.emp_code || "", p?.nickname || "", p?.team || "", ...line(x)]; }).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const byD = [...sum(base, (o) => o.d)].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, x]) => [d, ...line(x)]);
    downloadXlsx(`สถานะออเดอร์ ${ym}${sel ? " " + sel : ""}.xlsx`, [
      { name: "รายออเดอร์", aoa: [head, ...rows], widths: [12, 22, 22, 12, 14, 8, 16, 14, 14, 14] },
      { name: "รายคน", aoa: [["รหัสพนักงาน", "ชื่อเล่น", "ทีม", ...sh], ...byP], widths: [12, 14, 8, ...sh.map(() => 13)] },
      { name: "รายวัน", aoa: [["วันที่สั่งซื้อ", ...sh], ...byD], widths: [12, ...sh.map(() => 13)] },
    ]);
  };

  const pick = (id) => { setEmp(id); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const dcol = (k, l) => ({ key: k, label: l + (by === "a" ? " (บาท)" : ""), num: true, value: (r) => (by === "a" ? r.s.a[k] : r.s.o[k]),
    render: (r) => <span>{by === "a" ? money(r.s.a[k]) : thb(r.s.o[k])} <span className="muted small">{pc((by === "a" ? r.s.pa : r.s.po)[k])}</span></span> });
  const empName = emp && people.get(emp) ? `${people.get(emp).emp_code} ${people.get(emp).nickname}` : "";
  return (
    <div className="os-page">
      <div className="card">
        <div className="card-head-row">
          <h3 style={{ margin: 0, marginRight: "auto" }}><Package size={18} style={{ verticalAlign: -3 }} /> สถานะออเดอร์</h3>
          <label className="small">เดือน <input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} /></label>
          <select value={team} onChange={(e) => { setTeam(e.target.value); setEmp(""); }}><option value="">ทุกทีม</option>{app.m.teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
          <select value={emp} onChange={(e) => setEmp(e.target.value)}><option value="">ทุกคน</option>
            {[...people.values()].filter((p) => !team || p.team === team).map((p) => <option key={p.id} value={p.id}>{p.emp_code} {p.nickname}</option>)}</select>
          {emp && <button type="button" className="btn-link" onClick={() => setEmp("")}>ดูทุกคน</button>}
        </div>
        <p className="muted small" style={{ margin: "8px 0 0" }}>จากไฟล์ Sales Lines ของ BC ที่นำเข้าที่เมนู นำเข้าข้อมูล · นับตามวันที่สั่งซื้อ · ข้อมูลถึง {L?.last_date ? fmtDateDow(L.last_date) : "—"}{empName ? ` · กำลังดู ${empName}` : ""}</p>
        {L && L.missing?.length > 0 && <p className="os-warn">วันที่ {L.missing.map(dshort).join(", ")} นำเข้าก่อนระบบเก็บเลขออเดอร์ ตัวเลขรวมยังถูกต้อง แต่ยังไม่มีรายการเลขออเดอร์ · นำเข้าไฟล์ Sales Lines ของวันเหล่านั้นใหม่อีกครั้งเพื่อดูและ Export เลขออเดอร์</p>}
      </div>

      {!rd ? <div className="card"><p className="muted">กำลังโหลด…</p></div>
        : !days.length ? <div className="card"><p className="muted">ยังไม่มีข้อมูลสถานะออเดอร์ในเดือนนี้</p></div>
        : <OrderStatus rd={rd} from={from} to={to} staff={false} isTeam={!emp} onPick={pick} />}

      {days.length > 0 && <div className="card" style={{ marginTop: 12 }}>
        <h4 style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>สถานะออเดอร์รายวัน
          <span className="seg" style={{ margin: 0 }}>{[["o", "ออเดอร์"], ["a", "บาท"]].map(([k, l]) => <button key={k} type="button" className={"seg-btn" + (by === k ? " on" : "")} onClick={() => setBy(k)}>{l}</button>)}</span>
          <span className="muted small">% = สัดส่วนของออเดอร์ทั้งหมดของวันนั้น · กดแถวเพื่อดูเลขออเดอร์ของวันนั้นด้านล่าง</span></h4>
        <SortTable rows={days} foot={dayTot} rowKey={(r) => r.id} selectedKey={day} onRowClick={(r) => { setDay(r.d === day ? "" : r.d); document.getElementById("os-list")?.scrollIntoView({ behavior: "smooth" }); }}
          initialSort={{ key: "d", dir: -1 }} minWidth={980} columns={[
            { key: "d", label: "วันที่สั่งซื้อ", value: (r) => r.d, render: (r) => (r.id === "_t" ? <b>ทั้งเดือน</b> : <span>{fmtDateDow(r.d)}{r.miss && <span className="muted small"> · ยังไม่มีเลขออเดอร์</span>}</span>) },
            { key: "all", label: by === "a" ? "ทั้งหมด (บาท)" : "ทั้งหมด", num: true, value: (r) => (by === "a" ? r.s.ta : r.s.to), render: (r) => (by === "a" ? money(r.s.ta) : thb(r.s.to)) },
            ...ST.map(([k, l]) => dcol(k, l)),
          ]} />
      </div>}

      <div className="card" id="os-list" style={{ marginTop: 12 }}>
        <div className="card-head-row">
          <h4 style={{ margin: 0, marginRight: "auto" }}>เลขออเดอร์ {day ? `วันที่ ${fmtDateDow(day)}` : "ทั้งเดือน"}{empName ? ` · ${empName}` : ""}</h4>
          {day && <button type="button" className="btn-link" onClick={() => setDay("")}>ดูทั้งเดือน</button>}
          <input type="search" placeholder="ค้นหาเลขออเดอร์ / Platform Order No." value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 240 }} />
          <button type="button" className="btn-secondary" disabled={!view.length} onClick={exportXlsx}><Download size={15} /> Export Excel ({thb(view.length)})</button>
        </div>
        <div className="seg" style={{ margin: "10px 0" }}>
          {[["", "ทั้งหมด"], ...ST.map(([k, l]) => [k, l])].map(([k, l]) => <button key={k || "all"} type="button" className={"seg-btn" + (st === k ? " on" : "")} onClick={() => setSt(k)}>{l} {thb(stCount[k] || 0)}</button>)}
        </div>
        {!L ? <p className="muted">กำลังโหลด…</p>
          : <SortTable rows={view} rowKey={(o) => o.id} limit={500} initialSort={{ key: "d", dir: -1 }} minWidth={1080}
              emptyText={orders.length ? "ไม่พบออเดอร์ตามตัวกรอง" : "ยังไม่มีเลขออเดอร์ในเดือนนี้ · นำเข้าไฟล์ Sales Lines ใหม่ที่เมนู นำเข้าข้อมูล"} columns={[
              { key: "d", label: "วันที่สั่งซื้อ", value: (o) => o.d + o.no, render: (o) => dshort(o.d) },
              { key: "no", label: "เลขออเดอร์", render: (o) => <b>{o.no}</b> },
              { key: "pf", label: "Platform Order No." },
              { key: "name", label: "พนักงาน", render: (o) => <span>{o.name} <span className="muted small">{o.team}</span></span> },
              { key: "s", label: "สถานะ", value: (o) => ST.findIndex(([k]) => k === o.s), render: (o) => <Badge s={o.s} /> },
              { key: "bs", label: "สถานะใน BC" },
              { key: "amt", label: "ยอดเงิน", num: true, render: (o) => money(o.amt) },
              { key: "rdt", label: "วันที่ตีกลับ (SR)", value: (o) => o.rdt || null, render: (o) => (o.s === "rt" ? (o.rdt ? dshort(o.rdt) : <span className="muted small">ยังไม่มีใบ SR</span>) : "") },
              ...(hasSd ? [{ key: "sd", label: "วันที่จัดส่ง", value: (o) => o.sd || null, render: (o) => dshort(o.sd) }] : []),
              ...(hasRs ? [{ key: "rs", label: "สาเหตุ / หมายเหตุ" }] : []),
            ]} />}
        <p className="muted small" style={{ marginTop: 8 }}>ยอดเงินต่อออเดอร์ไม่รวมบรรทัดที่ยกเลิก (ยกเว้นออเดอร์ที่ยกเลิกทั้งใบ) · ออเดอร์ที่มีคนขาย 2 คน แสดงแยกแถวตามส่วนของแต่ละคน · Export ได้ทุกแถวตามตัวกรอง พร้อมแผ่นสรุปรายคนและรายวัน</p>
      </div>
    </div>
  );
}
