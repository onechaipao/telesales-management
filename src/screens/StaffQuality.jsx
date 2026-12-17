// แอปพนักงาน: คุณภาพการขาย (เดิม QA ของฉัน) · รายหัวข้อ C1–C16 ตามการตั้งค่า, จุดแข็ง/ต้องปรับปรุง + คำแนะนำ, พฤติกรรม, แนวโน้ม
import { useState, useEffect } from "react";
import { ResponsiveContainer, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar, Legend, Tooltip, LineChart, Line, XAxis, YAxis, CartesianGrid } from "recharts";
import { ThumbsUp, Wrench, AlertTriangle, Star, MessageSquareText } from "lucide-react";
import { QualityBadge } from "./QaScores";

const bkkToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const monthOf = (k) => { const [y, m] = bkkToday().split("-").map(Number); return new Date(Date.UTC(y, m - 1 - k, 1)).toISOString().slice(0, 10); };
const pct = (v) => (v == null ? "–" : `${(Number(v) * 100).toFixed(1)}%`);
const LEVEL5 = (v) => (v >= 4.5 ? "ดีเยี่ยม" : v >= 4 ? "ผ่าน" : "ต้องปรับปรุง");
// คำแนะนำมาตรฐาน (ผู้ดูแลเขียนทับรายหัวข้อได้ในหน้า เกมและแชท)
const DEFAULT_ADVICE = "ฟังเคสที่ได้คะแนนดีในหัวข้อนี้จากคลังความรู้ ลองใช้ในสายถัดไป 3 สาย แล้วขอซุปฟังให้ ถ้าสงสัยว่าทำแบบไหนถึงได้คะแนน กดปรึกษาซุปได้เลย";

export function SalesQuality({ supabase, askSup }) {
  const [k, setK] = useState(0);
  const [d, setD] = useState(undefined);
  const [err, setErr] = useState("");
  useEffect(() => { setD(undefined); setErr(""); supabase.rpc("my_qa_detail", { p_month: monthOf(k) }).then(({ data, error }) => (error ? setErr(error.message) : setD(data || null))); }, [k]);
  const head = (
    <div className="sx-row" style={{ justifyContent: "space-between" }}>
      <div className="seg">{["เดือนนี้", "เดือนก่อน"].map((l, i) => <button key={l} className={"seg-btn" + (k === i ? " on" : "")} onClick={() => setK(i)}>{l}</button>)}</div>
      {d?.fetched_at && <span className="muted small">ข้อมูลจาก QAM · {new Date(d.fetched_at).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}</span>}
    </div>
  );
  if (err) return <div className="sx-stack">{head}<div className="banner-error">{err}</div></div>;
  if (d === undefined) return <div className="sx-stack">{head}<p className="muted">กำลังโหลด…</p></div>;
  if (!d || !d.view?.evaluations) return <div className="sx-stack">{head}<div className="card muted">ยังไม่มีผลตรวจคุณภาพการขายในเดือนนี้</div></div>;
  const v = d.view, st = d.settings || {}, advice = d.advice || {}, team = d.team_avg || {};
  const crit = d.criteria || [];
  const strong = crit.filter((c) => c.avg >= 4).sort((a, b) => b.avg - a.avg);
  const weak = crit.filter((c) => c.avg < 4).sort((a, b) => a.avg - b.avg);
  const fmt = (x) => (x == null ? "–" : st.mode === "level" ? LEVEL5(x) : Number(x).toFixed(2));
  const shownWeak = st.mode === "top3" ? weak.slice(0, 3) : weak, shownStrong = st.mode === "top3" ? strong.slice(0, 3) : strong;
  const radar = crit.map((c) => ({ code: c.code, me: +c.avg, prev: c.avg_prev_month != null ? +c.avg_prev_month : null, team: team[c.code] != null ? +team[c.code] : null }));
  const mix = v.behaviour_mix || {};
  return (
    <div className="sx-stack">
      {head}
      <div className="sx-tiles">
        <div className="sx-tile"><span>คะแนนคุณภาพ</span><b style={{ color: v.passed ? "#0F766E" : "#B2730D" }}>{pct(v.qa_score)}</b><small>เป้า {pct(v.target)} · {v.passed ? "ผ่านเป้า" : "ยังไม่ถึงเป้า"}</small></div>
        <div className="sx-tile"><span>ระดับคุณภาพ</span><b style={{ fontSize: 18 }}><QualityBadge q={v.quality} /></b><small>พฤติกรรม {v.behaviour_level || "–"}</small></div>
        <div className="sx-tile"><span>เคสที่ถูกตรวจ</span><b>{v.evaluations}</b><small>Excellent {mix.excellent || 0} · Normal {mix.normal || 0}</small></div>
        <div className="sx-tile"><span>Risk / Critical</span><b style={{ color: (mix.risk_case || mix.critical_error) ? "#B42318" : undefined }}>{mix.risk_case || 0} / {mix.critical_error || 0}</b><small>เคสที่ต้องระวัง</small></div>
      </div>

      {d.criteria_hidden != null ? (
        <div className="card muted">ข้อมูลรายหัวข้อยังน้อย (ตรวจแล้ว {d.criteria_hidden} เคส ต้องมีอย่างน้อย {st.min_cases} เคส) · ดูสรุปด้านล่างไปก่อน</div>
      ) : crit.length > 0 && (
        <div className="card"><h4>คะแนนรายหัวข้อ (เต็ม 5)</h4>
          {st.mode !== "level" && <ResponsiveContainer width="100%" height={320}>
            <RadarChart data={radar} outerRadius="72%"><PolarGrid /><PolarAngleAxis dataKey="code" tick={{ fontSize: 11 }} /><PolarRadiusAxis domain={[0, 5]} tick={{ fontSize: 9 }} angle={90} />
              <Radar isAnimationActive={false} name="ของฉัน" dataKey="me" stroke="#0F766E" fill="#0F766E" fillOpacity={0.25} />
              {st.show_prev !== false && <Radar isAnimationActive={false} name="เดือนก่อน" dataKey="prev" stroke="#9AA3AE" fill="none" strokeDasharray="4 3" />}
              {st.show_team_avg !== false && <Radar isAnimationActive={false} name="ค่าเฉลี่ยทีม" dataKey="team" stroke="#C98A3A" fill="none" />}
              <Legend /><Tooltip formatter={(x) => (x == null ? "–" : Number(x).toFixed(2))} />
            </RadarChart></ResponsiveContainer>}
          <table className="rp-tbl"><thead><tr><th>หัวข้อ</th><th className="num">ของฉัน</th>{st.show_prev !== false && <th className="num">เดือนก่อน</th>}{st.show_team_avg !== false && <th className="num">ทีม</th>}</tr></thead>
            <tbody>{crit.map((c) => <tr key={c.code}><td><b>{c.code}</b> {c.title}</td>
              <td className="num"><b style={{ color: c.avg >= 4 ? "#0F766E" : "#B2730D" }}>{fmt(c.avg)}</b></td>
              {st.show_prev !== false && <td className="num muted">{fmt(c.avg_prev_month)}{c.change != null && st.mode !== "level" ? <small style={{ color: c.change >= 0 ? "#0F766E" : "#B42318" }}> {c.change >= 0 ? "▲" : "▼"}{Math.abs(c.change).toFixed(2)}</small> : null}</td>}
              {st.show_team_avg !== false && <td className="num muted">{fmt(team[c.code])}</td>}</tr>)}</tbody></table>
        </div>
      )}

      <div className="qa-two">
        <div className="card good-card"><h4><ThumbsUp size={16} /> จุดแข็ง</h4>
          {(shownStrong.length ? shownStrong : []).map((c) => <div key={c.code} className="qa-item"><b>{c.code} {c.title}</b><span>{fmt(c.avg)}</span><p className="small muted">{c.description}</p></div>)}
          {!shownStrong.length && (v.improved?.length ? v.improved.map((c) => <div key={c.code} className="qa-item"><b>{c.code} {c.title}</b><span>▲ {Number(c.change).toFixed(2)}</span></div>) : <p className="muted small">ยังไม่มีหัวข้อที่ถึง 4 จาก 5</p>)}
          {v.improved?.length > 0 && shownStrong.length > 0 && <p className="small" style={{ marginTop: 8 }}>ดีขึ้นจากเดือนก่อน: {v.improved.map((c) => c.code).join(", ")}</p>}
        </div>
        <div className="card warn-card"><h4><Wrench size={16} /> ต้องปรับปรุง</h4>
          {(shownWeak.length ? shownWeak : v.to_improve || []).map((c) => (
            <div key={c.code} className="qa-item"><b>{c.code} {c.title}</b><span>{fmt(c.avg)}</span>
              <p className="small">{advice[c.code] || DEFAULT_ADVICE}</p>
              {askSup && <button className="btn-link small" onClick={() => askSup(`สอบถามหัวข้อ ${c.code} ${c.title} (คะแนน ${Number(c.avg).toFixed(2)})`)}><MessageSquareText size={12} /> ปรึกษาซุปเรื่องนี้</button>}
            </div>))}
          {!shownWeak.length && !(v.to_improve || []).length && <p className="muted small">ไม่มีหัวข้อที่ต่ำกว่าเกณฑ์ เยี่ยมมาก</p>}
        </div>
      </div>

      {(v.excellent?.length > 0 || v.risky_behaviours?.length > 0) && (
        <div className="qa-two">
          {v.excellent?.length > 0 && <div className="card"><h4><Star size={16} /> พฤติกรรมดีเยี่ยม</h4>
            {v.excellent.map((b) => <div key={b.code} className="qa-item"><b>{b.name_th}</b><span>{b.count} ครั้ง</span></div>)}</div>}
          {v.risky_behaviours?.length > 0 && <div className="card"><h4><AlertTriangle size={16} /> พฤติกรรมที่ต้องระวัง</h4>
            {v.risky_behaviours.map((b) => <div key={b.code} className="qa-item"><b>{b.name_th}</b><span>{b.count} ครั้ง</span>
              {b.definition && <p className="small muted">{b.definition}</p>}{b.example && <p className="small">ตัวอย่างที่ควรเลี่ยง: {b.example}</p>}</div>)}</div>}
        </div>
      )}

      {v.trend?.length > 1 && <div className="card"><h4>แนวโน้มคะแนนคุณภาพ</h4>
        <ResponsiveContainer width="100%" height={180}><LineChart data={v.trend.map((x) => ({ m: x.month.slice(5), s: +(x.qa_score * 100).toFixed(1) }))}>
          <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="m" tick={{ fontSize: 11 }} /><YAxis domain={[0, 100]} tick={{ fontSize: 11 }} width={30} />
          <Tooltip formatter={(x) => `${x}%`} /><Line isAnimationActive={false} dataKey="s" name="คะแนน" stroke="#0F766E" strokeWidth={2} />
        </LineChart></ResponsiveContainer></div>}

      {v.qa_notes?.length > 0 && <div className="card"><h4>ความเห็นจาก QA / หัวหน้า</h4>
        {v.qa_notes.map((n, i) => <p key={i} className="qa-note">“{n.text}”</p>)}</div>}
    </div>
  );
}
