/**
 * Tests for the public read API and the setup layout (run with `npm test`).
 * The sources are loaded into one shared scope, as Apps Script loads them, and
 * run against an in-memory sheet built by record-fixtures.js.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadGas } = require('./gas-context.js')
const { FIXTURES_DIR, buildExampleTabs, recordResponses } = require('./record-fixtures.js')

const gas = loadGas()
/** Plain data out of the vm realm, so deepEqual compares values only. */
const plain = (v) => JSON.parse(JSON.stringify(v))

function exampleSheet() {
  const { tabs, ids } = buildExampleTabs(gas)
  return { tabs, ids, readTab: (name) => tabs[name] || [] }
}

// ---------------------------------------------------------------------------
// Routing and the envelope
// ---------------------------------------------------------------------------

test('health answers without reading the sheet', () => {
  const res = plain(gas.handleGet({ action: 'health' }, () => { throw new Error('read') }))
  assert.deepEqual(res, { ok: true, service: 'cibetti', version: gas.API_VERSION })
  assert.equal(plain(gas.handleGet({}, () => [])).service, 'cibetti')
})

test('unknown actions and a missing recipe id are errors, not throws', () => {
  assert.deepEqual(plain(gas.handleGet({ action: 'pantry' }, () => [])), { ok: false, error: 'unknown action: pantry' })
  assert.deepEqual(plain(gas.handleGet({ action: 'recipe' }, () => [])), { ok: false, error: 'recipe needs an id' })
})

test('a failure while reading becomes { ok: false, error }', () => {
  const res = plain(gas.handleGet({ action: 'bootstrap' }, () => { throw new Error('sheet is gone') }))
  assert.deepEqual(res, { ok: false, error: 'sheet is gone' })
})

test('the public API never exposes the kitchen, users or history', () => {
  for (const action of ['kitchen', 'pantry', 'grocery', 'plan', 'users', 'history']) {
    assert.equal(gas.handleGet({ action }, () => []).ok, false, action)
  }
})

test('an empty sheet bootstraps to empty lists', () => {
  const res = plain(gas.handleGet({ action: 'bootstrap' }, () => []))
  assert.equal(res.ok, true)
  assert.deepEqual(res.recipes, [])
  assert.deepEqual(res.ingredients, [])
  assert.deepEqual(res.lists.categories, [])
})

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

test('bootstrap flags archived recipes and derives aisles and ingredient ids', () => {
  const { readTab, ids } = exampleSheet()
  const b = plain(gas.readBootstrap(readTab))
  assert.deepEqual(b.recipes.map((r) => [r.id, r.archived]), [[ids.pomodoro, false], [ids.tiramisu, true]])
  const card = b.recipes[0]
  assert.equal(card.totalMin, 20)
  // The ad-hoc ricotta line has no id, so it is not in the index.
  assert.deepEqual(card.ingredientIds, ['pasta', 'passata', 'garlic', 'olive-oil', 'basil', 'salt'])
  assert.equal(b.ingredients.find((i) => i.id === 'onion').aisle, 'produce')
  assert.equal(b.lists.courseCodes.primi, 'PRI')
})

test('bootstrap recomputes ingredient ids from the lines, not the stored cell', () => {
  const { tabs, readTab, ids } = exampleSheet()
  const h = gas.indexHeaders(tabs.Recipes[0])
  const row = tabs.Recipes.find((r) => r[h.ID] === ids.pomodoro)
  row[h['Ingredient IDs']] = 'stale, wrong'
  const card = plain(gas.readBootstrap(readTab)).recipes[0]
  assert.ok(!card.ingredientIds.includes('stale'))
})

test('recipe returns sorted lines and steps, and still opens an archived recipe', () => {
  const { readTab, ids } = exampleSheet()
  const r = plain(gas.readRecipe(readTab, ids.pomodoro))
  assert.deepEqual(r.ingredients.map((l) => l.sort), [1, 2, 3, 4, 5, 6, 7])
  assert.deepEqual(r.steps.map((s) => s.step), [1, 2, 3])
  assert.equal(r.ingredients[0].lineId, `${ids.pomodoro}#1`)
  assert.deepEqual(r.ingredients[4].qty, { amount: null, unit: 'qb' })
  assert.equal(r.ingredients[6].ingredientId, null)

  const archived = plain(gas.readRecipe(readTab, ids.tiramisu))
  assert.equal(archived.archived, true)
  assert.equal(archived.steps.length, 1)
  assert.equal(gas.readRecipe(readTab, 'PRI-XXX-999'), null)
  assert.equal(gas.readRecipe(readTab, ''), null)
})

test('seeded ingredients read back exactly as seeded, aisle included', () => {
  const { readTab } = exampleSheet()
  const read = plain(gas.readBootstrap(readTab).ingredients)
  const aisleOf = Object.fromEntries(gas.SEED_LISTS.categories.map((c) => [c.en, c.aisle]))
  const expected = plain(gas.seedIngredients()).map((i) => ({ ...i, aisle: aisleOf[i.category] }))
  assert.deepEqual(read, expected)
})

test('the seeded Lists tab parses back into the seed taxonomy', () => {
  const { readTab } = exampleSheet()
  const lists = plain(gas.readLists(readTab))
  const S = gas.SEED_LISTS
  assert.deepEqual(lists.categories.map((t) => t.names), plain(S.categories.map((c) => ({ en: c.en, it: c.it, es: c.es }))))
  assert.deepEqual(lists.courseCodes, Object.fromEntries(S.courses.map((c) => [c.en, c.code])))
  assert.deepEqual(lists.aisleOrder, { produce: 1, bakery: 2, butcher: 3, fishmonger: 4, dairy: 5, pantry: 6, frozen: 7, drinks: 8 })
  assert.deepEqual(lists.cuisines, plain(S.cuisines))
  assert.equal(lists.slots.length, S.slots.length)
  assert.equal(lists.locations.length, S.locations.length)
  assert.equal(lists.tags.length, S.tags.length)
})

// ---------------------------------------------------------------------------
// Setup layout
// ---------------------------------------------------------------------------

test('every tab is created with every column its mapping reads', () => {
  for (const tab of gas.TABS) {
    const headers = plain(gas.headersFor(tab))
    assert.equal(new Set(headers).size, headers.length, `${tab} has duplicate headers`)
    for (const name of Object.values(gas.COLUMNS[tab])) assert.ok(headers.includes(name), `${tab} lacks ${name}`)
  }
  assert.deepEqual(plain(gas.headersFor('Units')), ['Code', 'Family', 'In base units', 'Note'])
  assert.throws(() => gas.headersFor('Nope'), /unknown tab/)
})

test('re-running setup only appends the headers a tab is missing', () => {
  const full = plain(gas.headersFor('Pantry'))
  assert.deepEqual(plain(gas.missingHeaders('Pantry', full)), [])
  const handMade = ['Notes', 'Item', 'My own column']
  const missing = plain(gas.missingHeaders('Pantry', handMade))
  assert.ok(!missing.includes('Notes') && !missing.includes('Item'))
  assert.deepEqual(missing, full.filter((h) => !handMade.includes(h)))
})

test('dropdowns, checkboxes and text columns all point at real headers', () => {
  const has = (tab, column) => plain(gas.headersFor(tab)).includes(column)
  for (const v of gas.validations()) {
    assert.ok(has(v.tab, v.column), `${v.tab}.${v.column}`)
    assert.ok(v.range || (v.values && v.values.length), `${v.tab}.${v.column} has no options`)
    if (v.range) assert.ok(has(v.range.tab, v.range.column), `${v.range.tab}.${v.range.column}`)
  }
  for (const c of gas.checkboxColumns().concat(gas.textColumns())) assert.ok(has(c.tab, c.column), `${c.tab}.${c.column}`)
  const dropdownFor = (tab, column) => gas.validations().some((v) => v.tab === tab && v.column === column)
  // The dropdowns the sheet is expected to carry.
  for (const [tab, column] of [
    ['Recipes', 'Course'], ['Ingredients', 'Category'], ['RecipeIngredients', 'Unit'], ['MealPlan', 'Slot'],
    ['Pantry', 'Location'], ['Grocery', 'Source'], ['MealPlan', 'Status'],
  ]) assert.ok(dropdownFor(tab, column), `${tab}.${column}`)
  assert.ok(gas.textColumns().some((c) => c.tab === 'MealPlan' && c.column === 'Date'))
})

test('the Units tab is the unit table, header first', () => {
  const values = plain(gas.unitsTabValues())
  assert.deepEqual(values[0], ['Code', 'Family', 'In base units', 'Note'])
  assert.deepEqual(values.slice(1).map((r) => r[0]), plain(gas.UNIT_TABLE.map((u) => u.code)))
  assert.equal(values.find((r) => r[0] === 'qb')[2], '')
})

// ---------------------------------------------------------------------------
// Recorded fixtures
// ---------------------------------------------------------------------------

test('recorded fixtures are up to date (run `npm run fixtures` if this fails)', () => {
  for (const [name, body] of Object.entries(recordResponses())) {
    const file = path.join(FIXTURES_DIR, name)
    assert.ok(fs.existsSync(file), `missing fixtures/${name}`)
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), body, `fixtures/${name} is stale`)
  }
})
