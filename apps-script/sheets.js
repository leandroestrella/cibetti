/**
 * Cibetti — pure sheet logic (framework-free, no SpreadsheetApp).
 *
 * Everything here is a plain function of its inputs so it can be unit-tested in
 * Node (`npm test`) without a live spreadsheet. The Apps Script glue in Code.js
 * reads a tab's raw 2-D values, hands them to these functions, and writes the
 * cells they return. Apps Script and Node both load this file: in Apps Script
 * every declaration becomes a global; in Node the guarded `module.exports` at
 * the bottom exposes them to tests.
 *
 * CORE RULE: columns are always resolved by HEADER NAME, never by position, so
 * reordering or inserting columns on the sheet can never corrupt the mapping.
 * The objects produced match `web/src/api/types.ts` field for field.
 *
 * What the server owns, and therefore never trusts from a cell or a request:
 *   - `Aisle`, derived from `Category` through the Lists tab;
 *   - `Total min`, prep + cook + rest, written as a number (never a live
 *     `=SUM()`, which a hand edit would silently break);
 *   - `Ingredient IDs` on Recipes, a presence-only index of the recipe's lines
 *     so "what can I cook" is a client-side filter. It never carries quantities;
 *   - `lineId`, `recipeId#sort`, synthetic and never stored.
 *
 * What the server never does: compare quantities. Matching, shortfalls and
 * pantry deductions are computed in the browser (web/src/lib); the backend only
 * stores the rounded numbers it is sent.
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
  History: {
    timestamp: 'Timestamp',
    actor: 'Actor',
    action: 'Action',
    entity: 'Entity',
    entityId: 'Entity ID',
    label: 'Label',
    changes: 'Changes',
  },
}

/** Tab names, in the order `setupSheets` lays them out. */
var TABS = [
  'Recipes', 'RecipeIngredients', 'RecipeSteps', 'Ingredients', 'Pantry',
  'Grocery', 'MealPlan', 'Products', 'Lists', 'Users', 'History',
]

/** Languages every localized value carries. `en` is the canonical column. */
var LANG_CODES = ['en', 'it', 'es']

var DIFFICULTIES = ['easy', 'medium', 'hard']
var GROCERY_SOURCES = ['manual', 'recipe', 'plan', 'restock']
var MEAL_STATUSES = ['planned', 'cooked', 'skipped']
var HISTORY_ENTITIES = ['recipe', 'ingredient', 'pantry', 'grocery', 'plan', 'list', 'user', 'product']
/** A product was liked (buy it again) or not (don't). */
var PRODUCT_VERDICTS = ['liked', 'disliked']

/** Units whose amount is always null: never converted, scaled or summed. */
var VAGUE_UNITS = ['pinch', 'qb']

// ---------------------------------------------------------------------------
// Cell parsing
// ---------------------------------------------------------------------------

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
 * Parses a boolean-ish cell: real booleans (checkbox cells) and TRUE/1/yes.
 * Everything else is false.
 * @param {*} v
 * @return {boolean}
 */
function parseBool(v) {
  if (typeof v === 'boolean') return v
  var s = cellToString(v).toLowerCase()
  return s === 'true' || s === '1' || s === 'yes'
}

/**
 * Parses a numeric cell into a finite number, or null when blank or garbage.
 * Accepts a decimal comma (`0,5`), since the sheet is edited in Italian and
 * Spanish locales too.
 * @param {*} v
 * @return {number|null}
 */
function parseNumber(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null
  var s = cellToString(v).replace(',', '.')
  if (!s || !/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null
  var n = Number(s)
  return isFinite(n) ? n : null
}

/**
 * Serializes a date cell to ISO `YYYY-MM-DD`. Blank stays blank. A Date object
 * (a cell Sheets auto-converted) is read in the script's timezone; strings are
 * kept as written, so a hand-typed value is never silently reinterpreted.
 * @param {*} v
 * @return {string}
 */
function parseDate(v) {
  if (v instanceof Date && !isNaN(v.getTime())) {
    return v.getFullYear() + '-' + pad2_(v.getMonth() + 1) + '-' + pad2_(v.getDate())
  }
  return cellToString(v)
}

/**
 * Serializes a timestamp cell to an ISO string. Date objects become full ISO
 * timestamps; strings are kept as written.
 * @param {*} v
 * @return {string}
 */
function parseTimestamp(v) {
  if (v instanceof Date && !isNaN(v.getTime())) return v.toISOString()
  return cellToString(v)
}

/**
 * Splits a comma-separated multi-value cell into a trimmed, empty-free array.
 * @param {*} v
 * @return {string[]}
 */
function splitMulti(v) {
  return cellToString(v)
    .split(',')
    .map(function (s) { return s.trim() })
    .filter(Boolean)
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
 * Reads an amount + unit pair. Vague units always carry a null amount.
 * @param {*} amount
 * @param {*} unit
 * @return {{amount: number|null, unit: string}}
 */
function parseQuantity(amount, unit) {
  var u = parseUnit(unit)
  return { amount: VAGUE_UNITS.indexOf(u) === -1 ? parseNumber(amount) : null, unit: u }
}

/**
 * Picks `value` when it is one of `allowed` (case-insensitive), else `fallback`.
 * @param {*} value
 * @param {string[]} allowed
 * @param {string} fallback
 * @return {string}
 */
function oneOf(value, allowed, fallback) {
  var s = cellToString(value).toLowerCase()
  return allowed.indexOf(s) === -1 ? fallback : s
}

/**
 * A language code from a cell, or `fallback` when it isn't one we support.
 * @param {*} value
 * @param {string} fallback
 * @return {string}
 */
function parseLang(value, fallback) {
  return oneOf(value, LANG_CODES, fallback)
}

/** @param {number} n @return {string} */
function pad2_(n) {
  return String(n).padStart(2, '0')
}

// ---------------------------------------------------------------------------
// Header mapping
// ---------------------------------------------------------------------------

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
 * Reads a cell from a data row by header name, tolerating missing columns.
 * @param {Array<*>} row
 * @param {Object<string, number>} headerIndex
 * @param {string} name
 * @return {*}
 */
function cell(row, headerIndex, name) {
  var i = headerIndex[name]
  return i === undefined ? '' : row[i]
}

/**
 * Maps every data row of a tab (row 0 is the header) through `mapRow`,
 * dropping the rows it returns null for (blank rows).
 * @param {Array<Array<*>>} values
 * @param {function(Array<*>, Object<string, number>): (Object|null)} mapRow
 * @return {Object[]}
 */
function mapRows(values, mapRow) {
  if (!values || !values.length) return []
  var h = indexHeaders(values[0])
  var out = []
  for (var r = 1; r < values.length; r++) {
    var obj = mapRow(values[r], h)
    if (obj) out.push(obj)
  }
  return out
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

// ---------------------------------------------------------------------------
// Write guards
// ---------------------------------------------------------------------------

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
 * An ISO `YYYY-MM-DD` date about to be written as TEXT. Throws on anything
 * else. Code.js must keep the target column formatted as plain text, or Sheets
 * turns the string back into a date cell.
 * @param {*} v
 * @param {string} field
 * @return {string}
 */
function isoDateCell(v, field) {
  var s = cellToString(v)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(field + ' must be an ISO date (YYYY-MM-DD), got: ' + v)
  return s
}

// ---------------------------------------------------------------------------
// Server-owned derivations
// ---------------------------------------------------------------------------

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
 * prep + cook + rest, ignoring blanks. null only when all three are blank.
 * @param {number|null} prep
 * @param {number|null} cook
 * @param {number|null} rest
 * @return {number|null}
 */
function deriveTotalMin(prep, cook, rest) {
  var parts = [prep, cook, rest].filter(function (n) { return typeof n === 'number' && isFinite(n) })
  if (!parts.length) return null
  return parts.reduce(function (a, b) { return a + b }, 0)
}

/**
 * The presence-only `Ingredient IDs` index for a recipe: each catalog id its
 * lines mention, once, in line order. Ad-hoc lines (no id) are left out.
 * @param {Array<{ingredientId: (string|null)}>} lines
 * @return {string[]}
 */
function deriveIngredientIds(lines) {
  var seen = {}
  var out = []
  for (var i = 0; i < (lines || []).length; i++) {
    var id = cellToString(lines[i] && lines[i].ingredientId)
    if (id && !seen[id]) {
      seen[id] = true
      out.push(id)
    }
  }
  return out
}

/**
 * The synthetic id of a recipe line. Never stored.
 * @param {string} recipeId
 * @param {number} sort
 * @return {string}
 */
function lineId(recipeId, sort) {
  return recipeId + '#' + sort
}

// ---------------------------------------------------------------------------
// Ingredients
// ---------------------------------------------------------------------------

/**
 * @param {Array<*>} row
 * @param {Object<string, number>} h
 * @param {Object<string, string>} categoryToAisle
 * @return {Object|null} null for blank rows (no ID)
 */
function mapRowToIngredient(row, h, categoryToAisle) {
  var C = COLUMNS.Ingredients
  var id = cellToString(cell(row, h, C.id))
  if (!id) return null
  var category = cellToString(cell(row, h, C.category))
  return {
    id: id,
    names: {
      en: cellToString(cell(row, h, C.name)),
      it: cellToString(cell(row, h, C.nameIt)),
      es: cellToString(cell(row, h, C.nameEs)),
    },
    aliases: splitMulti(cell(row, h, C.aliases)),
    category: category,
    aisle: deriveAisle(category, categoryToAisle),
    defaultUnit: parseUnit(cell(row, h, C.defaultUnit)),
    gramsPerPiece: parseNumber(cell(row, h, C.gramsPerPiece)),
    gramsPerMl: parseNumber(cell(row, h, C.gramsPerMl)),
    staple: parseBool(cell(row, h, C.staple)),
    notes: cellToString(cell(row, h, C.notes)),
    archived: parseBool(cell(row, h, C.archived)),
  }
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

// ---------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------

/**
 * @param {Array<*>} row
 * @param {Object<string, number>} h
 * @return {Object|null} a RecipeCard; null for blank rows (no ID)
 */
function mapRowToRecipe(row, h) {
  var C = COLUMNS.Recipes
  var id = cellToString(cell(row, h, C.id))
  if (!id) return null
  var prep = parseNumber(cell(row, h, C.prepMin))
  var cook = parseNumber(cell(row, h, C.cookMin))
  var rest = parseNumber(cell(row, h, C.restMin))
  return {
    id: id,
    title: cellToString(cell(row, h, C.title)),
    course: cellToString(cell(row, h, C.course)),
    cuisine: cellToString(cell(row, h, C.cuisine)),
    servings: parseNumber(cell(row, h, C.servings)) || 1,
    prepMin: prep,
    cookMin: cook,
    restMin: rest,
    // Recomputed on read too: the stored cell is for humans reading the sheet.
    totalMin: deriveTotalMin(prep, cook, rest),
    difficulty: oneOf(cell(row, h, C.difficulty), DIFFICULTIES, ''),
    tags: splitMulti(cell(row, h, C.tags)),
    language: parseLang(cell(row, h, C.language), 'en'),
    source: cellToString(cell(row, h, C.source)),
    sourceUrl: cellToString(cell(row, h, C.sourceUrl)),
    imageUrl: cellToString(cell(row, h, C.imageUrl)),
    summary: cellToString(cell(row, h, C.summary)),
    notes: cellToString(cell(row, h, C.notes)),
    ingredientIds: splitMulti(cell(row, h, C.ingredientIds)),
    timesCooked: parseNumber(cell(row, h, C.timesCooked)) || 0,
    lastCooked: parseDate(cell(row, h, C.lastCooked)),
    favorite: parseBool(cell(row, h, C.favorite)),
    archived: parseBool(cell(row, h, C.archived)),
    bookmark: parseBool(cell(row, h, C.bookmark)),
  }
}

/**
 * @param {Object} recipe a RecipeCard
 * @param {Array<{ingredientId: (string|null)}>} lines the recipe's lines, which
 *   `Ingredient IDs` is derived from (the recipe's own field is ignored)
 * @return {Object<string, *>}
 */
function recipeToCells(recipe, lines) {
  var C = COLUMNS.Recipes
  var prep = numberCell(recipe.prepMin, C.prepMin)
  var cook = numberCell(recipe.cookMin, C.cookMin)
  var rest = numberCell(recipe.restMin, C.restMin)
  var total = deriveTotalMin(prep === '' ? null : prep, cook === '' ? null : cook, rest === '' ? null : rest)
  var out = {}
  out[C.id] = recipe.id
  out[C.title] = recipe.title || ''
  out[C.course] = recipe.course || ''
  out[C.cuisine] = recipe.cuisine || ''
  out[C.servings] = numberCell(recipe.servings, C.servings)
  out[C.prepMin] = prep
  out[C.cookMin] = cook
  out[C.restMin] = rest
  out[C.totalMin] = total === null ? '' : total
  out[C.difficulty] = oneOf(recipe.difficulty, DIFFICULTIES, '')
  out[C.tags] = (recipe.tags || []).join(', ')
  out[C.language] = parseLang(recipe.language, 'en')
  out[C.source] = recipe.source || ''
  out[C.sourceUrl] = recipe.sourceUrl || ''
  out[C.imageUrl] = recipe.imageUrl || ''
  out[C.summary] = recipe.summary || ''
  out[C.notes] = recipe.notes || ''
  out[C.ingredientIds] = deriveIngredientIds(lines).join(', ')
  out[C.timesCooked] = numberCell(recipe.timesCooked || 0, C.timesCooked)
  out[C.lastCooked] = recipe.lastCooked || ''
  out[C.favorite] = !!recipe.favorite
  out[C.archived] = !!recipe.archived
  out[C.bookmark] = !!recipe.bookmark
  return out
}

/**
 * @param {Array<*>} row
 * @param {Object<string, number>} h
 * @return {Object|null} null when the row has no recipe id or no item
 */
function mapRowToRecipeIngredient(row, h) {
  var C = COLUMNS.RecipeIngredients
  var recipeId = cellToString(cell(row, h, C.recipeId))
  var item = cellToString(cell(row, h, C.item))
  if (!recipeId || !item) return null
  var sort = parseNumber(cell(row, h, C.sort)) || 0
  return {
    lineId: lineId(recipeId, sort),
    recipeId: recipeId,
    sort: sort,
    ingredientId: cellToString(cell(row, h, C.ingredientId)) || null,
    item: item,
    qty: parseQuantity(cell(row, h, C.qty), cell(row, h, C.unit)),
    prepNote: cellToString(cell(row, h, C.prepNote)),
    optional: parseBool(cell(row, h, C.optional)),
    group: cellToString(cell(row, h, C.group)),
  }
}

/**
 * @param {Object} line a RecipeIngredient
 * @return {Object<string, *>}
 */
function recipeIngredientToCells(line) {
  var C = COLUMNS.RecipeIngredients
  var qty = line.qty || {}
  var unit = parseUnit(qty.unit)
  var out = {}
  out[C.recipeId] = line.recipeId
  out[C.sort] = numberCell(line.sort, C.sort)
  out[C.ingredientId] = line.ingredientId || ''
  out[C.item] = line.item || ''
  out[C.qty] = VAGUE_UNITS.indexOf(unit) === -1 ? quantityCell(qty.amount, C.qty) : ''
  out[C.unit] = unit
  out[C.prepNote] = line.prepNote || ''
  out[C.optional] = !!line.optional
  out[C.group] = line.group || ''
  return out
}

/**
 * @param {Array<*>} row
 * @param {Object<string, number>} h
 * @return {Object|null} null when the row has no recipe id or no text
 */
function mapRowToRecipeStep(row, h) {
  var C = COLUMNS.RecipeSteps
  var recipeId = cellToString(cell(row, h, C.recipeId))
  var text = cellToString(cell(row, h, C.text))
  if (!recipeId || !text) return null
  return {
    recipeId: recipeId,
    step: parseNumber(cell(row, h, C.step)) || 0,
    text: text,
    minutes: parseNumber(cell(row, h, C.minutes)),
    timer: parseBool(cell(row, h, C.timer)),
    group: cellToString(cell(row, h, C.group)),
  }
}

/**
 * @param {Object} step a RecipeStep
 * @return {Object<string, *>}
 */
function recipeStepToCells(step) {
  var C = COLUMNS.RecipeSteps
  var out = {}
  out[C.recipeId] = step.recipeId
  out[C.step] = numberCell(step.step, C.step)
  out[C.text] = step.text || ''
  out[C.minutes] = quantityCell(step.minutes, C.minutes)
  out[C.timer] = !!step.timer
  out[C.group] = step.group || ''
  return out
}

// ---------------------------------------------------------------------------
// The kitchen: Pantry, Grocery, MealPlan
// ---------------------------------------------------------------------------

/**
 * @param {Array<*>} row
 * @param {Object<string, number>} h
 * @return {Object|null} null when the row has neither an ingredient id nor an item
 */
function mapRowToPantryItem(row, h) {
  var C = COLUMNS.Pantry
  var ingredientId = cellToString(cell(row, h, C.ingredientId))
  var item = cellToString(cell(row, h, C.item))
  if (!ingredientId && !item) return null
  return {
    ingredientId: ingredientId || null,
    item: item,
    qty: parseQuantity(cell(row, h, C.qty), cell(row, h, C.unit)),
    location: cellToString(cell(row, h, C.location)),
    opened: parseDate(cell(row, h, C.opened)),
    bestBefore: parseDate(cell(row, h, C.bestBefore)),
    lastBought: parseDate(cell(row, h, C.lastBought)),
    lowThreshold: parseNumber(cell(row, h, C.lowThreshold)),
    needsReview: parseBool(cell(row, h, C.needsReview)),
    notes: cellToString(cell(row, h, C.notes)),
  }
}

/**
 * @param {Object} item a PantryItem
 * @return {Object<string, *>}
 */
function pantryItemToCells(item) {
  var C = COLUMNS.Pantry
  var qty = item.qty || {}
  var unit = parseUnit(qty.unit)
  var out = {}
  out[C.ingredientId] = item.ingredientId || ''
  out[C.item] = item.item || ''
  out[C.qty] = VAGUE_UNITS.indexOf(unit) === -1 ? quantityCell(qty.amount, C.qty) : ''
  out[C.unit] = unit
  out[C.location] = item.location || ''
  out[C.opened] = item.opened || ''
  out[C.bestBefore] = item.bestBefore || ''
  out[C.lastBought] = item.lastBought || ''
  out[C.lowThreshold] = quantityCell(item.lowThreshold, C.lowThreshold)
  out[C.needsReview] = !!item.needsReview
  out[C.notes] = item.notes || ''
  return out
}

/**
 * @param {Array<*>} row
 * @param {Object<string, number>} h
 * @return {Object|null} a Product; null for blank rows (no ID)
 */
function mapRowToProduct(row, h) {
  var C = COLUMNS.Products
  var id = cellToString(cell(row, h, C.id))
  if (!id) return null
  return {
    id: id,
    name: cellToString(cell(row, h, C.name)),
    brand: cellToString(cell(row, h, C.brand)),
    ingredientId: cellToString(cell(row, h, C.ingredientId)) || null,
    verdict: oneOf(cell(row, h, C.verdict), PRODUCT_VERDICTS, 'liked'),
    shop: cellToString(cell(row, h, C.shop)),
    price: cellToString(cell(row, h, C.price)),
    notes: cellToString(cell(row, h, C.notes)),
    imageUrl: cellToString(cell(row, h, C.imageUrl)),
    link: cellToString(cell(row, h, C.link)),
    archived: parseBool(cell(row, h, C.archived)),
  }
}

/**
 * @param {Object} p a Product
 * @return {Object<string, *>}
 */
function productToCells(p) {
  var C = COLUMNS.Products
  var out = {}
  out[C.id] = p.id
  out[C.name] = p.name || ''
  out[C.brand] = p.brand || ''
  out[C.ingredientId] = p.ingredientId || ''
  out[C.verdict] = oneOf(p.verdict, PRODUCT_VERDICTS, 'liked')
  out[C.shop] = p.shop || ''
  out[C.price] = p.price || ''
  out[C.notes] = p.notes || ''
  out[C.imageUrl] = p.imageUrl || ''
  out[C.link] = p.link || ''
  out[C.archived] = !!p.archived
  return out
}

/**
 * @param {Array<*>} row
 * @param {Object<string, number>} h
 * @param {Object<string, string>} categoryToAisle
 * @return {Object|null} null for blank rows (no ID)
 */
function mapRowToGroceryItem(row, h, categoryToAisle) {
  var C = COLUMNS.Grocery
  var id = cellToString(cell(row, h, C.id))
  if (!id) return null
  var category = cellToString(cell(row, h, C.category))
  var boughtUnit = cell(row, h, C.boughtUnit)
  var bought = parseQuantity(cell(row, h, C.boughtQty), boughtUnit)
  return {
    id: id,
    ingredientId: cellToString(cell(row, h, C.ingredientId)) || null,
    item: cellToString(cell(row, h, C.item)),
    qty: parseQuantity(cell(row, h, C.qty), cell(row, h, C.unit)),
    category: category,
    aisle: deriveAisle(category, categoryToAisle),
    source: oneOf(cell(row, h, C.source), GROCERY_SOURCES, 'manual'),
    sourceId: cellToString(cell(row, h, C.sourceId)),
    added: parseTimestamp(cell(row, h, C.added)),
    addedBy: cellToString(cell(row, h, C.addedBy)),
    checked: parseBool(cell(row, h, C.checked)),
    checkedAt: parseTimestamp(cell(row, h, C.checkedAt)),
    // Only a quantity when something was actually recorded.
    boughtQty: bought.unit ? bought : null,
    notes: cellToString(cell(row, h, C.notes)),
  }
}

/**
 * @param {Object} item a GroceryItem
 * @param {Object<string, string>} categoryToAisle
 * @return {Object<string, *>}
 */
function groceryItemToCells(item, categoryToAisle) {
  var C = COLUMNS.Grocery
  var qty = item.qty || {}
  var unit = parseUnit(qty.unit)
  var bought = item.boughtQty || null
  var boughtUnit = bought ? parseUnit(bought.unit) : ''
  var out = {}
  out[C.id] = item.id
  out[C.ingredientId] = item.ingredientId || ''
  out[C.item] = item.item || ''
  out[C.qty] = VAGUE_UNITS.indexOf(unit) === -1 ? quantityCell(qty.amount, C.qty) : ''
  out[C.unit] = unit
  out[C.category] = item.category || ''
  out[C.aisle] = deriveAisle(item.category, categoryToAisle)
  out[C.source] = oneOf(item.source, GROCERY_SOURCES, 'manual')
  out[C.sourceId] = item.sourceId || ''
  out[C.added] = item.added || ''
  out[C.addedBy] = item.addedBy || ''
  out[C.checked] = !!item.checked
  out[C.checkedAt] = item.checkedAt || ''
  out[C.boughtQty] = bought && VAGUE_UNITS.indexOf(boughtUnit) === -1 ? quantityCell(bought.amount, C.boughtQty) : ''
  out[C.boughtUnit] = boughtUnit
  out[C.notes] = item.notes || ''
  return out
}

/**
 * @param {Array<*>} row
 * @param {Object<string, number>} h
 * @return {Object|null} null when the row has no date or no slot
 */
function mapRowToMealPlanEntry(row, h) {
  var C = COLUMNS.MealPlan
  // Normally text already; parseDate also rescues a cell Sheets turned into a date.
  var date = parseDate(cell(row, h, C.date))
  var slot = cellToString(cell(row, h, C.slot))
  if (!date || !slot) return null
  return {
    date: date,
    slot: slot,
    recipeId: cellToString(cell(row, h, C.recipeId)) || null,
    title: cellToString(cell(row, h, C.title)),
    servings: parseNumber(cell(row, h, C.servings)),
    note: cellToString(cell(row, h, C.note)),
    status: oneOf(cell(row, h, C.status), MEAL_STATUSES, 'planned'),
    addedBy: cellToString(cell(row, h, C.addedBy)),
  }
}

/**
 * @param {Object} entry a MealPlanEntry
 * @return {Object<string, *>}
 */
function mealPlanEntryToCells(entry) {
  var C = COLUMNS.MealPlan
  var out = {}
  // Text, never a date cell: a date cell comes back shifted by the timezone of
  // whoever reads it, and the plan is keyed by this value.
  out[C.date] = isoDateCell(entry.date, C.date)
  out[C.slot] = entry.slot || ''
  out[C.recipeId] = entry.recipeId || ''
  out[C.title] = entry.title || ''
  out[C.servings] = quantityCell(entry.servings, C.servings)
  out[C.note] = entry.note || ''
  out[C.status] = oneOf(entry.status, MEAL_STATUSES, 'planned')
  out[C.addedBy] = entry.addedBy || ''
  return out
}

// ---------------------------------------------------------------------------
// Lists, Users, History
// ---------------------------------------------------------------------------

/**
 * Finds the localized siblings of a base header — `<base> (xx)` for each
 * language code — as { languageCode: columnIndex }.
 * @param {Object<string, number>} h
 * @param {string} base
 * @return {Object<string, number>}
 */
function localizedColumns_(h, base) {
  var cols = {}
  var re = new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\(([a-z]{2})\\)$', 'i')
  for (var name in h) {
    if (!Object.prototype.hasOwnProperty.call(h, name)) continue
    var m = re.exec(name)
    if (m) cols[m[1].toLowerCase()] = h[name]
  }
  return cols
}

/**
 * Reads one row's term under `base` as { name, names } with every language
 * present ('' when a translation is missing). null when the row has no term.
 * @param {Array<*>} row
 * @param {Object<string, number>} h
 * @param {string} base
 * @param {Object<string, number>} langCols from localizedColumns_
 * @return {{name: string, names: Object<string, string>}|null}
 */
function readTerm_(row, h, base, langCols) {
  var i = h[base]
  var name = i === undefined ? '' : cellToString(row[i])
  if (!name) return null
  var names = {}
  for (var l = 0; l < LANG_CODES.length; l++) {
    var lang = LANG_CODES[l]
    names[lang] = lang === 'en' ? name : (langCols[lang] === undefined ? '' : cellToString(row[langCols[lang]]))
  }
  return { name: name, names: names }
}

/**
 * The `Lists` tab's vocabularies, as the writer needs to see them: which column
 * holds each term, whether that column carries `(it)`/`(es)` siblings, and the
 * columns paired with it on the same row. Reading takes this layout apart in
 * `parseLists`; writing puts one term back together, and has to know which
 * cells belong to the term's own row so it never lands on top of another one.
 * @return {Object<string, {column: string, localized: boolean, paired: string[]}>}
 */
function listSpecs() {
  var L = COLUMNS.Lists
  return {
    categories: { column: L.categories, localized: true, paired: [L.aisle, L.aisleOrder] },
    courses: { column: L.courses, localized: true, paired: [L.courseCode] },
    cuisines: { column: L.cuisines, localized: false, paired: [] },
    tags: { column: L.tags, localized: true, paired: [] },
    slots: { column: L.slots, localized: true, paired: [] },
    locations: { column: L.locations, localized: true, paired: [] },
  }
}

/**
 * Parses the `Lists` tab into the `Lists` shape. Each column is an independent
 * vocabulary read top to bottom (blank cells skipped, first spelling wins), with
 * two row pairings: a row's Category belongs to the Aisle on that row (whose
 * position in the shop is that row's Aisle order), and a row's Course has the
 * Course code on that row.
 * @param {Array<Array<*>>} values full tab values incl. header row
 * @return {Object} Lists
 */
function parseLists(values) {
  var L = COLUMNS.Lists
  var out = {
    categories: [], categoryToAisle: {}, aisleOrder: {},
    courses: [], courseCodes: {},
    cuisines: [], tags: [], slots: [], locations: [],
  }
  if (!values || !values.length) return out
  var h = indexHeaders(values[0])
  var termColumns = [
    ['categories', L.categories], ['courses', L.courses], ['tags', L.tags],
    ['slots', L.slots], ['locations', L.locations],
  ]
  var langCols = {}
  var seen = {}
  for (var t = 0; t < termColumns.length; t++) {
    langCols[termColumns[t][1]] = localizedColumns_(h, termColumns[t][1])
    seen[termColumns[t][0]] = {}
  }
  var seenCuisine = {}

  for (var r = 1; r < values.length; r++) {
    var row = values[r]
    for (var k = 0; k < termColumns.length; k++) {
      var key = termColumns[k][0]
      var base = termColumns[k][1]
      var term = readTerm_(row, h, base, langCols[base])
      if (!term || seen[key][term.name]) continue
      seen[key][term.name] = true
      out[key].push(term)

      if (key === 'categories') {
        var aisle = cellToString(cell(row, h, L.aisle))
        if (aisle) out.categoryToAisle[term.name] = aisle
      }
      if (key === 'courses') {
        var code = cellToString(cell(row, h, L.courseCode)).toUpperCase()
        if (code) out.courseCodes[term.name] = code
      }
    }

    var aisleName = cellToString(cell(row, h, L.aisle))
    var order = parseNumber(cell(row, h, L.aisleOrder))
    if (aisleName && order !== null && !Object.prototype.hasOwnProperty.call(out.aisleOrder, aisleName)) {
      out.aisleOrder[aisleName] = order
    }

    var cuisine = cellToString(cell(row, h, L.cuisines))
    if (cuisine && !seenCuisine[cuisine]) {
      seenCuisine[cuisine] = true
      out.cuisines.push(cuisine)
    }
  }
  return out
}

/**
 * @param {Array<*>} row
 * @param {Object<string, number>} h
 * @return {{email: string, name: string, language: string}|null} null without an email
 */
function mapRowToUser(row, h) {
  var C = COLUMNS.Users
  var email = cellToString(cell(row, h, C.email)).toLowerCase()
  if (!email) return null
  return {
    email: email,
    name: cellToString(cell(row, h, C.name)),
    language: parseLang(cell(row, h, C.language), ''),
  }
}

/**
 * @param {Array<*>} row
 * @param {Object<string, number>} h
 * @return {Object|null} a HistoryEntry; null for blank rows (no timestamp)
 */
function mapRowToHistoryEntry(row, h) {
  var C = COLUMNS.History
  var timestamp = parseTimestamp(cell(row, h, C.timestamp))
  if (!timestamp) return null
  return {
    timestamp: timestamp,
    actor: cellToString(cell(row, h, C.actor)),
    action: cellToString(cell(row, h, C.action)),
    entity: oneOf(cell(row, h, C.entity), HISTORY_ENTITIES, ''),
    entityId: cellToString(cell(row, h, C.entityId)),
    label: cellToString(cell(row, h, C.label)),
    changes: cellToString(cell(row, h, C.changes)),
  }
}

/**
 * @param {Object} entry a HistoryEntry
 * @return {Object<string, *>}
 */
function historyEntryToCells(entry) {
  var C = COLUMNS.History
  var entity = oneOf(entry.entity, HISTORY_ENTITIES, '')
  if (!entity) throw new Error('History entity must be one of ' + HISTORY_ENTITIES.join(', ') + ', got: ' + entry.entity)
  var out = {}
  out[C.timestamp] = entry.timestamp || ''
  out[C.actor] = entry.actor || ''
  out[C.action] = entry.action || ''
  out[C.entity] = entity
  out[C.entityId] = entry.entityId || ''
  out[C.label] = entry.label || ''
  out[C.changes] = entry.changes || ''
  return out
}

// Node-only export (skipped in Apps Script, where `module` is undefined).
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    COLUMNS: COLUMNS,
    TABS: TABS,
    LANG_CODES: LANG_CODES,
    VAGUE_UNITS: VAGUE_UNITS,
    cellToString: cellToString,
    parseBool: parseBool,
    parseNumber: parseNumber,
    parseDate: parseDate,
    parseTimestamp: parseTimestamp,
    splitMulti: splitMulti,
    parseQuantity: parseQuantity,
    indexHeaders: indexHeaders,
    cell: cell,
    mapRows: mapRows,
    cellsToRow: cellsToRow,
    roundForStorage: roundForStorage,
    numberCell: numberCell,
    quantityCell: quantityCell,
    isoDateCell: isoDateCell,
    deriveAisle: deriveAisle,
    deriveTotalMin: deriveTotalMin,
    deriveIngredientIds: deriveIngredientIds,
    lineId: lineId,
    mapRowToIngredient: mapRowToIngredient,
    ingredientToCells: ingredientToCells,
    mapRowToRecipe: mapRowToRecipe,
    recipeToCells: recipeToCells,
    mapRowToRecipeIngredient: mapRowToRecipeIngredient,
    recipeIngredientToCells: recipeIngredientToCells,
    mapRowToRecipeStep: mapRowToRecipeStep,
    recipeStepToCells: recipeStepToCells,
    mapRowToPantryItem: mapRowToPantryItem,
    mapRowToProduct: mapRowToProduct,
    productToCells: productToCells,
    pantryItemToCells: pantryItemToCells,
    mapRowToGroceryItem: mapRowToGroceryItem,
    groceryItemToCells: groceryItemToCells,
    mapRowToMealPlanEntry: mapRowToMealPlanEntry,
    mealPlanEntryToCells: mealPlanEntryToCells,
    parseLists: parseLists,
    listSpecs: listSpecs,
    mapRowToUser: mapRowToUser,
    mapRowToHistoryEntry: mapRowToHistoryEntry,
    historyEntryToCells: historyEntryToCells,
  }
}
