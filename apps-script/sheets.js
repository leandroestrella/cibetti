/**
 * cibetti — the sheet's tabs and columns (plain data and functions, no
 * SpreadsheetApp), for `setupSheets`.
 *
 * Columns are always found by HEADER NAME, never by position. The backend's own
 * description of the same tabs is server/src/schema.ts.
 *
 * Loaded by Apps Script, where every declaration becomes a global, and by Node,
 * through the guarded `module.exports` at the bottom.
 */

/** Header names per tab. Map by these names, never by column index. */
var COLUMNS = {
  Ingredients: {
    id: 'ID',
    name: 'Name',
    nameIt: 'Name (it)',
    nameEs: 'Name (es)',
    aliases: 'Aliases',
    category: 'Category',
    aisle: 'Aisle',
    defaultUnit: 'Default unit',
    gramsPerPiece: 'Grams per piece',
    gramsPerMl: 'Grams per ml',
    staple: 'Staple',
    notes: 'Notes',
    archived: 'Archived',
  },
  Recipes: {
    id: 'ID',
    title: 'Title',
    course: 'Course',
    cuisine: 'Cuisine',
    servings: 'Servings',
    prepMin: 'Prep min',
    cookMin: 'Cook min',
    restMin: 'Rest min',
    totalMin: 'Total min',
    difficulty: 'Difficulty',
    tags: 'Tags',
    language: 'Language',
    source: 'Source',
    sourceUrl: 'Source URL',
    imageUrl: 'Image URL',
    summary: 'Summary',
    notes: 'Notes',
    ingredientIds: 'Ingredient IDs',
    timesCooked: 'Times cooked',
    lastCooked: 'Last cooked',
    favorite: 'Favorite',
    archived: 'Archived',
    bookmark: 'Bookmark',
  },
  RecipeIngredients: {
    recipeId: 'Recipe ID',
    sort: 'Sort',
    ingredientId: 'Ingredient ID',
    item: 'Item',
    qty: 'Qty',
    unit: 'Unit',
    prepNote: 'Prep note',
    optional: 'Optional',
    group: 'Group',
  },
  RecipeSteps: {
    recipeId: 'Recipe ID',
    step: 'Step',
    text: 'Text',
    minutes: 'Minutes',
    timer: 'Timer',
    group: 'Group',
  },
  Pantry: {
    ingredientId: 'Ingredient ID',
    item: 'Item',
    qty: 'Qty',
    unit: 'Unit',
    location: 'Location',
    opened: 'Opened',
    bestBefore: 'Best before',
    lastBought: 'Last bought',
    lowThreshold: 'Low threshold',
    needsReview: 'Needs review',
    notes: 'Notes',
  },
  Grocery: {
    id: 'ID',
    ingredientId: 'Ingredient ID',
    item: 'Item',
    qty: 'Qty',
    unit: 'Unit',
    category: 'Category',
    aisle: 'Aisle',
    source: 'Source',
    sourceId: 'Source ID',
    added: 'Added',
    addedBy: 'Added by',
    checked: 'Checked',
    checkedAt: 'Checked at',
    boughtQty: 'Bought qty',
    boughtUnit: 'Bought unit',
    notes: 'Notes',
  },
  // A specific product the household liked or didn't: a wine, a brand, a bottle.
  // Each is a kind of one catalog ingredient ("red wine").
  Products: {
    id: 'ID',
    name: 'Name',
    brand: 'Brand',
    ingredientId: 'Ingredient ID',
    verdict: 'Verdict',
    shop: 'Shop',
    price: 'Price',
    notes: 'Notes',
    imageUrl: 'Image URL',
    link: 'Link',
    archived: 'Archived',
  },
  MealPlan: {
    date: 'Date',
    slot: 'Slot',
    recipeId: 'Recipe ID',
    title: 'Title',
    servings: 'Servings',
    note: 'Note',
    status: 'Status',
    addedBy: 'Added by',
  },
  // Row-paired columns: a row's Category pairs with the Aisle (and Aisle order)
  // on the same row; a row's Course pairs with the Course code on the same row.
  // Every term column may have `(it)` / `(es)` siblings.
  Lists: {
    categories: 'Categories',
    aisle: 'Aisle',
    aisleOrder: 'Aisle order',
    courses: 'Courses',
    courseCode: 'Course code',
    cuisines: 'Cuisines',
    tags: 'Tags',
    slots: 'Slots',
    locations: 'Locations',
  },
  Users: {
    email: 'Email',
    name: 'Name',
    language: 'Language',
  },
}

/** Tab names, in the order `setupSheets` lays them out. */
var TABS = [
  'Recipes', 'RecipeIngredients', 'RecipeSteps', 'Ingredients', 'Pantry',
  'Grocery', 'MealPlan', 'Products', 'Lists', 'Users',
]

var LANG_CODES = ['en', 'it', 'es']
var DIFFICULTIES = ['easy', 'medium', 'hard']
var GROCERY_SOURCES = ['manual', 'recipe', 'plan', 'restock']
var MEAL_STATUSES = ['planned', 'cooked', 'skipped']
var PRODUCT_VERDICTS = ['liked', 'disliked']

/**
 * Normalizes a cell to a trimmed string. Apps Script hands back numbers,
 * booleans or Date objects depending on the cell, so coerce defensively.
 * @param {*} v
 * @return {string}
 */
function cellToString(v) {
  if (v === null || v === undefined) return ''
  return String(v).trim()
}

/**
 * A unit code as written, trimmed and lower-cased. Unknown codes are kept, not
 * dropped: the client reports them as "can't tell" rather than guessing.
 * @param {*} v
 * @return {string}
 */
function parseUnit(v) {
  return cellToString(v).toLowerCase()
}

/**
 * Builds a `{ headerName: columnIndex }` lookup from a tab's header row.
 * @param {Array<*>} headerRow
 * @return {Object<string, number>}
 */
function indexHeaders(headerRow) {
  var idx = {}
  for (var i = 0; i < headerRow.length; i++) {
    var name = cellToString(headerRow[i])
    if (name) idx[name] = i
  }
  return idx
}

/**
 * Lays a `{ headerName: value }` map out as a row aligned to the tab's headers.
 * Columns the map doesn't mention keep the value from `existingRow` (or ''), so
 * a write never clobbers a column someone added by hand.
 * @param {Object<string, *>} cells
 * @param {Array<*>} headerRow
 * @param {Array<*>=} existingRow
 * @return {Array<*>}
 */
function cellsToRow(cells, headerRow, existingRow) {
  var row = []
  for (var i = 0; i < headerRow.length; i++) {
    var name = cellToString(headerRow[i])
    if (name && Object.prototype.hasOwnProperty.call(cells, name)) row.push(cells[name])
    else row.push(existingRow && i < existingRow.length ? existingRow[i] : '')
  }
  return row
}

/**
 * Rounds to 4 decimals, so repeated check-offs and deductions never store
 * float drift like `299.99999999999994`.
 * @param {number} n
 * @return {number}
 */
function roundForStorage(n) {
  return Math.round(n * 1e4) / 1e4
}

/**
 * A number about to be written. null/undefined/'' write a blank cell; anything
 * non-finite (NaN, Infinity, a non-numeric string) throws rather than landing
 * on the sheet.
 * @param {*} v
 * @param {string} field for the error message
 * @return {number|string}
 */
function numberCell(v, field) {
  if (v === null || v === undefined || v === '') return ''
  var n = typeof v === 'number' ? v : Number(v)
  if (typeof v === 'boolean' || !isFinite(n)) {
    throw new Error(field + ' must be a finite number, got: ' + v)
  }
  return roundForStorage(n)
}

/**
 * A quantity amount about to be written: `numberCell`, then clamped at 0. A
 * pantry can run out; it cannot hold minus 30 grams.
 * @param {*} v
 * @param {string} field
 * @return {number|string}
 */
function quantityCell(v, field) {
  var n = numberCell(v, field)
  return n === '' ? '' : Math.max(0, n)
}

/**
 * The aisle a category belongs to, from the Lists tab. '' when unknown.
 * @param {string} category
 * @param {Object<string, string>} categoryToAisle
 * @return {string}
 */
function deriveAisle(category, categoryToAisle) {
  var c = cellToString(category)
  if (!c || !categoryToAisle) return ''
  return Object.prototype.hasOwnProperty.call(categoryToAisle, c) ? categoryToAisle[c] : ''
}

/**
 * @param {Object} ing
 * @param {Object<string, string>} categoryToAisle
 * @return {Object<string, *>} header name → value
 */
function ingredientToCells(ing, categoryToAisle) {
  var C = COLUMNS.Ingredients
  var names = ing.names || {}
  var out = {}
  out[C.id] = ing.id
  out[C.name] = names.en || ''
  out[C.nameIt] = names.it || ''
  out[C.nameEs] = names.es || ''
  out[C.aliases] = (ing.aliases || []).join(', ')
  out[C.category] = ing.category || ''
  out[C.aisle] = deriveAisle(ing.category, categoryToAisle)
  out[C.defaultUnit] = parseUnit(ing.defaultUnit)
  out[C.gramsPerPiece] = quantityCell(ing.gramsPerPiece, C.gramsPerPiece)
  out[C.gramsPerMl] = quantityCell(ing.gramsPerMl, C.gramsPerMl)
  out[C.staple] = !!ing.staple
  out[C.notes] = ing.notes || ''
  out[C.archived] = !!ing.archived
  return out
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { COLUMNS, TABS, cellToString, parseUnit, indexHeaders, cellsToRow, roundForStorage, numberCell, quantityCell, deriveAisle, ingredientToCells }
}
