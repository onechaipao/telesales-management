// Rich text for announcements and the knowledge library.
// Pictures and videos are links only (nothing is uploaded): Google Drive / YouTube / Vimeo / Google Slides
// links are turned into embeddable addresses, everything is sanitised before it is shown.
import { useState, useEffect, useMemo } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Table, TableRow, TableHeader, TableCell } from "@tiptap/extension-table";
import { TextStyle, Color } from "@tiptap/extension-text-style";
import Placeholder from "@tiptap/extension-placeholder";
import TextAlign from "@tiptap/extension-text-align";
import Highlight from "@tiptap/extension-highlight";
import { Node, mergeAttributes } from "@tiptap/core";
import DOMPurify from "dompurify";
import {
  Bold, Italic, Underline as UIcon, Strikethrough, List, ListOrdered, Quote, Highlighter, AlignLeft, AlignCenter,
  Link2, ImagePlus, Film, Minus, Undo2, Redo2, Check, X, AlignRight, AlignJustify, Palette, MessageSquareWarning, Table as TableIcon,
  Eye, PencilLine, Maximize2, Minimize2,
} from "lucide-react";

const driveId = (u) => (u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]{10,})/) || u.match(/[?&]id=([\w-]{10,})/))?.[1];

/** a picture link → an address an <img> can show (Google Drive share links become thumbnails) */
export function toImageSrc(raw) {
  const u = (raw || "").trim();
  if (!/^https:\/\//i.test(u)) return null;
  if (/drive\.google\.com/.test(u)) { const id = driveId(u); return id ? `https://drive.google.com/thumbnail?id=${id}&sz=w2000` : null; }
  return u;
}

/** a video / slides / document link → an embeddable address, or null when the site is not supported */
export function toEmbedSrc(raw) {
  const u = (raw || "").trim();
  if (!/^https:\/\//i.test(u)) return null;
  let m = u.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/);
  if (m) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
  m = u.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (m) return `https://player.vimeo.com/video/${m[1]}`;
  m = u.match(/docs\.google\.com\/(presentation|document|spreadsheets)\/d\/([\w-]{10,})/);
  if (m) return m[1] === "presentation" ? `https://docs.google.com/presentation/d/${m[2]}/embed` : `https://docs.google.com/${m[1]}/d/${m[2]}/preview`;
  if (/drive\.google\.com/.test(u)) { const id = driveId(u); return id ? `https://drive.google.com/file/d/${id}/preview` : null; }
  return null;
}
const EMBED_OK = /^https:\/\/(www\.youtube-nocookie\.com\/embed\/|player\.vimeo\.com\/video\/|docs\.google\.com\/(presentation|document|spreadsheets)\/d\/|drive\.google\.com\/file\/d\/)/;

let hooked = false;
function hook() {
  if (hooked) return; hooked = true;
  DOMPurify.addHook("uponSanitizeElement", (node, data) => {
    if (data.tagName === "iframe" && !EMBED_OK.test(node.getAttribute("src") || "")) node.parentNode?.removeChild(node);
  });
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A") { node.setAttribute("target", "_blank"); node.setAttribute("rel", "noopener noreferrer"); }
    if (node.tagName === "IMG") { node.setAttribute("loading", "lazy"); node.setAttribute("referrerpolicy", "no-referrer"); }
  });
}
export function sanitizeHtml(html) {
  hook();
  return DOMPurify.sanitize(html || "", {
    ADD_TAGS: ["iframe"], ADD_ATTR: ["allow", "allowfullscreen", "frameborder", "target", "data-align", "data-type", "data-size", "colspan", "rowspan"],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:)/i,
  });
}
export const isHtml = (s) => /^\s*<(p|h\d|ul|ol|div|blockquote|img|table|hr|pre|figure)[\s>]/i.test(s || "");
/** plain text for previews / search */
export function textOf(s) {
  if (!isHtml(s)) return s || "";
  const d = document.createElement("div"); d.innerHTML = sanitizeHtml(s);
  return (d.textContent || "").replace(/\s+/g, " ").trim();
}

/** read-only view of a body (HTML from the editor, or older plain text) */
export function RichView({ html, className = "", withIds = false }) {
  const safe = useMemo(() => (isHtml(html) ? (withIds ? headingIds(sanitizeHtml(html)).html : sanitizeHtml(html)) : null), [html, withIds]);
  if (!html) return null;
  if (!safe) return <div className={"news-body " + className}>{html}</div>;
  return <div className={"rt-view " + className} dangerouslySetInnerHTML={{ __html: safe }} />;
}

/** give headings ids so a table of contents can link to them */
export function headingIds(html) {
  const toc = [];
  let i = 0;
  const out = (html || "").replace(/<(h[234])([^>]*)>([\s\S]*?)<\/\1>/gi, (m, tag, attrs, inner) => {
    const id = `sec-${++i}`;
    const text = inner.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
    if (text) toc.push({ id, level: Number(tag[1]), text });
    return `<${tag}${attrs.replace(/\sid="[^"]*"/, "")} id="${id}">${inner}</${tag}>`;
  });
  return { html: out, toc };
}
/** rough reading time: Thai has no spaces, so count characters (≈ 600 per minute) */
export const readMinutes = (html) => Math.max(1, Math.round(textOf(html).replace(/\s+/g, "").length / 600));

const Embed = Node.create({
  name: "embed", group: "block", atom: true, draggable: true,
  addAttributes() { return { src: { default: null } }; },
  parseHTML() {
    return [
      { tag: "div.rt-embed", getAttrs: (el) => { const src = el.querySelector("iframe")?.getAttribute("src") || ""; return EMBED_OK.test(src) ? { src } : false; } },
      { tag: "iframe[src]", getAttrs: (el) => { const src = el.getAttribute("src") || ""; return EMBED_OK.test(src) ? { src } : false; } },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { class: "rt-embed" }, ["iframe", mergeAttributes({ src: HTMLAttributes.src, frameborder: "0", allowfullscreen: "true", allow: "autoplay; encrypted-media; picture-in-picture; fullscreen" })]];
  },
  addCommands() { return { setEmbed: (src) => ({ commands }) => commands.insertContent([{ type: this.name, attrs: { src } }, { type: "paragraph" }]) }; },
});

// picture with an optional caption and a size (small / medium / full width)
const Figure = Node.create({
  name: "figure", group: "block", atom: true, draggable: true,
  addAttributes() { return { src: { default: null }, caption: { default: "" }, size: { default: "l" } }; },
  parseHTML() {
    return [
      { tag: "figure.rt-fig", getAttrs: (el) => ({ src: el.querySelector("img")?.getAttribute("src"), caption: el.querySelector("figcaption")?.textContent || "", size: el.getAttribute("data-size") || "l" }) },
      { tag: "img[src]", getAttrs: (el) => ({ src: el.getAttribute("src"), caption: el.getAttribute("alt") || "", size: "l" }) },
    ];
  },
  renderHTML({ HTMLAttributes: a }) {
    const img = ["img", { src: a.src, alt: a.caption || "" }];
    return a.caption ? ["figure", { class: "rt-fig", "data-size": a.size }, img, ["figcaption", {}, a.caption]] : ["figure", { class: "rt-fig", "data-size": a.size }, img];
  },
});

// coloured box for tips / warnings / key points (good for lessons)
const Callout = Node.create({
  name: "callout", group: "block", content: "block+", defining: true,
  addAttributes() { return { type: { default: "info", parseHTML: (el) => el.getAttribute("data-type") || "info" } }; },
  parseHTML() { return [{ tag: "div.rt-callout" }]; },
  renderHTML({ HTMLAttributes }) { return ["div", { class: "rt-callout", "data-type": HTMLAttributes.type }, 0]; },
  addCommands() {
    return {
      toggleCallout: (type) => ({ editor, commands }) => (editor.isActive("callout") ? commands.lift("callout") : commands.wrapIn(this.name, { type })),
      setCalloutType: (type) => ({ commands }) => commands.updateAttributes(this.name, { type }),
    };
  },
});

const plainToHtml = (s) => (isHtml(s) ? s : (s || "").split(/\n{2,}/).map((p) => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`).join(""));
const COLORS = ["#0E2A2C", "#C1443B", "#B2730D", "#2F6F5E", "#0F766E", "#3E5C9A", "#8B5E83", "#667085"];
const CALLOUTS = [["info", "ข้อควรรู้"], ["tip", "เคล็ดลับ"], ["warn", "คำเตือน"], ["key", "สรุปสำคัญ"]];

/** WordPress-like editor; value / onChange are HTML strings */
export function RichEditor({ value, onChange, label = "rich editor", placeholder = "เขียนเนื้อหา…", minHeight = 220 }) {
  const [ask, setAsk] = useState(null); // "link" | "image" | "video"
  const [url, setUrl] = useState(""); const [cap, setCap] = useState(""); const [err, setErr] = useState("");
  const [full, setFull] = useState(false); const [preview, setPreview] = useState(false);
  const [, force] = useState(0);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3, 4] }, link: { openOnClick: false, autolink: true, protocols: ["https", "http", "mailto"] } }),
      Placeholder.configure({ placeholder }), TextAlign.configure({ types: ["heading", "paragraph"] }), Highlight, TextStyle, Color,
      Table.configure({ resizable: false }), TableRow, TableHeader, TableCell, Embed, Figure, Callout,
    ],
    content: plainToHtml(value),
    onUpdate: ({ editor: e }) => onChange(e.isEmpty ? "" : e.getHTML()),
    onSelectionUpdate: () => force((x) => x + 1),
  });
  useEffect(() => { if (editor && typeof window !== "undefined") { window.__rt = window.__rt || {}; window.__rt[label] = editor; } }, [editor, label]);
  useEffect(() => {
    if (!full) return undefined;
    const k = (e) => { if (e.key === "Escape") setFull(false); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [full]);
  if (!editor) return null;
  const B = ({ on, title, icon: I, run, text }) => (
    <button type="button" title={title} aria-label={title} className={"rt-btn" + (on ? " on" : "") + (text ? " txt" : "")} onMouseDown={(e) => e.preventDefault()} onClick={run}>{I ? <I size={15} /> : text}</button>
  );
  const ch = () => editor.chain().focus();
  const open = (k) => { setAsk(ask === k ? null : k); setUrl(k === "link" ? editor.getAttributes("link").href || "" : ""); setCap(""); setErr(""); };
  const apply = () => {
    if (ask === "link") {
      if (!url.trim()) ch().extendMarkRange("link").unsetLink().run();
      else if (!/^(https?:\/\/|mailto:)/i.test(url.trim())) { setErr("ลิงก์ต้องขึ้นต้นด้วย https://"); return; }
      else if (editor.state.selection.empty) ch().insertContent(`<a href="${url.trim().replace(/"/g, "%22")}">${url.trim().replace(/</g, "&lt;")}</a> `).run();
      else ch().extendMarkRange("link").setLink({ href: url.trim() }).run();
    } else if (ask === "image") {
      const src = toImageSrc(url); if (!src) { setErr("ใส่ลิงก์รูปที่ขึ้นต้นด้วย https:// (รูปใน Google Drive ต้องแชร์เป็น 'ทุกคนที่มีลิงก์')"); return; }
      ch().insertContent([{ type: "figure", attrs: { src, caption: cap.trim(), size: "l" } }, { type: "paragraph" }]).run();
    } else if (ask === "video") {
      const src = toEmbedSrc(url); if (!src) { setErr("รองรับลิงก์ YouTube, Vimeo, Google Drive และ Google Slides/Docs"); return; }
      ch().setEmbed(src).run();
    }
    setAsk(null); setUrl(""); setCap(""); setErr("");
  };
  const block = editor.isActive("heading", { level: 2 }) ? "h2" : editor.isActive("heading", { level: 3 }) ? "h3" : editor.isActive("heading", { level: 4 }) ? "h4" : editor.isActive("codeBlock") ? "code" : "p";
  const setBlock = (v) => {
    const c = ch();
    if (v === "p") c.setParagraph().run(); else if (v === "code") c.toggleCodeBlock().run(); else c.toggleHeading({ level: Number(v[1]) }).run();
  };
  const fig = editor.isActive("figure") ? editor.getAttributes("figure") : null;
  const inTable = editor.isActive("table");
  const inCallout = editor.isActive("callout");
  const chars = textOf(editor.getHTML()).replace(/\s+/g, "").length;
  return (
    <div className={"rt-editor" + (full ? " full" : "")}>
      <div className="rt-toolbar">
        <div className="rt-group">
          <select aria-label="รูปแบบย่อหน้า" className="rt-select" value={block} onChange={(e) => setBlock(e.target.value)}>
            <option value="p">ย่อหน้า</option><option value="h2">หัวข้อ 1</option><option value="h3">หัวข้อ 2</option><option value="h4">หัวข้อ 3</option><option value="code">โค้ด / ข้อความคงรูป</option>
          </select>
        </div>
        <div className="rt-group">
          <B title="ตัวหนา" icon={Bold} run={() => ch().toggleBold().run()} on={editor.isActive("bold")} />
          <B title="ตัวเอียง" icon={Italic} run={() => ch().toggleItalic().run()} on={editor.isActive("italic")} />
          <B title="ขีดเส้นใต้" icon={UIcon} run={() => ch().toggleUnderline().run()} on={editor.isActive("underline")} />
          <B title="ขีดฆ่า" icon={Strikethrough} run={() => ch().toggleStrike().run()} on={editor.isActive("strike")} />
          <B title="ไฮไลต์" icon={Highlighter} run={() => ch().toggleHighlight().run()} on={editor.isActive("highlight")} />
          <span className="rt-colors" title="สีตัวอักษร">
            <Palette size={14} />
            {COLORS.map((c) => <button key={c} type="button" aria-label={`สี ${c}`} className="rt-color" style={{ background: c }} onMouseDown={(e) => e.preventDefault()} onClick={() => (c === COLORS[0] ? ch().unsetColor().run() : ch().setColor(c).run())} />)}
          </span>
        </div>
        <div className="rt-group">
          <B title="รายการ" icon={List} run={() => ch().toggleBulletList().run()} on={editor.isActive("bulletList")} />
          <B title="รายการตัวเลข" icon={ListOrdered} run={() => ch().toggleOrderedList().run()} on={editor.isActive("orderedList")} />
          <B title="ข้อความอ้างอิง" icon={Quote} run={() => ch().toggleBlockquote().run()} on={editor.isActive("blockquote")} />
          <B title="กล่องเน้นข้อความ" icon={MessageSquareWarning} run={() => ch().toggleCallout("info").run()} on={inCallout} />
        </div>
        <div className="rt-group">
          <B title="ชิดซ้าย" icon={AlignLeft} run={() => ch().setTextAlign("left").run()} on={editor.isActive({ textAlign: "left" })} />
          <B title="กึ่งกลาง" icon={AlignCenter} run={() => ch().setTextAlign("center").run()} on={editor.isActive({ textAlign: "center" })} />
          <B title="ชิดขวา" icon={AlignRight} run={() => ch().setTextAlign("right").run()} on={editor.isActive({ textAlign: "right" })} />
          <B title="เต็มบรรทัด" icon={AlignJustify} run={() => ch().setTextAlign("justify").run()} on={editor.isActive({ textAlign: "justify" })} />
        </div>
        <div className="rt-group">
          <B title="แทรกลิงก์" icon={Link2} run={() => open("link")} on={editor.isActive("link") || ask === "link"} />
          <B title="แทรกรูปจากลิงก์" icon={ImagePlus} run={() => open("image")} on={ask === "image"} />
          <B title="ฝังวิดีโอ / สไลด์จากลิงก์" icon={Film} run={() => open("video")} on={ask === "video"} />
          <B title="แทรกตาราง" icon={TableIcon} run={() => ch().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} on={inTable} />
          <B title="เส้นคั่น" icon={Minus} run={() => ch().setHorizontalRule().run()} />
        </div>
        <div className="rt-group">
          <B title="ย้อนกลับ" icon={Undo2} run={() => ch().undo().run()} />
          <B title="ทำซ้ำ" icon={Redo2} run={() => ch().redo().run()} />
        </div>
        <div className="rt-group rt-right">
          <B title={preview ? "กลับไปแก้ไข" : "ดูตัวอย่าง"} icon={preview ? PencilLine : Eye} run={() => setPreview(!preview)} on={preview} />
          <B title={full ? "ออกจากเต็มจอ" : "เขียนเต็มจอ"} icon={full ? Minimize2 : Maximize2} run={() => setFull(!full)} on={full} />
        </div>
      </div>
      {(fig || inTable || inCallout) && !preview && (
        <div className="rt-context">
          {fig && <>
            <span>รูป:</span>
            {[["s", "เล็ก"], ["m", "กลาง"], ["l", "เต็มความกว้าง"]].map(([k, t]) => <B key={k} text={t} title={`ขนาด${t}`} on={fig.size === k} run={() => ch().updateAttributes("figure", { size: k }).run()} />)}
            <input aria-label="คำบรรยายรูป" placeholder="คำบรรยายใต้รูป" value={fig.caption || ""} onChange={(e) => editor.chain().updateAttributes("figure", { caption: e.target.value }).run()} />
          </>}
          {inTable && <>
            <span>ตาราง:</span>
            <B text="+ แถว" title="เพิ่มแถว" run={() => ch().addRowAfter().run()} /><B text="− แถว" title="ลบแถว" run={() => ch().deleteRow().run()} />
            <B text="+ คอลัมน์" title="เพิ่มคอลัมน์" run={() => ch().addColumnAfter().run()} /><B text="− คอลัมน์" title="ลบคอลัมน์" run={() => ch().deleteColumn().run()} />
            <B text="หัวตาราง" title="สลับแถวหัวตาราง" run={() => ch().toggleHeaderRow().run()} /><B text="ลบตาราง" title="ลบตาราง" run={() => ch().deleteTable().run()} />
          </>}
          {inCallout && <>
            <span>กล่อง:</span>
            {CALLOUTS.map(([k, t]) => <B key={k} text={t} title={t} on={editor.getAttributes("callout").type === k} run={() => ch().setCalloutType(k).run()} />)}
            <B text="เอากล่องออก" title="เอากล่องออก" run={() => ch().lift("callout").run()} />
          </>}
        </div>
      )}
      {ask && (
        <div className="rt-ask">
          <span>{ask === "link" ? "ลิงก์" : ask === "image" ? "ลิงก์รูป (เช่น Google Drive, เว็บไซต์)" : "ลิงก์ YouTube / Google Drive / Vimeo / Google Slides"}</span>
          <input aria-label={`rt ${ask} url`} autoFocus value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); apply(); } if (e.key === "Escape") setAsk(null); }} />
          {ask === "image" && <input aria-label="rt image caption" value={cap} placeholder="คำบรรยายใต้รูป (ไม่บังคับ)" onChange={(e) => setCap(e.target.value)} />}
          <button type="button" className="btn-primary" onClick={apply}><Check size={14} /> แทรก</button>
          <button type="button" className="icon-btn" aria-label="ยกเลิก" onClick={() => setAsk(null)}><X size={14} /></button>
          {err && <div className="rt-err">{err}</div>}
        </div>
      )}
      {preview ? <div className="rt-preview"><RichView html={editor.getHTML()} /></div>
        : <EditorContent editor={editor} className="rt-area" aria-label={label} style={{ minHeight }} />}
      <div className="rt-status">{chars.toLocaleString("th-TH")} ตัวอักษร · อ่านประมาณ {Math.max(1, Math.round(chars / 600))} นาที{full ? " · กด Esc เพื่อออกจากเต็มจอ" : ""}</div>
    </div>
  );
}

/** the picture for an article card: chosen cover link → first PDF page → first picture in the text → none */
export function coverOf(a) {
  const link = toImageSrc(a?.cover_url);
  if (link) return link;
  if (typeof a?.cover_thumb === "string" && a.cover_thumb.startsWith("data:image/jpeg;base64,")) return a.cover_thumb;
  const m = isHtml(a?.body) ? sanitizeHtml(a.body).match(/<img[^>]+src="(https:[^"]+)"/) : null;
  return m ? m[1].replace(/&amp;/g, "&") : null;
}
const PALETTE = ["#0F766E", "#3E5C9A", "#B2730D", "#8B5E83", "#2F6F5E", "#C1443B", "#475467"];
export const catColor = (c) => PALETTE[[...(c || "")].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % PALETTE.length];
