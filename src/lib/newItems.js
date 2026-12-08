// New list values found while importing a file (a shift / leave code, team, status or page the
// system does not know yet). The importer scans the sheet first, asks the user what each new value
// is (add it, use an existing one, or skip), creates what was chosen, rewrites the sheet with the
// final values, and only then runs the normal parser + preview.
import { normName } from "./parsers";

const txt = (v) => (v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim());
const squash = (s) => txt(s).toUpperCase().replace(/[\s\-_./]/g, "");

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
// closest existing option: same text ignoring case/spaces, same as its name, or one letter off
export function suggest(raw, options) {
  const r = squash(raw);
  const hit = options.find((o) => squash(o.value) === r || (o.label && squash(o.label) === r))
    || (r.length >= 3 && options.find((o) => lev(squash(o.value), r) <= 1));
  return hit ? hit.value : null;
}

const countInto = (m, key, raw) => { const x = m.get(key) || { raw, count: 0 }; x.count++; m.set(key, x); };
const headerRow = (aoa, first) => aoa.findIndex((r) => r && txt(r[0]) === first);
const dayCols = (h) => h.map((c, i) => (/^\d{1,2}$/.test(txt(c)) && +txt(c) >= 1 && +txt(c) <= 31 ? i : -1)).filter((i) => i >= 0);
const splitCell = (v) => { const m = txt(v).toUpperCase().match(/^(\S+?)(?:[\s\-_/]+(\S+))?$/); return m ? [m[1], m[2] || ""] : [txt(v).toUpperCase(), ""]; };

// ---- roster sheet: unknown shift / leave codes in the day columns ----------------------------
export function scanRoster(aoa, { shiftCodes, leaveCodes }) {
  const known = new Set([...shiftCodes, ...leaveCodes].map((c) => c.toUpperCase()));
  const hIdx = headerRow(aoa, "รหัสพนักงาน"); if (hIdx < 0) return [];
  const cols = dayCols(aoa[hIdx]), found = new Map();
  for (let r = hIdx + 1; r < aoa.length; r++) {
    const row = aoa[r] || []; if (!txt(row[0])) continue;
    for (const i of cols) {
      const v = txt(row[i]).toUpperCase(); if (!v || known.has(v)) continue;
      const [code] = splitCell(v); if (!known.has(code)) countInto(found, code, code);
    }
  }
  return [...found.values()].map((x) => ({ list: "code", ...x }));
}
export function remapRoster(aoa, map) {
  if (!map.size) return aoa;
  const hIdx = headerRow(aoa, "รหัสพนักงาน"); const cols = dayCols(aoa[hIdx]);
  return aoa.map((row, r) => (r <= hIdx || !row ? row : row.map((c, i) => {
    if (!cols.includes(i) || !txt(c)) return c;
    const v = txt(c).toUpperCase(); if (map.has(v)) return map.get(v) ?? "";
    const [code, mode] = splitCell(v); if (!map.has(code)) return c;
    const to = map.get(code); return to ? (mode ? `${to} ${mode}` : to) : "";
  })));
}

// ---- employee sheet: unknown team / status / default shift ------------------------------------
const EMP_COLS = { team: "ทีม", status: "สถานะ", shift: "กะประจำ" };
export function scanEmployees(aoa, { teamCodes, statusNames, shiftCodes }) {
  const hIdx = headerRow(aoa, "รหัสพนักงาน"); if (hIdx < 0) return [];
  const h = aoa[hIdx].map(txt), known = { team: new Set(teamCodes), status: new Set(statusNames), shift: new Set(shiftCodes) };
  const found = new Map();
  for (let r = hIdx + 1; r < aoa.length; r++) {
    const row = aoa[r] || []; if (!txt(row[0])) continue;
    for (const [list, col] of Object.entries(EMP_COLS)) {
      const i = h.indexOf(col); const v = i >= 0 ? txt(row[i]) : "";
      if (v && !known[list].has(v)) countInto(found, list + "|" + v, v);
    }
  }
  return [...found.entries()].map(([k, x]) => ({ list: k.split("|")[0], ...x }));
}
export function remapEmployees(aoa, maps) {
  const hIdx = headerRow(aoa, "รหัสพนักงาน"); const h = aoa[hIdx].map(txt);
  const idx = Object.fromEntries(Object.entries(EMP_COLS).map(([l, c]) => [h.indexOf(c), l]));
  return aoa.map((row, r) => (r <= hIdx || !row ? row : row.map((c, i) => {
    const m = maps[idx[i]]; const v = txt(c);
    return m && v && m.has(v) ? m.get(v) ?? "" : c;
  })));
}

// ---- page-assignment sheet: unknown page names and shift codes --------------------------------
export function scanAssign(aoa, { pagesByNorm, shiftCodes }) {
  const hIdx = headerRow(aoa, "วันที่"); if (hIdx < 0) return [];
  const h = aoa[hIdx].map(txt), cp = h.indexOf("เพจ"), cs = h.indexOf("กะ");
  const shifts = new Set(shiftCodes.map((c) => c.toUpperCase())), found = new Map();
  for (let r = hIdx + 1; r < aoa.length; r++) {
    const row = aoa[r] || []; if (!row.some((c) => txt(c))) continue;
    const p = cp >= 0 ? txt(row[cp]) : ""; if (p && !pagesByNorm.has(normName(p))) countInto(found, "page|" + normName(p), p);
    const s = cs >= 0 ? txt(row[cs]).toUpperCase() : ""; if (s && !shifts.has(s)) countInto(found, "shift|" + s, s);
  }
  return [...found.entries()].map(([k, x]) => ({ list: k.split("|")[0], ...x }));
}
export function remapAssign(aoa, maps) {
  const hIdx = headerRow(aoa, "วันที่"); const h = aoa[hIdx].map(txt), cp = h.indexOf("เพจ"), cs = h.indexOf("กะ");
  return aoa.map((row, r) => (r <= hIdx || !row ? row : row.map((c, i) => {
    if (i === cp && maps.page?.has(normName(c))) return maps.page.get(normName(c)) ?? "";
    if (i === cs && maps.shift?.has(txt(c).toUpperCase())) return maps.shift.get(txt(c).toUpperCase()) ?? "";
    return c;
  })));
}

// ---- after the user decided: create the new rows, return value maps per list ------------------
// decision: { list, raw, action: "create" | "map" | "skip", as, code, name, mapTo }
// action "create" as: shift | leave_off | leave | team | status | page
export async function applyDecisions(supabase, decisions, { pageKey = normName } = {}) {
  const maps = {}, created = [];
  const put = (list, key, val) => { (maps[list] ||= new Map()).set(key, val); };
  const ins = { shift: [], leave: [], team: [], status: [], page: [] };
  for (const d of decisions) {
    const key = d.list === "page" ? pageKey(d.raw) : d.list === "code" || d.list === "shift" ? d.raw.toUpperCase() : d.raw;
    if (d.action === "skip") continue;   // value stays as is -> the parser lists that row/cell as skipped
    if (d.action === "map") { put(d.list, key, d.mapTo); continue; }
    const code = (d.code || d.raw).trim(), name = (d.name || d.raw).trim();
    if (d.as === "shift") ins.shift.push({ code: code.toUpperCase(), name, sort_order: 100 });
    else if (d.as === "leave_off" || d.as === "leave") ins.leave.push({ code: code.toUpperCase(), name, is_day_off: d.as === "leave_off", sort_order: 100 });
    else if (d.as === "team") ins.team.push({ code, name });
    else if (d.as === "status") ins.status.push({ name: code, is_active: true });
    else if (d.as === "page") ins.page.push({ name: code });
    put(d.list, key, d.as === "shift" || d.as.startsWith("leave") ? code.toUpperCase() : code);
    created.push(d.as);
  }
  const tables = { shift: "shift_types", leave: "leave_types", team: "teams", status: "employee_statuses", page: "pages" };
  for (const [k, rows] of Object.entries(ins)) {
    if (!rows.length) continue;
    const { error } = await supabase.from(tables[k]).insert(rows);
    if (error) return { error };
  }
  return { maps, created };
}
