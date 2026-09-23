/**
 * Cibetti — the sheet layout `setupSheets` builds (framework-free).
 *
 * Code.js does the SpreadsheetApp calls; everything it decides — which headers
 * each tab has, which columns get a dropdown and where the options come from,
 * which columns are checkboxes or plain text, and the rows an empty tab is
 * seeded with — is computed here, so it can be tested in Node.
 *
 * Re-running setup is safe by construction: a tab's missing headers are
 * appended after the existing ones (never reordered, never renamed), and seed
 * rows are only written into a tab that has no data rows yet.
 */

/** Name of the generated unit reference tab. Written, never read back. */
var UNITS_TAB = 'Units'

/** Localized siblings the Lists tab carries for each vocabulary. */
var LIST_LANGS = ['it', 'es']

/**
 * The full header row for a tab, in the order a new tab is created with.
 * @param {string} tab
 * @return {string[]}
 */
function headersFor(tab) {
  if (tab === UNITS_TAB) return ['Code', 'Family', 'In base units', 'Note']
  var cols = COLUMNS[tab]
  if (!cols) throw new Error('unknown tab: ' + tab)
  if (tab !== 'Lists') return Object.keys(cols).map(function (k) { return cols[k] })
  var L = cols
  var loc = function (base) {
    return [base].concat(LIST_LANGS.map(function (l) { return base + ' (' + l + ')' }))
  }
  return []
    .concat(loc(L.categories), [L.aisle, L.aisleOrder])
    .concat(loc(L.courses), [L.courseCode])
    .concat([L.cuisines])
    .concat(loc(L.tags), loc(L.slots), loc(L.locations))
}

/**
 * The headers to append to a tab that already exists: every expected header
 * missing from `existingHeaderRow`, in expected order.
 * @param {string} tab
 * @param {Array<*>} existingHeaderRow
 * @return {string[]}
 */
function missingHeaders(tab, existingHeaderRow) {
  var have = indexHeaders(existingHeaderRow || [])
  return headersFor(tab).filter(function (name) { return have[name] === undefined })
}

/**
 * Dropdowns. `range` options point at a column of another tab (so editing the
 * Lists tab updates every dropdown); `values` options are fixed in code.
 * Invalid values are allowed with a warning: the sheet is hand-edited, and a
 * typo must be visible, not rejected.
 *
 * These are functions rather than constants because Apps Script loads files
 * alphabetically, before sheets.js has defined COLUMNS.
 * @return {Object[]}
 */
function validations() {
  return [
    { tab: 'Recipes', column: COLUMNS.Recipes.course, range: { tab: 'Lists', column: COLUMNS.Lists.courses } },
    { tab: 'Recipes', column: COLUMNS.Recipes.cuisine, range: { tab: 'Lists', column: COLUMNS.Lists.cuisines } },
    { tab: 'Recipes', column: COLUMNS.Recipes.difficulty, values: DIFFICULTIES },
    { tab: 'Recipes', column: COLUMNS.Recipes.language, values: LANG_CODES },
    { tab: 'RecipeIngredients', column: COLUMNS.RecipeIngredients.unit, range: { tab: UNITS_TAB, column: 'Code' } },
    { tab: 'Ingredients', column: COLUMNS.Ingredients.category, range: { tab: 'Lists', column: COLUMNS.Lists.categories } },
    { tab: 'Ingredients', column: COLUMNS.Ingredients.defaultUnit, range: { tab: UNITS_TAB, column: 'Code' } },
    { tab: 'Pantry', column: COLUMNS.Pantry.unit, range: { tab: UNITS_TAB, column: 'Code' } },
    { tab: 'Pantry', column: COLUMNS.Pantry.location, range: { tab: 'Lists', column: COLUMNS.Lists.locations } },
    { tab: 'Grocery', column: COLUMNS.Grocery.unit, range: { tab: UNITS_TAB, column: 'Code' } },
    { tab: 'Grocery', column: COLUMNS.Grocery.boughtUnit, range: { tab: UNITS_TAB, column: 'Code' } },
    { tab: 'Grocery', column: COLUMNS.Grocery.category, range: { tab: 'Lists', column: COLUMNS.Lists.categories } },
    { tab: 'Grocery', column: COLUMNS.Grocery.source, values: GROCERY_SOURCES },
    { tab: 'MealPlan', column: COLUMNS.MealPlan.slot, range: { tab: 'Lists', column: COLUMNS.Lists.slots } },
    { tab: 'MealPlan', column: COLUMNS.MealPlan.status, values: MEAL_STATUSES },
    { tab: 'Users', column: COLUMNS.Users.language, values: LANG_CODES },
    { tab: 'Products', column: COLUMNS.Products.verdict, values: PRODUCT_VERDICTS },
  ]
}

/** Columns shown as checkboxes. @return {Object[]} */
function checkboxColumns() {
  return [
    { tab: 'Ingredients', column: COLUMNS.Ingredients.staple },
    { tab: 'Ingredients', column: COLUMNS.Ingredients.archived },
    { tab: 'Recipes', column: COLUMNS.Recipes.favorite },
    { tab: 'Recipes', column: COLUMNS.Recipes.archived },
    { tab: 'Recipes', column: COLUMNS.Recipes.bookmark },
    { tab: 'RecipeIngredients', column: COLUMNS.RecipeIngredients.optional },
    { tab: 'RecipeSteps', column: COLUMNS.RecipeSteps.timer },
    { tab: 'Pantry', column: COLUMNS.Pantry.needsReview },
    { tab: 'Grocery', column: COLUMNS.Grocery.checked },
    { tab: 'Products', column: COLUMNS.Products.archived },
  ]
}

/**
 * Columns formatted as plain text, so an ISO date or timestamp written there
 * stays the string it was instead of Sheets turning it into a date cell that
 * reads back shifted by a timezone.
 * @return {Object[]}
 */
function textColumns() {
  return [
    { tab: 'Recipes', column: COLUMNS.Recipes.lastCooked },
    { tab: 'Pantry', column: COLUMNS.Pantry.opened },
    { tab: 'Pantry', column: COLUMNS.Pantry.bestBefore },
    { tab: 'Pantry', column: COLUMNS.Pantry.lastBought },
    { tab: 'Grocery', column: COLUMNS.Grocery.added },
    { tab: 'Grocery', column: COLUMNS.Grocery.checkedAt },
    { tab: 'MealPlan', column: COLUMNS.MealPlan.date },
    { tab: 'History', column: COLUMNS.History.timestamp },
  ]
}

/**
 * The Units tab, header included. Rewritten in full on every setup run.
 * @return {Array<Array<*>>}
 */
function unitsTabValues() {
  return [headersFor(UNITS_TAB)].concat(UNIT_TABLE.map(function (u) {
    return [u.code, u.family, u.base === null ? '' : u.base, u.note]
  }))
}

/**
 * Seed rows for an empty Lists tab, aligned to `headerRow`. Each vocabulary
 * fills its own columns top to bottom; a category's aisle and aisle order, and
 * a course's code, sit on the same row as it.
 * @param {Array<*>} headerRow
 * @return {Array<Array<*>>} data rows only
 */
function seedListsRows(headerRow) {
  var L = COLUMNS.Lists
  var S = SEED_LISTS
  var n = Math.max(S.categories.length, S.courses.length, S.cuisines.length, S.tags.length, S.slots.length, S.locations.length)
  var rows = []
  for (var i = 0; i < n; i++) {
    var cells = {}
    var put = function (base, term) {
      if (!term) return
      cells[base] = term.en
      for (var l = 0; l < LIST_LANGS.length; l++) cells[base + ' (' + LIST_LANGS[l] + ')'] = term[LIST_LANGS[l]]
    }
    var cat = S.categories[i]
    put(L.categories, cat)
    if (cat) {
      cells[L.aisle] = cat.aisle
      cells[L.aisleOrder] = cat.aisleOrder
    }
    var course = S.courses[i]
    put(L.courses, course)
    if (course) cells[L.courseCode] = course.code
    if (S.cuisines[i]) cells[L.cuisines] = S.cuisines[i]
    put(L.tags, S.tags[i])
    put(L.slots, S.slots[i])
    put(L.locations, S.locations[i])
    rows.push(cellsToRow(cells, headerRow))
  }
  return rows
}

/**
 * Seed rows for an empty Ingredients tab, aligned to `headerRow`, with each
 * aisle derived from the seeded Lists.
 * @param {Array<*>} headerRow
 * @return {Array<Array<*>>} data rows only
 */
function seedIngredientsRows(headerRow) {
  var categoryToAisle = {}
  for (var i = 0; i < SEED_LISTS.categories.length; i++) {
    categoryToAisle[SEED_LISTS.categories[i].en] = SEED_LISTS.categories[i].aisle
  }
  return seedIngredients().map(function (ing) {
    return cellsToRow(ingredientToCells(ing, categoryToAisle), headerRow)
  })
}
