import * as XLSX from "xlsx";

// .csv is read as UTF-8 text with raw:true so Thai text survives and "01/11/2026"
// headers are NOT re-interpreted as US dates; Excel files are read as binary.
export const readWorkbook = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  const isCsv = /\.(csv|txt)$/i.test(file.name);
  reader.onload = (e) => {
    try {
      resolve(isCsv ? XLSX.read(e.target.result, { type: "string", raw: true }) : XLSX.read(e.target.result, { type: "array" }));
    } catch (err) { reject(err); }
  };
  reader.onerror = () => reject(new Error("อ่านไฟล์ไม่สำเร็จ"));
  if (isCsv) reader.readAsText(file, "utf-8"); else reader.readAsArrayBuffer(file);
});

// วันที่แบบ ISO → เซลล์วันที่จริงของ Excel (มีปีครบ เรียงและกรองได้)
export const xlDate = (iso) => { if (!iso) return ""; const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return { t: "n", v: (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 864e5, z: "dd/mm/yyyy" }; };

// sheets: [{ name, aoa, widths? }]  (aoa = array of rows)
export function downloadXlsx(fileName, sheets) {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.aoa);
    if (s.widths) ws["!cols"] = s.widths.map((w) => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  XLSX.writeFile(wb, fileName);
}

// list of objects -> sheet (header = keys of the first object)
export const objectsToAoa = (rows, headers) => {
  const h = headers || (rows[0] ? Object.keys(rows[0]) : []);
  return [h, ...rows.map((r) => h.map((k) => r[k] ?? ""))];
};
