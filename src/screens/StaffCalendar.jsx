// แอปพนักงาน: ปฏิทินของฉัน · วันทำงาน/หยุด/ลา, ยอดรายวันเทียบเป้า (สี), นัดโทรกลับจากลีด
import { useState, useEffect } from "react";
import { ChevronLeft, ChevronRight, PhoneCall } from "lucide-react";
import { Modal } from "../ui";
import { thb, todayIso, addDays, monthStart, fmtDateDow } from "../lib/helpers";

const lastDay = (m) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); };
const shiftM = (m, k) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm - 1 + k, 1)).toISOString().slice(0, 10); };
const TH_M = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const monthLabel = (m) => `${TH_M[+m.slice(5, 7) - 1]} ${+m.slice(0, 4) + 543}`;

export function MyCalendar({ supabase, openDay, goLeads }) {
  const [m, setM] = useState(monthStart(todayIso()));
  const [d, setD] = useState(null);
  const [cbDay, setCbDay] = useState(null);
  useEffect(() => {
    setD(null);
    const to = lastDay(m);
    Promise.all([
      supabase.rpc("my_roster", { p_from: m, p_to: to }),
      supabase.rpc("my_tls_rows", { p_from: m, p_to: to }),
      supabase.rpc("my_daily_targets", { p_from: m, p_to: to }),
      supabase.rpc("my_callbacks", { p_from: m, p_to: to }),
    ]).then(([a, b, c, e]) => setD({
      roster: Object.fromEntries((a.data || []).map((r) => [r.work_date, r])),
      sales: Object.fromEntries((b.data || []).filter((r) => r.who === "me").map((r) => [r.work_date, r])),
      tg: Object.fromEntries((c.data || []).map((r) => [r.work_date, +r.target])),
      cb: (e.data || []).reduce((o, r) => { (o[r.cb] = o[r.cb] || []).push(r); return o; }, {}),
    }));
  }, [m]);
  const t = todayIso(), lead = (new Date(m + "T00:00:00").getDay() + 6) % 7;
  const days = []; for (let x = m; x <= lastDay(m); x = addDays(x, 1)) days.push(x);
  const rows = d ? Object.values(d.roster) : [];
  const work = rows.filter((r) => r.shift_code && !r.leave_code).length, off = rows.filter((r) => r.leave_code).length;
  const total = d ? Object.values(d.sales).reduce((s, r) => s + (+r.sales || 0), 0) : 0;
  const cbOpen = d ? Object.values(d.cb).flat().filter((r) => !r.done).length : 0;
  return (
    <>
      <div className="staff-bar">
        <button className="icon-btn" aria-label="เดือนก่อน" onClick={() => setM(shiftM(m, -1))}><ChevronLeft size={16} /></button>
        <b className="sx-month">{monthLabel(m)}</b>
        <button className="icon-btn" aria-label="เดือนถัดไป" onClick={() => setM(shiftM(m, 1))}><ChevronRight size={16} /></button>
        <span className="sx-chip">ทำงาน {work} วัน</span><span className="sx-chip off">หยุด/ลา {off} วัน</span>
        {total > 0 && <span className="sx-chip money">ยอดขาย ฿{thb(total)}</span>}
        {cbOpen > 0 && <span className="sx-chip cb"><PhoneCall size={12} /> นัดโทรกลับ {cbOpen}</span>}
      </div>
      <div className="cal-legend small muted"><i className="lg hit" /> ถึงเป้า <i className="lg near" /> 80–99% <i className="lg low" /> ต่ำกว่า 80% <i className="lg cbk" /> มีนัดโทรกลับ</div>
      {!d ? <p className="muted">กำลังโหลด…</p> : (
        <div className="card staff-cal">
          {["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"].map((x) => <div key={x} className="staff-cal-h">{x}</div>)}
          {[...Array(lead).fill(null), ...days].map((x, i) => {
            if (!x) return <div key={"e" + i} />;
            const r = d.roster[x], s = d.sales[x], tg = d.tg[x], cb = d.cb[x] || [];
            const pct = s?.sales != null && tg ? (+s.sales / tg) * 100 : null;
            const tone = pct == null ? "" : pct >= 100 ? " hit" : pct >= 80 ? " near" : " low";
            return (
              <div key={x} className={"staff-cal-d" + (x === t ? " today" : "") + (r?.leave_code ? " off" : "") + (x > t ? " future" : "") + tone}>
                <button type="button" className="cal-day-btn" onClick={() => openDay(x)} aria-label={`ผลงานวันที่ ${+x.slice(8)}`}>
                  <div className="staff-cal-n">{+x.slice(8)}</div>
                  {r?.leave_code ? <b>{r.leave_name || r.leave_code}</b> : r?.shift_code ? <span>{r.shift_code}{r.half_leave_code ? ` · ${r.half_leave_name || r.half_leave_code}ครึ่งวัน` : ""}</span> : null}
                  {s?.sales != null && <em className="staff-cal-s">฿{thb(+s.sales)}</em>}
                  {pct != null && <small className="cal-pct">{pct.toFixed(0)}%</small>}
                </button>
                {cb.length > 0 && <button type="button" className={"cal-cb" + (cb.every((c) => c.done) ? " done" : "")} onClick={() => setCbDay(x)} aria-label={`นัดโทรกลับ ${cb.length} ราย`}><PhoneCall size={11} /> {cb.length}</button>}
              </div>
            );
          })}
        </div>
      )}
      {cbDay && d && (
        <Modal title={`นัดโทรกลับ ${fmtDateDow(cbDay)}`} onClose={() => setCbDay(null)}>
          <ul className="cb-list">{(d.cb[cbDay] || []).map((c) => <li key={c.round_id}><b>{c.order_no}</b> <span>{c.product}</span> <em className={c.done ? "ok" : ""}>{c.done ? "โทรแล้ว" : "ยังไม่โทร"}</em></li>)}</ul>
          <div style={{ textAlign: "right", marginTop: 12 }}><button className="btn-primary" onClick={() => { setCbDay(null); goLeads(); }}><PhoneCall size={14} /> ไปที่ลีดของฉัน</button></div>
        </Modal>
      )}
    </>
  );
}
