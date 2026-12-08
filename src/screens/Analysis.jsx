import { useState, useEffect } from "react";
import { Download, Info } from "lucide-react";
import { Field, PageHead, Seg, CodeChip, Modal, SortTable } from "../ui";
import { byKey, thb, todayIso, monthStart, fmtDate, matchEmp } from "../lib/helpers";
import { downloadXlsx } from "../lib/io";
import { fetchAll } from "../lib/db";

const idxTone = (v) => (v == null ? "#98A2B3" : v >= 1.1 ? "#2F6F5E" : v <= 0.9 ? "#C1443B" : "#B2730D");
const num = (v, d = 0) => (v == null ? "–" : thb(v, d));

function PersonPages({ app, p, from, to, onClose }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { (async () => {
    const { data, error } = await fetchAll(() => app.supabase.rpc("report_person_pages", { p_from: from, p_to: to, p_emp: p.employee_id }));
    if (error) { app.fail("โหลดไม่สำเร็จ", error); return; }
    setRows(data || []);
  })(); }, [p.employee_id]);
  return (
    <Modal title={`${p.nickname || p.full_name} (${p.emp_code}) — รายเพจ`} onClose={onClose} wide>
      <p className="muted small" style={{ marginTop: 0 }}><button className="btn-ghost small" style={{ float: "right" }} onClick={() => { onClose(); app.openDeep({ mode: "person", ids: [p.employee_id], from, to }); }}>เปิดในรายงานเชิงลึก →</button>{fmtDate(from)} – {fmtDate(to)} · เทียบกับค่าของทุกคนที่ดูแลเพจเดียวกัน · ออเดอร์จากไฟล์ BC (วันที่ไฟล์ยังไม่มีคอลัมน์ออเดอร์ ใช้ค่าประมาณ)</p>
      {!rows ? <p className="muted">กำลังโหลด…</p> : (
        <div className="preview-scroll" style={{ maxHeight: 460 }}>
          <SortTable className="tbl">
            <thead><tr><th>เพจ</th><th className="num">วัน</th><th className="num">ลีด</th><th className="num">ออเดอร์</th><th className="num">% ปิด</th><th className="num">% ปิดของเพจ</th><th className="num">ยอด BC</th><th className="num">ยอด/ลีด</th><th className="num">ยอด/ลีดของเพจ</th><th className="num">ดัชนี</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.page_id}>
                <td>{r.page_name}</td><td className="num">{r.days}</td><td className="num">{num(r.est_leads)}</td><td className="num">{num(r.est_orders)}</td>
                <td className="num"><strong>{r.close_rate == null ? "–" : `${r.close_rate}%`}</strong></td><td className="num muted">{r.page_close_rate == null ? "–" : `${r.page_close_rate}%`}</td>
                <td className="num">฿{thb(r.bc_sales)}</td><td className="num">{num(r.sales_per_lead, 1)}</td><td className="num muted">{num(r.page_sales_per_lead, 1)}</td>
                <td className="num"><strong style={{ color: idxTone(r.perf_index == null ? null : Number(r.perf_index)) }}>{r.perf_index == null ? "–" : Number(r.perf_index).toFixed(2)}</strong></td>
              </tr>
            ))}</tbody>
          </SortTable>
          {!rows.length && <p className="muted small" style={{ padding: 12 }}>ไม่มีเพจที่มีลีดในช่วงนี้</p>}
        </div>
      )}
    </Modal>
  );
}

function PagePeople({ app, pg, from, to, onClose }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { (async () => {
    const { data, error } = await fetchAll(() => app.supabase.rpc("report_page_people", { p_from: from, p_to: to, p_page: pg.page_id }));
    if (error) { app.fail("โหลดไม่สำเร็จ", error); return; }
    setRows(data || []);
  })(); }, [pg.page_id]);
  return (
    <Modal title={`${pg.page_name} — รายแอดมิน`} onClose={onClose} wide>
      <p className="muted small" style={{ marginTop: 0 }}><button className="btn-ghost small" style={{ float: "right" }} onClick={() => { onClose(); app.openDeep({ mode: "page", ids: [pg.page_id], from, to }); }}>เปิดในรายงานเชิงลึก →</button>{fmtDate(from)} – {fmtDate(to)} · ทั้งเพจ: ลีด {thb(pg.leads)} · ปิด {pg.close_rate ?? "–"}% · ยอด/ลีด {num(pg.sales_per_lead, 1)} · ดัชนี 1.00 = เท่าค่าของเพจนี้</p>
      {!rows ? <p className="muted">กำลังโหลด…</p> : (
        <div className="preview-scroll" style={{ maxHeight: 460 }}>
          <SortTable className="tbl">
            <thead><tr><th>แอดมิน</th><th className="num">วัน</th><th className="num">ลีด*</th><th className="num">ออเดอร์</th><th className="num">% ปิด</th><th className="num">ยอด BC</th><th className="num">ยอด/ลีด</th><th className="num">ดัชนี</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.employee_id}>
                <td><strong>{r.nickname}</strong> <span className="muted small mono">{r.emp_code}</span></td><td className="num">{r.days}</td>
                <td className="num">{num(r.est_leads)}</td><td className="num">{num(r.est_orders)}</td><td className="num"><strong>{r.close_rate == null ? "–" : `${r.close_rate}%`}</strong></td>
                <td className="num">฿{thb(r.bc_sales)}</td><td className="num">{num(r.sales_per_lead, 1)}</td>
                <td className="num"><strong style={{ color: idxTone(r.perf_index == null ? null : Number(r.perf_index)) }}>{r.perf_index == null ? "–" : Number(r.perf_index).toFixed(2)}</strong></td>
              </tr>
            ))}</tbody>
          </SortTable>
          {!rows.length && <p className="muted small" style={{ padding: 12 }}>ยังไม่มีแอดมินที่แบ่งลีดของเพจนี้ในช่วงนี้</p>}
        </div>
      )}
    </Modal>
  );
}

export default function Analysis({ app }) {
  const { teams } = app.m;
  const teamBy = byKey(teams, "code");
  const [view, setView] = useState("people");
  const [from, setFrom] = useState(monthStart(todayIso()));
  const [to, setTo] = useState(todayIso());
  const [team, setTeam] = useState("");
  const [people, setPeople] = useState([]);
  const [pages, setPages] = useState([]);
  const [modes, setModes] = useState([]);
  const [minLeads, setMinLeads] = useState(30);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState("");
  const [tick, setTick] = useState(0);
  const [drill, setDrill] = useState(null);
  const [pq, setPq] = useState("");
  const [pageDrill, setPageDrill] = useState(null);

  useEffect(() => {
    if (!from || !to || from > to) return;
    (async () => {
      setLoading(true);
      const [a, b, c, s] = await Promise.all([
        fetchAll(() => app.supabase.rpc("report_people", { p_from: from, p_to: to, p_team: team || null })),
        fetchAll(() => app.supabase.rpc("report_page_metrics", { p_from: from, p_to: to, p_team: team || null })),
        app.supabase.rpc("report_work_mode", { p_from: from, p_to: to, p_team: team || null }),
        app.supabase.from("analysis_settings").select("*").eq("key", "min_leads_rank"),
      ]);
      setLoading(false);
      if (a.error || b.error || c.error) { app.fail("โหลดรายงานไม่สำเร็จ", a.error || b.error || c.error); return; }
      setPeople(a.data || []); setPages(b.data || []); setModes(c.data || []);
      if (s.data?.[0]) setMinLeads(Number(s.data[0].value));
    })();
  }, [from, to, team, tick]);

  const saveMin = async (v) => {
    const { error } = await app.supabase.from("analysis_settings").update({ value: Number(v), updated_at: new Date().toISOString() }).eq("key", "min_leads_rank");
    if (error) app.fail("บันทึกไม่สำเร็จ", error); else { app.flash("บันทึกแล้ว"); setMinLeads(Number(v)); setTick((t) => t + 1); }
  };

  const ranked = people.filter((p) => p.ranked && matchEmp(p, pq)), unranked = people.filter((p) => !p.ranked && matchEmp(p, pq));
  const match = (s) => !q || (s || "").toLowerCase().includes(q.toLowerCase());
  const shownPages = pages.filter((p) => match(p.page_name) || match(p.jst_name));

  const exportXlsx = () => downloadXlsx(`วิเคราะห์ผลงาน_${from}_${to}.xlsx`, [
    { name: "รายคน", widths: [12, 10, 8, 8, 8, 14, 12, 10, 10, 10, 14, 10, 10, 10, 10, 10, 10, 10], aoa: [
      ["รหัส", "ชื่อเล่น", "ทีม", "วันทำงาน", "วัน WFH", "ยอด BC", "ยอด/วันทำงาน", "ลีด (ประมาณ)", "ออเดอร์", "% ปิดการขาย", "฿/ออเดอร์", "ออเดอร์/วัน", "ยอดบนเพจที่มีลีด", "ยอด/ลีด", "ดัชนีเทียบเพจ", "ดัชนีดิบ", "จัดอันดับ", "% ยอดตามแผน", "ขายในวันหยุด (วัน)", "ขายแต่ไม่มีกะ (วัน)"],
      ...people.map((p) => [p.emp_code, p.nickname, p.team || "", p.work_days, p.wfh_days, Number(p.bc_sales), Number(p.sales_per_day) || "", Number(p.est_leads), Number(p.est_orders), p.close_rate ?? "", p.avg_order ?? "", p.orders_per_day ?? "", Number(p.sales_on_leads), Number(p.sales_per_lead) || "",
        Number(p.perf_index) || "", Number(p.raw_index) || "", p.ranked ? "ใช่" : `ลีดไม่ถึง ${minLeads}`, p.sales_on_plan_pct ?? "", p.sold_on_leave_days, p.sold_no_roster_days]),
    ] },
    { name: "รายเพจ", widths: [40, 8, 8, 10, 10, 10, 10, 14, 10, 12, 12, 14, 8, 12, 10, 10, 10, 10], aoa: [
      ["เพจ", "ทีม", "วันที่มีข้อมูล", "ลีด", "แชท (Inbox)", "คอมเมนต์", "ออเดอร์", "ยอดเพจ", "% ปิดการขาย", "ราคาเฉลี่ย/ออเดอร์", "ยอด/ลีด", "ยอด BC", "แอดมินที่ขาย", "แอดมินหลัก", "% ยอดของแอดมินหลัก", "ความแกว่งรายวัน", "ลีด 7 วันล่าสุด", "ลีด 7 วันก่อนหน้า"],
      ...pages.map((p) => [p.page_name, p.team || "", p.days, Number(p.leads), Number(p.inbox), Number(p.comment), Number(p.orders), Number(p.fb_sales), p.close_rate ?? "", p.avg_order ?? "", p.sales_per_lead ?? "",
        Number(p.bc_sales), p.admins, p.top_admin || "", p.top_share ?? "", p.volatility ?? "", Number(p.leads_last7), Number(p.leads_prev7)]),
    ] },
    { name: "WFH vs Onsite", widths: [8, 10, 10, 14, 12, 12, 10], aoa: [
      ["กะ", "สถานที่", "คน-วัน", "ยอด BC", "ยอด/คน-วัน", "ลีด (ประมาณ)", "ยอด/ลีด"],
      ...modes.map((m) => [m.shift_code, m.work_mode === "WFH" ? "WFH" : "Onsite", m.person_days, Number(m.bc_sales), Number(m.sales_per_day), Number(m.est_leads), m.sales_per_lead ?? ""]),
    ] },
  ]);

  const PersonRow = ({ p, i, ...rest }) => (
    <tr {...rest} className="clickable" onClick={() => setDrill(p)} title="คลิกดูรายเพจ">
      <td className="num muted">{i ?? ""}</td>
      <td><strong>{p.nickname || p.full_name}</strong> <span className="muted small mono">{p.emp_code}</span></td>
      <td>{p.team && <CodeChip code={p.team} color={teamBy[p.team]?.color} small />}</td>
      <td className="num" title="ปรับให้คนที่ลีดน้อยเข้าใกล้ 1.00 แล้ว"><strong style={{ color: idxTone(p.ranked ? Number(p.perf_index) : null) }}>{p.perf_index == null ? "–" : Number(p.perf_index).toFixed(2)}</strong></td>
      <td className="num">{num(p.est_leads)}</td>
      <td className="num" title={p.order_days < p.bc_days ? `ออเดอร์จริงจาก BC ${p.order_days} จาก ${p.bc_days} วัน ที่เหลือเป็นค่าประมาณ` : "ออเดอร์จริงจาก BC"}>{num(p.est_orders)}{p.order_days < p.bc_days ? <span className="muted">~</span> : ""}</td>
      <td className="num"><strong>{p.close_rate == null ? "–" : `${p.close_rate}%`}</strong></td>
      <td className="num">{p.sales_per_lead == null ? "–" : `฿${thb(p.sales_per_lead, 1)}`}</td>
      <td className="num">฿{thb(p.bc_sales)}</td>
      <td className="num">{p.avg_order == null ? "–" : `฿${thb(p.avg_order)}`}</td>
      <td className="num">{p.orders_per_day == null ? "–" : thb(p.orders_per_day, 1)}</td>
      <td className="num">{p.work_days || "–"}{p.wfh_days ? <span className="muted small"> ({p.wfh_days} WFH)</span> : ""}</td>
      <td className="num">{p.sales_per_day == null ? "–" : `฿${thb(p.sales_per_day)}`}</td>
      <td className="num">{p.sales_on_plan_pct == null ? <span className="muted small">ไม่มีแผน</span> : `${p.sales_on_plan_pct}%`}</td>
      <td className="num">{p.sold_on_leave_days || p.sold_no_roster_days ? <span style={{ color: "#C1443B" }}>{p.sold_on_leave_days ? `${p.sold_on_leave_days} วันหยุด` : ""}{p.sold_on_leave_days && p.sold_no_roster_days ? " · " : ""}{p.sold_no_roster_days ? `${p.sold_no_roster_days} ไม่มีกะ` : ""}</span> : "–"}</td>
    </tr>
  );

  return (
    <section>
      <PageHead title="วิเคราะห์ผลงาน" sub={`${fmtDate(from)} – ${fmtDate(to)}${team ? ` · ${teamBy[team]?.name}` : " · ทุกทีม"} · คิดวันต่อวัน`}>
        <button className="btn-secondary" onClick={exportXlsx}><Download size={15} /> ส่งออก Excel</button>
      </PageHead>
      <div className="filter-bar card">
        <div className="field date-range-group"><span>ช่วงวันที่</span>
          <div className="date-range"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><span className="date-range-sep">ถึง</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        <Field label="ทีม"><select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">ทุกทีม</option>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
        {view === "pages" && <Field label="ค้นหาเพจ"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ชื่อเพจ / ร้าน JST" /></Field>}
        {view === "people" && <Field label="ค้นหาพนักงาน"><input aria-label="search people" value={pq} onChange={(e) => setPq(e.target.value)} placeholder="ชื่อเล่น ชื่อ หรือรหัส" /></Field>}
        <div className="small muted" style={{ alignSelf: "flex-end" }}>ลีดขั้นต่ำก่อนจัดอันดับ{" "}
          {app.perms.manageSales ? <input aria-label="min leads" type="number" defaultValue={minLeads} key={minLeads} onBlur={(e) => +e.target.value !== minLeads && saveMin(e.target.value)} style={{ width: 70 }} /> : minLeads}
        </div>
      </div>
      <div className="card no-pad" style={{ opacity: loading ? 0.6 : 1 }}>
        <div style={{ padding: "14px 20px 6px" }}><Seg value={view} onChange={setView} options={[{ value: "people", label: "รายคน" }, { value: "pages", label: "รายเพจ" }, { value: "mode", label: "WFH vs Onsite" }]} /></div>
        {view === "people" && (
          <>
            <p className="muted small" style={{ padding: "0 20px" }}><Info size={13} /> <strong>ดัชนีเทียบเพจ</strong> = ยอด BC จริง ÷ ยอดที่ควรได้ตามลีดที่ได้รับ × ยอดต่อลีดปกติของเพจนั้นๆ · 1.00 = เท่าค่าปกติของเพจ, 1.20 = ดีกว่า 20% · * ลีดแบ่งระหว่างคนที่ถูกจัดให้ดูแลเพจ (ถ้าไม่มีการจัด ใช้คนที่มียอดขายในเพจนั้น): วันที่มีลีดรายชั่วโมง แบ่งตามเวลากะ ไม่มีก็แบ่งเท่ากัน · ออเดอร์ = จำนวนจริงจากไฟล์ BC (วันที่ไฟล์ BC ยังไม่มีคอลัมน์ออเดอร์ ใช้ค่าประมาณจากสัดส่วนยอด และมีเครื่องหมาย ~) · ฿/ออเดอร์ = ยอด BC ÷ ออเดอร์ BC · นับเฉพาะวันที่มีข้อมูล BC · คลิกแถวเพื่อดูรายเพจ · &quot;% ยอดตามแผน&quot; นับเฉพาะการจัดเพจที่ทำไว้ก่อนหรือในวันทำงาน</p>
            <div className="preview-scroll">
              <SortTable className="tbl">
                <thead><tr><th className="num">#</th><th>พนักงาน</th><th>ทีม</th><th className="num">ดัชนีเทียบเพจ</th><th className="num">ลีด*</th><th className="num">ออเดอร์</th><th className="num">% ปิดการขาย</th><th className="num">ยอด/ลีด</th><th className="num">ยอด BC</th><th className="num">฿/ออเดอร์</th><th className="num">ออเดอร์/วัน</th><th className="num">วันทำงาน</th><th className="num">ยอด/วัน</th><th className="num">% ตามแผน</th><th className="num">ต้องตรวจ</th></tr></thead>
                <tbody>
                  {ranked.map((p, i) => <PersonRow key={p.employee_id} p={p} i={i + 1} />)}
                  {unranked.length > 0 && <tr><td colSpan={15} className="muted small" style={{ background: "var(--bg-soft, #F7F6F2)" }}>ยังไม่จัดอันดับ — ลีดน้อยกว่า {minLeads} (ตัวเลขยังแกว่งได้มาก)</td></tr>}
                  {unranked.map((p) => <PersonRow key={p.employee_id} p={p} />)}
                </tbody>
              </SortTable>
            </div>
          </>
        )}
        {view === "pages" && (
          <>
            <p className="muted small" style={{ padding: "0 20px" }}><Info size={13} /> ตัวเลขเพจมาจากไฟล์รายงานเพจ (ลีด ออเดอร์ ยอด) · % ปิดการขาย = ออเดอร์ ÷ ลีด · ความแกว่ง = ส่วนเบี่ยงเบนของยอดรายวัน ÷ ค่าเฉลี่ย (ยิ่งสูงยิ่งไม่นิ่ง) · % แอดมินหลักสูง = เพจพึ่งคนเดียว · คลิกแถวเพื่อดู % ปิดการขายของแต่ละแอดมินในเพจนั้น{team ? ` · เลือกทีม ${teamBy[team]?.name}: แสดงเฉพาะเพจที่ทีมนี้ขายหรือได้รับมอบหมาย — ลีด/ออเดอร์/ยอดเพจเป็นของทั้งเพจ ส่วนแอดมินหลักนับเฉพาะคนในทีม` : ""}</p>
            <div className="preview-scroll" style={{ maxHeight: 620 }}>
              <SortTable className="tbl">
                <thead><tr><th>เพจ</th><th className="num">ลีด</th><th className="num">แชท %</th><th className="num">ออเดอร์</th><th className="num">% ปิด</th><th className="num">฿/ออเดอร์</th><th className="num">฿/ลีด</th><th className="num">ยอดเพจ</th><th>แอดมินหลัก</th><th className="num">ความแกว่ง</th><th className="num">ลีด 7 วัน</th></tr></thead>
                <tbody>{shownPages.slice(0, 600).map((p) => {
                  const tr = Number(p.leads_prev7) ? (Number(p.leads_last7) - Number(p.leads_prev7)) / Number(p.leads_prev7) * 100 : null;
                  return (
                    <tr key={p.page_id} className="clickable" onClick={() => setPageDrill(p)} title="คลิกดูรายแอดมิน">
                      <td>{p.page_name} <span className="muted small">{p.days} วัน</span></td>
                      <td className="num">{thb(p.leads)}</td>
                      <td className="num">{Number(p.leads) ? Math.round(Number(p.inbox) / (Number(p.inbox) + Number(p.comment) || 1) * 100) + "%" : "–"}</td>
                      <td className="num">{thb(p.orders)}</td>
                      <td className="num">{p.close_rate == null ? "–" : `${p.close_rate}%`}</td>
                      <td className="num">{num(p.avg_order)}</td>
                      <td className="num">{num(p.sales_per_lead, 1)}</td>
                      <td className="num">฿{thb(p.fb_sales)}</td>
                      <td>{p.top_admin ? <>{p.top_admin} <span className="muted small" style={{ color: Number(p.top_share) >= 60 ? "#C1443B" : undefined }}>{p.top_share}% · {p.admins} คน</span></> : "–"}</td>
                      <td className="num">{p.volatility ?? "–"}</td>
                      <td className="num">{thb(p.leads_last7)}{tr != null && <span className="small" style={{ color: tr >= 0 ? "#2F6F5E" : "#C1443B" }}> {tr >= 0 ? "▲" : "▼"}{Math.abs(Math.round(tr))}%</span>}</td>
                    </tr>
                  );
                })}</tbody>
              </SortTable>
            </div>
          </>
        )}
        {view === "mode" && (
          <>
            <p className="muted small" style={{ padding: "0 20px" }}><Info size={13} /> เทียบ WFH กับ Onsite <strong>ภายในกะเดียวกันเท่านั้น</strong> เพราะช่วงเวลาของกะมีผลต่อยอดมากกว่า · กลุ่มที่มีน้อยกว่า 30 คน-วัน ยังสรุปไม่ได้</p>
            <div className="preview-scroll">
              <SortTable className="tbl">
                <thead><tr><th>กะ</th><th>สถานที่</th><th className="num">คน-วัน</th><th className="num">ยอด BC</th><th className="num">ยอด/คน-วัน</th><th className="num">ยอด/ลีด</th><th></th></tr></thead>
                <tbody>{modes.map((m) => (
                  <tr key={m.shift_code + m.work_mode}>
                    <td><strong>{m.shift_code}</strong></td><td>{m.work_mode === "WFH" ? "🏠 WFH" : "Onsite"}</td>
                    <td className="num">{m.person_days}</td><td className="num">฿{thb(m.bc_sales)}</td><td className="num">฿{thb(m.sales_per_day)}</td>
                    <td className="num">{m.sales_per_lead == null ? "–" : `฿${thb(m.sales_per_lead, 1)}`}</td>
                    <td className="muted small">{m.person_days < 30 ? "ข้อมูลยังน้อย" : ""}</td>
                  </tr>
                ))}</tbody>
              </SortTable>
            </div>
          </>
        )}
      </div>
      {pageDrill && <PagePeople app={app} pg={pageDrill} from={from} to={to} onClose={() => setPageDrill(null)} />}
      {drill && <PersonPages app={app} p={drill} from={from} to={to} onClose={() => setDrill(null)} />}
    </section>
  );
}
