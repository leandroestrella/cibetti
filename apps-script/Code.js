/**
 * cibetti — builds the kitchen spreadsheet.
 *
 * Run `setupSheets` once from the editor's Run menu on a new sheet. Running it
 * again is safe: it adds missing tabs and columns and never clears or
 * overwrites a row. After it, server/scripts/move-sheet.ts gets the sheet ready
 * for the sync (see server/README.md).
 *
 * What the tabs look like is decided in setup.js, sheets.js and seed.js, which
 * never touch the spreadsheet, so Node can test them. The Sync menu is sync.js.
 */

/**
 * Builds or repairs every tab: header rows, frozen headers, plain-text date
 * columns, checkboxes and dropdowns, and seeds Lists and Ingredients when they
 * have no rows yet. Safe to re-run.
 */
function setupSheets() {
  var ss = SpreadsheetApp.getActive()
  setupUnitsTab()
  var sheets = {}
  for (var i = 0; i < TABS.length; i++) sheets[TABS[i]] = ensureTab_(ss, TABS[i])
  sheets[UNITS_TAB] = ss.getSheetByName(UNITS_TAB)

  seedIfEmpty_(sheets.Lists, seedListsRows)
  seedIfEmpty_(sheets.Ingredients, seedIngredientsRows)

  var text = textColumns()
  for (var t = 0; t < text.length; t++) {
    columnBody_(sheets[text[t].tab], text[t].column).setNumberFormat('@')
  }
  var checkbox = SpreadsheetApp.newDataValidation().requireCheckbox().build()
  var boxes = checkboxColumns()
  for (var c = 0; c < boxes.length; c++) {
    columnBody_(sheets[boxes[c].tab], boxes[c].column).setDataValidation(checkbox)
  }
  var rules = validations()
  for (var v = 0; v < rules.length; v++) {
    var rule = rules[v]
    var builder = SpreadsheetApp.newDataValidation()
    builder = rule.range
      ? builder.requireValueInRange(columnBody_(sheets[rule.range.tab], rule.range.column), true)
      : builder.requireValueInList(rule.values, true)
    columnBody_(sheets[rule.tab], rule.column).setDataValidation(builder.setAllowInvalid(true).build())
  }
  SpreadsheetApp.flush()
}

/**
 * Rewrites the Units tab from the unit table in code. It exists as a dropdown
 * source and a human lookup; nothing ever reads it back, so hand edits there
 * are simply overwritten on the next run.
 */
function setupUnitsTab() {
  var ss = SpreadsheetApp.getActive()
  var sheet = ss.getSheetByName(UNITS_TAB) || ss.insertSheet(UNITS_TAB)
  var values = unitsTabValues()
  sheet.clearContents()
  sheet.getRange(1, 1, values.length, values[0].length).setValues(values)
  sheet.getRange(1, 1, 1, values[0].length).setFontWeight('bold')
  sheet.setFrozenRows(1)
}

/**
 * Returns the tab, creating it with its full header row, or appending any
 * headers it is missing after the existing ones.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} tab
 * @return {GoogleAppsScript.Spreadsheet.Sheet}
 */
function ensureTab_(ss, tab) {
  var sheet = ss.getSheetByName(tab) || ss.insertSheet(tab)
  var lastCol = sheet.getLastColumn()
  var existing = lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : []
  var add = missingHeaders(tab, existing)
  if (add.length) {
    var needed = lastCol + add.length
    if (sheet.getMaxColumns() < needed) sheet.insertColumnsAfter(sheet.getMaxColumns(), needed - sheet.getMaxColumns())
    sheet.getRange(1, lastCol + 1, 1, add.length).setValues([add])
  }
  sheet.getRange(1, 1, 1, sheet.getLastColumn()).setFontWeight('bold')
  sheet.setFrozenRows(1)
  return sheet
}

/**
 * Writes seed rows into a tab that has a header row and nothing else.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {function(Array<*>): Array<Array<*>>} rowsFor builds rows for a header row
 */
function seedIfEmpty_(sheet, rowsFor) {
  if (sheet.getLastRow() > 1) return
  var header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
  var rows = rowsFor(header)
  if (rows.length) sheet.getRange(2, 1, rows.length, header.length).setValues(rows)
}

/**
 * Every cell below the header in the column with this header name.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {string} header
 * @return {GoogleAppsScript.Spreadsheet.Range}
 */
function columnBody_(sheet, header) {
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
  var col = indexHeaders(headers)[header]
  if (col === undefined) throw new Error(sheet.getName() + ' has no column ' + header)
  return sheet.getRange(2, col + 1, Math.max(sheet.getMaxRows() - 1, 1), 1)
}
