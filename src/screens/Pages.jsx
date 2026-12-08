import { useState, useEffect, useMemo, useCallback } from "react";
import { Plus, Pencil, Trash2, Save, Store, Link2, X, Download, GitMerge, Upload } from "lucide-react";
import { Modal, Field, PageHead, CodeChip, EmptyState, SearchSelect, BulkBar, BulkEditModal, ImportPreviewModal, FileButton, SortTable } from "../ui";
import { byKey, thb, fmtDate, errText } from "../lib/helpers";
import { downloadXlsx, readWorkbook } from "../lib/io";
import { normName, chunk, parsePageRows, PAGE_HEADERS, sheetAoa } from "../lib/parsers";
import { fetchAll } from "../lib/db";

const SOURCE_LABEL = { name: "ชื่อเพจ", jst: "ชื่อร้าน JST", bc: "ชื่อใน BC", facebook: "ชื่อใน Facebook", manual: "เพิ่มเอง" };

function PageModal({ app, row, aliases, pageOptions, onClose, onChanged }) {
  const { teams } = app.m;
  const [v, setV] = useState(() => (row ? { ...row, teams: row.teams || (row.team ? [row.team] : []) } : { name: "", jst_name: "", teams: [], active: true, note: "" }));
  const [newAlias, setNewAlias] = useState("");
  const [mergeTo, setMergeTo] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const mine = aliases.filter((a) => row && a.page_id === row.id);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const submit = async () => {
    if (!v.name.trim()) { setErr("กรุณากรอกชื่อเพจ"); return; }
    setBusy(true);
    const out = { name: v.name.replace(/\s+/g, " ").trim(), jst_name: v.jst_name?.trim() || null, teams: v.teams, active: !!v.active, note: v.note || null };
    const { error } = row ? await app.supabase.from("pages").update(out).eq("id", row.id) : await app.supabase.from("pages").insert(out);
    setBusy(false);
    if (error) { setErr(errText(error)); return; }
    await onChanged(); app.flash("บันทึกเพจแล้ว"); onClose();
  };
  const addAlias = async () => {
    if (!newAlias.trim()) return;
    const { error } = await app.supabase.from("page_aliases").insert({ alias: newAlias, page_id: row.id, source: "manual" });
    if (error) { setErr(/duplicate/.test(error.message) ? "ชื่อนี้ถูกใช้กับเพจอื่นอยู่แล้ว" : errText(error)); return; }
    setNewAlias(""); setErr(""); await onChanged();
  };
  const delAlias = async (a) => {
    const { error } = await app.supabase.from("page_aliases").delete().eq("alias_norm", a.alias_norm);
    if (error) { setErr(errText(error)); return; } await onChanged();
  };
  const merge = async () => {
    const target = pageOptions.find((o) => o.value === mergeTo); if (!target) return;
    if (!window.confirm(`รวม "${row.name}" เข้ากับ "${target.label}"?\n\nชื่อเรียกทั้งหมด ยอดขาย/ลีดที่นำเข้า และการจัดเพจของเพจนี้จะย้ายไปอยู่ที่ "${target.label}" แล้วเพจนี้จะถูกลบ`)) return;
    setBusy(true);
    try {
      // assignments: skip the ones the target already has on the same day for the same person
      const { data: mineA } = await fetchAll(() => app.supabase.from("page_assignments").select("*").eq("page_id", row.id).order("id"));
      const { data: theirA } = await fetchAll(() => app.supabase.from("page_assignments").select("work_date,employee_id,id").eq("page_id", mergeTo).order("id"));
      const has = new Set((theirA || []).map((a) => `${a.work_date}|${a.employee_id}`));
      const move = (mineA || []).filter((a) => !has.has(`${a.work_date}|${a.employee_id}`)).map((a) => a.id);
      if (move.length) { const { error } = await app.supabase.from("page_assignments").update({ page_id: mergeTo }).in("id", move); if (error) throw error; }
      const { error: e2 } = await app.supabase.from("page_aliases").update({ page_id: mergeTo }).eq("page_id", row.id);
      if (e2) throw e2;
      const { error: e3 } = await app.supabase.from("pages").delete().eq("id", row.id);
      if (e3) throw e3;
      await onChanged(); app.flash("รวมเพจแล้ว"); onClose();
    } catch (e) { setErr(errText(e)); }
    setBusy(false);
  };
  return (
    <Modal title={row ? "แก้ไขเพจ" : "เพิ่มเพจ"} onClose={onClose} wide>
      <div className="form-grid">
        <Field label="ชื่อเพจ"><input value={v.name} onChange={set("name")} /></Field>
        <Field label="ชื่อร้านใน JST"><input value={v.jst_name || ""} onChange={set("jst_name")} /></Field>
        <Field label="หมายเหตุ"><input value={v.note || ""} onChange={set("note")} /></Field>
      </div>
      <Field label="ทีมที่ดูแล (เลือกได้หลายทีม · ทีมแรกที่เลือก = ทีมหลัก · ไม่เลือก = ทุกคนรับได้)">
        <div className="team-picks">{teams.map((t) => {
          const on = v.teams.includes(t.code), idx = v.teams.indexOf(t.code);
          return (
            <label key={t.code} className={"team-pick" + (on ? " on" : "")} style={on ? { borderColor: t.color || undefined } : undefined}>
              <input type="checkbox" aria-label={`ทีม ${t.code}`} checked={on} onChange={() => setV({ ...v, teams: on ? v.teams.filter((x) => x !== t.code) : [...v.teams, t.code] })} />
              {t.name}{idx === 0 && v.teams.length > 1 && <span className="muted small"> (หลัก)</span>}
            </label>
          );
        })}</div>
      </Field>
      <label className="inline-check" style={{ marginTop: 8 }}><input type="checkbox" checked={!!v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> เปิดใช้งาน (ปิด = ไม่แสดงในหน้าจัดเพจ แต่ข้อมูลเก่ายังอยู่)</label>
      {row && (
        <div className="card" style={{ marginTop: 14, background: "#FAF9F5" }}>
          <h4 style={{ marginTop: 0 }}><Link2 size={14} style={{ verticalAlign: -2 }} /> ชื่อเรียกอื่นของเพจนี้</h4>
          <p className="muted small">ใช้จับคู่ชื่อที่สะกดต่างกันใน BC / รายงาน Facebook / JST — ไฟล์ที่นำเข้าแล้วจะถูกผูกใหม่ให้ทันทีเมื่อเพิ่มชื่อ</p>
          <div className="chip-row">
            {mine.map((a) => (
              <span key={a.alias_norm} className="chip">{a.alias} <span className="muted small">({SOURCE_LABEL[a.source] || a.source})</span>
                {a.source !== "name" && <button type="button" className="chip-x" aria-label="ลบชื่อนี้" onClick={() => delAlias(a)}><X size={11} /></button>}</span>
            ))}
          </div>
          <div className="inline-row" style={{ marginTop: 8 }}>
            <input value={newAlias} onChange={(e) => setNewAlias(e.target.value)} placeholder="เพิ่มชื่อเรียกอื่น" style={{ flex: 1 }} />
            <button type="button" className="btn-secondary" onClick={addAlias}><Plus size={14} /> เพิ่มชื่อ</button>
          </div>
          <div className="inline-row" style={{ marginTop: 14 }}>
            <div style={{ flex: 1 }}><SearchSelect value={mergeTo} onChange={setMergeTo} options={pageOptions.filter((o) => o.value !== row.id)} placeholder="พิมพ์ชื่อเพจที่จะรวมเข้าด้วย" ariaLabel="รวมเข้ากับเพจ" /></div>
            <button type="button" className="btn-secondary" disabled={!mergeTo || busy} onClick={merge}><GitMerge size={14} /> รวมเพจนี้เข้ากับเพจที่เลือก</button>
          </div>
        </div>
      )}
      {err && <div className="banner-error" style={{ marginTop: 10 }}>{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" onClick={onClose}>ปิด</button>
        <button className="btn-primary" disabled={busy} onClick={submit}><Save size={15} /> บันทึก</button>
      </div>
    </Modal>
  );
}

export default function Pages({ app }) {
  const { pages, teams } = app.m;
  const can = app.perms.managePages;
  const [view, setView] = useState("list");
  const [aliases, setAliases] = useState([]);
  const [unmatched, setUnmatched] = useState([]);
  const [q, setQ] = useState(""); const [team, setTeam] = useState(""); const [act, setAct] = useState("1");
  const [edit, setEdit] = useState(null);
  const [pick, setPick] = useState({});
  const [sel, setSel] = useState(() => new Set());
  const [bulk, setBulk] = useState(false);
  const [preview, setPreview] = useState(null);
  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const teamBy = byKey(teams, "code");

  const loadExtra = useCallback(async () => {
    const [a, u] = await Promise.all([
      fetchAll(() => app.supabase.from("page_aliases").select("*").order("alias_norm")),
      fetchAll(() => app.supabase.rpc("unmatched_names")),
    ]);
    setAliases(a.data || []); setUnmatched((u.data || []).filter((x) => x.kind !== "bc_salesperson"));
  }, []);
  useEffect(() => { loadExtra(); }, [loadExtra]);
  const changed = async () => { await Promise.all([app.reload("pages"), loadExtra()]); };

  const aliasCount = useMemo(() => { const m = {}; aliases.forEach((a) => { m[a.page_id] = (m[a.page_id] || 0) + 1; }); return m; }, [aliases]);
  const pageOptions = useMemo(() => pages.map((p) => ({ value: p.id, label: p.name, sub: p.jst_name || "", search: [p.name, p.jst_name].filter(Boolean).join(" ") })), [pages]);
  const tms = (p) => p.teams || (p.team ? [p.team] : []);
  const noTeam = pages.filter((p) => !tms(p).length).length;
  const list = pages.filter((p) => (!team || (team === "__none" ? !tms(p).length : tms(p).includes(team))) && (act === "" || String(p.active ? 1 : 0) === act)
    && (!q || normName(p.name).includes(normName(q)) || normName(p.jst_name).includes(normName(q))));

  const selIds = list.filter((p) => sel.has(p.id)).map((p) => p.id);
  const allSel = list.length > 0 && list.every((p) => sel.has(p.id));
  const bulkApply = async (changes) => {
    const { add_team: addT, remove_team: remT, ...rest } = changes;
    for (const part of chunk(selIds, 200)) {
      const upd = { ...rest };
      if ("team" in upd) { upd.teams = upd.team ? [upd.team] : []; delete upd.team; }
      if (Object.keys(upd).length) { const { error } = await app.supabase.from("pages").update(upd).in("id", part); if (error) return errText(error); }
      if (addT) { const { error } = await app.supabase.rpc("pages_set_team", { p_ids: part, p_team: addT, p_add: true }); if (error) return errText(error); }
      if (remT) { const { error } = await app.supabase.rpc("pages_set_team", { p_ids: part, p_team: remT, p_add: false }); if (error) return errText(error); }
    }
    await changed(); setSel(new Set()); app.flash(`แก้ไข ${selIds.length} เพจแล้ว`); return null;
  };
  const bulkDelete = async () => {
    if (!window.confirm(`ลบ ${selIds.length} เพจ?\n\nการจัดเพจของเพจเหล่านี้จะถูกลบ ยอดขาย/ลีดยังอยู่แต่จะกลับเป็น "ชื่อที่ยังไม่จับคู่" — ถ้าแค่เลิกใช้ แนะนำให้ปิดใช้งานแทน`)) return;
    for (const part of chunk(selIds, 200)) {
      const { error } = await app.supabase.from("pages").delete().in("id", part);
      if (error) { app.fail("ลบไม่สำเร็จ", error); break; }
    }
    await changed(); setSel(new Set()); app.flash("ลบแล้ว");
  };
  const del = async (p) => {
    if (!window.confirm(`ลบเพจ "${p.name}"?\n\nการจัดเพจของเพจนี้จะถูกลบด้วย ยอดขาย/ลีดที่นำเข้าจะยังอยู่ แต่จะกลับไปเป็น "ชื่อที่ยังไม่จับคู่"\nถ้าเพจแค่เลิกใช้ แนะนำให้ปิดใช้งานแทน`)) return;
    const { error } = await app.supabase.from("pages").delete().eq("id", p.id);
    if (error) { app.fail("ลบไม่สำเร็จ", error); return; }
    await changed(); app.flash("ลบเพจแล้ว");
  };
  const linkName = async (u) => {
    const pid = pick[u.kind + u.raw_name]; if (!pid) return;
    const { error } = await app.supabase.from("page_aliases").insert({ alias: u.raw_name, page_id: pid, source: u.kind === "bc_shop" ? "bc" : "facebook" });
    if (error) { app.fail("จับคู่ไม่สำเร็จ", error); return; }
    await loadExtra(); app.flash(`จับคู่ "${u.raw_name}" แล้ว`);
  };
  const createFrom = async (u) => {
    const { error } = await app.supabase.from("pages").insert({ name: u.raw_name.replace(/\s+/g, " ").trim() });
    if (error) { app.fail("สร้างเพจไม่สำเร็จ", error); return; }
    await changed(); app.flash(`สร้างเพจ "${u.raw_name}" แล้ว`);
  };
  const importXlsx = async (file) => {
    try {
      const wb = await readWorkbook(file);
      const { rows, errors } = parsePageRows(sheetAoa(wb), { teamCodes: teams.map((t) => t.code) });
      // match against existing pages by name, JST name or any alias (ignoring spaces / case)
      const byNorm = new Map();
      pages.forEach((p) => { byNorm.set(normName(p.name), p); if (p.jst_name) byNorm.set(normName(p.jst_name), p); });
      aliases.forEach((a) => { const p = pages.find((x) => x.id === a.page_id); if (p) byNorm.set(a.alias_norm, p); });
      const items = rows.map((r) => ({ ...r, match: byNorm.get(normName(r.name)) || (r.jst_name ? byNorm.get(normName(r.jst_name)) : null) }));
      const nNew = items.filter((i) => !i.match).length;
      setPreview({
        title: "ตรวจสอบก่อนนำเข้าทะเบียนเพจ", file: file.name,
        stats: [
          { label: "เพจใหม่", value: thb(nNew), tone: "good" },
          { label: "อัปเดตเพจที่มีอยู่แล้ว", value: thb(items.length - nNew), tone: items.length - nNew ? "warn" : "" },
          ...(errors.length ? [{ label: "แถวที่ข้าม", value: errors.length, tone: "bad" }] : []),
        ],
        hint: "จับคู่กับเพจเดิมด้วยชื่อเพจ ชื่อร้าน JST หรือชื่อเรียกอื่น (ไม่สนช่องว่างหรือตัวพิมพ์) — เพจที่ตรงกันจะถูกอัปเดตตามไฟล์",
        columns: [{ key: "x", label: "" }, { key: "name", label: "ชื่อเพจ" }, { key: "jst_name", label: "ชื่อร้านใน JST" }, { key: "tm", label: "ทีม" }, { key: "a", label: "ใช้งาน" }],
        rows: items.map((i) => ({ ...i, x: i.match ? "อัปเดต" : "ใหม่", tm: i.teams.join(", "), a: i.active ? "ใช่" : "ไม่" })),
        errors,
        okLabel: `ยืนยันนำเข้า ${thb(items.length)} เพจ`,
        onConfirm: async () => {
          const fresh = items.filter((i) => !i.match).map(({ match: _m, ...r }) => r);
          for (const part of chunk(fresh, 300)) {
            const { error } = await app.supabase.from("pages").insert(part);
            if (error) { await changed(); return errText(error); }
          }
          for (const i of items.filter((x) => x.match)) {
            const { match: _match, ...r } = i; const match = _match;
            const upd = { jst_name: r.jst_name ?? match.jst_name, teams: r.teams, active: r.active, note: r.note ?? match.note };
            if (normName(r.name) === normName(match.name)) upd.name = r.name;
            const { error } = await app.supabase.from("pages").update(upd).eq("id", match.id);
            if (error) { await changed(); return errText(error); }
          }
          await changed(); app.flash(`นำเข้าทะเบียนเพจ ${items.length} เพจแล้ว (ใหม่ ${nNew})`); return null;
        },
      });
    } catch (e) { app.fail("อ่านไฟล์ไม่สำเร็จ", e); }
  };
  const template = () => downloadXlsx("เทมเพลตนำเข้าทะเบียนเพจ.xlsx", [{ name: "เพจ", widths: [48, 48, 8, 8, 30], aoa: [PAGE_HEADERS, ["ตัวอย่าง เพจขายเครื่องมือช่าง", "R-ตัวอย่าง เพจขายเครื่องมือช่าง", teams[0]?.code || "", "ใช่", ""]] }]);
  const exportXlsx = () => downloadXlsx(`ทะเบียนเพจ_${new Date().toISOString().slice(0, 10)}.xlsx`, [
    { name: "เพจ", widths: [48, 48, 8, 8, 30], aoa: [PAGE_HEADERS, ...list.map((p) => [p.name, p.jst_name || "", (p.teams || []).join(", "), p.active ? "ใช่" : "ไม่", p.note || ""])] },
    { name: "ชื่อเรียกอื่น", widths: [48, 48, 14], aoa: [["ชื่อเรียก", "เพจ", "ที่มา"], ...aliases.map((a) => [a.alias, pages.find((p) => p.id === a.page_id)?.name || "", SOURCE_LABEL[a.source] || a.source])] },
  ]);

  return (
    <section>
      <PageHead title="ทะเบียนเพจ" sub="เพจทั้งหมด และชื่อเรียกอื่นที่ใช้จับคู่ไฟล์ BC / รายงาน Facebook / JST">
        <button className="btn-secondary" onClick={exportXlsx}><Download size={15} /> ส่งออก Excel</button>
        {can && <><button className="btn-ghost" onClick={template}>เทมเพลต</button><FileButton label="นำเข้า Excel" icon={Upload} accept=".xlsx,.xls,.csv" onFile={importXlsx} />
          <button className="btn-primary" onClick={() => setEdit("new")}><Plus size={15} /> เพิ่มเพจ</button></>}
      </PageHead>
      <div className="org-tabs">
        <button className={"org-tab" + (view === "list" ? " active" : "")} onClick={() => setView("list")}>เพจทั้งหมด ({pages.length})</button>
        <button className={"org-tab" + (view === "unmatched" ? " active" : "")} onClick={() => setView("unmatched")}>ชื่อที่ยังไม่จับคู่ ({unmatched.length})</button>
      </div>
      {view === "list" && (
        <>
          <div className="filter-bar card">
            <Field label="ค้นหา"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ชื่อเพจ / ชื่อร้าน JST" /></Field>
            <Field label="ทีม"><select aria-label="page team filter" value={team} onChange={(e) => setTeam(e.target.value)}><option value="">ทั้งหมด</option><option value="__none">— ยังไม่มีทีม ({noTeam}) —</option>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
            <Field label="สถานะ"><select value={act} onChange={(e) => setAct(e.target.value)}><option value="1">เปิดใช้งาน</option><option value="0">ปิดใช้งาน</option><option value="">ทั้งหมด</option></select></Field>
            <div className="muted small" style={{ alignSelf: "end", paddingBottom: 8 }}>{list.length} เพจ</div>
          </div>
          {can && <BulkBar count={selIds.length} onEdit={() => setBulk(true)} onDelete={bulkDelete} onClear={() => setSel(new Set())} />}
          <div className="card no-pad">
            {list.length ? (
              <div className="preview-scroll">
                <SortTable className="tbl">
                  <thead><tr>{can && <th className="check-col"><input type="checkbox" aria-label="เลือกทั้งหมด" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(list.map((p) => p.id)))} /></th>}<th>ชื่อเพจ</th><th>ชื่อร้านใน JST</th><th>ทีม</th><th className="num">ชื่อเรียก</th><th>สถานะ</th><th></th></tr></thead>
                  <tbody>{list.map((p) => (
                    <tr key={p.id} className={sel.has(p.id) ? "selected" : ""}>
                      {can && <td className="check-col"><input type="checkbox" aria-label={`เลือก ${p.name}`} checked={sel.has(p.id)} onChange={() => toggle(p.id)} /></td>}
                      <td>{p.name}</td><td className="small">{p.jst_name}</td>
                      <td>{(p.teams || []).map((t) => <CodeChip key={t} code={t} color={teamBy[t]?.color} small />)}</td>
                      <td className="num">{aliasCount[p.id] || 0}</td>
                      <td>{p.active ? <span className="pill">ใช้งาน</span> : <span className="pill" style={{ color: "var(--slate)" }}>ปิด</span>}</td>
                      <td className="row-actions">{can && <>
                        <button className="icon-btn" aria-label="แก้ไข" onClick={() => setEdit(p)}><Pencil size={14} /></button>
                        <button className="icon-btn danger" aria-label="ลบ" onClick={() => del(p)}><Trash2 size={14} /></button></>}</td>
                    </tr>
                  ))}</tbody>
                </SortTable>
              </div>
            ) : <EmptyState icon={Store} text={pages.length ? "ไม่พบเพจตามตัวกรอง" : "ยังไม่มีเพจ — นำเข้ารายงานเพจหรือไฟล์ BC แล้วกด \"สร้างเพจที่ยังไม่มี\""} />}
          </div>
        </>
      )}
      {view === "unmatched" && (
        <div className="card no-pad">
          <p className="muted small" style={{ padding: "14px 20px 0" }}>ชื่อเพจในไฟล์ที่นำเข้าแล้วแต่ยังไม่รู้ว่าเป็นเพจไหน — เลือกเพจที่ตรงกัน (ระบบจำชื่อนี้ไว้ ครั้งหน้าจับคู่ให้เอง) หรือสร้างเป็นเพจใหม่</p>
          {unmatched.length ? (
            <div className="preview-scroll">
              <SortTable className="tbl">
                <thead><tr><th>ชื่อในไฟล์</th><th>มาจาก</th><th className="num">วัน</th><th className="num">ยอดขาย</th><th className="num">ลีด</th><th>ล่าสุด</th>{can && <th style={{ minWidth: 300 }}>จับคู่กับเพจ</th>}</tr></thead>
                <tbody>{unmatched.map((u) => (
                  <tr key={u.kind + u.raw_name}>
                    <td>{u.raw_name}</td><td className="small">{u.kind === "bc_shop" ? "BC" : "รายงาน Facebook"}</td>
                    <td className="num">{u.days}</td><td className="num">฿{thb(u.total_sales)}</td><td className="num">{thb(u.total_leads)}</td><td className="small">{fmtDate(u.last_date)}</td>
                    {can && <td>
                      <div className="inline-row">
                        <div style={{ flex: 1, minWidth: 180 }}><SearchSelect value={pick[u.kind + u.raw_name] || ""} onChange={(v) => setPick({ ...pick, [u.kind + u.raw_name]: v })} options={pageOptions} placeholder="พิมพ์ชื่อเพจ" ariaLabel={`จับคู่ ${u.raw_name}`} /></div>
                        <button className="btn-secondary" disabled={!pick[u.kind + u.raw_name]} onClick={() => linkName(u)}>จับคู่</button>
                        <button className="btn-ghost" onClick={() => createFrom(u)}>สร้างใหม่</button>
                      </div>
                    </td>}
                  </tr>
                ))}</tbody>
              </SortTable>
            </div>
          ) : <EmptyState icon={Link2} text="ทุกชื่อในไฟล์ที่นำเข้าผูกกับเพจแล้ว" />}
        </div>
      )}
      {preview && <ImportPreviewModal p={preview} onClose={() => setPreview(null)} />}
      {bulk && <BulkEditModal title="แก้ไขหลายเพจ" count={selIds.length} onClose={() => setBulk(false)} onApply={bulkApply} fields={[
        { key: "add_team", label: "เพิ่มทีม (ทีมเดิมยังอยู่)", options: teams.map((t) => ({ value: t.code, label: t.name })) },
        { key: "remove_team", label: "เอาทีมออก", options: teams.map((t) => ({ value: t.code, label: t.name })) },
        { key: "team", label: "แทนที่ทีมทั้งหมดด้วย", options: [...teams.map((t) => ({ value: t.code, label: `${t.name} ทีมเดียว` })), { value: "__null", label: "(ไม่มีทีม — ทุกคนรับได้)" }] },
        { key: "active", label: "สถานะ", options: [{ value: "__true", label: "เปิดใช้งาน" }, { value: "__false", label: "ปิดใช้งาน" }] },
      ]} />}
      {edit && <PageModal app={app} row={edit === "new" ? null : edit} aliases={aliases} pageOptions={pageOptions} onClose={() => setEdit(null)} onChanged={changed} />}
    </section>
  );
}
