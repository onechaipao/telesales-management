// จัดการคอลัมน์ลีด (ผู้ดูแลระบบเท่านั้น): เพิ่ม / เก็บเข้าคลัง / เปลี่ยนชื่อ / ชนิด / ตัวเลือก (สี คำพ้อง) / สิทธิ์ ซ่อน·ดู·แก้ ต่อบทบาทและทีม
// บันทึกผ่าน lead_set_field ซึ่งกันพลาดซ้ำในฐานข้อมูล: ผู้ดูแลซ่อนจากตัวเองไม่ได้ · คอลัมน์คำนวณแก้ไม่ได้ · คอลัมน์ระบบลบ/เปลี่ยนชนิดไม่ได้
import { useState, useEffect, useCallback } from "react";
import { Plus, Lock, Archive, RotateCcw, X } from "lucide-react";
import { PageHead, Modal } from "../ui";
import { fetchAll } from "../lib/db";

const KINDS = [["text", "ข้อความ (แสดงตามไฟล์)"], ["list", "รายการให้เลือก"], ["number", "ตัวเลข"], ["money", "เงิน (บาท)"], ["date", "วันที่"], ["order", "เลขออเดอร์"]];
const PL = { hide: ["ซ่อน", "#667085", "#F2F4F7"], view: ["ดูอย่างเดียว", "#2D4A85", "#EEF2FA"], edit: ["แก้ได้", "#0E6B55", "#E3F5EF"] };
const COLORS = ["#0E8A6A", "#3E7CB1", "#B8791F", "#8B5E83", "#C1443B", "#98A2B3", "#2F6F5E", "#C7CDD4"];
const FLAGS = [["close", "ปิดลีด"], ["needs_order", "ต้องมี New Order + ยอด"], ["callback", "ต้องมีวันนัด"], ["no_contact", "ติดต่อไม่ได้"]];
const access = (f, aud) => { const v = f.perms?.[aud] ?? (aud.startsWith("team:") ? "hide" : "view"); return v === "edit" && f.calc ? "view" : v; };

export default function LeadFields({ app }) {
  const { supabase, flash, fail } = app;
  const [fields, setFields] = useState(null);
  const [opts, setOpts] = useState({});
  const [edit, setEdit] = useState(null); // ฉบับร่างของคอลัมน์ที่กำลังแก้
  const [showArch, setShowArch] = useState(false);
  const auds = [...(app.m.roles || []).filter((r) => r.code !== "STAFF").map((r) => [r.code, r.name]),
    ...(app.m.teams || []).filter((t) => t.code !== "P").map((t) => ["team:" + t.code, "พนักงาน" + t.name])];

  const load = useCallback(async () => {
    const [f, o] = await Promise.all([supabase.from("lead_fields").select("*").order("sort_order"),
      fetchAll(() => supabase.from("lead_field_options").select("*").order("sort_order"))]);
    if (f.error || o.error) return fail("โหลดคอลัมน์ไม่ได้: " + (f.error || o.error).message);
    const by = {}; for (const x of o.data) (by[x.field_key] ||= []).push(x);
    setFields(f.data); setOpts(by);
  }, [supabase, fail]);
  useEffect(() => { load(); }, [load]);

  const save = async (d) => {
    const body = { key: d.key, label: d.label, kind: d.kind, scope: d.scope, perms: d.perms, aliases: d.aliases, sort_order: d.sort_order,
      options: d.kind === "list" ? d.options.map((o, i) => ({ label: o.label, color: o.color, synonyms: o.synonyms, flags: o.flags, sort_order: i + 1, archived: !!o.archived })) : [] };
    const { error } = await supabase.rpc("lead_set_field", { p_field: body });
    if (error) { fail(error.message); return false; }
    flash("บันทึกคอลัมน์ " + d.label + " แล้ว"); await load(); return true;
  };
  const archive = async (f, arch) => { if (arch && !window.confirm(`เก็บคอลัมน์ "${f.label}" เข้าคลัง? ข้อมูลเดิมยังอยู่ กู้คืนได้`)) return;
    const { error } = await supabase.rpc("lead_set_field", { p_field: { key: f.key, archived: arch } }); if (error) return fail(error.message); flash(arch ? "เก็บเข้าคลังแล้ว" : "กู้คืนแล้ว"); load(); };

  if (!fields) return <div className="card muted">กำลังโหลด…</div>;
  const live = fields.filter((f) => !f.archived_at), arch = fields.filter((f) => f.archived_at);
  const openEdit = (f) => setEdit({ ...f, aliases: [...(f.aliases || [])], perms: { ...f.perms }, kind0: f.kind,
    options: (opts[f.key] || []).map((o) => ({ ...o, synonyms: [...(o.synonyms || [])], flags: { ...o.flags }, archived: !!o.archived_at })) });
  const addNew = () => { let i = 1; while (fields.some((f) => f.key === "custom_" + i)) i++;
    setEdit({ key: "custom_" + i, label: "คอลัมน์ใหม่", kind: "text", kind0: "text", scope: "round", core: false, calc: false, isNew: true, aliases: [], options: [], sort_order: (live.at(-1)?.sort_order || 100) + 10,
      perms: Object.fromEntries(auds.map(([a]) => [a, ["ADMIN", "SUP"].includes(a) ? "edit" : a.startsWith("team:") ? "hide" : "view"])) }); };

  return (
    <div>
      <PageHead title="จัดการคอลัมน์ลีด" sub="ผู้ดูแลระบบเท่านั้น · เปลี่ยนชื่อได้ รหัสภายในไม่เปลี่ยน · ลบ = เก็บเข้าคลัง ข้อมูลเดิมยังอยู่ · 🔒 = ระบบใช้งาน ลบหรือเปลี่ยนชนิดไม่ได้ · ทุกการเปลี่ยนมีบันทึก">
        <button className="btn-primary" onClick={addNew}><Plus size={15} /> เพิ่มคอลัมน์</button>
      </PageHead>
      <section className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="tbl" style={{ minWidth: 1100 }}><thead><tr><th>ชื่อคอลัมน์</th><th>ชนิด</th><th>ตัวเลือก</th><th>หัวคอลัมน์ในไฟล์ที่รู้จัก</th>{auds.map(([a, l]) => <th key={a} className="small">{l}</th>)}</tr></thead>
          <tbody>{live.map((f) => <tr key={f.key} onClick={() => openEdit(f)} style={{ cursor: "pointer" }}>
            <td><b>{f.label}</b> {f.core && <Lock size={12} aria-label="ระบบใช้งาน" />}{f.calc && <span className="muted small"> (คำนวณ)</span>}</td>
            <td className="small">{KINDS.find((k) => k[0] === f.kind)?.[1]}</td>
            <td><div style={{ display: "flex", flexWrap: "wrap", gap: 4, maxWidth: 300 }}>{(opts[f.key] || []).filter((o) => !o.archived_at).slice(0, 5).map((o) => <span key={o.id} className="chip small" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><i style={{ width: 8, height: 8, borderRadius: 4, background: o.color, display: "inline-block" }} />{o.label}</span>)}
              {(opts[f.key] || []).filter((o) => !o.archived_at).length > 5 && <span className="muted small">+{(opts[f.key] || []).filter((o) => !o.archived_at).length - 5}</span>}</div></td>
            <td className="small muted">{(f.aliases || []).join(" · ")}</td>
            {auds.map(([a]) => { const v = access(f, a); return <td key={a}><span className="small" style={{ fontWeight: 600, color: PL[v][1], background: PL[v][2], borderRadius: 6, padding: "2px 8px", whiteSpace: "nowrap" }}>{PL[v][0]}</span></td>; })}
          </tr>)}</tbody></table>
      </section>
      <p className="muted small">กดแถวเพื่อแก้ไข · สิทธิ์มีผลกับทุกหน้าทันที (ลีดของฉัน ป๊อปอัป นำเข้า) และฐานข้อมูลตรวจซ้ำทุกครั้งที่บันทึก</p>
      {arch.length > 0 && <section className="card"><button className="btn-ghost" onClick={() => setShowArch((x) => !x)}><Archive size={14} /> คลัง ({arch.length})</button>
        {showArch && <table className="tbl"><tbody>{arch.map((f) => <tr key={f.key}><td>{f.label}</td><td className="small muted">เก็บเมื่อ {new Date(f.archived_at).toLocaleDateString("th-TH")}</td>
          <td><button className="btn-ghost" onClick={() => archive(f, false)}><RotateCcw size={14} /> กู้คืน</button></td></tr>)}</tbody></table>}</section>}
      {edit && <FieldEditor app={app} d={edit} setD={setEdit} auds={auds} onClose={() => setEdit(null)} onSave={async (patch) => { if (await save({ ...edit, ...patch })) setEdit(null); }} onArchive={async () => { await archive(edit, true); setEdit(null); }} />}
    </div>
  );
}

function FieldEditor({ app, d, setD, auds, onClose, onSave, onArchive }) {
  const [raw, setRaw] = useState(null); // ค่าที่มีอยู่จริง ตอนแปลงข้อความ → รายการ
  const [pick, setPick] = useState({}); // {ค่า: true = เพิ่มเป็นตัวเลือก}
  const [newOpt, setNewOpt] = useState("");
  const [alias, setAlias] = useState("");
  const set = (p) => setD((x) => ({ ...x, ...p }));
  const converting = !d.isNew && d.kind === "list" && d.kind0 !== "list";
  useEffect(() => {
    if (!converting) return setRaw(null);
    app.supabase.rpc("lead_field_values", { p_key: d.key }).then(({ data, error }) => { if (error) return app.fail(error.message); setRaw(data || []); setPick(Object.fromEntries((data || []).slice(0, 30).map((x) => [x.value, true]))); });
  }, [converting]); // eslint-disable-line react-hooks/exhaustive-deps
  const setOpt = (i, p) => set({ options: d.options.map((o, j) => (j === i ? { ...o, ...p } : o)) });
  const addOpt = (label) => { const l = label.trim(); if (!l || d.options.some((o) => o.label === l)) return; set({ options: [...d.options, { label: l, color: COLORS[d.options.length % COLORS.length], synonyms: [], flags: {}, archived: false }] }); };
  const submit = () => {
    if (!d.label.trim()) return app.fail("ใส่ชื่อคอลัมน์ก่อน");
    // แปลงเป็นรายการ: ค่าเดิมที่เลือกไว้กลายเป็นตัวเลือก (ที่ไม่เลือกคงค่าเดิมไว้ในข้อมูล ไม่หาย)
    const extra = converting && raw ? raw.filter((x) => pick[x.value] && !d.options.some((o) => o.label === x.value)) : [];
    onSave({ options: [...d.options, ...extra.map((x, i) => ({ label: x.value, color: COLORS[(d.options.length + i) % COLORS.length], synonyms: [], flags: {}, archived: false }))] });
  };
  return (
    <Modal title={d.isNew ? "เพิ่มคอลัมน์" : `แก้ไขคอลัมน์: ${d.label}`} onClose={onClose} wide="xl">
      <div style={{ display: "grid", gridTemplateColumns: "2fr 1.4fr", gap: 10 }}>
        <label className="field">ชื่อที่แสดง<input value={d.label} onChange={(e) => set({ label: e.target.value })} /></label>
        <label className="field">ชนิดการแสดงผล<select value={d.kind} disabled={d.core} onChange={(e) => set({ kind: e.target.value })}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      </div>
      <p className="muted small">รหัสภายใน <code>{d.key}</code> ไม่เปลี่ยนเมื่อแก้ชื่อ ข้อมูลเก่าและรายงานยังผูกอยู่{d.isNew ? " · เก็บเป็นค่าของรอบโทร" : ""}</p>

      {converting && <div className="card" style={{ background: "#FFF8EB", borderColor: "#F3D9A4", marginBottom: 12 }}>
        <b>เปลี่ยนจากข้อความเป็นรายการ: เลือกค่าที่มีอยู่แล้วที่จะเป็นตัวเลือก</b>
        <p className="small muted" style={{ margin: "4px 0 8px" }}>ค่าที่ติ๊กจะเพิ่มเป็นตัวเลือกเมื่อกดบันทึก · ค่าที่ไม่ติ๊กยังอยู่ในข้อมูลเดิม ไม่หาย แต่เลือกใหม่ไม่ได้</p>
        {raw == null ? <span className="muted small">กำลังดูค่าที่มีอยู่…</span> : !raw.length ? <span className="muted small">ยังไม่มีข้อมูลในคอลัมน์นี้</span> :
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 4 }}>{raw.map((x) => <label key={x.value} className="small"><input type="checkbox" checked={!!pick[x.value]} onChange={(e) => setPick((p) => ({ ...p, [x.value]: e.target.checked }))} /> {x.value} <span className="muted">({x.n})</span></label>)}</div>}
      </div>}

      {d.kind === "list" && <div style={{ marginBottom: 12 }}>
        <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>ตัวเลือก <span className="muted" style={{ fontWeight: 400 }}>· "คำพ้อง" = ค่าในไฟล์ที่ถือว่าเป็นตัวเลือกนี้ (คั่นด้วย ,)</span></div>
        <table className="tbl"><thead><tr><th>สี</th><th>ชื่อ</th><th>คำพ้อง</th>{d.key === "last" && <th>พฤติกรรม</th>}<th></th></tr></thead>
          <tbody>{d.options.map((o, i) => <tr key={i} style={{ opacity: o.archived ? 0.45 : 1 }}>
            <td><input type="color" aria-label={`สีของ ${o.label}`} value={o.color} onChange={(e) => setOpt(i, { color: e.target.value })} style={{ width: 36, height: 28, padding: 0, border: 0 }} /></td>
            <td><b>{o.label}</b></td>
            <td><input aria-label={`คำพ้องของ ${o.label}`} value={o.synonyms.join(", ")} onChange={(e) => setOpt(i, { synonyms: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} style={{ width: "100%" }} /></td>
            {d.key === "last" && <td className="small">{FLAGS.map(([k, l]) => <label key={k} style={{ marginRight: 8, whiteSpace: "nowrap" }}><input type="checkbox" checked={!!o.flags?.[k]} onChange={(e) => setOpt(i, { flags: { ...o.flags, [k]: e.target.checked } })} /> {l}</label>)}</td>}
            <td><button className="btn-ghost" onClick={() => setOpt(i, { archived: !o.archived })}>{o.archived ? "คืน" : "ลบ"}</button></td></tr>)}</tbody></table>
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}><input value={newOpt} onChange={(e) => setNewOpt(e.target.value)} placeholder="ชื่อตัวเลือกใหม่" aria-label="ชื่อตัวเลือกใหม่" onKeyDown={(e) => { if (e.key === "Enter") { addOpt(newOpt); setNewOpt(""); } }} style={{ flex: 1 }} />
          <button className="btn-secondary" onClick={() => { addOpt(newOpt); setNewOpt(""); }}><Plus size={14} /> เพิ่มตัวเลือก</button></div>
        <p className="muted small">ลบตัวเลือกแล้ว ข้อมูลเก่าที่เคยเลือกยังแสดงได้ แต่เลือกใหม่ไม่ได้</p>
      </div>}

      <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>ใครเห็น ใครแก้ <span className="muted" style={{ fontWeight: 400 }}>· {d.calc ? "ระบบคำนวณค่านี้เอง จึงไม่มีใครแก้ได้" : "ผู้ดูแลระบบซ่อนคอลัมน์จากตัวเองไม่ได้"}</span></div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 12 }}>{auds.map(([a, l]) => <div key={a} style={{ display: "grid", gridTemplateColumns: "180px auto", gap: 10, alignItems: "center" }}>
        <span className="small">{l}</span>
        <div role="radiogroup" aria-label={`สิทธิ์ของ ${l}`} style={{ display: "inline-flex", gap: 4, background: "#EEF1F4", borderRadius: 10, padding: 4 }}>
          {["hide", "view", "edit"].map((v) => { const on = access(d, a) === v, dis = (v === "edit" && d.calc) || (a === "ADMIN" && v === "hide");
            return <button key={v} type="button" role="radio" aria-checked={on} disabled={dis} onClick={() => set({ perms: { ...d.perms, [a]: v } })}
              style={{ border: 0, borderRadius: 8, minWidth: 104, minHeight: 32, fontSize: 13, background: on ? "#fff" : "transparent", color: on ? PL[v][1] : "#475467", fontWeight: on ? 700 : 400, opacity: dis ? 0.4 : 1, cursor: dis ? "not-allowed" : "pointer" }}>{PL[v][0]}</button>; })}</div></div>)}</div>

      <div className="small"><b>หัวคอลัมน์ในไฟล์ที่รู้จัก:</b> {d.aliases.map((x) => <span key={x} className="chip small" style={{ marginRight: 4 }}>{x} <button className="icon-btn" aria-label={`เอา ${x} ออก`} onClick={() => set({ aliases: d.aliases.filter((y) => y !== x) })}><X size={11} /></button></span>)}
        <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="เพิ่มหัวคอลัมน์" aria-label="เพิ่มหัวคอลัมน์ที่รู้จัก" onKeyDown={(e) => { if (e.key === "Enter" && alias.trim()) { set({ aliases: [...new Set([...d.aliases, alias.trim()])] }); setAlias(""); } }} style={{ width: 180 }} /></div>

      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 16, flexWrap: "wrap" }}>
        {!d.isNew ? <button className="btn-ghost" disabled={d.core} title={d.core ? "ระบบใช้คอลัมน์นี้ ลบไม่ได้" : ""} onClick={onArchive}><Archive size={14} /> ลบ (เก็บเข้าคลัง)</button> : <span />}
        <div style={{ display: "flex", gap: 8 }}><button className="btn-secondary" onClick={onClose}>ยกเลิก</button><button className="btn-primary" onClick={submit}>บันทึก</button></div>
      </div>
    </Modal>
  );
}
