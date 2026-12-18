import { useState, useEffect, useLayoutEffect, useMemo, useRef, useId, Children, cloneElement, isValidElement, Fragment } from "react";
import { X, ChevronDown } from "lucide-react";
import { thb, contrastText } from "./lib/helpers";

// Small building blocks shared by every screen (Modal / Field / SearchSelect come from the
// Training Record System unchanged).

export function Modal({ title, onClose, children, wide }) {
  // ปิดได้ด้วย Esc (นอกจาก ✕ และกดนอกกรอบ)
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const hid = useId();
  useEffect(() => { const k = (e) => { if (e.key === "Escape") closeRef.current?.(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);
  return (
    <div className="modal-overlay no-print" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={"modal-panel" + (wide ? " wide" : "") + (wide === "xl" ? " xl" : "")} role="dialog" aria-modal="true" aria-labelledby={hid}>
        <div className="modal-head">
          <h3 id={hid}>{title}</h3>
          <button className="icon-btn" aria-label="ปิดหน้าต่าง" title="ปิดหน้าต่าง (Esc)" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children, plain }) {
  const Tag = plain ? "div" : "label";   // plain: for controls with their own clickable popup (SearchSelect)
  return (
    <Tag className="field">
      <span>{label}</span>
      {children}
    </Tag>
  );
}

// ---- type-to-search picker (combobox) --------------------------------------------------
// For long lists (employees, courses). Type to filter; several words must ALL match
// (e.g. "สมชาย ผลิต"); ↑/↓ + Enter to choose; Esc closes. Shows at most `maxResults` rows.
const escapeRegExp = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function Highlight({ text, tokens }) {
  if (!tokens.length || !text) return text || null;
  const parts = String(text).split(new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi"));
  return parts.map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : part));
}

export function SearchSelect({ value, onChange, options, placeholder = "พิมพ์เพื่อค้นหา…", emptyLabel, ariaLabel, maxResults = 50 }) {
  const uid = useId();
  const listRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const selected = options.find((o) => o.value === value);
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hasEmpty = emptyLabel !== undefined;

  const { visible, total } = useMemo(() => {
    let list = options;
    if (tokens.length) {
      list = options.filter((o) => { const hay = (o.search || o.label).toLowerCase(); return tokens.every((t) => hay.includes(t)); });
      const first = tokens[0];   // results that START with what was typed come first
      list = list
        .map((o, i) => ({ o, i, rank: ((o.rank || o.label).toLowerCase().startsWith(first) || (o.code || "").toLowerCase().startsWith(first)) ? 0 : 1 }))
        .sort((a, b) => a.rank - b.rank || a.i - b.i).map((x) => x.o);
    }
    const shown = list.slice(0, maxResults);
    return { visible: hasEmpty && !tokens.length ? [{ value: "", label: emptyLabel, isEmpty: true }, ...shown] : shown, total: list.length };
  }, [options, query, emptyLabel, maxResults]);

  // when the list opens / the query changes: highlight the current choice (or the first match)
  useEffect(() => {
    if (!open) return;
    const i = query ? 0 : visible.findIndex((o) => o.value === value);
    setActive(i >= 0 ? i : 0);
  }, [open, query]);
  useEffect(() => { if (open) listRef.current?.children[active]?.scrollIntoView?.({ block: "nearest" }); }, [active, open, visible]);

  const close = () => { setOpen(false); setQuery(""); };
  const choose = (o) => { onChange(o.value); close(); };
  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (!open) setOpen(true); else setActive((a) => Math.min(a + 1, visible.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { if (open && visible[active]) { e.preventDefault(); choose(visible[active]); } }
    else if (e.key === "Escape") { if (open) { e.stopPropagation(); close(); } }
  };

  const shownText = open ? query : (selected ? selected.label : (hasEmpty && value === "" ? emptyLabel : ""));
  return (
    <div className="ss">
      <input
        type="text" role="combobox" autoComplete="off" className="ss-input" aria-label={ariaLabel}
        aria-expanded={open} aria-controls={`${uid}-list`} aria-autocomplete="list"
        aria-activedescendant={open && visible[active] ? `${uid}-${active}` : undefined}
        placeholder={open && selected ? selected.label : placeholder}
        value={shownText}
        onFocus={() => { setOpen(true); setQuery(""); }}
        onClick={() => setOpen(true)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onBlur={close}
        onKeyDown={onKeyDown}
      />
      {hasEmpty && value !== "" && !open
        ? <button type="button" className="ss-clear" aria-label="ล้าง" onMouseDown={(e) => { e.preventDefault(); onChange(""); }}><X size={13} /></button>
        : <ChevronDown className="ss-chev" size={15} />}
      {open && (
        <div className="ss-pop" onMouseDown={(e) => e.preventDefault()}>
          <div className="ss-list" role="listbox" id={`${uid}-list`} ref={listRef}>
            {visible.map((o, i) => (
              <div key={o.isEmpty ? "__all" : o.value} id={`${uid}-${i}`} role="option" aria-selected={o.value === value}
                className={"ss-opt" + (i === active ? " active" : "") + (o.value === value ? " selected" : "") + (o.isEmpty ? " all" : "")}
                onMouseDown={(e) => { e.preventDefault(); choose(o); }} onMouseEnter={() => setActive(i)}>
                <span className="ss-main"><span className="ss-label"><Highlight text={o.label} tokens={tokens} /></span>{o.badge && <span className="ss-badge">{o.badge}</span>}</span>
                {o.sub && <span className="ss-sub"><Highlight text={o.sub} tokens={tokens} /></span>}
              </div>
            ))}
            {!visible.length && <div className="ss-none">ไม่พบ “{query.trim()}”</div>}
          </div>
          {total > maxResults && <div className="ss-foot">แสดง {maxResults} จาก {thb(total)} รายการ — พิมพ์เพิ่มเพื่อกรองให้แคบลง</div>}
        </div>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon, text }) {
  return (
    <div className="empty-state">
      <Icon size={28} strokeWidth={1.5} />
      <p>{text}</p>
    </div>
  );
}



export function NavItem({ icon: Icon, label, active, onClick, badge }) {
  return (
    <button className={"nav-item" + (active ? " active" : "")} onClick={onClick}>
      <Icon size={17} /><span>{label}</span>{badge > 0 && <b className="nav-badge" aria-label={`${badge} รายการรอ`}>{badge}</b>}
    </button>
  );
}

export function PageHead({ title, sub, children }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div>
      {children && <div className="page-head-actions no-print">{children}</div>}
    </div>
  );
}

export function Kpi({ label, value, sub, tone = "ink" }) {
  return (
    <div className={"kpi kpi-" + tone}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}

// coloured code chip (shift / leave / team / status)
export function CodeChip({ code, color, title, small }) {
  if (!code) return null;
  return <span className={"code-chip" + (small ? " small" : "")} title={title} style={{ background: color || "#667085", color: contrastText(color) }}>{code}</span>;
}

export function StatusBadge({ name, color }) {
  const c = color || "#667085";
  return (
    <span className="status-badge" style={{ color: c, background: c + "1A", borderColor: c + "55" }}>
      <span className="status-dot" style={{ background: c }} />{name || "-"}
    </span>
  );
}

export function Seg({ value, onChange, options }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.value} type="button" className={"seg-btn" + (value === o.value ? " on" : "")} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function FileButton({ label, accept, onFile, icon: Icon, disabled }) {
  const ref = useRef(null);
  return (
    <>
      <button type="button" className="btn-secondary" disabled={disabled} onClick={() => ref.current?.click()}>{Icon && <Icon size={15} />} {label}</button>
      <input ref={ref} type="file" accept={accept} style={{ display: "none" }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
    </>
  );
}

// ---- bulk editing (select rows -> change several fields at once) -------------------------
export function BulkBar({ count, onEdit, onDelete, onClear }) {
  if (!count) return null;
  return (
    <div className="bulk-bar">
      <span className="bulk-count">เลือก {count} รายการ</span>
      <button className="btn-primary" onClick={onEdit}>แก้ไขที่เลือก</button>
      {onDelete && <button className="btn-secondary" onClick={onDelete}>ลบที่เลือก</button>}
      <button className="btn-ghost" onClick={onClear}>ยกเลิกการเลือก</button>
    </div>
  );
}

// fields: [{ key, label, options: [{ value, label }] }] — every field starts at "ไม่เปลี่ยน"
export function BulkEditModal({ title, count, fields, onApply, onClose }) {
  const [v, setV] = useState({});
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const changes = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== "__keep" && x !== undefined));
  const apply = async () => {
    setBusy(true);
    const e = await onApply(Object.fromEntries(Object.entries(changes).map(([k, x]) => [k, x === "__null" ? null : x === "__true" ? true : x === "__false" ? false : x])));
    setBusy(false); if (e) setErr(e); else onClose();
  };
  return (
    <Modal title={`${title} — ${count} รายการ`} onClose={onClose}>
      <p className="muted small" style={{ marginTop: 0 }}>เลือกเฉพาะช่องที่ต้องการเปลี่ยน ช่องที่เป็น "— ไม่เปลี่ยน —" จะคงค่าเดิมของแต่ละรายการไว้</p>
      <div className="form-grid">
        {fields.map((f) => (
          <Field key={f.key} label={f.label}>
            <select value={v[f.key] ?? "__keep"} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}>
              <option value="__keep">— ไม่เปลี่ยน —</option>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </Field>
        ))}
      </div>
      {err && <div className="banner-error" style={{ marginTop: 10 }}>{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={busy || !Object.keys(changes).length} onClick={apply}>{busy ? "กำลังบันทึก…" : `บันทึก ${count} รายการ`}</button>
      </div>
    </Modal>
  );
}

// ---- import preview: what will be saved, what will be skipped, then OK / cancel ----------
// p = { title, file, stats: [{label, value, tone}], columns: [{key,label}], rows: [...], errors: [...], hint, okLabel, onConfirm }
export function ImportPreviewModal({ p, onClose }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const ok = p.rows.length > 0;
  const shown = p.rows.slice(0, 200);
  return (
    <Modal title={p.title} onClose={busy ? () => {} : onClose} wide>
      <p className="muted small" style={{ marginTop: 0 }}>ไฟล์: <strong>{p.file}</strong></p>
      <div className="preview-stats">
        {p.stats.map((s) => <div key={s.label} className={"preview-stat " + (s.tone || "")}><div className="preview-stat-v">{s.value}</div><div className="preview-stat-l">{s.label}</div></div>)}
      </div>
      {p.errors.length > 0 && (
        <div className="banner-warn" style={{ marginTop: 10 }}>
          <strong>ข้าม {p.errors.length} แถว/ช่องที่นำเข้าไม่ได้</strong>
          {p.hint && <div style={{ marginTop: 4 }}>{p.hint}</div>}
          <ul className="preview-errors">{p.errors.slice(0, 8).map((e, i) => <li key={i}>{e}</li>)}{p.errors.length > 8 && <li>…และอีก {p.errors.length - 8} รายการ</li>}</ul>
        </div>
      )}
      {ok ? (
        <>
          <p className="small" style={{ margin: "12px 0 6px" }}><strong>ตัวอย่างข้อมูลที่จะบันทึก</strong>{p.rows.length > shown.length ? ` (แสดง ${shown.length} จาก ${thb(p.rows.length)} แถว)` : ""}</p>
          <div className="preview-scroll" style={{ maxHeight: 300, border: "1px solid var(--border)", borderRadius: 8 }}>
            <SortTable className="tbl"><thead><tr>{p.columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
              <tbody>{shown.map((r, i) => <tr key={i}>{p.columns.map((c) => <td key={c.key}>{r[c.key] ?? ""}</td>)}</tr>)}</tbody></SortTable>
          </div>
        </>
      ) : <div className="banner-error" style={{ marginTop: 10 }}>ไม่มีแถวที่นำเข้าได้ — แก้ไฟล์ตามรายการด้านบนแล้วลองใหม่</div>}
      {err && <div className="banner-error" style={{ marginTop: 10 }}>{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" disabled={busy} onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={!ok || busy} onClick={async () => { setBusy(true); const e = await p.onConfirm(); setBusy(false); if (e) setErr(e); else onClose(); }}>{busy ? "กำลังบันทึก…" : (p.okLabel || "ยืนยันนำเข้า")}</button>
      </div>
    </Modal>
  );
}

// Asked before an import when the file holds values the system does not know yet.
// items: [{ list, raw, count }]; lists: { [list]: { label, create: [[as, label]], options: [{ value, label }], hasCode } }
export function NewItemsModal({ items, lists, suggestFn, onConfirm, onClose }) {
  const [rows, setRows] = useState(() => items.map((it) => {
    const L = lists[it.list]; const s = suggestFn(it.raw, L.options);
    return { ...it, pick: s ? "map:" + s : L.create.length ? "create:" + L.create[0][0] : "skip", code: L.hasCode ? it.raw.toUpperCase() : it.raw, name: it.raw, suggested: s };
  }));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const set = (i, patch) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const nCreate = rows.filter((r) => r.pick.startsWith("create:")).length;
  const submit = async () => {
    const dec = rows.map((r) => {
      const [action, v] = [r.pick.split(":")[0], r.pick.slice(r.pick.indexOf(":") + 1)];
      return { list: r.list, raw: r.raw, action, as: action === "create" ? v : null, mapTo: action === "map" ? v : null, code: r.code, name: r.name };
    });
    if (dec.some((d) => d.action === "create" && !String(d.code || "").trim())) { setErr("กรุณาใส่รหัส/ชื่อให้รายการที่จะเพิ่ม"); return; }
    setBusy(true); const e = await onConfirm(dec); setBusy(false); if (e) setErr(e);
  };
  return (
    <Modal title={`พบรายการใหม่ในไฟล์ ${items.length} รายการ`} onClose={busy ? () => {} : onClose} wide>
      <p className="muted small" style={{ marginTop: 0 }}>รายการเหล่านี้ยังไม่มีในระบบ เลือกว่าจะเพิ่มใหม่ ใช้ของที่มีอยู่แล้ว (เช่น พิมพ์ผิด) หรือข้าม — ช่องที่เลือก &quot;ข้าม&quot; จะไม่ถูกนำเข้า</p>
      {rows.length > 3 && (
        <div className="inline-row" style={{ margin: "0 0 8px" }}>
          <span className="small">ตั้งทุกรายการเป็น</span>
          <select aria-label="set all" value="" onChange={(e) => { const v = e.target.value; if (!v) return;
            setRows((rs) => rs.map((r) => (v === "skip" || v === "suggest" ? { ...r, pick: v === "skip" ? "skip" : r.suggested ? "map:" + r.suggested : r.pick } : lists[r.list].create.some(([as]) => "create:" + as === v) ? { ...r, pick: v } : r))); }}>
            <option value="">เลือก…</option>
            {[...new Map(Object.values(lists).flatMap((L) => L.create)).entries()].map(([as, lab]) => <option key={as} value={"create:" + as}>{lab}</option>)}
            <option value="suggest">ใช้ของที่ระบบเดาให้ (ถ้ามี)</option>
            <option value="skip">ข้ามทั้งหมด</option>
          </select>
        </div>
      )}
      <div className="preview-scroll" style={{ maxHeight: 380, border: "1px solid var(--border)", borderRadius: 8 }}>
        <SortTable className="tbl newitems">
          <thead><tr><th>หัวข้อ</th><th>ค่าในไฟล์</th><th className="num">พบ</th><th>จะทำอะไร</th><th>รหัส / ชื่อ (ถ้าเพิ่มใหม่)</th></tr></thead>
          <tbody>{rows.map((r, i) => { const L = lists[r.list]; const creating = r.pick.startsWith("create:"); return (
            <tr key={r.list + r.raw}>
              <td className="muted small">{L.label}</td>
              <td><strong>{r.raw}</strong></td>
              <td className="num">{thb(r.count)}</td>
              <td>
                <select aria-label={`new ${r.raw}`} value={r.pick} onChange={(e) => set(i, { pick: e.target.value })}>
                  {L.create.length > 0 && <optgroup label="เพิ่มใหม่">{L.create.map(([as, lab]) => <option key={as} value={"create:" + as}>{lab}</option>)}</optgroup>}
                  <optgroup label="ใช้ของที่มีอยู่">{L.options.map((o) => <option key={o.value} value={"map:" + o.value}>{o.value === r.suggested ? "★ " : ""}{o.value}{o.label && o.label !== o.value ? " · " + o.label : ""}</option>)}</optgroup>
                  <option value="skip">ข้าม (ไม่นำเข้า)</option>
                </select>
              </td>
              <td>{creating ? (
                <div className="inline-row">
                  {L.hasCode && <input aria-label={`code ${r.raw}`} value={r.code} onChange={(e) => set(i, { code: e.target.value })} style={{ width: 90 }} />}
                  <input aria-label={`name ${r.raw}`} value={L.hasCode ? r.name : r.code} onChange={(e) => set(i, L.hasCode ? { name: e.target.value } : { code: e.target.value })} placeholder="ชื่อ" />
                </div>) : <span className="muted small">{r.pick === "skip" ? "–" : r.suggested && r.pick === "map:" + r.suggested ? "ระบบเดาว่าน่าจะพิมพ์ผิด" : ""}</span>}
              </td>
            </tr>); })}</tbody>
        </SortTable>
      </div>
      {nCreate > 0 && rows.some((r) => r.pick === "create:shift") && <p className="muted small">กะที่เพิ่มใหม่จะยังไม่มีเวลาเข้า–ออก ใส่ภายหลังได้ที่ ตั้งค่า → ประเภทกะ</p>}
      {err && <div className="banner-error" style={{ marginTop: 10 }}>{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" disabled={busy} onClick={onClose}>ยกเลิกการนำเข้า</button>
        <button className="btn-primary" disabled={busy} onClick={submit}>{busy ? "กำลังบันทึก…" : nCreate ? `เพิ่ม ${nCreate} รายการ แล้วดูตัวอย่างก่อนนำเข้า` : "ต่อไป: ดูตัวอย่างก่อนนำเข้า"}</button>
      </div>
    </Modal>
  );
}


// ---- sortable tables --------------------------------------------------------------------------
// <SortTable> is a drop-in <table>: click a header to sort ascending, again for descending, a third
// time to go back to the original order. Values are read from what each cell shows (numbers with
// ฿ , % + and Thai dates are understood), so every table sorts by what the reader sees.
const TH_MON = { "ม.ค.": 1, "ก.พ.": 2, "มี.ค.": 3, "เม.ย.": 4, "พ.ค.": 5, "มิ.ย.": 6, "ก.ค.": 7, "ส.ค.": 8, "ก.ย.": 9, "ต.ค.": 10, "พ.ย.": 11, "ธ.ค.": 12 };
function cellValue(td) {
  if (!td) return null;
  const ctl = td.querySelector("select, input:not([type=checkbox])");
  let t = ctl ? (ctl.tagName === "SELECT" ? ctl.options[ctl.selectedIndex]?.text || "" : ctl.value) : td.textContent;
  t = (t || "").replace(/\s+/g, " ").trim();
  if (!t || /^[–—-]$/.test(t)) return null;
  const d = t.match(/(\d{1,2}) (ม\.ค\.|ก\.พ\.|มี\.ค\.|เม\.ย\.|พ\.ค\.|มิ\.ย\.|ก\.ค\.|ส\.ค\.|ก\.ย\.|ต\.ค\.|พ\.ย\.|ธ\.ค\.)(?: (\d{4}))?/);
  if (d) return (d[3] ? +d[3] : 0) * 10000 + TH_MON[d[2]] * 100 + +d[1];
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return +t.slice(0, 10).replace(/-/g, "");
  const m = t.replace(/[฿,\s]/g, "").match(/^([+-]?\d+(?:\.\d+)?)(%|x|k|M)?/);
  if (m && (m.index === 0)) { let v = parseFloat(m[1]); if (m[2] === "k") v *= 1e3; if (m[2] === "M") v *= 1e6; return v; }
  return t;
}
export function SortTable({ children, className, ...rest }) {
  const [sort, setSort] = useState(null);        // {col, dir: 1 | -1}
  const [order, setOrder] = useState(null);      // unit indices in display order
  const bodyRef = useRef(null);
  const kids = Children.toArray(children);
  const head = kids.find((k) => isValidElement(k) && k.type === "thead");
  const body = kids.find((k) => isValidElement(k) && k.type === "tbody");
  const units = body ? Children.toArray(body.props.children).filter(isValidElement) : [];
  const tag = (u, i) => {
    if (u.type === Fragment) { const inner = Children.toArray(u.props.children).filter(isValidElement); return cloneElement(u, {}, ...inner.map((c, j) => (j === 0 ? cloneElement(c, { "data-u": i }) : c))); }
    return cloneElement(u, { "data-u": i });
  };
  const tagged = units.map(tag);
  const showOrder = sort && order && order.length <= units.length ? order : null;
  const shown = showOrder ? showOrder.map((i) => tagged[i]).filter(Boolean) : tagged;
  useLayoutEffect(() => {
    if (!sort || !bodyRef.current) { if (order) setOrder(null); return; }
    const rows = Array.from(bodyRef.current.rows).filter((r) => r.hasAttribute("data-u"));
    const vals = new Map();
    rows.forEach((r) => { const i = +r.getAttribute("data-u"); if (!vals.has(i)) vals.set(i, { v: cellValue(r.cells[sort.col]), sep: r.cells.length === 1 && units.length > 1 }); });
    const idx = units.map((_, i) => i).filter((i) => !vals.get(i)?.sep);
    idx.sort((a, b) => {
      const x = vals.get(a)?.v, y = vals.get(b)?.v;
      if (x == null && y == null) return a - b; if (x == null) return 1; if (y == null) return -1;
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "th", { numeric: true });
      return c ? c * sort.dir : a - b;
    });
    if (!order || order.length !== idx.length || order.some((v, i) => v !== idx[i])) setOrder(idx);
  });
  const click = (col, e) => {
    if (e.target.closest("input, select, button, a")) return;
    setSort((s) => (!s || s.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null));
  };
  let col = 0;
  const headRows = head ? Children.toArray(head.props.children).filter(isValidElement).map((tr) => {
    col = 0;
    return cloneElement(tr, {}, ...Children.toArray(tr.props.children).filter(isValidElement).map((th) => {
      const c = col; col += +(th.props.colSpan || 1);
      if (th.props["data-nosort"]) return th;
      const on = sort && sort.col === c;
      return cloneElement(th, { onClick: (e) => click(c, e), className: ((th.props.className || "") + " sortable" + (on ? " sorted" : "")).trim(), title: th.props.title || "คลิกเพื่อเรียง",
        "aria-sort": on ? (sort.dir === 1 ? "ascending" : "descending") : undefined },
        th.props.children, <span key="si" className="sort-ind">{on ? (sort.dir === 1 ? " ▲" : " ▼") : " ↕"}</span>);
    }));
  }) : null;
  return (
    <table className={className} {...rest}>
      {head && cloneElement(head, {}, ...headRows)}
      {body && cloneElement(body, { ref: bodyRef }, ...shown)}
      {kids.filter((k) => k !== head && k !== body)}
    </table>
  );
}
