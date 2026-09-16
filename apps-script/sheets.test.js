/**
 * Unit tests for the pure sheet logic (run with `npm test` → node --test).
 * Header rows below are deliberately NOT in the order COLUMNS declares them,
 * and carry a hand-added column, to prove every mapping goes by header name.
 * No SpreadsheetApp, no network.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const s = require('./sheets.js')

const CATEGORY_TO_AISLE = { vegetables: 'produce', dairy: 'dairy', meat: 'butcher' }

// ---------------------------------------------------------------------------
// Cell parsing
// ---------------------------------------------------------------------------

test('parseNumber accepts numbers, numeric strings and a decimal comma', () => {
  assert.equal(s.parseNumber(3), 3)
  assert.equal(s.parseNumber(' 2.5 '), 2.5)
  assert.equal(s.parseNumber('0,5'), 0.5)
  assert.equal(s.parseNumber('-4'), -4)
  assert.equal(s.parseNumber(''), null)
  assert.equal(s.parseNumber('two'), null)
  assert.equal(s.parseNumber('3 g'), null)
  assert.equal(s.parseNumber(NaN), null)
  assert.equal(s.parseNumber(Infinity), null)
})

test('parseBool reads checkbox cells and TRUE/1/yes', () => {
  assert.equal(s.parseBool(true), true)
  assert.equal(s.parseBool('TRUE'), true)
  assert.equal(s.parseBool('yes'), true)
  assert.equal(s.parseBool('1'), true)
  assert.equal(s.parseBool('no'), false)
  assert.equal(s.parseBool(''), false)
})

test('parseDate turns a date cell into ISO and keeps strings as written', () => {
  assert.equal(s.parseDate(new Date(2026, 7, 24)), '2026-08-24')
  assert.equal(s.parseDate('2026-08-24'), '2026-08-24')
  assert.equal(s.parseDate(''), '')
})

test('parseQuantity keeps unknown units and nulls vague amounts', () => {
  assert.deepEqual(s.parseQuantity('300', ' G '), { amount: 300, unit: 'g' })
  assert.deepEqual(s.parseQuantity(2, 'spoonfuls'), { amount: 2, unit: 'spoonfuls' })
  assert.deepEqual(s.parseQuantity(1, 'qb'), { amount: null, unit: 'qb' })
  assert.deepEqual(s.parseQuantity('', 'g'), { amount: null, unit: 'g' })
})

// ---------------------------------------------------------------------------
// Header mapping
// ---------------------------------------------------------------------------

test('cell reads by header name and tolerates missing columns', () => {
  const h = s.indexHeaders(['B', ' A ', ''])
  assert.deepEqual(h, { B: 0, A: 1 })
  assert.equal(s.cell(['b', 'a'], h, 'A'), 'a')
  assert.equal(s.cell(['b', 'a'], h, 'Missing'), '')
})

test('cellsToRow aligns to the headers and preserves columns it does not own', () => {
  const headers = ['Hand-added', 'ID', 'Title']
  const row = s.cellsToRow({ ID: 'X', Title: 'new' }, headers, ['keep me', 'X', 'old'])
  assert.deepEqual(row, ['keep me', 'X', 'new'])
  assert.deepEqual(s.cellsToRow({ ID: 'X' }, headers), ['', 'X', ''])
})

test('mapRows skips the header and blank rows', () => {
  const values = [['ID', 'Name'], ['onion', 'onion'], ['', ''], ['salt', 'salt']]
  const out = s.mapRows(values, (row, h) => s.mapRowToIngredient(row, h, {}))
  assert.deepEqual(out.map((i) => i.id), ['onion', 'salt'])
  assert.deepEqual(s.mapRows([], () => ({})), [])
})

// ---------------------------------------------------------------------------
// Write guards
// ---------------------------------------------------------------------------

test('numberCell rejects non-finite values and rounds to 4 decimals', () => {
  assert.equal(s.numberCell(299.99999999999994, 'Qty'), 300)
  assert.equal(s.numberCell(0.123456, 'Qty'), 0.1235)
  assert.equal(s.numberCell('12', 'Qty'), 12)
  assert.equal(s.numberCell(null, 'Qty'), '')
  assert.equal(s.numberCell('', 'Qty'), '')
  assert.throws(() => s.numberCell(NaN, 'Qty'), /Qty must be a finite number/)
  assert.throws(() => s.numberCell(Infinity, 'Qty'), /finite/)
  assert.throws(() => s.numberCell('lots', 'Qty'), /finite/)
  assert.throws(() => s.numberCell(true, 'Qty'), /finite/)
})

test('quantityCell clamps at 0', () => {
  assert.equal(s.quantityCell(-30, 'Qty'), 0)
  assert.equal(s.quantityCell(-0.00001, 'Qty'), 0)
  assert.equal(s.quantityCell(12.5, 'Qty'), 12.5)
  assert.equal(s.quantityCell(null, 'Qty'), '')
})

test('isoDateCell only lets an ISO date through', () => {
  assert.equal(s.isoDateCell('2026-08-24', 'Date'), '2026-08-24')
  assert.throws(() => s.isoDateCell('24/08/2026', 'Date'), /ISO date/)
  assert.throws(() => s.isoDateCell(new Date(2026, 7, 24), 'Date'), /ISO date/)
})

// ---------------------------------------------------------------------------
// Derivations
// ---------------------------------------------------------------------------

test('deriveAisle comes from the category, never from a stored cell', () => {
  assert.equal(s.deriveAisle('vegetables', CATEGORY_TO_AISLE), 'produce')
  assert.equal(s.deriveAisle('unknown', CATEGORY_TO_AISLE), '')
  assert.equal(s.deriveAisle('toString', CATEGORY_TO_AISLE), '')
  assert.equal(s.deriveAisle('', CATEGORY_TO_AISLE), '')
})

test('deriveTotalMin sums what is present', () => {
  assert.equal(s.deriveTotalMin(10, 20, 5), 35)
  assert.equal(s.deriveTotalMin(10, null, null), 10)
  assert.equal(s.deriveTotalMin(null, null, null), null)
})

test('deriveIngredientIds is presence-only, deduplicated, in line order', () => {
  const lines = [
    { ingredientId: 'onion' }, { ingredientId: null }, { ingredientId: 'carrot' },
    { ingredientId: 'onion' }, { ingredientId: '' },
  ]
  assert.deepEqual(s.deriveIngredientIds(lines), ['onion', 'carrot'])
  assert.deepEqual(s.deriveIngredientIds(undefined), [])
})

test('lineId is recipeId#sort', () => {
  assert.equal(s.lineId('PRI-RIS-002', 3), 'PRI-RIS-002#3')
})

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

test('Ingredients round-trip, aisle derived on read and write', () => {
  const headers = ['Notes', 'Grams per ml', 'ID', 'Name (es)', 'Name', 'Name (it)', 'Aliases',
    'Category', 'Aisle', 'Default unit', 'Grams per piece', 'Staple', 'Archived', 'My column']
  const row = ['', '', 'onion', 'cebolla', 'onion', 'cipolla', 'cipolle, cebollas',
    'vegetables', 'WRONG AISLE', 'PCS', '110', 'FALSE', '', 'hand note']
  const h = s.indexHeaders(headers)
  const ing = s.mapRowToIngredient(row, h, CATEGORY_TO_AISLE)
  assert.deepEqual(ing, {
    id: 'onion',
    names: { en: 'onion', it: 'cipolla', es: 'cebolla' },
    aliases: ['cipolle', 'cebollas'],
    category: 'vegetables',
    aisle: 'produce',
    defaultUnit: 'pcs',
    gramsPerPiece: 110,
    gramsPerMl: null,
    staple: false,
    notes: '',
    archived: false,
  })
  const cells = s.ingredientToCells({ ...ing, aisle: 'ignored', gramsPerPiece: -5 }, CATEGORY_TO_AISLE)
  assert.equal(cells.Aisle, 'produce')
  assert.equal(cells['Grams per piece'], 0)
  assert.equal(cells['Grams per ml'], '')
  assert.equal(cells.Aliases, 'cipolle, cebollas')
  const written = s.cellsToRow(cells, headers, row)
  assert.equal(written[headers.indexOf('My column')], 'hand note')
  assert.deepEqual(s.mapRowToIngredient(written, h, CATEGORY_TO_AISLE), { ...ing, gramsPerPiece: 0 })
})

test('Recipes: total minutes and ingredient index are server-owned', () => {
  const headers = ['Title', 'ID', 'Course', 'Cuisine', 'Servings', 'Prep min', 'Cook min', 'Rest min',
    'Total min', 'Difficulty', 'Tags', 'Language', 'Source', 'Source URL', 'Image URL', 'Summary',
    'Notes', 'Ingredient IDs', 'Times cooked', 'Last cooked', 'Favorite', 'Archived']
  const row = ['ribollita', 'PRI-RIB-003', 'primi', 'italian', '6', '30', '120', '',
    '999', 'Medium', 'comfort, sunday', 'IT', '', '', '', 'bread soup', '',
    'cavolo-nero, bread', '2', new Date(2026, 7, 1), true, false]
  const h = s.indexHeaders(headers)
  const recipe = s.mapRowToRecipe(row, h)
  assert.equal(recipe.totalMin, 150)
  assert.equal(recipe.restMin, null)
  assert.equal(recipe.difficulty, 'medium')
  assert.equal(recipe.language, 'it')
  assert.deepEqual(recipe.tags, ['comfort', 'sunday'])
  assert.deepEqual(recipe.ingredientIds, ['cavolo-nero', 'bread'])
  assert.equal(recipe.lastCooked, '2026-08-01')
  assert.equal(recipe.favorite, true)

  const lines = [{ ingredientId: 'onion' }, { ingredientId: null }, { ingredientId: 'cavolo-nero' }]
  const cells = s.recipeToCells({ ...recipe, totalMin: 1, ingredientIds: ['stale'], cookMin: 90.00001 }, lines)
  assert.equal(cells['Total min'], 120)
  assert.equal(cells['Cook min'], 90)
  assert.equal(cells['Ingredient IDs'], 'onion, cavolo-nero')
  assert.throws(() => s.recipeToCells({ ...recipe, prepMin: NaN }, lines), /Prep min must be a finite number/)
})

test('Recipes: unknown language, difficulty and blank servings fall back', () => {
  const h = s.indexHeaders(['ID', 'Servings', 'Difficulty', 'Language'])
  const recipe = s.mapRowToRecipe(['MIS-FRI-001', '', 'impossible', 'fr'], h)
  assert.equal(recipe.servings, 1)
  assert.equal(recipe.difficulty, '')
  assert.equal(recipe.language, 'en')
  assert.equal(recipe.totalMin, null)
  assert.equal(s.mapRowToRecipe(['', '4', '', ''], h), null)
})

test('RecipeIngredients carry a lineId, keep ad-hoc lines, clamp on write', () => {
  const headers = ['Item', 'Recipe ID', 'Unit', 'Qty', 'Sort', 'Ingredient ID', 'Prep note', 'Optional', 'Group']
  const h = s.indexHeaders(headers)
  const line = s.mapRowToRecipeIngredient(['nduja', 'PRI-CAR-001', 'g', '150', 4, '', 'crumbled', 'TRUE', 'sauce'], h)
  assert.deepEqual(line, {
    lineId: 'PRI-CAR-001#4', recipeId: 'PRI-CAR-001', sort: 4, ingredientId: null, item: 'nduja',
    qty: { amount: 150, unit: 'g' }, prepNote: 'crumbled', optional: true, group: 'sauce',
  })
  assert.equal(s.mapRowToRecipeIngredient(['', 'PRI-CAR-001', 'g', '1', 1, '', '', '', ''], h), null)

  const cells = s.recipeIngredientToCells({ ...line, qty: { amount: -1, unit: 'G' } })
  assert.equal(cells.Qty, 0)
  assert.equal(cells.Unit, 'g')
  assert.equal(cells['Ingredient ID'], '')
  assert.equal(s.recipeIngredientToCells({ ...line, qty: { amount: 5, unit: 'qb' } }).Qty, '')
})

test('RecipeSteps map by name', () => {
  const h = s.indexHeaders(['Text', 'Step', 'Recipe ID', 'Minutes', 'Timer', 'Group'])
  const step = s.mapRowToRecipeStep(['simmer', '2', 'PRI-RIB-003', '20', true, ''], h)
  assert.deepEqual(step, { recipeId: 'PRI-RIB-003', step: 2, text: 'simmer', minutes: 20, timer: true, group: '' })
  assert.equal(s.recipeStepToCells({ ...step, minutes: null }).Minutes, '')
  assert.equal(s.mapRowToRecipeStep(['', '3', 'PRI-RIB-003', '', '', ''], h), null)
})

test('Pantry rows round-trip and never store a negative amount', () => {
  const headers = ['Location', 'Item', 'Ingredient ID', 'Qty', 'Unit', 'Opened', 'Best before',
    'Last bought', 'Low threshold', 'Needs review', 'Notes']
  const h = s.indexHeaders(headers)
  const item = s.mapRowToPantryItem(['fridge', 'guanciale', 'guanciale', 2, 'pcs', '', new Date(2026, 8, 30),
    '2026-08-20', '', 'TRUE', 'bought as two pieces'], h)
  assert.deepEqual(item, {
    ingredientId: 'guanciale', item: 'guanciale', qty: { amount: 2, unit: 'pcs' }, location: 'fridge',
    opened: '', bestBefore: '2026-09-30', lastBought: '2026-08-20', lowThreshold: null,
    needsReview: true, notes: 'bought as two pieces',
  })
  const cells = s.pantryItemToCells({ ...item, qty: { amount: 2 - 2.0000001, unit: 'pcs' } })
  assert.equal(cells.Qty, 0)
  assert.deepEqual(s.mapRowToPantryItem(s.cellsToRow(cells, headers), h).qty, { amount: 0, unit: 'pcs' })
  assert.equal(s.mapRowToPantryItem(['fridge', '', '', 1, 'g', '', '', '', '', '', ''], h), null)
})

test('Grocery rows derive aisle, default the source and read bought quantities', () => {
  const headers = ['ID', 'Item', 'Ingredient ID', 'Qty', 'Unit', 'Category', 'Aisle', 'Source', 'Source ID',
    'Added', 'Added by', 'Checked', 'Checked at', 'Bought qty', 'Bought unit', 'Notes']
  const h = s.indexHeaders(headers)
  const open = s.mapRowToGroceryItem(['G-20260822-0006', 'nduja', '', '150', 'g', 'meat', '', 'whim', '',
    '2026-08-22T09:00:00Z', 'you', false, '', '', '', 'if they have it'], h, CATEGORY_TO_AISLE)
  assert.equal(open.aisle, 'butcher')
  assert.equal(open.source, 'manual')
  assert.equal(open.ingredientId, null)
  assert.equal(open.boughtQty, null)

  const done = s.mapRowToGroceryItem(['G-20260822-0005', 'latte', 'milk', 1, 'l', 'dairy', '', 'recipe', '',
    new Date(Date.UTC(2026, 7, 22, 9)), 'you', true, '2026-08-22T17:14:00Z', 2, 'l', ''], h, CATEGORY_TO_AISLE)
  assert.equal(done.added, '2026-08-22T09:00:00.000Z')
  assert.deepEqual(done.boughtQty, { amount: 2, unit: 'l' })

  const cells = s.groceryItemToCells({ ...done, aisle: 'wrong', boughtQty: { amount: 1.99999999, unit: 'L' } }, CATEGORY_TO_AISLE)
  assert.equal(cells.Aisle, 'dairy')
  assert.equal(cells['Bought qty'], 2)
  assert.equal(cells['Bought unit'], 'l')
  assert.equal(s.groceryItemToCells({ ...open, boughtQty: null }, {})['Bought unit'], '')
})

test('MealPlan dates are text on write and rescued from date cells on read', () => {
  const headers = ['Slot', 'Date', 'Recipe ID', 'Title', 'Servings', 'Note', 'Status', 'Added by']
  const h = s.indexHeaders(headers)
  const fromText = s.mapRowToMealPlanEntry(['dinner', '2026-08-26', '', 'leftovers', '', '', 'eaten', 'you'], h)
  assert.deepEqual(fromText, {
    date: '2026-08-26', slot: 'dinner', recipeId: null, title: 'leftovers', servings: null,
    note: '', status: 'planned', addedBy: 'you',
  })
  const fromDateCell = s.mapRowToMealPlanEntry(['dinner', new Date(2026, 7, 26), '', '', '', '', '', ''], h)
  assert.equal(fromDateCell.date, '2026-08-26')

  const cells = s.mealPlanEntryToCells({ ...fromText, status: 'cooked', servings: 2 })
  assert.equal(typeof cells.Date, 'string')
  assert.equal(cells.Date, '2026-08-26')
  assert.equal(cells.Status, 'cooked')
  assert.throws(() => s.mealPlanEntryToCells({ ...fromText, date: '26/08/2026' }), /ISO date/)
  assert.equal(s.mapRowToMealPlanEntry(['', '2026-08-26', '', '', '', '', '', ''], h), null)
})

test('parseLists pairs rows and reads localized columns', () => {
  const values = [
    ['Courses', 'Course code', 'Categories', 'Categories (it)', 'Categories (es)', 'Aisle', 'Aisle order',
      'Courses (it)', 'Courses (es)', 'Cuisines', 'Tags', 'Tags (it)', 'Slots', 'Locations', 'Locations (es)'],
    ['primi', 'pri', 'vegetables', 'verdura', 'verdura', 'produce', 1, 'primi', 'primeros', 'italian', 'quick', 'veloce', 'dinner', 'fridge', 'nevera'],
    ['dolci', 'DOL', 'herbs', 'erbe', '', 'produce', '', 'dolci', 'postres', 'spanish', '', '', 'lunch', '', ''],
    ['secondi', '', 'meat', 'carne', 'carne', 'butcher', '3', '', '', 'italian', 'comfort', '', '', 'pantry', ''],
    ['', '', 'vegetables', 'DUPLICATE', '', 'other', '', '', '', '', '', '', '', '', ''],
    ['', '', '', '', '', 'bakery', 2, '', '', '', '', '', '', '', ''],
  ]
  const lists = s.parseLists(values)
  assert.deepEqual(lists.categories.map((t) => t.name), ['vegetables', 'herbs', 'meat'])
  assert.deepEqual(lists.categories[1], { name: 'herbs', names: { en: 'herbs', it: 'erbe', es: '' } })
  assert.deepEqual(lists.categoryToAisle, { vegetables: 'produce', herbs: 'produce', meat: 'butcher' })
  assert.deepEqual(lists.aisleOrder, { produce: 1, butcher: 3, bakery: 2 })
  assert.deepEqual(lists.courseCodes, { primi: 'PRI', dolci: 'DOL' })
  assert.deepEqual(lists.courses[0], { name: 'primi', names: { en: 'primi', it: 'primi', es: 'primeros' } })
  assert.deepEqual(lists.cuisines, ['italian', 'spanish'])
  assert.deepEqual(lists.tags, [
    { name: 'quick', names: { en: 'quick', it: 'veloce', es: '' } },
    { name: 'comfort', names: { en: 'comfort', it: '', es: '' } },
  ])
  assert.deepEqual(lists.slots.map((t) => t.name), ['dinner', 'lunch'])
  assert.deepEqual(lists.locations[0].names, { en: 'fridge', it: '', es: 'nevera' })
})

test('parseLists on an empty tab returns the empty shape', () => {
  assert.deepEqual(s.parseLists([]), {
    categories: [], categoryToAisle: {}, aisleOrder: {}, courses: [], courseCodes: {},
    cuisines: [], tags: [], slots: [], locations: [],
  })
})

test('Users are keyed by a lower-cased email', () => {
  const h = s.indexHeaders(['Name', 'Email', 'Language'])
  assert.deepEqual(s.mapRowToUser(['Leandro', ' Someone@Example.com ', 'IT'], h),
    { email: 'someone@example.com', name: 'Leandro', language: 'it' })
  assert.equal(s.mapRowToUser(['Leandro', '', 'it'], h), null)
  assert.equal(s.mapRowToUser(['Someone', 'a@b.c', 'fr'], h).language, '')
})

test('History entries round-trip and refuse an unknown entity', () => {
  const headers = ['Timestamp', 'Actor', 'Action', 'Entity', 'Entity ID', 'Label', 'Changes']
  const h = s.indexHeaders(headers)
  const entry = {
    timestamp: '2026-08-22T17:14:00Z', actor: 'you', action: 'check', entity: 'grocery',
    entityId: 'G-20260822-0005', label: 'latte', changes: 'checked: false → true',
  }
  const row = s.cellsToRow(s.historyEntryToCells(entry), headers)
  assert.deepEqual(s.mapRowToHistoryEntry(row, h), entry)
  assert.throws(() => s.historyEntryToCells({ ...entry, entity: 'fridge' }), /History entity/)
})

test('every tab has a column contract and COLUMNS has no duplicate headers per tab', () => {
  for (const tab of s.TABS) {
    const cols = Object.values(s.COLUMNS[tab])
    assert.ok(cols.length > 0, tab)
    assert.equal(new Set(cols).size, cols.length, tab)
  }
})
