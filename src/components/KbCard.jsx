import { useState, useEffect } from "react";
import { FileText, BookOpen, Pin } from "lucide-react";
import { coverOf, catColor, textOf } from "../lib/richText";

/** one knowledge item as a card with a cover picture */
export default function KbCard({ a, onOpen, children, badge, loadThumb }) {
  const [broken, setBroken] = useState(false);
  const [made, setMade] = useState(null);
  const saved = coverOf(a);
  // a PDF without a saved cover: draw its first page here
  useEffect(() => {
    if (saved || a.kind !== "pdf" || !loadThumb) return undefined;
    let off = false;
    loadThumb(a).then((u) => { if (!off && u) setMade(u); });
    return () => { off = true; };
  }, [a.id, saved]);
  const src = broken ? null : saved || made;
  const color = a.category_color || a.color || catColor(a.category);
  const ex = textOf(a.body);
  const Icon = a.kind === "pdf" ? FileText : BookOpen;
  return (
    <div className="kb-card">
      <button type="button" className="kb-cover" onClick={onOpen} aria-label={`เปิด ${a.title}`} style={src ? undefined : { background: `linear-gradient(135deg, ${color}, ${color}CC 55%, #0E2A2C)` }}>
        {src ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
          : <span className="kb-cover-ph"><Icon size={34} /><em>{a.category}</em></span>}
        <span className="kb-cover-tags">
          {a.pinned && <span className="kb-tag pin"><Pin size={11} /> ปักหมุด</span>}
          {a.kind === "pdf" && <span className="kb-tag pdf"><FileText size={11} /> PDF</span>}
          {badge}
        </span>
      </button>
      <div className="kb-card-body">
        <span className="kb-cat" style={{ color }}>{a.category}</span>
        <button type="button" className="kb-title" onClick={onOpen}>{a.title}</button>
        <p className="kb-ex">{ex ? ex.slice(0, 140) : a.file_name || ""}</p>
        <div className="kb-card-foot">{children}</div>
      </div>
    </div>
  );
}
