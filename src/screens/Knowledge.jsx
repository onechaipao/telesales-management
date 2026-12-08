import { useState, useEffect, useMemo, useRef } from "react";
import { makePdfThumb } from "../lib/pdfThumb";
import { Plus, Pencil, Trash2, Save, BookOpen, FileText, Eye, Users, Upload, X, Tags, ArrowUp, ArrowDown } from "lucide-react";
import { Modal, Field, Seg } from "../ui";
import { errText } from "../lib/helpers";
import { RichEditor, RichView, textOf, coverOf, toImageSrc } from "../lib/richText";
import KbCard from "../components/KbCard";
import PdfView from "../components/PdfView";

export const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : null);
const MAX_PDF = 25 * 1024 * 1024;
const sizeText = (b) => (b == null ? "" : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);
const when = (t) => (t ? new Date(t).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }) : "–");

function Editor({ app, row, categories, rows, onClose, onSaved, onCategoriesChanged }) {
  const [v, setV] = useState(() => ({ title: row?.title || "", category_id: row?.category_id || null, body: row?.body || "", link_url: row?.link_url || "", kind: row?.kind || "article",
    audience: row?.audience || "all", teams: row?.teams || [], pinned: !!row?.pinned, active: row ? !!row.active : true,
    cover_url: row?.cover_url || "", cover_thumb: row?.cover_thumb || null }));
  const [file, setFile] = useState(null);
  const [newCat, setNewCat] = useState(null);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const thumbJob = useRef(null);
  const norm = (x) => x.replace(/\s+/g, " ").trim().toLowerCase();
  // add a category without leaving the editor (re-uses an existing one that only differs by spaces / capitals)
  const addCat = async () => {
    const t = (newCat || "").replace(/\s+/g, " ").trim();
    if (!t) { setNewCat(null); return; }
    const same = categories.find((c) => norm(c.name) === norm(t));
    if (same) { setV((x) => ({ ...x, category_id: same.id })); setNewCat(null); return; }
    const { data, error } = await app.supabase.from("kb_categories").insert({ name: t, sort_order: categories.reduce((m, c) => Math.max(m, c.sort_order), 0) + 1 }).select().single();
    if (error) { setErr(errText(error)); return; }
    await onCategoriesChanged?.();
    setV((x) => ({ ...x, category_id: data.id })); setNewCat(null);
  };
  const pick = (f) => {
    setErr("");
    if (!f) return;
    if (f.type !== "application/pdf" && !/\.pdf$/i.test(f.name)) { setErr("รองรับเฉพาะไฟล์ PDF — ถ้าเป็น PowerPoint ให้ Save As → PDF ก่อน"); return; }
    if (f.size > MAX_PDF) { setErr("ไฟล์ใหญ่เกิน 25 MB"); return; }
    setFile(f);
    if (!v.title.trim()) setV((x) => ({ ...x, title: f.name.replace(/\.pdf$/i, "") }));
    // first page becomes the card picture (made here in the browser, kept small)
    thumbJob.current = f.arrayBuffer().then((buf) => makePdfThumb(new Uint8Array(buf))).then((url) => { if (url) setV((x) => ({ ...x, cover_thumb: url })); return url; }).catch(() => null);
  };
  const save = async () => {
    if (!v.title.trim()) { setErr("ใส่หัวข้อ"); return; }
    if (!v.category_id) { setErr("เลือกหมวดหมู่"); return; }
    if (v.link_url && !safeUrl(v.link_url.trim())) { setErr("ลิงก์ต้องขึ้นต้นด้วย https://"); return; }
    if (v.cover_url.trim() && !toImageSrc(v.cover_url)) { setErr("ลิงก์รูปปกต้องขึ้นต้นด้วย https://"); return; }
    if (v.audience === "teams" && !v.teams.length) { setErr("เลือกอย่างน้อย 1 ทีม"); return; }
    if (v.kind === "pdf" && !file && !row?.file_path) { setErr("เลือกไฟล์ PDF"); return; }
    setBusy(true);
    const thumb = v.kind === "pdf" && file && thumbJob.current ? await thumbJob.current : null;   // wait for the cover if it is still being made
    let filePart = {};
    if (v.kind === "pdf" && file) {
      const path = `${crypto.randomUUID()}.pdf`;
      const up = await app.supabase.storage.from("kb-files").upload(path, file, { contentType: "application/pdf", upsert: false });
      if (up.error) { setBusy(false); setErr("อัปโหลดไฟล์ไม่สำเร็จ: " + errText(up.error)); return; }
      filePart = { file_path: path, file_name: file.name, file_size: file.size };
    }
    if (v.kind === "article") filePart = { file_path: null, file_name: null, file_size: null };
    // a new lesson (or one moved to another category) goes to the end of its category
    const position = row && row.category_id === v.category_id ? row.position : rows.filter((r) => r.category_id === v.category_id).reduce((m, r) => Math.max(m, r.position || 0), 0) + 1;
    const out = { title: v.title.trim(), category_id: v.category_id, position, body: v.body, link_url: v.link_url.trim() || null, kind: v.kind, audience: v.audience,
      teams: v.audience === "teams" ? v.teams : [], pinned: v.pinned, active: v.active, updated_at: new Date().toISOString(), ...filePart,
      cover_url: v.cover_url.trim() || null, cover_thumb: v.kind === "pdf" ? (thumb || v.cover_thumb) : null };
    const { error } = row ? await app.supabase.from("kb_articles").update(out).eq("id", row.id)
      : await app.supabase.from("kb_articles").insert({ ...out, created_by: app.profile.email });
    if (error) { if (filePart.file_path) await app.supabase.storage.from("kb-files").remove([filePart.file_path]); setBusy(false); setErr(errText(error)); return; }
    // the old file is no longer used
    if (row?.file_path && row.file_path !== (filePart.file_path ?? row.file_path)) await app.supabase.storage.from("kb-files").remove([row.file_path]);
    setBusy(false); onSaved();
  };
  return (
    <Modal title={row ? "แก้ไขบทความ" : "เพิ่มในคลังความรู้"} wide="xl" onClose={onClose}>
      <div className="aa-conds" style={{ marginBottom: 10 }}>
        <span className="small">รูปแบบ</span>
        <Seg value={v.kind} onChange={(k) => { setV({ ...v, kind: k }); setErr(""); }} options={[{ value: "article", label: "เขียนบทความ" }, { value: "pdf", label: "อัปโหลด PDF / PowerPoint" }]} />
      </div>
      <div className="form-grid">
        <Field label="หัวข้อ"><input aria-label="kb title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="เช่น สคริปต์ตอบคำถามเรื่องการรับประกัน" /></Field>
      </div>
      <Field plain label="หมวดหมู่">
        <div className="kb-catpick">
          {categories.map((c) => <button type="button" key={c.id} className={"sx-chip" + (v.category_id === c.id ? " on" : "")} style={v.category_id === c.id ? { background: c.color || "#0E2A2C", borderColor: c.color || "#0E2A2C" } : { borderColor: c.color || undefined }} onClick={() => setV({ ...v, category_id: c.id })}>{c.name}</button>)}
          {newCat === null
            ? <button type="button" className="sx-chip add" onClick={() => setNewCat("")}><Plus size={12} /> หมวดใหม่</button>
            : <span className="kb-newcat">
                <input aria-label="kb new category" autoFocus value={newCat} placeholder="ชื่อหมวดใหม่" onChange={(e) => setNewCat(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCat(); } if (e.key === "Escape") setNewCat(null); }} />
                <button type="button" className="btn-secondary" onClick={addCat}>เพิ่ม</button>
                <button type="button" className="icon-btn" aria-label="ยกเลิกหมวดใหม่" onClick={() => setNewCat(null)}><X size={14} /></button>
              </span>}
        </div>
        {!categories.length && <p className="muted small" style={{ margin: "4px 0 0" }}>ยังไม่มีหมวดหมู่ — กด "หมวดใหม่" หรือสร้างไว้ก่อนที่แท็บ "หมวดหมู่"</p>}
      </Field>
      {v.kind === "pdf" && (
        <div className="kb-file">
          <label className="btn-secondary kb-file-btn"><Upload size={15} /> {file || row?.file_path ? "เปลี่ยนไฟล์ PDF" : "เลือกไฟล์ PDF"}
            <input type="file" aria-label="kb pdf" accept="application/pdf,.pdf" style={{ display: "none" }} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} /></label>
          <span className="small">{file ? <><FileText size={13} /> {file.name} · {sizeText(file.size)} (จะอัปโหลดตอนบันทึก)</> : row?.file_path ? <><FileText size={13} /> {row.file_name} · {sizeText(row.file_size)}</> : "ยังไม่ได้เลือกไฟล์"}</span>
          <p className="muted small" style={{ flexBasis: "100%", margin: 0 }}>PDF ไม่เกิน 25 MB · PowerPoint ให้ Save As → PDF ก่อนอัปโหลด · พนักงานอ่านในระบบทีละหน้า และดาวน์โหลดได้เป็นไฟล์ที่ประทับรหัสพนักงานและเวลาไว้ทุกหน้า</p>
        </div>
      )}
      <Field plain label={v.kind === "pdf" ? "คำอธิบาย (ไม่บังคับ)" : "เนื้อหา"}>
        <RichEditor label="kb body" value={v.body} onChange={(h) => setV((x) => ({ ...x, body: h }))} minHeight={v.kind === "pdf" ? 110 : 280}
          placeholder={v.kind === "pdf" ? "สรุปสั้น ๆ ว่าเอกสารนี้เกี่ยวกับอะไร" : "เขียนเนื้อหา แทรกรูป วิดีโอ หรือลิงก์จากแถบเครื่องมือด้านบน"} />
      </Field>
      <Field plain label="รูปปก (ไม่บังคับ)">
        <div className="kb-cover-edit">
          <div className="kb-cover-prev">{coverOf({ ...v, cover_thumb: v.kind === "pdf" ? v.cover_thumb : null }) ? <img src={coverOf({ ...v, cover_thumb: v.kind === "pdf" ? v.cover_thumb : null })} alt="" referrerPolicy="no-referrer" /> : "ไม่มีรูปปก"}</div>
          <div style={{ flex: 1, minWidth: 240 }}>
            <input aria-label="kb cover" value={v.cover_url} onChange={(e) => setV({ ...v, cover_url: e.target.value })} placeholder="ลิงก์รูป เช่น Google Drive (แชร์เป็น 'ทุกคนที่มีลิงก์')" />
            <p className="muted small" style={{ margin: "4px 0 0" }}>ถ้าไม่ใส่ ระบบใช้หน้าแรกของ PDF หรือรูปแรกในบทความเป็นปกให้อัตโนมัติ</p>
          </div>
        </div>
      </Field>
      <Field label="ลิงก์เพิ่มเติม (ไม่บังคับ)"><input aria-label="kb link" value={v.link_url} onChange={(e) => setV({ ...v, link_url: e.target.value })} placeholder="https://" /></Field>
      <div className="aa-conds" style={{ marginTop: 8 }}>
        <label>ให้ใครเห็น <select aria-label="kb audience" value={v.audience} onChange={(e) => setV({ ...v, audience: e.target.value })}><option value="all">พนักงานทุกคน</option><option value="teams">เลือกทีม</option></select></label>
        <label className="inline-check"><input type="checkbox" checked={v.pinned} onChange={(e) => setV({ ...v, pinned: e.target.checked })} /> ปักหมุดไว้บนสุด</label>
        <label className="inline-check"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> เผยแพร่</label>
      </div>
      {v.audience === "teams" && <div className="chip-row">{app.m.teams.map((t) => (
        <label key={t.code} className="inline-check pill"><input type="checkbox" aria-label={`kb team ${t.code}`} checked={v.teams.includes(t.code)} onChange={() => setV({ ...v, teams: v.teams.includes(t.code) ? v.teams.filter((x) => x !== t.code) : [...v.teams, t.code] })} /> {t.name}</label>))}</div>}
      {err && <div className="banner-error">{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={busy} onClick={save}><Save size={15} /> {busy ? "กำลังบันทึก…" : "บันทึก"}</button>
      </div>
    </Modal>
  );
}

const SWATCH = ["#0F766E", "#3E5C9A", "#B2730D", "#8B5E83", "#2F6F5E", "#C1443B", "#475467", "#0EA5E9", "#D97706", "#7C3AED"];
/** categories managed like a CMS: create in advance, rename, describe, colour, order; lessons ordered inside each */
function Categories({ app, categories, rows, reload }) {
  const [form, setForm] = useState(null);        // { id?, name, description, color }
  const [openId, setOpenId] = useState(null);
  const [moveTo, setMoveTo] = useState("");
  const [err, setErr] = useState("");
  const count = (id) => rows.filter((r) => r.category_id === id).length;
  const save = async () => {
    const name = (form.name || "").replace(/\s+/g, " ").trim();
    if (!name) { setErr("ใส่ชื่อหมวด"); return; }
    if (categories.some((c) => c.id !== form.id && c.name.toLowerCase() === name.toLowerCase())) { setErr("มีหมวดชื่อนี้แล้ว"); return; }
    const out = { name, description: form.description?.trim() || null, color: form.color || null };
    const r = form.id ? await app.supabase.from("kb_categories").update(out).eq("id", form.id)
      : await app.supabase.from("kb_categories").insert({ ...out, sort_order: categories.reduce((m, c) => Math.max(m, c.sort_order), 0) + 1 });
    if (r.error) { setErr(errText(r.error)); return; }
    setForm(null); setErr(""); app.flash("บันทึกหมวดหมู่แล้ว"); reload();
  };
  const del = async (c) => {
    const n = count(c.id);
    if (n && !moveTo) { setErr(`หมวด "${c.name}" ยังมี ${n} บทความ — เลือกหมวดที่จะย้ายบทความไปก่อน`); return; }
    if (!window.confirm(n ? `ย้าย ${n} บทความไปหมวดใหม่ แล้วลบหมวด "${c.name}"?` : `ลบหมวด "${c.name}"?`)) return;
    if (n) {
      const start = rows.filter((r) => r.category_id === moveTo).reduce((m, r) => Math.max(m, r.position || 0), 0);
      const mv = rows.filter((r) => r.category_id === c.id).sort((a, b) => a.position - b.position);
      for (let i = 0; i < mv.length; i++) {
        const { error } = await app.supabase.from("kb_articles").update({ category_id: moveTo, position: start + i + 1 }).eq("id", mv[i].id);
        if (error) { app.fail("ย้ายบทความไม่สำเร็จ", error); return; }
      }
    }
    const { error } = await app.supabase.from("kb_categories").delete().eq("id", c.id);
    if (error) { app.fail("ลบหมวดไม่สำเร็จ", error); return; }
    setForm(null); setMoveTo(""); setErr(""); reload();
  };
  const swap = async (table, a, b, field) => {
    const r1 = await app.supabase.from(table).update({ [field]: b[field] }).eq("id", a.id);
    const r2 = await app.supabase.from(table).update({ [field]: a[field] }).eq("id", b.id);
    if (r1.error || r2.error) app.fail("จัดลำดับไม่สำเร็จ", r1.error || r2.error); else reload();
  };
  // give every item a distinct number first, so swapping always moves it
  const normalise = async (table, list, field) => {
    if (new Set(list.map((x) => x[field])).size === list.length) return list;
    for (let i = 0; i < list.length; i++) await app.supabase.from(table).update({ [field]: i + 1 }).eq("id", list[i].id);
    return list.map((x, i) => ({ ...x, [field]: i + 1 }));
  };
  const moveCat = async (i, d) => { const l = await normalise("kb_categories", categories, "sort_order"); if (l[i + d]) swap("kb_categories", l[i], l[i + d], "sort_order"); };
  const moveLesson = async (list, i, d) => { const l = await normalise("kb_articles", list, "position"); if (l[i + d]) swap("kb_articles", l[i], l[i + d], "position"); };
  return (
    <>
      <div className="aa-conds">
        <span className="muted small">หมวดหมู่ใช้จัดกลุ่มบทความเหมือนคอร์สเรียน · เรียงลำดับหมวดและลำดับบทเรียนในหมวดได้ · พนักงานเห็นตามลำดับนี้</span>
        <button className="btn-primary" style={{ marginLeft: "auto" }} onClick={() => { setForm({ name: "", description: "", color: SWATCH[categories.length % SWATCH.length] }); setErr(""); }}><Plus size={15} /> เพิ่มหมวดหมู่</button>
      </div>
      {err && !form && <div className="banner-error">{err}</div>}
      {!categories.length ? <div className="card muted">ยังไม่มีหมวดหมู่ — กด "เพิ่มหมวดหมู่"</div> : (
        <div className="kb-cats-admin">{categories.map((c, i) => {
          const lessons = rows.filter((r) => r.category_id === c.id).sort((a, b) => (a.position - b.position) || a.title.localeCompare(b.title, "th"));
          const isOpen = openId === c.id;
          return (
            <div key={c.id} className="card kb-cat-row">
              <div className="kb-cat-head">
                <span className="kb-cat-dot" style={{ background: c.color || "#98A2B3" }} />
                <div className="kb-cat-main"><b>{c.name}</b><span className="muted small">{c.description || "ไม่มีคำอธิบาย"}</span></div>
                <button className="btn-ghost" onClick={() => setOpenId(isOpen ? null : c.id)} aria-label={`บทเรียนในหมวด ${c.name}`}>{lessons.length} บทความ {isOpen ? "▴" : "▾"}</button>
                <span className="row-actions">
                  <button className="icon-btn" aria-label={`เลื่อนหมวด ${c.name} ขึ้น`} disabled={i === 0} onClick={() => moveCat(i, -1)}><ArrowUp size={14} /></button>
                  <button className="icon-btn" aria-label={`เลื่อนหมวด ${c.name} ลง`} disabled={i === categories.length - 1} onClick={() => moveCat(i, 1)}><ArrowDown size={14} /></button>
                  <button className="icon-btn" aria-label={`แก้ไขหมวด ${c.name}`} onClick={() => { setForm({ ...c, description: c.description || "" }); setErr(""); setMoveTo(""); }}><Pencil size={14} /></button>
                </span>
              </div>
              {isOpen && (
                <ol className="kb-lessons">{lessons.map((r, j) => (
                  <li key={r.id}><span className="kb-lesson-n">{j + 1}</span><span className="kb-lesson-t">{r.title}{r.kind === "pdf" && <em> · PDF</em>}{!r.active && <em> · ฉบับร่าง</em>}</span>
                    <span className="row-actions">
                      <button className="icon-btn" aria-label={`เลื่อน ${r.title} ขึ้น`} disabled={j === 0} onClick={() => moveLesson(lessons, j, -1)}><ArrowUp size={13} /></button>
                      <button className="icon-btn" aria-label={`เลื่อน ${r.title} ลง`} disabled={j === lessons.length - 1} onClick={() => moveLesson(lessons, j, 1)}><ArrowDown size={13} /></button>
                    </span></li>
                ))}{!lessons.length && <li className="muted small">ยังไม่มีบทความในหมวดนี้</li>}</ol>
              )}
            </div>
          );
        })}</div>
      )}
      {form && (
        <Modal title={form.id ? `แก้ไขหมวด — ${form.name}` : "เพิ่มหมวดหมู่"} onClose={() => setForm(null)}>
          <Field label="ชื่อหมวด"><input aria-label="category name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="เช่น สคริปต์การขาย, ความรู้สินค้า" /></Field>
          <Field label="คำอธิบาย (ไม่บังคับ)"><input aria-label="category description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="หมวดนี้เกี่ยวกับอะไร" /></Field>
          <Field plain label="สี">
            <div className="kb-swatches">{SWATCH.map((c) => <button type="button" key={c} aria-label={`สีหมวด ${c}`} className={"kb-sw" + (form.color === c ? " on" : "")} style={{ background: c }} onClick={() => setForm({ ...form, color: c })} />)}</div>
          </Field>
          {form.id && (
            <div className="kb-cat-danger">
              <b>ลบหมวดนี้</b>
              {count(form.id) > 0 && <label className="small">ย้าย {count(form.id)} บทความไปหมวด <select aria-label="move articles to" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}><option value="">— เลือก —</option>{categories.filter((c) => c.id !== form.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
              <button className="btn-ghost danger" onClick={() => del(form)}><Trash2 size={14} /> {count(form.id) > 0 ? "ย้ายบทความแล้วลบหมวด" : "ลบหมวด"}</button>
            </div>
          )}
          {err && <div className="banner-error">{err}</div>}
          <div className="modal-foot">
            <button className="btn-ghost" onClick={() => setForm(null)}>ยกเลิก</button>
            <button className="btn-primary" onClick={save}><Save size={15} /> บันทึก</button>
          </div>
        </Modal>
      )}
    </>
  );
}

export function Readers({ app, supabase, article, onClose }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { (supabase || app.supabase).rpc("kb_readers", { p_id: article.id }).then(({ data }) => setRows(data || [])); }, [article.id]);
  const read = (rows || []).filter((r) => r.views + r.downloads > 0);
  return (
    <Modal title={`ผู้อ่าน — ${article.title}`} wide onClose={onClose}>
      {!rows ? <p className="muted">กำลังโหลด…</p> : (
        <>
          <p className="small" style={{ marginTop: 0 }}>อ่านแล้ว <b>{read.length}</b> จาก {rows.length} คน · เปิดรวม <b>{rows.reduce((a, r) => a + r.views, 0)}</b> ครั้ง · ดาวน์โหลด <b>{rows.reduce((a, r) => a + r.downloads, 0)}</b> ครั้ง</p>
          <div className="tbl-wrap deep-scroll">
            <table className="tbl">
              <thead><tr><th>พนักงาน</th><th>ทีม</th><th className="num">เปิดอ่าน</th><th className="num">ดาวน์โหลด</th><th>ล่าสุด</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.employee_id}><td>{r.nickname} <span className="muted small mono">{r.emp_code}</span></td><td>{r.team}</td>
                  <td className="num">{r.views || <span className="muted">ยังไม่อ่าน</span>}</td><td className="num">{r.downloads || "–"}</td><td className="small">{when(r.last_at)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

function KbTabs({ tab, setTab, n }) {
  return (
    <div className="kb-subtabs">
      <button className={tab === "items" ? "on" : ""} onClick={() => setTab("items")}><BookOpen size={14} /> บทความ / ไฟล์</button>
      <button className={tab === "cats" ? "on" : ""} onClick={() => setTab("cats")}><Tags size={14} /> หมวดหมู่ ({n})</button>
    </div>
  );
}

export default function KnowledgeAdmin({ app }) {
  const [rows, setRows] = useState(null);
  const [stats, setStats] = useState({});
  const [edit, setEdit] = useState(null);
  const [view, setView] = useState(null);
  const [readers, setReaders] = useState(null);
  const [categories, setCategories] = useState([]);
  const [tab, setTab] = useState("items");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState(""); const [status, setStatus] = useState(""); const [sort, setSort] = useState("new");
  const [limit, setLimit] = useState(24);
  const can = app.perms.postNews;
  const load = async () => {
    const [{ data, error }, st, cs] = await Promise.all([app.supabase.from("kb_articles").select("*").order("position").order("title"), app.supabase.rpc("kb_stats"),
      app.supabase.from("kb_categories").select("*").order("sort_order").order("name")]);
    setCategories(cs.data || []);
    if (error) app.fail("โหลดคลังความรู้ไม่สำเร็จ", error); else setRows(data || []);
    setStats(Object.fromEntries((st.data || []).map((x) => [x.article_id, x])));
  };
  useEffect(() => { load(); }, []);
  // PDFs saved without a cover (e.g. uploaded before covers existed): make the first-page cover once and keep it
  const backfilled = useRef(new Set());
  useEffect(() => {
    if (!can || !rows) return;
    const todo = rows.filter((r) => r.kind === "pdf" && r.file_path && !r.cover_thumb && !r.cover_url && !backfilled.current.has(r.id)).slice(0, 10);
    if (!todo.length) return;
    (async () => {
      for (const r of todo) {
        backfilled.current.add(r.id);
        const { data } = await app.supabase.storage.from("kb-files").download(r.file_path);
        if (!data) continue;
        const url = await makePdfThumb(new Uint8Array(await data.arrayBuffer())).catch(() => null);
        if (!url) continue;
        const { error } = await app.supabase.from("kb_articles").update({ cover_thumb: url }).eq("id", r.id);
        if (!error) setRows((l) => l.map((x) => (x.id === r.id ? { ...x, cover_thumb: url } : x)));
      }
    })();
  }, [rows]);
  const cats = categories.map((c) => c.name);
  const del = async (r) => {
    if (!window.confirm(`ลบ "${r.title}"?${r.file_path ? " (ไฟล์ PDF จะถูกลบด้วย)" : ""}`)) return;
    const { error } = await app.supabase.from("kb_articles").delete().eq("id", r.id);
    if (error) { app.fail("ลบไม่สำเร็จ", error); return; }
    if (r.file_path) await app.supabase.storage.from("kb-files").remove([r.file_path]);
    load();
  };
  const st0 = (r) => stats[r.id] || { views: 0, readers: 0 };
  const all = (rows || []).filter((r) => (!q || (r.title + " " + r.category + " " + textOf(r.body) + " " + (r.file_name || "")).toLowerCase().includes(q.toLowerCase()))
    && (!cat || r.category === cat) && (!status || (status === "live" ? r.active : !r.active)))
    .sort((a, b) => (b.pinned - a.pinned) || (sort === "views" ? st0(b).views - st0(a).views : sort === "title" ? a.title.localeCompare(b.title, "th") : sort === "unread" ? (st0(a).readers / (st0(a).audience || 1)) - (st0(b).readers / (st0(b).audience || 1)) : String(b.updated_at).localeCompare(String(a.updated_at))));
  const list = all.slice(0, limit);
  const teamName = (c) => app.m.teams.find((t) => t.code === c)?.name || c;
  if (tab === "cats") {
    return (
      <>
        <KbTabs tab={tab} setTab={setTab} n={categories.length} />
        <Categories app={app} categories={categories} rows={rows || []} reload={load} />
      </>
    );
  }
  return (
    <>
      <KbTabs tab={tab} setTab={setTab} n={categories.length} />
      <div className="aa-conds">
        <input placeholder="ค้นหาบทความ…" value={q} onChange={(e) => { setQ(e.target.value); setLimit(24); }} style={{ minWidth: 220 }} />
        <select aria-label="kb filter category" value={cat} onChange={(e) => { setCat(e.target.value); setLimit(24); }}><option value="">ทุกหมวด</option>{categories.map((c) => <option key={c.id} value={c.name}>{c.name} ({(rows || []).filter((r) => r.category_id === c.id).length})</option>)}</select>
        <select aria-label="kb filter status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">ทุกสถานะ</option><option value="live">เผยแพร่</option><option value="draft">ฉบับร่าง</option></select>
        <select aria-label="kb sort" value={sort} onChange={(e) => setSort(e.target.value)}><option value="new">อัปเดตล่าสุด</option><option value="views">อ่านมากที่สุด</option><option value="unread">คนอ่านน้อยที่สุด</option><option value="title">ชื่อ ก–ฮ</option></select>
        <span className="muted small">{rows ? `${all.length} จาก ${rows.length} รายการ` : ""}</span>
        {can && <button className="btn-primary" style={{ marginLeft: "auto" }} onClick={() => setEdit("new")}><Plus size={15} /> เพิ่มบทความ / ไฟล์</button>}
      </div>
      {!rows ? <div className="card muted">กำลังโหลด…</div> : !list.length ? <div className="card muted"><BookOpen size={16} style={{ verticalAlign: -3 }} /> ยังไม่มีบทความ</div> : (
        <div className="kb-grid">{list.map((r) => {
          const st = stats[r.id];
          return (
            <KbCard key={r.id} a={r} onOpen={() => setView(r)} badge={!r.active && <span className="kb-tag draft">ฉบับร่าง</span>}>
              <span>{r.audience === "all" ? "ทุกคน" : r.teams.map(teamName).join(", ")}</span>
              {st && <span><Eye size={11} /> {st.views} · ⬇ {st.downloads}</span>}
              <span className="acts">
                <button className="icon-btn" aria-label={`ผู้อ่าน ${r.title}`} title="ผู้อ่าน" onClick={() => setReaders(r)}><Users size={14} />{st ? <small style={{ marginLeft: 3 }}>{st.readers}/{st.audience}</small> : null}</button>
                {can && <><button className="icon-btn" aria-label={`แก้ไข ${r.title}`} onClick={() => setEdit(r)}><Pencil size={14} /></button>
                  <button className="icon-btn danger" aria-label={`ลบ ${r.title}`} onClick={() => del(r)}><Trash2 size={14} /></button></>}
              </span>
            </KbCard>
          );
        })}</div>
      )}
      {all.length > list.length && <div style={{ textAlign: "center", marginTop: 14 }}><button className="btn-secondary" onClick={() => setLimit(limit + 24)}>แสดงเพิ่ม (อีก {all.length - list.length} รายการ)</button></div>}
      {edit && <Editor app={app} categories={categories} rows={rows || []} onCategoriesChanged={load} row={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); app.flash("บันทึกแล้ว"); load(); }} />}
      {view && (
        <Modal title={view.title} wide="xl" onClose={() => setView(null)}>
          {view.kind === "pdf" && view.file_path && <PdfView supabase={app.supabase} path={view.file_path} fileName={view.file_name} watermark={`${app.profile.email} ${new Date().toISOString().slice(0, 16).replace("T", " ")}`} />}
          <RichView html={view.body} />
        </Modal>
      )}
      {readers && <Readers app={app} article={readers} onClose={() => setReaders(null)} />}

    </>
  );
}
