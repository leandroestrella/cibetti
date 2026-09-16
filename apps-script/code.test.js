/**
 * Tests for Code.js against a small in-memory SpreadsheetApp fake (run with
 * `npm test`). The fake implements only the calls Code.js makes; if Code.js
 * starts using another one, these tests fail loudly with "not a function".
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadGas } = require('./gas-context.js')

class FakeRange {
  constructor(sheet, row, col, rows, cols) {
    Object.assign(this, { sheet, row, col, rows, cols })
  }
  getValues() {
    const out = []
    for (let r = 0; r < this.rows; r++) {
      const line = []
      for (let c = 0; c < this.cols; c++) {
        const v = (this.sheet.grid[this.row - 1 + r] || [])[this.col - 1 + c]
        line.push(v === undefined ? '' : v)
      }
      out.push(line)
    }
    return out
  }
  setValues(values) {
    assert.equal(values.length, this.rows, 'setValues row count')
    values.forEach((line, r) => {
      assert.equal(line.length, this.cols, 'setValues column count')
      const target = (this.sheet.grid[this.row - 1 + r] ||= [])
      line.forEach((v, c) => { target[this.col - 1 + c] = v })
    })
    return this
  }
  setNumberFormat(f) { this.sheet.formats.push({ col: this.col, format: f }); return this }
  setDataValidation(rule) { this.sheet.validations.push({ col: this.col, rule }); return this }
  setFontWeight() { return this }
}

class FakeSheet {
  constructor(name) {
    Object.assign(this, { name, grid: [], maxRows: 1000, maxCols: 26, frozen: 0, formats: [], validations: [] })
  }
  getName() { return this.name }
  getLastRow() {
    for (let r = this.grid.length; r > 0; r--) if ((this.grid[r - 1] || []).some((v) => v !== '' && v !== undefined)) return r
    return 0
  }
  getLastColumn() {
    return this.grid.reduce((m, line) => {
      let last = 0
      ;(line || []).forEach((v, i) => { if (v !== '' && v !== undefined) last = i + 1 })
      return Math.max(m, last)
    }, 0)
  }
  getMaxRows() { return this.maxRows }
  getMaxColumns() { return this.maxCols }
  insertColumnsAfter(_after, n) { this.maxCols += n }
  getRange(row, col, rows = 1, cols = 1) {
    assert.ok(col + cols - 1 <= this.maxCols, `${this.name}: range past column ${this.maxCols}`)
    return new FakeRange(this, row, col, rows, cols)
  }
  getDataRange() { return this.getRange(1, 1, this.getLastRow(), this.getLastColumn()) }
  clearContents() { this.grid = []; return this }
  setFrozenRows(n) { this.frozen = n }
}

function fakeApp() {
  const sheets = new Map()
  const ss = {
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => { const s = new FakeSheet(name); sheets.set(name, s); return s },
  }
  const builder = () => {
    const rule = {}
    const b = {
      requireCheckbox: () => { rule.checkbox = true; return b },
      requireValueInRange: (range, show) => { rule.range = range; rule.show = show; return b },
      requireValueInList: (values, show) => { rule.values = values; rule.show = show; return b },
      setAllowInvalid: (allow) => { rule.allowInvalid = allow; return b },
      build: () => rule,
    }
    return b
  }
  const outputs = []
  const globals = {
    SpreadsheetApp: { getActive: () => ss, newDataValidation: builder, flush: () => {} },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => {
        const out = { text, mime: null, setMimeType(m) { this.mime = m; return this } }
        outputs.push(out)
        return out
      },
    },
  }
  return { sheets, globals, outputs }
}

const headerOf = (sheet) => sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]

test('setupSheets builds every tab with headers, frozen rows and seeds', () => {
  const app = fakeApp()
  const gas = loadGas(app.globals)
  gas.setupSheets()
  for (const tab of [...gas.TABS, 'Units']) {
    const sheet = app.sheets.get(tab)
    assert.ok(sheet, `${tab} was not created`)
    assert.deepEqual(headerOf(sheet), [...gas.headersFor(tab)], tab)
    assert.equal(sheet.frozen, 1, tab)
  }
  assert.equal(app.sheets.get('Ingredients').getLastRow() - 1, gas.SEED_INGREDIENT_ROWS.length)
  assert.equal(app.sheets.get('Lists').getLastRow() - 1, gas.SEED_LISTS.categories.length)
  assert.equal(app.sheets.get('Units').getLastRow() - 1, gas.UNIT_TABLE.length)
  assert.equal(app.sheets.get('Recipes').getLastRow(), 1)
})

test('setupSheets applies text formats, checkboxes and dropdowns to the right columns', () => {
  const app = fakeApp()
  const gas = loadGas(app.globals)
  gas.setupSheets()
  const plan = app.sheets.get('MealPlan')
  const col = (sheet, name) => headerOf(sheet).indexOf(name) + 1
  assert.ok(plan.formats.some((f) => f.col === col(plan, 'Date') && f.format === '@'))
  const status = plan.validations.find((v) => v.col === col(plan, 'Status')).rule
  assert.deepEqual([...status.values], ['planned', 'cooked', 'skipped'])
  assert.equal(status.allowInvalid, true)

  const recipes = app.sheets.get('Recipes')
  const course = recipes.validations.find((v) => v.col === col(recipes, 'Course')).rule
  assert.equal(course.range.sheet.name, 'Lists')
  assert.equal(course.range.col, col(app.sheets.get('Lists'), 'Courses'))
  assert.equal(course.range.row, 2)
  assert.ok(recipes.validations.some((v) => v.col === col(recipes, 'Favorite') && v.rule.checkbox))
})

test('re-running setupSheets keeps data, custom columns and edits, and adds missing headers', () => {
  const app = fakeApp()
  const gas = loadGas(app.globals)
  gas.setupSheets()

  const ingredients = app.sheets.get('Ingredients')
  ingredients.grid[1][headerOf(ingredients).indexOf('Notes')] = 'from the market'
  ingredients.grid[0].push('My column')
  ingredients.grid[1].push('keep me')
  const rowsBefore = ingredients.getLastRow()

  // A hand-made Pantry tab missing most columns, with a row of data.
  const pantry = app.sheets.get('Pantry')
  pantry.grid = [['Item', 'Qty'], ['sale', 1]]
  const lists = app.sheets.get('Lists')
  lists.grid[1][0] = 'verdure fresche'

  gas.setupSheets()

  assert.equal(ingredients.getLastRow(), rowsBefore, 'seed must not be written twice')
  assert.equal(ingredients.grid[1][headerOf(ingredients).indexOf('Notes')], 'from the market')
  assert.equal(ingredients.grid[1][headerOf(ingredients).indexOf('My column')], 'keep me')
  assert.equal(lists.grid[1][0], 'verdure fresche')

  const header = headerOf(pantry)
  assert.deepEqual(header.slice(0, 2), ['Item', 'Qty'])
  assert.deepEqual([...header].sort(), [...gas.headersFor('Pantry')].sort())
  assert.deepEqual(pantry.grid[1].slice(0, 2), ['sale', 1])
})

test('setupSheets grows a tab that has too few columns', () => {
  const app = fakeApp()
  const gas = loadGas(app.globals)
  const recipes = app.globals.SpreadsheetApp.getActive().insertSheet('Recipes')
  recipes.maxCols = 5
  gas.setupSheets()
  assert.equal(recipes.getLastColumn(), gas.headersFor('Recipes').length)
})

test('doGet serves JSON through handleGet from the live tabs', () => {
  const app = fakeApp()
  const gas = loadGas(app.globals)
  gas.setupSheets()
  const health = gas.doGet({ parameter: { action: 'health' } })
  assert.equal(health.mime, 'application/json')
  assert.equal(JSON.parse(health.text).ok, true)

  const boot = JSON.parse(gas.doGet({ parameter: { action: 'bootstrap' } }).text)
  assert.equal(boot.ok, true)
  assert.equal(boot.ingredients.length, gas.SEED_INGREDIENT_ROWS.length)
  assert.equal(boot.lists.courseCodes.dolci, 'DOL')

  assert.equal(JSON.parse(gas.doGet(undefined).text).service, 'cibetti')
  assert.equal(JSON.parse(gas.doGet({ parameter: { action: 'nope' } }).text).ok, false)
})

test('doGet on a sheet that was never set up still answers', () => {
  const app = fakeApp()
  const gas = loadGas(app.globals)
  const boot = JSON.parse(gas.doGet({ parameter: { action: 'bootstrap' } }).text)
  assert.deepEqual(boot.recipes, [])
})
