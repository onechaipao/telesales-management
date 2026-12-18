// ตารางที่กดหัวคอลัมน์เพื่อเรียงได้ (กดซ้ำ = สลับมาก→น้อย / น้อย→มาก) · ใช้ร่วมกันทุกหน้า
// limit: แสดงแค่ N แถวแรกหลังเรียงแล้ว · foot: แถวรวมท้ายตาราง (ไม่ถูกเรียง) · columns: [{ key, label, num?, value?(row) → ค่าที่ใช้เรียง, render?(row) → สิ่งที่แสดง, title?, sortable? (ค่าเริ่ม true), style? }]
import { useState, useMemo } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

const nil = (v) => v == null || v === "" || (typeof v === "number" && !Number.isFinite(v));
const cmp = (a, b) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "th"));

export default function SortTable({ columns, rows, rowKey = (r) => r.id, initialSort, onRowClick, selectedKey, rowStyle, emptyText = "ไม่มีข้อมูล", minWidth, caption, limit, foot }) {
  const [sort, setSort] = useState(initialSort || null); // { key, dir: 1 | -1 }
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const c = columns.find((x) => x.key === sort.key);
    const val = c?.value || ((r) => r[sort.key]);
    return [...rows].sort((a, b) => {
      const va = val(a), vb = val(b);
      if (nil(va) || nil(vb)) return nil(va) === nil(vb) ? 0 : nil(va) ? 1 : -1; // ค่าว่างอยู่ท้ายเสมอ ไม่ว่าเรียงทางไหน
      return cmp(va, vb) * sort.dir;
    });
  }, [rows, sort, columns]);
  const click = (c) => {
    if (c.sortable === false) return;
    // ตัวเลข: กดครั้งแรกเรียงมาก→น้อย · ข้อความ: ก→ฮ
    setSort((s) => (s?.key === c.key ? { key: c.key, dir: -s.dir } : { key: c.key, dir: c.num ? -1 : 1 }));
  };
  return (
    <div className="preview-scroll">
      <table className="tbl sort-tbl" style={minWidth ? { minWidth } : undefined}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead><tr>{columns.map((c) => {
          const on = sort?.key === c.key, Icon = !on ? ArrowUpDown : sort.dir > 0 ? ArrowUp : ArrowDown;
          return <th key={c.key} className={c.num ? "num" : undefined} title={c.title} style={c.style}
            aria-sort={on ? (sort.dir > 0 ? "ascending" : "descending") : c.sortable === false ? undefined : "none"}>
            {c.sortable === false ? c.label : <button type="button" className={"th-sort" + (on ? " on" : "")} onClick={() => click(c)}>{c.label}<Icon size={12} aria-hidden="true" /></button>}
          </th>;
        })}</tr></thead>
        <tbody>
          {(limit ? sorted.slice(0, limit) : sorted).map((r, i) => {
            const k = rowKey(r);
            return <tr key={k} className={(onRowClick ? "row-click" : "") + (selectedKey === k ? " row-on" : "")} style={rowStyle?.(r)}
              onClick={onRowClick ? () => onRowClick(r) : undefined} tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={onRowClick ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onRowClick(r); } } : undefined}>
              {columns.map((c) => <td key={c.key} className={c.num ? "num" : undefined} style={c.cellStyle?.(r)}>{c.render ? c.render(r, i) : c.value ? c.value(r) : r[c.key]}</td>)}
            </tr>;
          })}
          {!sorted.length && <tr><td colSpan={columns.length} className="muted">{emptyText}</td></tr>}
        </tbody>
        {foot && sorted.length > 0 && <tfoot><tr style={{ fontWeight: 600 }}>{columns.map((c) => <td key={c.key} className={c.num ? "num" : undefined}>{c.render ? c.render(foot, -1) : c.value ? c.value(foot) : foot[c.key]}</td>)}</tr></tfoot>}
      </table>
      {limit && sorted.length > limit && <p className="muted small" style={{ padding: 10 }}>แสดง {limit} รายการแรกจาก {sorted.length} · ค้นหาหรือกรองเพื่อหาที่ต้องการ</p>}
    </div>
  );
}
