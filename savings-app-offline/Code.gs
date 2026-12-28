/** SMART SAVINGS SCANNER (complete Code.gs) */
const SPREADSHEET_ID = "1GfESOSskW0C1-VBcMu5biX95s36rdPwfI3xad-mYW1Q";
const SHEET_NAME = "Savings Records";
const ARCHIVE_SHEET_NAME = "Monthly Archive";
const TRANSACTION_ARCHIVE_SHEET_NAME = "Archived Transactions";
const TIME_ZONE = "Asia/Manila";
const HEADERS = ["Transaction ID", "Date", "Time", "Denomination", "Quantity", "Amount", "Status", "Notes", "Month"];

/* ===== SHEETS AND FORMATTING ===== */

function getBook() {
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

function getSavingsSheet() {
  const sheet = getBook().getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error("Savings Records tab not found.");
  return sheet;
}

function getOrCreate(name, headers, moneyColumn) {
  const book = getBook();
  let sheet = book.getSheetByName(name);
  if (!sheet) {
    sheet = book.insertSheet(name);
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight("bold");
    sheet.setFrozenRows(1);
    sheet.getRange(moneyColumn).setNumberFormat('"₱"#,##0.00');
  }
  return sheet;
}

function getMonthlySheet() {
  return getOrCreate(ARCHIVE_SHEET_NAME, ["Month", "Total Amount", "Deposit Count", "Last Updated"], "B:B");
}

function getHistorySheet() {
  return getOrCreate(TRANSACTION_ARCHIVE_SHEET_NAME, HEADERS, "F:F");
}

function formatDateValue(value) {
  return value instanceof Date
    ? Utilities.formatDate(value, TIME_ZONE, "yyyy-MM-dd'T'HH:mm:ssXXX")
    : String(value || "");
}

function getMonthKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  return isNaN(date.getTime()) ? null : Utilities.formatDate(date, TIME_ZONE, "yyyy-MM");
}

// Sheets may turn "2026-12" into a date, so convert it back
function toMonthKey(value) {
  const text = String(value).trim();
  if (value instanceof Date) return getMonthKey(value);
  return /^\d{4}-\d{2}$/.test(text) ? text : getMonthKey(text) || text;
}

function dataRows(sheet) {
  return sheet.getDataRange().getValues().slice(1).filter(row => row[0] !== "");
}

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ===== LOAD ===== */

function readTransactions(sheet) {
  return dataRows(sheet).map(row => ({
    id: String(row[0]),
    date: formatDateValue(row[1]),
    time: formatDateValue(row[2]),
    amount: Number(row[5]) || 0,
    status: String(row[6] || ""),
    listId: String(row[9] || "")
  }));
}

function doGet() {
  return jsonResponse({ success: false, message: "Not available." });
}

function loadRecords() {
  const lists = dataRows(getMonthlySheet()).map(row => ({
    id: listIdOf(row),
    start: formatDateValue(row[5]) || toMonthKey(row[0]) + "-01T12:00:00+08:00",
    total: Number(row[1]) || 0,
    deposits: Number(row[2]) || 0,
    lastUpdated: formatDateValue(row[3])
  }));

  return {
    success: true,
    deposits: readTransactions(getSavingsSheet()),
    monthlyArchive: lists,
    archivedTransactions: readTransactions(getHistorySheet())
  };
}

// Old archive rows have no List ID, so they are identified by month
function listIdOf(row) {
  return row[4] ? String(row[4]) : "old-" + toMonthKey(row[0]);
}

/* ===== REQUESTS ===== */

function doPost(e) {
  const lock = LockService.getScriptLock();
  let locked = false;
  try {
    const data = JSON.parse(e.postData.contents);
    lock.waitLock(30000);
    locked = true;

    if (data.action === "load") return jsonResponse(loadRecords());
    else if (data.action === "reset") resetSavingsRecords();
    else if (data.action === "deleteList") deleteList(data.listId);
    else if (data.action) throw new Error("Unknown action. Refresh the app.");
    else addDeposit(Number(data.denomination), 1, data.id, data.date); // always one bill per request

    SpreadsheetApp.flush();
    return jsonResponse({ success: true });
  } catch (error) {
    console.error(error.stack);
    return jsonResponse({ success: false, message: error.message });
  } finally {
    if (locked) lock.releaseLock();
  }
}

/* ===== DEPOSIT ===== */

function addDeposit(denomination, quantity, clientId, clientDate) {
  if (![20, 50, 100, 200, 500, 1000].includes(denomination)) throw new Error("Invalid banknote denomination.");
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new Error("Invalid quantity.");

  const sheet = getSavingsSheet();
  const ids = sheet.getRange(1, 1, sheet.getMaxRows(), 1).getDisplayValues().flat();

  // the phone may send the same deposit twice after a bad connection
  let id = /^[A-Z0-9]{8}$/.test(clientId || "") ? clientId : "";
  if (id && (ids.includes(id) || dataRows(getHistorySheet()).some(row => String(row[0]) === id))) return;

  let last = ids.length;
  while (last > 1 && ids[last - 1].trim() === "") last--;
  const row = last + 1;
  if (row > sheet.getMaxRows()) sheet.insertRowAfter(last);

  while (!id || ids.includes(id)) {
    id = Math.random().toString(36).slice(2, 8).toUpperCase();
  }

  const range = sheet.getRange(row, 1, 1, 8);
  const template = sheet.getRange(row % 2 === 0 ? 2 : 3, 1, 1, 8);
  template.copyTo(range, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  template.copyTo(range, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);

  // keep the time you saved it on the phone, even if it syncs later
  const sent = new Date(clientDate || "");
  const now = isNaN(sent.getTime()) ? new Date() : sent;
  range.setValues([[id, now, now, denomination, quantity, denomination * quantity, "Confirmed", "Recorded"]]);
  sheet.getRange(row, 2).setNumberFormat("mmm d, yyyy");
  sheet.getRange(row, 3).setNumberFormat("h:mm AM/PM");
  sheet.getRange(row, 4).setNumberFormat('"₱"#,##0.00');
  sheet.getRange(row, 6).setNumberFormat('"₱"#,##0.00');
}

/* ===== DELETE ===== */

function deleteRowsWhere(sheet, test) {
  const rows = sheet.getDataRange().getValues();
  const removed = [];
  for (let i = rows.length - 1; i >= 1; i--) {
    if (rows[i][0] !== "" && test(rows[i])) {
      // Sheets cannot delete the only row below a frozen header
      if (sheet.getMaxRows() === 2) sheet.insertRowAfter(2);
      removed.push(rows[i]);
      sheet.deleteRow(i + 1);
    }
  }
  return removed;
}

function deleteList(listId) {
  if (!listId) throw new Error("List ID is missing.");
  const history = getHistorySheet();
  const monthly = getMonthlySheet();

  if (String(listId).startsWith("old-")) {
    const month = String(listId).slice(4);
    deleteRowsWhere(history, row => !row[9] && toMonthKey(row[8] || row[1]) === month);
  } else {
    deleteRowsWhere(history, row => String(row[9]) === listId);
  }

  if (!deleteRowsWhere(monthly, row => listIdOf(row) === listId).length) {
    throw new Error("Saving list not found.");
  }
}

/* ===== RESET: every reset creates a new, separate saving list ===== */

function resetSavingsRecords() {
  const sheet = getSavingsSheet();
  const rows = dataRows(sheet);
  if (!rows.length) return;

  const history = getHistorySheet();
  const monthly = getMonthlySheet();
  history.getRange("J1").setValue("List ID").setFontWeight("bold");
  monthly.getRange("E1:F1").setValues([["List ID", "Start Date"]]).setFontWeight("bold");

  const now = new Date();
  const listId = "L-" + Utilities.getUuid().slice(0, 8);
  const times = rows.map(row => new Date(row[1]).getTime()).filter(time => !isNaN(time));
  const start = times.length ? new Date(Math.min.apply(null, times)) : now;
  const total = rows.reduce((sum, row) => sum + (Number(row[5]) || 0), 0);
  const moved = rows.map(row => row.slice(0, 8).concat(getMonthKey(row[1]) || getMonthKey(now), listId));

  const first = history.getLastRow() + 1;
  history.getRange(first, 1, moved.length, 10).setValues(moved);
  history.getRange(first, 2, moved.length, 2).setNumberFormat("mmm d, yyyy h:mm AM/PM");

  monthly.appendRow([getMonthKey(start), total, rows.length, now, listId, start]);

  sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).clearContent();
}
