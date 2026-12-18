// แอปพนักงาน: คุณภาพการขาย · เลือกเดือนย้อนหลังได้ · บทวิเคราะห์จากข้อมูลจริง (ลำดับความสำคัญ เหตุผล แผน 7 วัน)
// คะแนนรายหัวข้อของ QAM เต็ม 3 (ตั้งค่า scale_max ได้)
import { useState, useEffect, useMemo } from "react";
import { ResponsiveContainer, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar, Legend, Tooltip, LineChart, Line, XAxis, YAxis, CartesianGrid } from "recharts";
import { ThumbsUp, Target, AlertTriangle, Star, MessageSquareText, ListChecks, TrendingUp, TrendingDown } from "lucide-react";
import { QualityBadge } from "./QaScores";

const bkkToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const monthOf = (k) => { const [y, m] = bkkToday().split("-").map(Number); return new Date(Date.UTC(y, m - 1 - k, 1)).toISOString().slice(0, 10); };
const TH_M = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const mLabel = (iso) => `${TH_M[+iso.slice(5, 7) - 1]} ${String(+iso.slice(0, 4) + 543).slice(2)}`;
const pct = (v) => (v == null ? "–" : `${(Number(v) * 100).toFixed(1)}%`);
const f2 = (v) => (v == null ? "–" : Number(v).toFixed(2));

// บทวิเคราะห์: จัดลำดับหัวข้อที่ควรแก้จาก (ช่องว่างถึงคะแนนเต็ม + ต่ำกว่าทีม + ลดลงจากเดือนก่อน)
function analyze(v, crit, team, max, advice) {
  const items = crit.map((c) => {
    const avg = +c.avg, t = team[c.code] != null ? +team[c.code] : null, chg = c.change != null ? +c.change : null;
    const reasons = [];
    if (avg < max * 0.7) reasons.push(`ได้ ${f2(avg)} จาก ${max} (${Math.round((avg / max) * 100)}%)`);
    if (t != null && avg < t - 0.1) reasons.push(`ต่ำกว่าค่าเฉลี่ยทีม ${f2(t - avg)}`);
    if (chg != null && chg <= -0.2) reasons.push(`ลดลงจากเดือนก่อน ${f2(-chg)}`);
    const score = (max - avg) + (t != null ? Math.max(0, t - avg) * 1.5 : 0) + (chg != null ? Math.max(0, -chg) : 0);
    return { ...c, avg, t, chg, reasons, score };
  });
  const focus = items.filter((x) => x.reasons.length).sort((a, b) => b.score - a.score).slice(0, 3);
  const strengths = [...items].filter((x) => x.avg >= max * 0.85 && (x.t == null || x.avg >= x.t)).sort((a, b) => b.avg - a.avg).slice(0, 3);
  const rising = items.filter((x) => x.chg != null && x.chg >= 0.2).sort((a, b) => b.chg - a.chg).slice(0, 3);
  const trend = (v.trend || []).slice(-3).map((x) => +x.qa_score);
  const dir = trend.length >= 2 ? trend.at(-1) - trend[0] : null;
  const gap = v.target != null && v.qa_score != null ? v.qa_score - v.target : null;
  const summary = [
    gap == null ? null : gap >= 0 ? `คะแนนคุณภาพ ${pct(v.qa_score)} ผ่านเป้า ${pct(v.target)} แล้ว (+${(gap * 100).toFixed(1)} จุด)` : `คะแนนคุณภาพ ${pct(v.qa_score)} ยังขาดอีก ${(-gap * 100).toFixed(1)} จุดถึงเป้า ${pct(v.target)}`,
    dir == null ? null : dir > 0.02 ? `แนวโน้ม ${trend.length} เดือนล่าสุดดีขึ้น (+${(dir * 100).toFixed(1)} จุด) รักษาจังหวะไว้` : dir < -0.02 ? `แนวโน้ม ${trend.length} เดือนล่าสุดลดลง (${(dir * 100).toFixed(1)} จุด) ควรรีบแก้หัวข้อด้านล่าง` : `แนวโน้มคงที่ ${trend.length} เดือนล่าสุด`,
    focus.length ? `หัวข้อที่ทำให้คะแนนหายมากที่สุด: ${focus.map((x) => `${x.code} ${x.title}`).join(", ")}` : "ไม่มีหัวข้อที่ต่ำกว่าเกณฑ์ชัดเจน เน้นรักษามาตรฐาน",
  ].filter(Boolean);
  const plan = [
    ...focus.slice(0, 2).map((x) => `${x.code} ${x.title}: ${advice[x.code] || `ทุกสายต้อง "${x.description || x.title}" ให้ครบ จดไว้บนสคริปต์ แล้วเช็กตัวเองหลังวางสาย`}`),
    ...(v.risky_behaviours || []).slice(0, 1).map((b) => `เลี่ยงพฤติกรรม "${b.name_th}": ${b.definition || ""}`),
    focus.length ? "ขอให้ซุปหรือ QA ฟังสายของคุณ 3 สายภายในสัปดาห์นี้ เพื่อเช็กว่าหัวข้อที่แก้ดีขึ้นจริง" : "แชร์เทคนิคในหัวข้อที่ทำได้ดีให้เพื่อนในทีม",
  ];
  return { focus, strengths, rising, summary, plan };
}

export function SalesQuality({ supabase, askSup }) {
  const [k, setK] = useState(0);
  const [d, setD] = useState(undefined);
  const [err, setErr] = useState("");
  useEffect(() => { setD(undefined); setErr(""); supabase.rpc("my_qa_detail", { p_month: monthOf(k) }).then(({ data, error }) => (error ? setErr(error.message) : setD(data || null))); }, [k]);
  const st = d?.settings || {}, max = +(st.scale_max || 3);
  const a = useMemo(() => (d?.view?.evaluations ? analyze(d.view, d.criteria || [], d.team_avg || {}, max, d.advice || {}) : null), [d]);
  const head = (
    <div className="sx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
      <div className="seg">{[0, 1, 2, 3, 4, 5].map((i) => <button key={i} className={"seg-btn" + (k === i ? " on" : "")} onClick={() => setK(i)}>{i === 0 ? "เดือนนี้" : mLabel(monthOf(i))}</button>)}
        <select className={"seg-sel" + (k >= 6 ? " on" : "")} value={k >= 6 ? k : ""} onChange={(e) => e.target.value && setK(+e.target.value)} aria-label="เดือนเก่ากว่า">
          <option value="">เก่ากว่า…</option>{[6, 7, 8, 9, 10, 11].map((i) => <option key={i} value={i}>{mLabel(monthOf(i))}</option>)}
        </select></div>
      {d?.fetched_at && <span className="muted small">ข้อมูลจาก QAM · {new Date(d.fetched_at).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}</span>}
    </div>
  );
  if (err) return <div className="sx-stack">{head}<div className="banner-error">{err}</div></div>;
  if (d === undefined) return <div className="sx-stack">{head}<p className="muted">กำลังโหลด…</p></div>;
  if (!d || !d.view?.evaluations) return <div className="sx-stack">{head}<div className="card muted">ยังไม่มีผลตรวจคุณภาพการขายของ{k ? `เดือน ${mLabel(monthOf(k))}` : "เดือนนี้"} · ถ้าเดือนนั้นมีการตรวจแล้ว แจ้งหัวหน้าให้กด "ดึงย้อนหลัง" ในหน้าคะแนน QA</div></div>;
  const v = d.view, team = d.team_avg || {}, crit = d.criteria || [], mix = v.behaviour_mix || {};
  const good = (x) => x >= max * 0.85, bad = (x) => x < max * 0.7;
  const radar = crit.map((c) => ({ code: c.code, me: +c.avg, prev: c.avg_prev_month != null ? +c.avg_prev_month : null, team: team[c.code] != null ? +team[c.code] : null }));
  const trend = (v.trend || []).map((x) => ({ m: mLabel(x.month + "-01"), me: +(x.qa_score * 100).toFixed(1), team: (v.team?.trend || []).find((t) => t.month === x.month) ? +((v.team.trend.find((t) => t.month === x.month).qa_score) * 100).toFixed(1) : null }));
  return (
    <div className="sx-stack">
      {head}
      <div className="sx-tiles">
        <div className="sx-tile"><span>คะแนนคุณภาพ</span><b style={{ color: v.passed ? "#0F766E" : "#B2730D" }}>{pct(v.qa_score)}</b><small>เป้า {pct(v.target)} · {v.passed ? "ผ่านเป้า" : "ยังไม่ถึงเป้า"}</small></div>
        <div className="sx-tile"><span>ระดับคุณภาพ</span><b style={{ fontSize: 18 }}><QualityBadge q={v.quality} /></b><small>พฤติกรรม {v.behaviour_level || "–"}</small></div>
        <div className="sx-tile"><span>เคสที่ถูกตรวจ</span><b>{v.evaluations}</b><small>Excellent {mix.excellent || 0} · Normal {mix.normal || 0}</small></div>
        <div className="sx-tile"><span>Risk / Critical</span><b style={{ color: (mix.risk_case || mix.critical_error) ? "#B42318" : undefined }}>{mix.risk_case || 0} / {mix.critical_error || 0}</b><small>เคสที่ต้องระวัง</small></div>
      </div>

      <div className="card qa-analysis"><h4><ListChecks size={16} /> สรุปและสิ่งที่ควรทำ</h4>
        <ul className="qa-sum">{a.summary.map((x, i) => <li key={i}>{x}</li>)}</ul>
        <div className="qa-plan"><b>แผน 7 วันนี้</b><ol>{a.plan.map((x, i) => <li key={i}>{x}</li>)}</ol></div>
      </div>

      <div className="qa-two">
        <div className="card warn-card"><h4><Target size={16} /> แก้ก่อน 3 หัวข้อ</h4>
          {a.focus.length ? a.focus.map((c) => (
            <div key={c.code} className="qa-item"><b>{c.code} {c.title}</b><span>{f2(c.avg)} / {max}</span>
              <p className="small muted">{c.description}</p>
              <p className="small qa-why">เพราะ: {c.reasons.join(" · ")}</p>
              {d.advice?.[c.code] && <p className="small">วิธีทำ: {d.advice[c.code]}</p>}
              {askSup && <button className="btn-link small" onClick={() => askSup(`ขอคำแนะนำหัวข้อ ${c.code} ${c.title} (ได้ ${f2(c.avg)} จาก ${max})`)}><MessageSquareText size={12} /> ปรึกษาซุปเรื่องนี้</button>}
            </div>)) : <p className="muted small">ไม่มีหัวข้อที่ต่ำกว่าเกณฑ์ เยี่ยมมาก</p>}
        </div>
        <div className="card good-card"><h4><ThumbsUp size={16} /> จุดแข็ง</h4>
          {a.strengths.length ? a.strengths.map((c) => <div key={c.code} className="qa-item"><b>{c.code} {c.title}</b><span>{f2(c.avg)} / {max}</span>{c.t != null && <p className="small muted">ทีมเฉลี่ย {f2(c.t)}</p>}</div>) : <p className="muted small">ยังไม่มีหัวข้อที่ได้ถึง 85% ของคะแนนเต็ม</p>}
          {a.rising.length > 0 && <><h4 style={{ marginTop: 12 }}><TrendingUp size={16} /> ดีขึ้นจากเดือนก่อน</h4>
            {a.rising.map((c) => <div key={c.code} className="qa-item"><b>{c.code} {c.title}</b><span style={{ color: "#0F766E" }}>▲ {f2(c.chg)}</span></div>)}</>}
        </div>
      </div>

      {d.criteria_hidden != null ? (
        <div className="card muted">ข้อมูลรายหัวข้อยังน้อย (ตรวจแล้ว {d.criteria_hidden} เคส ต้องมีอย่างน้อย {st.min_cases} เคส)</div>
      ) : crit.length > 0 && (
        <div className="qa-two">
          <div className="card"><h4>คะแนนรายหัวข้อ (เต็ม {max})</h4>
            <ResponsiveContainer width="100%" height={330}>
              <RadarChart data={radar} outerRadius="72%"><PolarGrid /><PolarAngleAxis dataKey="code" tick={{ fontSize: 11 }} /><PolarRadiusAxis domain={[0, max]} tick={{ fontSize: 9 }} angle={90} />
                <Radar isAnimationActive={false} name="ของฉัน" dataKey="me" stroke="#0F766E" fill="#0F766E" fillOpacity={0.25} />
                {st.show_prev !== false && <Radar isAnimationActive={false} name="เดือนก่อน" dataKey="prev" stroke="#9AA3AE" fill="none" strokeDasharray="4 3" />}
                {st.show_team_avg !== false && <Radar isAnimationActive={false} name="ค่าเฉลี่ยทีม" dataKey="team" stroke="#C98A3A" fill="none" />}
                <Legend /><Tooltip formatter={(x) => f2(x)} />
              </RadarChart></ResponsiveContainer></div>
          <div className="card no-pad"><div className="preview-scroll" style={{ maxHeight: 400 }}><table className="rp-tbl"><thead><tr><th>หัวข้อ</th><th className="num">ของฉัน</th>{st.show_prev !== false && <th className="num">เดือนก่อน</th>}{st.show_team_avg !== false && <th className="num">ทีม</th>}</tr></thead>
            <tbody>{crit.map((c) => <tr key={c.code}><td><b>{c.code}</b> {c.title}</td>
              <td className="num"><b style={{ color: good(c.avg) ? "#0F766E" : bad(c.avg) ? "#B42318" : "#B2730D" }}>{f2(c.avg)}</b></td>
              {st.show_prev !== false && <td className="num muted">{f2(c.avg_prev_month)}{c.change != null ? <small style={{ color: c.change >= 0 ? "#0F766E" : "#B42318" }}> {c.change >= 0 ? "▲" : "▼"}{Math.abs(c.change).toFixed(2)}</small> : null}</td>}
              {st.show_team_avg !== false && <td className="num muted">{f2(team[c.code])}</td>}</tr>)}</tbody></table></div></div>
        </div>
      )}

      <div className="qa-two">
        {trend.length > 1 && <div className="card"><h4>แนวโน้มคะแนนคุณภาพ (เทียบทีม)</h4>
          <ResponsiveContainer width="100%" height={200}><LineChart data={trend}>
            <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="m" tick={{ fontSize: 11 }} /><YAxis domain={[0, 100]} tick={{ fontSize: 11 }} width={30} />
            <Tooltip formatter={(x) => `${x}%`} /><Legend />
            <Line isAnimationActive={false} dataKey="me" name="ของฉัน" stroke="#0F766E" strokeWidth={2.5} />
            <Line isAnimationActive={false} dataKey="team" name="ทีม" stroke="#C98A3A" strokeDasharray="4 3" />
          </LineChart></ResponsiveContainer></div>}
        {(v.excellent?.length > 0 || v.risky_behaviours?.length > 0) ? <div className="card">
          {v.risky_behaviours?.length > 0 && <><h4><AlertTriangle size={16} /> พฤติกรรมที่ต้องระวัง</h4>
            {v.risky_behaviours.map((b) => <div key={b.code} className="qa-item"><b>{b.name_th}</b><span>{b.count} ครั้ง</span>
              {b.definition && <p className="small muted">{b.definition}</p>}{b.example && <p className="small">ตัวอย่างที่เกิดขึ้น: {b.example}</p>}</div>)}</>}
          {v.excellent?.length > 0 && <><h4 style={{ marginTop: 10 }}><Star size={16} /> พฤติกรรมดีเยี่ยม</h4>
            {v.excellent.map((b) => <div key={b.code} className="qa-item"><b>{b.name_th}</b><span>{b.count} ครั้ง</span></div>)}</>}
        </div> : <div className="card"><h4><TrendingDown size={16} /> พฤติกรรม</h4><p className="muted small">ไม่พบพฤติกรรมเสี่ยงในเดือนนี้</p></div>}
      </div>

      {v.qa_notes?.length > 0 && <div className="card"><h4>ความเห็นจาก QA / หัวหน้า ({v.qa_notes.length})</h4>
        <div className="qa-notes">{v.qa_notes.map((n, i) => <p key={i} className="qa-note">“{n.text}”{n.risk_code && <span className="muted small"> · {n.risk_code}</span>}</p>)}</div></div>}
    </div>
  );
}
