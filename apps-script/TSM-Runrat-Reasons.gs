/**
 * TSM — ใส่เหตุผลจาก TSM ลงแถวในชีต Runrat
 * ติดตั้ง: ในไฟล์ Runrat ไปที่ ส่วนขยาย › Apps Script › วางโค้ดนี้ทั้งหมด › บันทึก › รีเฟรชชีต
 * ใช้: 1) ใน TSM กด "ส่งออกปัญหา (Excel)"  2) ในไฟล์ Runrat: ไฟล์ › นำเข้า › อัปโหลด › "แทรกชีตใหม่"
 *      3) เมนู TSM › ใส่เหตุผลลงแถว
 * ไม่แตะคอลัมน์ A–N (สูตร IMPORTRANGE ที่ดึง A:N ไม่เปลี่ยน) และไม่ทับสีที่ทีมทาไว้เอง
 */
var ISSUE_TAB = "TSM ปัญหา";
var TYPE_HEAD = "ประเภทปัญหา (TSM)";
var REASON_HEAD = "เหตุผลจาก TSM";
var CODE_HEAD = "TSM รหัสสี";
var RED = "#F4C7C3", YELLOW = "#FCE8B2";

function onOpen() {
  SpreadsheetApp.getUi().createMenu("TSM")
    .addItem("ใส่เหตุผลลงแถว", "tsmApplyReasons")
    .addItem("ล้างเหตุผลทั้งหมด", "tsmClearReasons")
    .addToUi();
}

function tsmNorm_(s) { return String(s == null ? "" : s).trim().replace(/\s+/g, " "); }
function tsmDate_(v) {
  if (Object.prototype.toString.call(v) === "[object Date]") return Utilities.formatDate(v, Session.getScriptTimeZone(), "yyyy-MM-dd");
  var s = tsmNorm_(v), x, d, m, y;
  var MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  if ((x = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) { y = x[1]; m = x[2]; d = x[3]; }
  else if ((x = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{2,4})$/))) { d = x[1]; m = x[2]; y = x[3]; }
  else if ((x = s.match(/^(\d{1,2})[- ]([A-Za-z]{3})[A-Za-z]*[- ](\d{2,4})$/))) { d = x[1]; m = MON[x[2].toLowerCase()]; y = x[3]; }
  else return s;
  y = +y; if (y < 100) y += 2000; if (y > 2400) y -= 543;
  return y + "-" + ("0" + +m).slice(-2) + "-" + ("0" + +d).slice(-2);
}
function tsmLetter_(n) { var s = ""; while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = (n - 1 - r) / 26; } return s; }

// หาแท็บ Runrat (แท็บชื่อ Runrat หรือแท็บที่มีหัวคอลัมน์ TLS Name) และแถวหัวตาราง
function tsmFindRunrat_(ss) {
  var cands = [ss.getSheetByName("Runrat")].concat(ss.getSheets());
  for (var i = 0; i < cands.length; i++) {
    var sh = cands[i]; if (!sh || sh.getName() === ISSUE_TAB) continue;
    var top = sh.getRange(1, 1, Math.min(15, sh.getMaxRows()), Math.min(30, sh.getMaxColumns())).getDisplayValues();
    for (var r = 0; r < top.length; r++) {
      var c = top[r].map(function (h) { return h.toLowerCase().replace(/[^a-z0-9]/g, ""); });
      var name = c.indexOf("tlsname"), date = c.indexOf("date");
      if (name >= 0 && date >= 0) return { sh: sh, headRow: r + 1, nameCol: name + 1, dateCol: date + 1 };
    }
  }
  return null;
}

// คอลัมน์เหตุผล + รหัสสี: ใช้ของเดิมถ้ามี ไม่งั้นต่อท้ายคอลัมน์สุดท้าย
function tsmCols_(rr) {
  var sh = rr.sh, last = sh.getLastColumn();
  var head = sh.getRange(rr.headRow, 1, 1, last).getDisplayValues()[0];
  var c = head.indexOf(TYPE_HEAD) + 1;
  if (!c) {
    c = last + 1;
    if (sh.getMaxColumns() < c + 2) sh.insertColumnsAfter(sh.getMaxColumns(), c + 2 - sh.getMaxColumns());
    sh.getRange(rr.headRow, c, 1, 3).setValues([[TYPE_HEAD, REASON_HEAD, CODE_HEAD]]).setFontWeight("bold");
    sh.setColumnWidth(c, 110);
    sh.setColumnWidth(c + 1, 420);
    sh.hideColumns(c + 2);
  }
  return { type: c, reason: c + 1, code: c + 2 };
}

// สีเฉพาะช่องที่มีปัญหา ผ่าน Conditional formatting ที่อ่านจากคอลัมน์รหัสสี (ล้างรหัส = สีหาย)
function tsmEnsureColors_(rr, cols) {
  var sh = rr.sh, codeL = tsmLetter_(cols.code), first = rr.headRow + 1;
  var rng = sh.getRange(first, 1, sh.getMaxRows() - rr.headRow, cols.type - 1);
  var rules = sh.getConditionalFormatRules().filter(function (r) {
    var f = r.getBooleanCondition(); return !(f && String(f.getCriteriaValues()[0] || "").indexOf("TSMCODE") >= 0);
  });
  [["E", RED], ["W", YELLOW]].forEach(function (lv) {
    var f = '=AND(N("TSMCODE")=0, REGEXMATCH($' + codeL + first + ', "(^|,)" & SUBSTITUTE(ADDRESS(1, COLUMN(), 4), "1", "") & "=' + lv[0] + '(,|$)"))';
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(f).setBackground(lv[1]).setRanges([rng]).build());
  });
  sh.setConditionalFormatRules(rules);
}

function tsmApplyReasons() {
  var ss = SpreadsheetApp.getActive(), ui = SpreadsheetApp.getUi();
  var tab = ss.getSheetByName(ISSUE_TAB) || ss.getSheets().filter(function (s) { return s.getName().indexOf(ISSUE_TAB) === 0; })[0];
  if (!tab) { ui.alert('ไม่พบแท็บ "' + ISSUE_TAB + '"\nนำเข้าไฟล์ Excel ที่ส่งออกจาก TSM ก่อน (ไฟล์ › นำเข้า › แทรกชีตใหม่)'); return; }
  var rr = tsmFindRunrat_(ss);
  if (!rr) { ui.alert('ไม่พบแท็บ Runrat (หัวคอลัมน์ "TLS Name")'); return; }
  var data = tab.getDataRange().getValues(), head = data[0].map(String);
  var iLine = head.indexOf("แถว"), iDate = head.indexOf("วันที่"), iName = head.indexOf("ชื่อ"), iWhy = head.indexOf("เหตุผล"), iCode = head.indexOf("รหัสสี"), iLv = head.indexOf("ระดับ");
  if (iLine < 0 || iWhy < 0) { ui.alert('แท็บ "' + tab.getName() + '" ไม่ใช่ไฟล์จาก TSM (ไม่มีคอลัมน์ แถว / เหตุผล)'); return; }

  var sh = rr.sh, cols = tsmCols_(rr), first = rr.headRow + 1, last = sh.getLastRow();
  var n = Math.max(last - rr.headRow, 1);
  var dates = sh.getRange(first, rr.dateCol, n, 1).getDisplayValues();
  var names = sh.getRange(first, rr.nameCol, n, 1).getDisplayValues();
  var out = sh.getRange(first, cols.type, n, 3).getValues().map(function () { return ["", "", ""]; });  // ล้างผลรอบก่อน
  var result = [["ผลการใส่"]], ok = 0, miss = 0;
  for (var i = 1; i < data.length; i++) {
    var line = Number(data[i][iLine]), k = line - first;
    if (!line) { result.push([""]); continue; }
    var sameRow = k >= 0 && k < n && tsmNorm_(names[k][0]) === tsmNorm_(data[i][iName]) && tsmDate_(dates[k][0]) === tsmDate_(data[i][iDate]);
    if (!sameRow) { result.push(["ไม่ได้ใส่: แถว " + line + " ใน Runrat ไม่ใช่ " + tsmNorm_(data[i][iName]) + " วันที่ " + data[i][iDate] + " แล้ว (มีการแทรก/ลบ/เรียงแถว) ให้ดึงใน TSM แล้วส่งออกใหม่"]); miss++; continue; }
    out[k] = [iLv >= 0 ? String(data[i][iLv]) : "", String(data[i][iWhy]), iCode >= 0 ? String(data[i][iCode]) : ""];
    result.push(["ใส่แล้ว"]); ok++;
  }
  sh.getRange(first, cols.type, n, 3).setValues(out);
  sh.getRange(first, cols.reason, n, 1).setWrap(true);
  tsmEnsureColors_(rr, cols);
  tab.getRange(1, head.length + 1, result.length, 1).setValues(result);
  ui.alert("ใส่ประเภทและเหตุผลแล้ว " + ok + " แถว ในคอลัมน์ " + tsmLetter_(cols.type) + "–" + tsmLetter_(cols.reason) + " ของแท็บ " + sh.getName() +
    (miss ? "\nใส่ไม่ได้ " + miss + " แถว (ดูคอลัมน์ ผลการใส่ ในแท็บ " + tab.getName() + ")" : "") +
    "\nแก้เสร็จแล้วให้กดดึงข้อมูลใน TSM ใหม่ เพื่อตรวจซ้ำ");
}

function tsmClearReasons() {
  var ss = SpreadsheetApp.getActive(), rr = tsmFindRunrat_(ss);
  if (!rr) return;
  var head = rr.sh.getRange(rr.headRow, 1, 1, rr.sh.getLastColumn()).getDisplayValues()[0];
  var c = head.indexOf(TYPE_HEAD) + 1;
  if (!c) { SpreadsheetApp.getUi().alert("ยังไม่มีเหตุผลให้ล้าง"); return; }
  var n = Math.max(rr.sh.getLastRow() - rr.headRow, 1);
  rr.sh.getRange(rr.headRow + 1, c, n, 3).clearContent();
  SpreadsheetApp.getUi().alert("ล้างเหตุผลและสีแล้ว");
}
