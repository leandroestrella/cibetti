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
  clearContent() {
    for (let r = 0; r < this.rows; r++) {
      const line = this.sheet.grid[this.row - 1 + r]
      if (line) for (let c = 0; c < this.cols; c++) line[this.col - 1 + c] = ''
    }
    return this
  }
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
  insertRowsAfter(_after, n) { this.maxRows += n }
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
  ss.getSpreadsheetTimeZone = () => 'Europe/Rome'
  const outputs = []
  const lock = { held: 0, waits: 0 }
  const fetched = []
  const logged = []
  const cache = new Map()
  const globals = {
    Logger: { log: (m) => logged.push(m) },
    SpreadsheetApp: { getActive: () => ss, newDataValidation: builder, flush: () => {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'OAUTH_CLIENT_ID' ? 'client-1' : null) }) },
    LockService: {
      getScriptLock: () => ({ waitLock: () => { lock.waits += 1; lock.held += 1 }, releaseLock: () => { lock.held -= 1 } }),
    },
    Utilities: {
      formatDate: (d) => d.toISOString().slice(0, 10),
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (alg, text) => [...require('node:crypto').createHash(alg).update(text).digest()],
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64url'),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cache.has(k) ? cache.get(k) : null),
        put: (k, v) => { cache.set(k, v) },
      }),
    },
    UrlFetchApp: {
      fetch: (url) => {
        fetched.push(url)
        const ok = url.endsWith('id_token=good')
        const body = { aud: 'client-1', email: 'me@example.com', email_verified: 'true', exp: String(Math.floor(Date.now() / 1000) + 600) }
        return { getResponseCode: () => (ok ? 200 : 400), getContentText: () => JSON.stringify(ok ? body : { error: 'invalid_token' }) }
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => {
        const out = { text, mime: null, setMimeType(m) { this.mime = m; return this } }
        outputs.push(out)
        return out
      },
    },
  }
  return { sheets, globals, logged, outputs, lock, fetched }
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

test('doPost verifies the token with tokeninfo, writes under the lock and logs History', () => {
  const app = fakeApp()
  const gas = loadGas(app.globals)
  gas.setupSheets()
  app.sheets.get('Users').grid.push(['me@example.com', 'Me', 'en'])
  const post = (body) => JSON.parse(gas.doPost({ postData: { contents: JSON.stringify(body) } }).text)

  assert.deepEqual(post({ action: 'me', idToken: 'bad' }), { ok: true, authorized: false, name: '', language: '', reason: 'invalid or expired token' })
  assert.match(app.fetched[0], /^https:\/\/oauth2\.googleapis\.com\/tokeninfo\?id_token=bad$/)

  const res = post({ action: 'savePantry', idToken: 'good', item: { ingredientId: 'salt', item: 'sale', qty: { amount: 1, unit: 'kg' } } })
  assert.equal(res.ok, true)
  assert.deepEqual(res.kitchen.pantry.map((p) => p.item), ['sale'])
  assert.equal(app.lock.waits, 1)
  assert.equal(app.lock.held, 0, 'lock released')
  assert.equal(app.sheets.get('Pantry').getLastRow(), 2)
  assert.equal(app.sheets.get('History').getLastRow(), 2)

  // Deleting shrinks the tab: the stale row is cleared, not left behind.
  post({ action: 'deletePantry', idToken: 'good', ingredientId: 'salt', item: 'sale' })
  assert.equal(app.sheets.get('Pantry').getLastRow(), 1)
  assert.equal(app.lock.held, 0)
})

test('doPost asks tokeninfo once per token and reuses the answer', () => {
  const app = fakeApp()
  const gas = loadGas(app.globals)
  gas.setupSheets()
  app.sheets.get('Users').grid.push(['me@example.com', 'Me', 'en'])
  const post = (body) => JSON.parse(gas.doPost({ postData: { contents: JSON.stringify(body) } }).text)

  assert.equal(post({ action: 'me', idToken: 'good' }).authorized, true)
  assert.equal(post({ action: 'kitchen', idToken: 'good' }).ok, true)
  assert.equal(post({ action: 'me', idToken: 'bad' }).authorized, false)
  assert.equal(post({ action: 'me', idToken: 'bad' }).authorized, false)
  assert.deepEqual(app.fetched.map((u) => u.split('=').pop()), ['good', 'bad'])
})

test('doPost answers a body that is not JSON', () => {
  const app = fakeApp()
  const gas = loadGas(app.globals)
  assert.deepEqual(JSON.parse(gas.doPost({ postData: { contents: '{nope' } }).text), { ok: false, error: 'request body is not JSON' })
})

test('validateSheet writes a report tab and the log, and changes nothing else', () => {
  const app = fakeApp()
  const gas = loadGas(app.globals)
  gas.setupSheets()
  const pantry = app.sheets.get('Pantry')
  pantry.grid.push(['salt', 'sale', 1, 'gr'], ['salt', 'sale', 2, 'kg'])
  const before = JSON.stringify(pantry.grid)

  gas.validateSheet()
  const report = app.sheets.get('Validation').grid
  assert.deepEqual(report[0], ['Tab', 'Row', 'Problem', 'Suggested fix', 'Kind', 'Checked at'])
  assert.deepEqual(report.slice(1).map((r) => [r[0], r[1]]), [['Pantry', 3], ['Pantry', 2]])
  assert.equal(JSON.stringify(pantry.grid), before)
  assert.match(app.logged.at(-1), /^2 problem/)

  // Rewritten, not appended to, once the sheet is fixed.
  pantry.grid.splice(1)
  gas.validateSheet()
  assert.deepEqual(app.sheets.get('Validation').grid.slice(1).map((r) => r[2]), ['no problems found'])
})
