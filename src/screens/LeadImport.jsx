// นำเข้าลีด (แยกจากการแบ่ง): อัปโหลดไฟล์ → จับคู่คอลัมน์ → ค่าที่ไม่รู้จัก / ซ้ำในไฟล์ → ตรวจกับลีดในระบบ → เข้าคลังรอแบ่ง หรือมอบงานตามไฟล์
import { useState, useEffect, useMemo } from "react";
import * as XLSX from "xlsx";
import { Upload, Save, CheckCircle2, AlertTriangle, SearchCheck } from "lucide-react";
import { FileButton, PageHead, Kpi } from "../ui";
import LeadBatches from "../components/LeadBatches";
import { thb, fmtDate } from "../lib/helpers";
import { fetchAll } from "../lib/db";
import { chunk } from "../lib/parsers";
import { mapHeaders, buildRows, applyUnknown, resolveDups, CASES, defaultActions, IMPORTING, normKey, toIsoDate } from "../lib/leadImport";

const n = (v) => thb(v);
const UNK = "\u0000";

export default function LeadImport({ app }) {
  const { supabase, flash, fail, setTab } = app;
  const [cfg, setCfg] = useState(null); // {fields, optionsBy, templates}
  const [file, setFile] = useState(null); // {name, wb}
  const [sheet, setSheet] = useState("");
  const [team, setTeam] = useState("C");
  const [tplId, setTplId] = useState("");
  const [over, setOver] = useState({}); // {col: key | ""} ที่ซุปเปลี่ยนเอง
  const [choices, setChoices] = useState({});
  const [dupPick, setDupPick] = useState({});
  const [preview, setPreview] = useState(null); // {byOrder, counts}
  const [actions, setActions] = useState(defaultActions());
  const [direct, setDirect] = useState(false);
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState(null);
  const [tplName, setTplName] = useState("");

  useEffect(() => { (async () => {
    try {
      const [f, o, t] = await Promise.all([
        supabase.from("lead_fields").select("*").is("archived_at", null).order("sort_order"),
        fetchAll(() => supabase.from("lead_field_options").select("*").is("archived_at", null).order("sort_order")),
        supabase.from("lead_import_templates").select("*").order("name")]);
      if (f.error || o.error || t.error) throw f.error || o.error || t.error;
      const optionsBy = {}; for (const x of o.data) (optionsBy[x.field_key] ||= []).push(x);
      setCfg({ fields: f.data, optionsBy, templates: t.data });
    } catch (e) { fail("โหลดการตั้งค่าคอลัมน์ไม่ได้: " + e.message); }
  })(); }, [supabase, fail]);

  const teams = (app.m.teams || []).filter((t) => t.code !== "P");
  const tpl = cfg?.templates.find((t) => t.id === tplId);
  const aoa = useMemo(() => file && sheet ? XLSX.utils.sheet_to_json(file.wb.Sheets[sheet], { header: 1, raw: true, defval: "" }) : null, [file, sheet]);
  // แถวหัวตาราง: แถวแรก (ใน 10 แถวบน) ที่มีหัวคอลัมน์เลขออเดอร์
  const headIx = useMemo(() => {
    if (!aoa || !cfg) return 0;
    const o = cfg.fields.find((f) => f.key === "o"), names = new Set([o?.label, ...(o?.aliases || [])].map(normKey));
    const i = aoa.slice(0, 10).findIndex((r) => r.some((c) => names.has(normKey(c))));
    return i < 0 ? 0 : i;
  }, [aoa, cfg]);
  const body = useMemo(() => aoa ? aoa.slice(headIx + 1) : [], [aoa, headIx]);
  // เลือกรูปแบบไฟล์และทีมให้เองจากหัวคอลัมน์ของชีต (ไม่ใช่ชื่อไฟล์) ทุกครั้งที่เปลี่ยนไฟล์หรือชีต · ซุปเปลี่ยนเองได้
  useEffect(() => {
    if (!aoa || !cfg) return;
    const hs = new Set((aoa[headIx] || []).map(normKey));
    const fit = (t) => { const ks = Object.keys(t.mapping || {}); return ks.length >= 3 && ks.every((h) => hs.has(normKey(h))) ? ks.length : 0; };
    const saved = [...cfg.templates].sort((a, b) => fit(b) - fit(a))[0];
    // ไฟล์ทีม C (Sup Assign) มีคอลัมน์ "ผลการโทร" / "Feedback" · ไฟล์ทีม A/B มี "สถานะออเดอร์"
    const isC = hs.has(normKey("ผลการโทร")) || hs.has(normKey("feedback"));
    const t = saved && fit(saved) ? saved : cfg.templates.find((x) => (isC ? x.team === "C" : x.team !== "C"));
    setOver({});
    if (t) { setTplId(t.id); setTeam(t.team || (isC ? "C" : "A")); setTplName(t.name); } else { setTplId(""); setTeam(isC ? "C" : "A"); }
  }, [aoa, cfg, headIx]);
  const mapping = useMemo(() => {
    if (!aoa || !cfg) return [];
    const m = mapHeaders(aoa[headIx] || [], body, cfg.fields, tpl?.mapping || {});
    return m.map((x) => (x.col in over ? { ...x, key: over[x.col] || null, by: "manual" } : x));
  }, [aoa, cfg, headIx, body, tpl, over]);
  const built = useMemo(() => cfg && aoa ? buildRows(body, mapping, cfg.fields, cfg.optionsBy, { firstRow: headIx + 2 }) : null, [cfg, aoa, body, mapping, headIx]);
  const items = useMemo(() => built ? resolveDups(applyUnknown(built.items, choices), dupPick) : [], [built, choices, dupPick]);
  useEffect(() => { setPreview(null); setResult(null); }, [items, team]);

  const openFile = async (f) => {
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
      // ชีตแรกที่มีข้อมูลมากที่สุดในชีตต้นๆ (ไฟล์ Sup Assign มีชีตตัวอย่างและคำอธิบายต่อท้าย)
      setFile({ name: f.name, wb }); setSheet(wb.SheetNames[0]); setOver({}); setChoices({}); setDupPick({}); setResult(null);
    } catch (e) { fail("เปิดไฟล์ไม่ได้: " + e.message); }
  };

  const check = async () => {
    setBusy("check");
    try {
      const byOrder = {}, counts = {};
      for (const part of chunk(items, 1000)) {
        const { data, error } = await supabase.rpc("lead_import_preview", { p_orders: part.map((x) => x.order_no), p_team: team, p_holders: part.map((x) => x.holder) });
        if (error) throw error;
        for (const r of data) { byOrder[r.order_no] = r; counts[r.lead_case] = (counts[r.lead_case] || 0) + 1; }
      }
      setPreview({ byOrder, counts });
    } catch (e) { fail("ตรวจกับลีดในระบบไม่ได้: " + e.message); }
    setBusy("");
  };

  // direct: มอบงานตามผู้ถือในไฟล์ทันที · ไม่ใช่ = เข้าคลังรอแบ่ง (ซุปเลือกเองที่ปุ่มท้ายหน้า)
  const commit = async (direct) => {
    setDirect(direct); setBusy("commit");
    try {
      let id = null, total = { imported: 0, skipped: 0, unknown: new Set() };
      for (const part of chunk(items, 1000)) {
        const batch = id ? { id, team, direct } : { file_name: file.name, sheet, team, direct };
        const { data, error } = await supabase.rpc("lead_import_commit", { p_batch: batch, p_rows: part.map(({ order_no, holder, values, raw }) => ({ order_no, holder, values, raw })), p_actions: actions });
        if (error) throw error;
        id = data.batch_id; total.imported += data.imported; total.skipped += data.skipped; (data.unknown_holders || []).forEach((h) => total.unknown.add(h));
      }
      setResult({ ...total, unknown: [...total.unknown] });
      flash(`นำเข้าแล้ว ${n(total.imported)} ลีด`);
    } catch (e) { fail("นำเข้าไม่สำเร็จ: " + e.message); }
    setBusy("");
  };

  const saveTpl = async () => {
    const m = Object.fromEntries(mapping.filter((x) => x.header).map((x) => [x.header, x.key || ""]));
    const { error } = await supabase.rpc("lead_save_template", { p_name: tplName, p_team: team, p_mapping: m });
    if (error) return fail(error.message);
    const { data } = await supabase.from("lead_import_templates").select("*").order("name");
    setCfg((c) => ({ ...c, templates: data })); setTplId(data.find((x) => x.name === tplName.trim())?.id || ""); setOver({});
    flash("จำรูปแบบไฟล์แล้ว ครั้งหน้าไม่ต้องจับคู่ใหม่");
  };

  if (!cfg) return <div className="card muted">กำลังโหลด…</div>;
  const F = Object.fromEntries(cfg.fields.map((f) => [f.key, f]));
  const hasHolder = (built?.holders.length || 0) > 0;
  const willImport = preview ? items.filter((x) => IMPORTING[actions[preview.byOrder[x.order_no]?.lead_case]]).length : 0;
  const steps = [["อัปโหลดไฟล์", !!file], ["จับคู่คอลัมน์", !!built], ["ตรวจค่าและลีดซ้ำ", !!preview], [result ? (direct ? "มอบงานตามไฟล์" : "เข้าคลังรอแบ่ง") : hasHolder ? "เข้าคลัง หรือมอบงานตามไฟล์" : "เข้าคลังรอแบ่ง", !!result]];

  return (
    <div>
      <PageHead title="นำเข้าลีด" sub="อัปโหลดไฟล์ → จับคู่คอลัมน์ → จัดการค่าที่ไม่รู้จักและลีดที่มีในระบบแล้ว → ลีดเข้าคลังรอแบ่ง (แยกจากขั้นแบ่ง)">
        <FileButton label={file ? "เปลี่ยนไฟล์" : "เลือกไฟล์ Excel"} accept=".xlsx,.xls,.csv" icon={Upload} onFile={openFile} disabled={!!busy} />
      </PageHead>
      <ol className="card" style={{ display: "flex", gap: 16, listStyle: "none", margin: "0 0 14px", padding: "10px 16px", flexWrap: "wrap" }}>
        {steps.map(([l, d], i) => <li key={l} style={{ fontWeight: d ? 600 : 400, color: d ? "var(--jade)" : "var(--slate)" }}>{d ? "✓" : i + 1}. {l}</li>)}
      </ol>
      {!file && <div className="card muted">เลือกไฟล์ลีด เช่น ไฟล์ Sup Assign ที่ซุปเตรียมจาก JST ระบบจะจับคู่คอลัมน์ให้เองจากชื่อหัวคอลัมน์ที่รู้จัก</div>}

      {file && <>
        <section className="card" style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "end", marginBottom: 14 }}>
          <label className="field">ไฟล์<div><b>{file.name}</b></div></label>
          <label className="field">ชีต<select value={sheet} onChange={(e) => { setSheet(e.target.value); setOver({}); }}>{file.wb.SheetNames.map((s) => <option key={s}>{s}</option>)}</select></label>
          <label className="field">นำเข้าให้ทีม<select value={team} onChange={(e) => setTeam(e.target.value)}>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></label>
          <label className="field">รูปแบบไฟล์ที่จำไว้<select value={tplId} onChange={(e) => { const t = cfg.templates.find((x) => x.id === e.target.value); setTplId(e.target.value); setOver({}); if (t) { setTeam(t.team || team); setTplName(t.name); } }}>
            <option value="">— จับคู่จากชื่อหัวคอลัมน์ —</option>{cfg.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        </section>

        {built && <div className="kpi-row" style={{ marginBottom: 14 }}>
          <Kpi label="แถวที่มีข้อมูล" value={n(built.items.length + built.bad.length)} />
          <Kpi label="ลีดที่จะตรวจ" value={n(items.length)} sub={built.dups.length ? `รวมออเดอร์ซ้ำในไฟล์ ${built.dups.length} ใบแล้ว` : "ไม่มีออเดอร์ซ้ำในไฟล์"} />
          <Kpi label="ค่าที่ไม่รู้จัก" value={n(built.unknown.length)} tone={built.unknown.length ? "amber" : "ink"} />
          <Kpi label="ไม่นำเข้า (ข้อมูลไม่ครบ)" value={n(built.bad.length)} tone={built.bad.length ? "coral" : "ink"} sub={built.bad.slice(0, 3).map((b) => `แถว ${b.row}`).join(", ")} />
        </div>}

        <section className="card" style={{ marginBottom: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <h3 style={{ margin: 0 }}>จับคู่คอลัมน์ในไฟล์</h3>
            <div style={{ display: "flex", gap: 8 }}><input value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder="ชื่อรูปแบบไฟล์" aria-label="ชื่อรูปแบบไฟล์" />
              <button className="btn-secondary" onClick={saveTpl} disabled={!tplName.trim()}><Save size={14} /> จำรูปแบบนี้</button></div>
          </div>
          <p className="muted small">พื้นเขียว = พนักงานทีม {team} แก้ได้ในป๊อปอัปของลีด (ตั้งสิทธิ์ได้ที่หน้าจัดการคอลัมน์) · ระบบตัด .0 ท้ายเลขออเดอร์และข้ามแถวว่างให้</p>
          <div style={{ overflowX: "auto" }}><table className="tbl"><thead><tr><th>คอลัมน์</th><th>หัวคอลัมน์ในไฟล์</th><th>ตัวอย่างค่า</th><th>ใช้เป็นข้อมูล</th><th>จับคู่จาก</th></tr></thead>
            <tbody>{mapping.map((m) => ({ m, ex: body.find((r) => r[m.col] !== "")?.[m.col] })).filter(({ m, ex }) => m.header || m.key || ex !== undefined).map(({ m, ex }) => { const ed = m.key && F[m.key]?.perms?.["team:" + team] === "edit";
              return <tr key={m.col} style={{ background: ed ? "#F0FAF8" : undefined }}><td className="mono">{m.letter}</td><td><b>{m.header || <span className="muted">(ไม่มีชื่อ)</span>}</b></td>
                <td className="muted small">{F[m.key]?.kind === "date" && toIsoDate(ex) ? fmtDate(toIsoDate(ex)) : String(ex ?? "").slice(0, 30)}</td>
                <td><select aria-label={`ใช้คอลัมน์ ${m.letter} เป็น`} value={m.key || ""} onChange={(e) => setOver((o) => ({ ...o, [m.col]: e.target.value }))}>
                  <option value="">ไม่ใช้</option>{cfg.fields.filter((f) => !f.calc).map((f) => <option key={f.key} value={f.key} disabled={f.key !== m.key && mapping.some((x) => x.key === f.key)}>{f.label}</option>)}</select></td>
                <td className="small muted">{{ template: "รูปแบบที่จำไว้", alias: "ชื่อหัวคอลัมน์", value: "ค่าในคอลัมน์ (วันที่)", manual: "เลือกเอง" }[m.by] || "—"}</td></tr>; })}</tbody></table></div>
          {!mapping.some((m) => m.key === "o") && <div className="banner-error">ยังไม่ได้เลือกคอลัมน์เลขออเดอร์</div>}
        </section>

        {built?.unknown.length > 0 && <section className="card" style={{ marginBottom: 14 }}>
          <h3 style={{ margin: 0 }}>ค่าที่ไม่รู้จักในไฟล์นี้ <span className="chip chip-warn">{built.unknown.length} ค่า</span></h3>
          <p className="muted small">ระบบไม่ทิ้งค่าเหล่านี้ ค่าเริ่มต้นคือเก็บค่าดิบไว้และติดธงให้ตรวจ · เพิ่มเป็นตัวเลือกใหม่ได้ที่หน้าจัดการคอลัมน์ (ผู้ดูแลระบบ)</p>
          <table className="tbl"><thead><tr><th>คอลัมน์</th><th>ค่าในไฟล์</th><th className="num">แถว</th><th>จะทำอย่างไร</th></tr></thead>
            <tbody>{built.unknown.map((u) => { const k = u.key + UNK + u.value, c = choices[k];
              return <tr key={k}><td>{u.label}</td><td><b>{u.value}</b></td><td className="num">{n(u.n)}</td>
                <td><select aria-label={`จัดการค่า ${u.value}`} value={c?.action === "map" ? "map:" + c.to : c?.action || "raw"} onChange={(e) => { const v = e.target.value; setChoices((x) => ({ ...x, [k]: v.startsWith("map:") ? { action: "map", to: v.slice(4) } : { action: v } })); }}>
                  <option value="raw">ปล่อยเป็นค่าดิบ (ติดธงให้ตรวจ)</option>
                  {(cfg.optionsBy[u.key] || []).map((o) => <option key={o.label} value={"map:" + o.label}>จับคู่กับ: {o.label}</option>)}
                  <option value="drop">ไม่ใช้ค่านี้</option></select></td></tr>; })}</tbody></table>
        </section>}

        {built?.dups.length > 0 && <section className="card" style={{ marginBottom: 14 }}>
          <h3 style={{ margin: 0 }}>ออเดอร์ซ้ำในไฟล์ <span className="chip chip-warn">{built.dups.length} ใบ</span></h3>
          <p className="muted small">ค่าเริ่มต้นใช้แถวล่างสุด เลือกแถวที่ถูกได้</p>
          <table className="tbl"><tbody>{built.dups.slice(0, 50).map((d) => <tr key={d.order_no}><td className="mono">{d.order_no}</td>
            <td><select aria-label={`แถวที่ใช้ของ ${d.order_no}`} value={dupPick[d.order_no] ?? d.rows.at(-1)} onChange={(e) => setDupPick((p) => ({ ...p, [d.order_no]: +e.target.value }))}>
              {d.rows.map((r) => <option key={r} value={r}>ใช้แถว {r}</option>)}</select></td></tr>)}</tbody></table>
        </section>}

        {built && mapping.some((m) => m.key === "o") && <section className="card" style={{ marginBottom: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h3 style={{ margin: 0 }}>ลีดที่มีในระบบแล้ว</h3>
            <button className="btn-secondary" onClick={check} disabled={!!busy || !items.length}><SearchCheck size={14} /> {busy === "check" ? "กำลังตรวจ…" : preview ? "ตรวจอีกครั้ง" : "ตรวจกับลีดในระบบ"}</button>
          </div>
          <p className="muted small">ระบบเทียบเลขออเดอร์ JST ไม่สร้างลีดซ้ำ · ช่องที่พนักงานกรอกเองไม่ถูกไฟล์เขียนทับ · ทุกกรณีเก็บประวัติ ไม่ลบ</p>
          {preview && <table className="tbl"><thead><tr><th>กรณี</th><th className="num">ลีด</th><th>จะทำอย่างไร</th><th>หมายเหตุ</th></tr></thead>
            <tbody>{Object.entries(CASES).filter(([k]) => preview.counts[k]).map(([k, c]) => <tr key={k}><td><b>{c.label}</b></td><td className="num">{n(preview.counts[k])}</td>
              <td>{c.actions.length > 1 ? <select aria-label={`จัดการ ${c.label}`} value={actions[k]} onChange={(e) => setActions((a) => ({ ...a, [k]: e.target.value }))}>{c.actions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select> : c.actions[0][1]}</td>
              <td className="muted small">{k === "waiting" ? `เร็วสุด ${fmtDate(Object.values(preview.byOrder).filter((x) => x.lead_case === "waiting").map((x) => x.available_from).sort()[0])} · ` : ""}{c.note || ""}</td></tr>)}</tbody></table>}
        </section>}


        {preview && !result && <section className="card" style={{ position: "sticky", bottom: 0, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div>จะนำเข้า/ปรับ <b>{n(willImport)}</b> ลีด · ข้าม {n(items.length - willImport)} · ไม่นำเข้า {n(built.bad.length)}
            {hasHolder ? <div className="small muted">เลือกใช้คอลัมน์ผู้ถือ ({built.holders.length} คน) · มอบตามไฟล์เลย หรือเข้าคลังแล้วแบ่งเองที่หน้าแบ่งลีด</div>
              : <div className="small muted">ลีดเข้าคลังรอแบ่ง แล้วไปแบ่งที่หน้าแบ่งลีด</div>}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className={hasHolder ? "btn-secondary" : "btn-primary"} onClick={() => commit(false)} disabled={!!busy || !willImport}><CheckCircle2 size={15} /> {busy === "commit" && !direct ? "กำลังนำเข้า…" : "นำเข้าเข้าคลังรอแบ่ง"}</button>
            {hasHolder && <button className="btn-primary" onClick={() => commit(true)} disabled={!!busy || !willImport}><CheckCircle2 size={15} /> {busy === "commit" && direct ? "กำลังนำเข้า…" : "นำเข้าและมอบงานตามไฟล์"}</button>}
          </div>
        </section>}

        {result && <section className="card banner-ok" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div><b>นำเข้าแล้ว {n(result.imported)} ลีด</b> · ข้าม {n(result.skipped)}
            {result.unknown.length > 0 && <div className="small"><AlertTriangle size={13} /> รหัสพนักงานที่ไม่มีในระบบ ลีดของคนนี้เข้าคลังรอแบ่งแทน: {result.unknown.join(", ")}</div>}</div>
          {!(direct && hasHolder) && <button className="btn-primary" onClick={() => setTab("leadalloc")}>ไปแบ่งลีดต่อ</button>}
        </section>}
      </>}
      <LeadBatches app={app} reloadKey={result} />
    </div>
  );
}
