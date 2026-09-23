/**
 * Tests for the sheet check in validate.js (run with `npm test`). Each check
 * runs on the example sheet, which must be clean, and on a copy broken in the
 * one way that check is for.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadGas } = require('./gas-context.js')
const { buildExampleTabs } = require('./record-fixtures.js')

const gas = loadGas()
const plain = (v) => JSON.parse(JSON.stringify(v))

/** The example sheet plus a pantry, a grocery list and a plan, all consistent. */
function sheet() {
  const { tabs, ids } = buildExampleTabs(gas)
  const header = (tab) => plain(gas.headersFor(tab))
  const row = (tab, cells) => plain(gas.cellsToRow(cells, gas.headersFor(tab)))
  const lists = gas.parseLists(tabs.Lists)
  tabs.Pantry = [header('Pantry'),
    row('Pantry', gas.pantryItemToCells({ ingredientId: 'egg', item: 'uova', qty: { amount: 6, unit: 'pcs' }, location: 'fridge' })),
    row('Pantry', gas.pantryItemToCells({ ingredientId: null, item: 'ricotta salata', qty: { amount: 100, unit: 'g' }, location: 'fridge' })),
  ]
  tabs.Grocery = [header('Grocery'),
    row('Grocery', gas.groceryItemToCells({ id: 'G-20260916-0001', ingredientId: 'onion', item: 'cipolle', qty: { amount: 2, unit: 'pcs' }, category: 'vegetables', source: 'manual' }, lists.categoryToAisle)),
  ]
  tabs.MealPlan = [header('MealPlan'),
    row('MealPlan', gas.mealPlanEntryToCells({ date: '2026-09-17', slot: 'dinner', recipeId: ids.pomodoro, title: 'pasta al pomodoro' })),
  ]
  const readTab = (name) => tabs[name] || []
  /** Sets one cell by header name; `r` is the sheet row number. */
  const set = (tab, r, headerName, value) => { tabs[tab][r - 1][tabs[tab][0].indexOf(headerName)] = value }
  const get = (tab, r, headerName) => tabs[tab][r - 1][tabs[tab][0].indexOf(headerName)]
  return { tabs, ids, readTab, set, get }
}

const run = (check, s) => plain(gas[check](s.readTab))
const problems = (check, s) => run(check, s).map((p) => [p.tab, p.row, p.problem])

test('a freshly set-up sheet reports nothing at all', () => {
  const { tabs } = buildExampleTabs(gas)
  const seeded = { Lists: tabs.Lists, Ingredients: tabs.Ingredients }
  assert.deepEqual(plain(gas.validateTabs((n) => seeded[n] || [])), [])
})

test('the example sheet has no errors, only the conversion gaps it really has', () => {
  const report = run('validateTabs', sheet())
  assert.deepEqual(report.filter((p) => p.kind === 'error'), [])
  assert.deepEqual(report.map((p) => p.problem.split(' ')[0]), ['basil', 'mascarpone', 'pasta'])
})

test('recipe lines and steps whose recipe is gone, or that share a position', () => {
  const s = sheet()
  assert.deepEqual(run('checkRecipeChildren', s), [])
  s.set('RecipeIngredients', 2, 'Recipe ID', 'PRI-GON-099')
  // Rows 3 and 4 are lines of the same recipe.
  const sort = s.get('RecipeIngredients', 3, 'Sort')
  s.set('RecipeIngredients', 4, 'Sort', sort)
  s.set('RecipeSteps', 3, 'Recipe ID', '')
  assert.deepEqual(problems('checkRecipeChildren', s), [
    ['RecipeIngredients', 2, 'recipe PRI-GON-099 does not exist'],
    ['RecipeIngredients', 4, `Sort ${sort} is used twice in ${s.get('RecipeIngredients', 4, 'Recipe ID')} (also row 3)`],
    ['RecipeSteps', 3, 'no Recipe ID'],
  ])
})

test('ingredient ids missing from the catalog, and words naming two ingredients', () => {
  const s = sheet()
  assert.deepEqual(run('checkIngredientRefs', s), [])
  s.set('Pantry', 2, 'Ingredient ID', 'uovo')
  s.set('Grocery', 2, 'Ingredient ID', 'shallots')
  const garlic = s.tabs.Ingredients.findIndex((r) => r[0] === 'garlic') + 1
  s.set('Ingredients', garlic, 'Aliases', 'garlic clove, Cipolla')
  assert.deepEqual(problems('checkIngredientRefs', s), [
    ['Pantry', 2, 'ingredient uovo is not in the catalog'],
    ['Grocery', 2, 'ingredient shallots is not in the catalog'],
    ['Ingredients', '', '"cipolla" names more than one ingredient: onion, garlic'],
  ])
})

test('a second pantry row for the same thing', () => {
  const s = sheet()
  assert.deepEqual(run('checkPantryKeys', s), [])
  s.tabs.Pantry.push(plain(s.tabs.Pantry[1]))
  const adHoc = plain(s.tabs.Pantry[2])
  adHoc[s.tabs.Pantry[0].indexOf('Item')] = 'Ricotta Salata '
  s.tabs.Pantry.push(adHoc)
  assert.deepEqual(problems('checkPantryKeys', s), [
    ['Pantry', 4, 'a second row for egg (first is row 2)'],
    ['Pantry', 5, 'a second row for ricotta salata (first is row 3)'],
  ])
})

test('unit cells that are empty or not in the unit table', () => {
  const s = sheet()
  assert.deepEqual(run('checkUnits', s), [])
  s.set('RecipeIngredients', 2, 'Unit', 'gr')
  s.set('Pantry', 3, 'Unit', '')
  s.set('Grocery', 2, 'Bought unit', 'bunch')
  s.set('Ingredients', 2, 'Default unit', 'Kg') // case is forgiven
  assert.deepEqual(problems('checkUnits', s), [
    ['RecipeIngredients', 2, 'Unit "gr" is not a known unit'],
    ['Pantry', 3, 'Unit is empty'],
    ['Grocery', 2, 'Bought unit "bunch" is not a known unit'],
  ])
})

test('used, non-staple ingredients with no conversion data', () => {
  const s = sheet()
  const egg = s.tabs.Ingredients.findIndex((r) => r[0] === 'egg') + 1
  assert.ok(!gas.needsDataIngredientIds(s.readTab).includes('egg'))
  s.set('Ingredients', egg, 'Grams per piece', '')
  assert.ok(gas.needsDataIngredientIds(s.readTab).includes('egg'))
  // Unused ingredients and staples never count: salt is used but a staple.
  assert.ok(!gas.needsDataIngredientIds(s.readTab).includes('salt'))
  assert.ok(!gas.needsDataIngredientIds(s.readTab).includes('shallot'))
  assert.equal(run('checkConversions', s).find((p) => p.problem.startsWith('egg')).kind, 'data')
})

test('stale derived columns, odd recipe ids and non-ISO plan dates', () => {
  const s = sheet()
  assert.deepEqual(run('checkDerived', s), [])
  s.set('Ingredients', 2, 'Aisle', 'bakery')
  s.set('Recipes', 2, 'Total min', 99)
  s.set('Recipes', 3, 'Ingredient IDs', 'egg')
  s.set('Recipes', 3, 'ID', 'tiramisu')
  s.set('MealPlan', 2, 'Date', '17/09/2026')
  const aisle = s.get('Grocery', 2, 'Aisle')
  assert.deepEqual(problems('checkDerived', s), [
    ['Ingredients', 2, `Aisle is "bakery" but its category is shelved in "${aisle}"`],
    ['Recipes', 2, 'Total min is 99 but prep + cook + rest is 20'],
    ['Recipes', 3, 'Ingredient IDs do not match the recipe\'s lines'],
    ['Recipes', 3, 'id tiramisu is not in the COURSE-TTL-NNN format'],
    ['MealPlan', 2, 'Date "17/09/2026" is not YYYY-MM-DD'],
  ])
  s.set('MealPlan', 2, 'Date', new Date('2026-09-17T00:00:00Z'))
  assert.deepEqual(problems('checkDerived', s).at(-1), ['MealPlan', 2, 'Date is a date cell, not text'])
})

test('the Validation tab says so when there is nothing to report', () => {
  assert.deepEqual(plain(gas.validationTabValues([], '2026-09-16T10:00:00Z')).slice(1), [['', '', 'no problems found', '', '', '2026-09-16T10:00:00Z']])
  const values = plain(gas.validationTabValues([{ tab: 'Pantry', row: 4, problem: 'p', fix: 'f', kind: 'error' }], 'now'))
  assert.deepEqual(values, [['Tab', 'Row', 'Problem', 'Suggested fix', 'Kind', 'Checked at'], ['Pantry', 4, 'p', 'f', 'error', 'now']])
})

test('a product with a missing or unknown ingredient is reported', () => {
  const { tabs } = buildExampleTabs(gas)
  const header = gas.headersFor('Products')
  const row = (cells) => gas.cellsToRow(cells, header)
  tabs.Products = [header,
    row({ ID: 'PRD-001', Name: 'fine', 'Ingredient ID': 'onion' }),
    row({ ID: 'PRD-002', Name: 'orphan', 'Ingredient ID': 'dragon' }),
    row({ ID: 'PRD-003', Name: 'loose' }),
  ]
  const found = gas.validateTabs((n) => tabs[n] || []).filter((p) => p.tab === 'Products').map((p) => [p.row, p.problem])
  assert.deepEqual(JSON.parse(JSON.stringify(found)), [[3, 'ingredient dragon is not in the catalog'], [4, 'no ingredient']])
})
