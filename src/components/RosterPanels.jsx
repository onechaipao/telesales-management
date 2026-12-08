// TSM: หน้าต่างรายวัน (ใครมาทำงาน + ยอดคาดการณ์) และรายคน (วันลา + ยอดที่เสียไป)
import { Modal, Kpi, CodeChip } from "../ui";
import { thb, fmtDateDow, fmtShort } from "../lib/helpers";

const money = (v) => (v == null ? "–" : `฿${thb(v)}`);
const NOTE = "ผลกระทบ = ยอดที่คนนั้นน่าจะขายได้ถ้ามาทำงานวันนั้น · ยอดคาดการณ์ = ค่าเฉลี่ยยอดต่อวันของแต่ละคนใน 8 สัปดาห์ก่อนหน้า (คนที่มีประวัติน้อยใช้ค่าเฉลี่ยทีมช่วย) × ปัจจัยวันในสัปดาห์ของทีม ใช้เฉพาะข้อมูลก่อนวันนั้น";

export function DayPanel({ date, emps, rows, keyOf, leaveBy, teamBy, fc, actualOf, onClose }) {
  const working = [], off = [], leave = [];
  emps.forEach((e) => {
    const r = rows.get(keyOf(date, e.id));
    if (r?.leave_code) (leaveBy[r.leave_code]?.is_day_off ? off : leave).push({ ...e, code: r.leave_code });
    else if (r?.shift_code) working.push(e);
  });
  const day = fc ? fc.expectDay(working.map((e) => ({ id: e.id, team: e.team, e })), date) : null;
  const lost = fc ? leave.map((e) => ({ ...e, exp: fc.expect(e.id, e.team, date).value })) : leave;
  const actual = working.reduce((s, e) => { const v = actualOf(e.id, date); return v == null ? s : (s ?? 0) + v; }, null);
  const teams = [...new Set(working.map((e) => e.team))];
  return (
    <Modal title={`ใครมาทำงาน · ${fmtDateDow(date)}`} onClose={onClose} wide>
      <div className="kpi-grid">
        <Kpi label="มาทำงาน" value={`${working.length} คน`} />
        <Kpi label="หยุด / ลา" value={`${off.length} / ${leave.length} คน`} />
        <Kpi label="ยอดคาดการณ์" value={day?.total ? money(day.total) : "ยังไม่มีข้อมูล"} sub={day?.total ? `ช่วงที่น่าจะเป็น ${money(day.low)} – ${money(day.high)}` : "นำเข้าข้อมูล Runrat ก่อน"} />
        {actual != null && <Kpi label="ยอดจริง" value={money(actual)} sub={day?.total ? `${actual >= day.total ? "สูงกว่า" : "ต่ำกว่า"}คาดการณ์ ${thb(Math.abs(actual / day.total - 1) * 100, 1)}%` : ""} tone={day?.total && actual < day.low ? "coral" : "ink"} />}
      </div>
      <div className="grid-2" style={{ marginTop: 12 }}>
        <div>
          <h4 className="rp-h">มาทำงาน</h4>
          {teams.map((t) => (
            <div key={t || "-"} className="rp-team">
              <div className="rp-team-h" style={{ "--c": teamBy[t]?.color || "#98A2B3" }}>{teamBy[t]?.name || "ไม่มีทีม"} <span className="muted small">{working.filter((e) => e.team === t).length} คน</span></div>
              <table className="rp-tbl"><tbody>
                {(day?.each || working.map((e) => ({ e }))).filter((x) => x.e.team === t).sort((a, b) => (b.value || 0) - (a.value || 0)).map((x) => (
                  <tr key={x.e.id}><td>{x.e.nickname || x.e.first_name} <span className="muted small">{x.e.emp_code}</span></td>
                    <td className="num" title={x.basis}>{x.value != null ? money(x.value) : ""}</td>
                    {actual != null && <td className="num muted">{money(actualOf(x.e.id, date))}</td>}</tr>
                ))}
              </tbody></table>
            </div>
          ))}
          {!working.length && <p className="muted">ยังไม่มีคนลงตารางทำงานวันนี้</p>}
        </div>
        <div>
          <h4 className="rp-h">ลา และผลกระทบต่อยอดขาย</h4>
          <table className="rp-tbl"><tbody>
            {lost.map((e) => <tr key={e.id}><td><CodeChip code={e.code} color={leaveBy[e.code]?.color} small /> {e.nickname} <span className="muted small">{teamBy[e.team]?.name}</span></td><td className="num coral" title="ผลกระทบ: ยอดที่หายไปเพราะไม่ได้มาทำงาน">{e.exp ? "−" + money(e.exp) : ""}</td></tr>)}
            {!lost.length && <tr><td className="muted">ไม่มีคนลา</td></tr>}
          </tbody></table>
          <h4 className="rp-h" style={{ marginTop: 14 }}>วันหยุด</h4>
          <p style={{ fontSize: 12.5 }}>{off.length ? off.map((e) => `${e.nickname} (${e.code})`).join(", ") : <span className="muted">ไม่มีคนหยุด</span>}</p>
        </div>
      </div>
      <p className="muted small" style={{ marginTop: 12 }}>{NOTE}</p>
    </Modal>
  );
}

export function PersonPanel({ emp, dates, rows, keyOf, leaveBy, teamBy, fc, actualOf, onClose }) {
  const leaveDays = [], offDays = [];
  let potential = 0; // ยอดที่ควรทำได้ทั้งเดือนถ้ามาทำงานครบทุกวันที่ไม่ใช่วันหยุด
  dates.forEach((d) => {
    const r = rows.get(keyOf(d, emp.id));
    if (fc && r && !leaveBy[r.leave_code]?.is_day_off) potential += fc.expect(emp.id, emp.team, d).value || 0;
    if (!r?.leave_code) return;
    if (leaveBy[r.leave_code]?.is_day_off) offDays.push(d);
    else leaveDays.push({ d, code: r.leave_code, exp: fc ? fc.expect(emp.id, emp.team, d) : null });
  });
  const lost = leaveDays.reduce((s, x) => s + (x.exp?.value || 0), 0);
  const actual = dates.reduce((s, d) => s + (actualOf(emp.id, d) || 0), 0);
  const base = fc ? fc.expect(emp.id, emp.team, dates[dates.length - 1]) : null;
  const byCode = leaveDays.reduce((m, x) => ((m[x.code] = (m[x.code] || 0) + 1), m), {});
  return (
    <Modal title={`${emp.nickname || emp.first_name} · ${emp.emp_code} · ${teamBy[emp.team]?.name || ""}`} onClose={onClose} wide>
      <div className="kpi-grid">
        <Kpi label="วันลาเดือนนี้" value={`${leaveDays.length} วัน`} sub={Object.entries(byCode).map(([c, n]) => `${leaveBy[c]?.name || c} ${n}`).join(", ") || "ไม่มีวันลา"} />
        <Kpi label="วันหยุด" value={`${offDays.length} วัน`} />
        <Kpi label="ผลกระทบจากการลา" value={lost ? "−" + money(lost) : "–"} tone={lost ? "coral" : "ink"} sub={lost && potential ? `หายไป ${thb((lost / potential) * 100, 1)}% ของยอดที่ทำได้ทั้งเดือน (${money(potential)})` : ""} />
        <Kpi label="ยอดขายจริงเดือนนี้" value={actual ? money(actual) : "–"} sub={base?.own != null ? `เฉลี่ย ${money(base.own)} ต่อวันทำงาน (${base.n} วันใน 8 สัปดาห์)` : ""} />
      </div>
      <table className="rp-tbl" style={{ marginTop: 12 }}>
        <thead><tr><th>วันที่ลา</th><th>ประเภท</th><th className="num">ผลกระทบ</th><th>ฐานที่ใช้คำนวณ</th></tr></thead>
        <tbody>
          {leaveDays.map((x) => <tr key={x.d}><td>{fmtDateDow(x.d)}</td><td><CodeChip code={x.code} color={leaveBy[x.code]?.color} small /> {leaveBy[x.code]?.name}</td><td className="num coral">{x.exp?.value ? "−" + money(x.exp.value) : "–"}</td><td className="muted small">{x.exp?.basis || ""}</td></tr>)}
          {!leaveDays.length && <tr><td colSpan={4} className="muted">เดือนนี้ไม่มีวันลา</td></tr>}
        </tbody>
      </table>
      {offDays.length > 0 && <p style={{ marginTop: 10, fontSize: 12.5 }}>วันหยุด: {offDays.map(fmtShort).join(", ")} <span className="muted">(วันหยุดตามตารางไม่นับเป็นผลกระทบ)</span></p>}
      <p className="muted small">{NOTE}</p>
    </Modal>
  );
}
