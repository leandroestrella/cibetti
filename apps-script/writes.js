/**
 * Cibetti — the gated API: sign-in, the kitchen read and every write
 * (framework-free).
 *
 * `handlePost(body, deps)` answers every POST. Like the public reads it never
 * touches SpreadsheetApp; Code.js hands it:
 *   deps.readTab(name)          a tab's values, header first ([] when missing)
 *   deps.writeTab(name, values) replace a tab's values, header first
 *   deps.verifyToken(idToken)   tokeninfo claims, or null
 *   deps.clientId               the OAUTH_CLIENT_ID script property
 *   deps.now                    a Date for this request
 *   deps.today                  ISO date in the sheet's timezone
 *   deps.withLock(fn)           runs fn holding the script lock
 *   deps.fetchImage(url)        an image link's bytes, base64, with its type
 *   deps.uploadImage(id, ...)   stores an image on the app's own host
 *
 * A write runs entirely in memory: the handler loads the tabs it needs, checks
 * the request (finite numbers, known ids, one pantry row per ingredient…),
 * changes the rows and queues History entries. Only when it returns without
 * throwing are the changed tabs and History written back, all inside the lock.
 * A rejected request writes nothing.
 *
 * The client computes quantities (matching, shortfalls, deductions) and sends
 * the resulting rows; the server only validates and stores them.
 */

/** Actions that change the sheet, and so take the lock. */
var WRITE_ACTIONS = [
  'savePantry', 'deletePantry', 'deductPantry', 'addGrocery', 'checkGrocery', 'uncheckGrocery', 'clearChecked',
  'saveIngredient', 'archiveIngredient', 'saveRecipe', 'archiveRecipe', 'toggleFavorite', 'saveRecipeImage',
  'savePlanEntry', 'deletePlanEntry', 'recordCooked',
]

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Routes a POST. Never throws: any failure becomes `{ ok: false, error }`.
 * @param {Object} body the parsed JSON body
 * @param {Object} deps see the file header
 * @return {Object} the response envelope
 */
function handlePost(body, deps) {
  try {
    var b = body || {}
    var action = b.action
    var isWrite = WRITE_ACTIONS.indexOf(action) !== -1
    if (action !== 'me' && action !== 'kitchen' && action !== 'history' && action !== 'validate' && !isWrite) {
      return { ok: false, error: 'unknown action: ' + action }
    }
    var who = authorize(b, deps)
    if (action === 'me') {
      return { ok: true, authorized: who.authorized, name: who.name, language: who.language, reason: who.reason }
    }
    if (!who.authorized) return { ok: false, error: 'not authorized: ' + who.reason }
    if (action === 'kitchen') return { ok: true, kitchen: readKitchen(deps.readTab) }
    if (action === 'history') {
      var page = readHistory(deps.readTab, b)
      return { ok: true, entries: page.entries, total: page.total, actors: page.actors }
    }
    if (action === 'validate') {
      return { ok: true, problems: validateTabs(deps.readTab), needsData: needsDataIngredientIds(deps.readTab) }
    }

    // Storing an image talks to two other hosts, which can take seconds; it
    // happens before the lock is taken so it never holds up another write.
    var work = action === 'saveRecipeImage' ? prepareRecipeImage_(b, deps) : b

    return deps.withLock(function () {
      var ctx = writeContext(deps, who)
      var result = WRITE_HANDLERS[action](work, ctx)
      commitWrites(ctx, deps)
      var out = { ok: true }
      for (var k in result) if (Object.prototype.hasOwnProperty.call(result, k)) out[k] = result[k]
      return out
    })
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) }
  }
}

/**
 * @param {Object} body
 * @param {Object} deps
 * @return {{authorized: boolean, email: string, name: string, language: string, reason: string}}
 */
function authorize(body, deps) {
  var token = body && body.idToken
  if (!token) return { authorized: false, email: '', name: '', language: '', reason: 'sign-in required' }
  var claims = deps.verifyToken(token)
  return evaluateUser(claims, deps.clientId, parseUsers(deps.readTab('Users')), Math.floor(deps.now.getTime() / 1000))
}

/**
 * Pantry, grocery list and meal plan, for a signed-in user.
 * @param {function(string): Array<Array<*>>} readTab
 * @return {{pantry: Object[], grocery: Object[], plan: Object[]}}
 */
function readKitchen(readTab) {
  var lists = parseLists(readTab('Lists'))
  return {
    pantry: mapRows(readTab('Pantry'), mapRowToPantryItem),
    grocery: mapRows(readTab('Grocery'), function (row, h) {
      return mapRowToGroceryItem(row, h, lists.categoryToAisle)
    }),
    plan: mapRows(readTab('MealPlan'), mapRowToMealPlanEntry).sort(function (a, b) {
      return a.date === b.date ? a.slot.localeCompare(b.slot) : a.date.localeCompare(b.date)
    }),
  }
}

/**
 * The History tab, newest first, one page at a time. The tab is append-only,
 * so the newest entry is its last row. `entity` and `actor` narrow the list
 * before paging; `actors` lists everyone who appears, for the filter.
 * @param {function(string): Array<Array<*>>} readTab
 * @param {{offset: (number|undefined), limit: (number|undefined), entity: (string|undefined), actor: (string|undefined)}} q
 * @return {{entries: Object[], total: number, actors: string[]}}
 */
function readHistory(readTab, q) {
  var all = mapRows(readTab('History'), mapRowToHistoryEntry).reverse()
  var actors = []
  all.forEach(function (e) { if (e.actor && actors.indexOf(e.actor) === -1) actors.push(e.actor) })
  var filtered = all.filter(function (e) {
    return (!q.entity || e.entity === q.entity) && (!q.actor || e.actor === q.actor)
  })
  var offset = Math.max(0, Math.floor(Number(q.offset) || 0))
  var limit = Math.min(200, Math.max(1, Math.floor(Number(q.limit) || 50)))
  return { entries: filtered.slice(offset, offset + limit), total: filtered.length, actors: actors.sort() }
}

// ---------------------------------------------------------------------------
// In-memory tables
// ---------------------------------------------------------------------------

/**
 * The per-request working set: tables loaded on first use, History entries
 * queued, and the caller's identity.
 * @param {Object} deps
 * @param {Object} who
 * @return {Object}
 */
function writeContext(deps, who) {
  var tables = {}
  return {
    actor: who.name,
    now: deps.now.toISOString(),
    today: deps.today,
    history: [],
    tables: tables,
    table: function (name) {
      if (!tables[name]) {
        var values = deps.readTab(name)
        var header = values.length ? values[0].slice() : headersFor(name)
        tables[name] = { name: name, header: header, h: indexHeaders(header), rows: values.slice(1).map(function (r) { return r.slice() }), dirty: false }
      }
      return tables[name]
    },
    log: function (change) {
      change.timestamp = this.now
      change.actor = this.actor
      var entry = historyEntry(change)
      if (entry) this.history.push(entry)
    },
  }
}

/**
 * Writes back every changed table, then appends the queued History rows.
 * @param {Object} ctx
 * @param {Object} deps
 */
function commitWrites(ctx, deps) {
  for (var name in ctx.tables) {
    if (!Object.prototype.hasOwnProperty.call(ctx.tables, name)) continue
    var t = ctx.tables[name]
    if (t.dirty) deps.writeTab(name, [t.header].concat(t.rows))
  }
  if (!ctx.history.length) return
  var history = ctx.table('History')
  for (var i = 0; i < ctx.history.length; i++) {
    history.rows.push(cellsToRow(historyEntryToCells(ctx.history[i]), history.header))
  }
  deps.writeTab('History', [history.header].concat(history.rows))
}

/** Every row of a table as [object, index] pairs, skipping rows the mapper drops. */
function rowsOf_(table, mapRow) {
  var out = []
  for (var i = 0; i < table.rows.length; i++) {
    var obj = mapRow(table.rows[i], table.h)
    if (obj) out.push({ obj: obj, index: i })
  }
  return out
}

/** Replaces (or, with index -1, appends) a row from a cells map, keeping unknown columns. */
function putRow_(table, index, cells) {
  if (index === -1) table.rows.push(cellsToRow(cells, table.header))
  else table.rows[index] = cellsToRow(cells, table.header, table.rows[index])
  table.dirty = true
}

/** Removes rows by index. */
function removeRows_(table, indexes) {
  if (!indexes.length) return
  var drop = {}
  for (var i = 0; i < indexes.length; i++) drop[indexes[i]] = true
  table.rows = table.rows.filter(function (_r, i) { return !drop[i] })
  table.dirty = true
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

/** The grouping key for a catalog or ad-hoc item; mirrors itemKey in web/src/lib/ingredients.ts. */
function itemKey(ingredientId, name) {
  if (ingredientId) return String(ingredientId)
  return '~' + String(name || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ').trim()
}

/** Throws unless `value` is a non-empty string after trimming. */
function requireText_(value, field) {
  var s = cellToString(value)
  if (!s) throw new Error(field + ' is required')
  return s
}

/** Unit codes from the unit table. */
function unitCodes_() {
  return UNIT_TABLE.map(function (u) { return u.code })
}

/**
 * A quantity from a request: a known unit, a finite amount (or null for vague
 * units, which always carry null).
 */
function requireQuantity_(q, field) {
  if (!q || typeof q !== 'object') throw new Error(field + ' is required')
  var unit = cellToString(q.unit).toLowerCase()
  if (unitCodes_().indexOf(unit) === -1) throw new Error(field + ' has an unknown unit: ' + q.unit)
  if (VAGUE_UNITS.indexOf(unit) !== -1) return { amount: null, unit: unit }
  if (q.amount === null || q.amount === undefined) return { amount: null, unit: unit }
  var n = numberCell(q.amount, field)
  return { amount: Math.max(0, n), unit: unit }
}

/** The ingredient ids on the catalog tab. */
function ingredientIds_(ctx) {
  return rowsOf_(ctx.table('Ingredients'), function (row, h) { return mapRowToIngredient(row, h, {}) })
    .map(function (r) { return r.obj.id })
}

/** Throws unless `id` is null or on the Ingredients tab. */
function requireKnownIngredient_(ctx, id, field) {
  if (id === null || id === undefined || id === '') return null
  var s = String(id)
  if (ingredientIds_(ctx).indexOf(s) === -1) throw new Error(field + ' is not in the catalog: ' + s)
  return s
}

/** The categoryToAisle map from the Lists tab. */
function categoryToAisle_(ctx) {
  var lists = ctx.table('Lists')
  return parseLists([lists.header].concat(lists.rows)).categoryToAisle
}

// ---------------------------------------------------------------------------
// Pantry
// ---------------------------------------------------------------------------

/** Finds the pantry row for an item key, or null. */
function findPantry_(ctx, key) {
  var rows = rowsOf_(ctx.table('Pantry'), mapRowToPantryItem)
  for (var i = 0; i < rows.length; i++) {
    if (itemKey(rows[i].obj.ingredientId, rows[i].obj.item) === key) return rows[i]
  }
  return null
}

/**
 * Upserts a pantry row keyed by ingredient (or normalized item name). An
 * existing row whose unit differs from the incoming one is replaced and logged
 * as an `overwrite`, since its amount could not be carried over.
 */
function upsertPantry_(ctx, incoming, action) {
  var item = {
    ingredientId: requireKnownIngredient_(ctx, incoming.ingredientId, 'ingredientId'),
    item: requireText_(incoming.item, 'item'),
    qty: requireQuantity_(incoming.qty, 'qty'),
    location: cellToString(incoming.location),
    opened: cellToString(incoming.opened),
    bestBefore: cellToString(incoming.bestBefore),
    lastBought: cellToString(incoming.lastBought),
    lowThreshold: incoming.lowThreshold === null || incoming.lowThreshold === undefined || incoming.lowThreshold === ''
      ? null : quantityCell(incoming.lowThreshold, 'lowThreshold'),
    needsReview: !!incoming.needsReview,
    notes: cellToString(incoming.notes),
  }
  var key = itemKey(item.ingredientId, item.item)
  var existing = findPantry_(ctx, key)
  var table = ctx.table('Pantry')
  putRow_(table, existing ? existing.index : -1, pantryItemToCells(item))
  var overwrite = existing && existing.obj.qty.unit && existing.obj.qty.unit !== item.qty.unit
  ctx.log({
    action: overwrite ? 'overwrite' : action,
    entity: 'pantry', entityId: item.ingredientId || item.item, label: item.item,
    before: existing ? existing.obj : null, after: item,
  })
  return item
}

var WRITE_HANDLERS = {}

/** { item: PantryItem } → { kitchen } */
WRITE_HANDLERS.savePantry = function (body, ctx) {
  if (!body.item) throw new Error('item is required')
  upsertPantry_(ctx, body.item)
  return { kitchen: kitchenFromContext_(ctx) }
}

/** { ingredientId, item } → { kitchen } */
WRITE_HANDLERS.deletePantry = function (body, ctx) {
  var existing = findPantry_(ctx, itemKey(body.ingredientId || null, body.item))
  if (!existing) throw new Error('no pantry row for ' + (body.ingredientId || body.item))
  removeRows_(ctx.table('Pantry'), [existing.index])
  ctx.log({ entity: 'pantry', entityId: existing.obj.ingredientId || existing.obj.item, label: existing.obj.item, before: existing.obj, after: null })
  return { kitchen: kitchenFromContext_(ctx) }
}

/**
 * { patches: [{ ingredientId, item, qty }] } → { kitchen }. Cook mode's
 * deduction: every patch must name a row already on the shelf, and only its
 * quantity changes. All of them are written together, or none is.
 */
WRITE_HANDLERS.deductPantry = function (body, ctx) {
  var patches = body.patches
  if (!Array.isArray(patches) || !patches.length) throw new Error('patches are required')
  for (var i = 0; i < patches.length; i++) {
    var patch = patches[i] || {}
    var existing = findPantry_(ctx, itemKey(patch.ingredientId || null, patch.item))
    if (!existing) throw new Error('no pantry row for ' + (patch.ingredientId || patch.item))
    var after = JSON.parse(JSON.stringify(existing.obj))
    after.qty = requireQuantity_(patch.qty, 'patches[' + i + '].qty')
    putRow_(ctx.table('Pantry'), existing.index, pantryItemToCells(after))
    ctx.log({ action: 'cooked', entity: 'pantry', entityId: after.ingredientId || after.item, label: after.item, before: existing.obj, after: after })
  }
  return { kitchen: kitchenFromContext_(ctx) }
}

// ---------------------------------------------------------------------------
// Grocery
// ---------------------------------------------------------------------------

/** Every grocery id ever used: rows on the list plus ids recorded in History. */
function usedGroceryIds_(ctx) {
  var ids = rowsOf_(ctx.table('Grocery'), function (row, h) { return mapRowToGroceryItem(row, h, {}) })
    .map(function (r) { return r.obj.id })
  var history = rowsOf_(ctx.table('History'), mapRowToHistoryEntry)
  for (var i = 0; i < history.length; i++) {
    if (history[i].obj.entity === 'grocery') ids.push(history[i].obj.entityId)
  }
  return ids.concat(ctx.history.filter(function (e) { return e.entity === 'grocery' }).map(function (e) { return e.entityId }))
}

/** Finds a grocery row by id, or throws. */
function findGrocery_(ctx, id) {
  var rows = rowsOf_(ctx.table('Grocery'), function (row, h) { return mapRowToGroceryItem(row, h, categoryToAisle_(ctx)) })
  for (var i = 0; i < rows.length; i++) if (rows[i].obj.id === id) return rows[i]
  throw new Error('no grocery row ' + id)
}

/** { lines: NewGroceryLine[] } → { items } */
WRITE_HANDLERS.addGrocery = function (body, ctx) {
  var lines = body.lines
  if (!Array.isArray(lines) || !lines.length) throw new Error('lines are required')
  var catalog = {}
  rowsOf_(ctx.table('Ingredients'), function (row, h) { return mapRowToIngredient(row, h, {}) })
    .forEach(function (r) { catalog[r.obj.id] = r.obj })
  var aisles = categoryToAisle_(ctx)
  var table = ctx.table('Grocery')
  var items = []
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i] || {}
    var ingredientId = requireKnownIngredient_(ctx, line.ingredientId, 'lines[' + i + '].ingredientId')
    var name = requireText_(line.item, 'lines[' + i + '].item')
    var qty = requireQuantity_(line.qty, 'lines[' + i + '].qty')
    var source = GROCERY_SOURCES.indexOf(line.source) === -1 ? 'manual' : line.source
    var key = itemKey(ingredientId, name)

    var open = rowsOf_(table, function (row, h) { return mapRowToGroceryItem(row, h, aisles) }).filter(function (r) {
      return !r.obj.checked && itemKey(r.obj.ingredientId, r.obj.item) === key
    })[0]
    if (open && open.obj.qty.unit === qty.unit && open.obj.qty.amount !== null && qty.amount !== null) {
      var merged = JSON.parse(JSON.stringify(open.obj))
      merged.qty = { amount: roundForStorage(open.obj.qty.amount + qty.amount), unit: qty.unit }
      putRow_(table, open.index, groceryItemToCells(merged, aisles))
      ctx.log({ entity: 'grocery', entityId: merged.id, label: merged.item, before: open.obj, after: merged })
      items.push(merged)
      continue
    }
    var category = ingredientId && catalog[ingredientId] ? catalog[ingredientId].category : ''
    var row = {
      id: mintGroceryId(ctx.today, usedGroceryIds_(ctx)),
      ingredientId: ingredientId, item: name, qty: qty,
      category: category, aisle: deriveAisle(category, aisles),
      source: source, sourceId: cellToString(line.sourceId),
      added: ctx.now, addedBy: ctx.actor,
      checked: false, checkedAt: '', boughtQty: null, notes: cellToString(line.notes),
    }
    putRow_(table, -1, groceryItemToCells(row, aisles))
    ctx.log({ entity: 'grocery', entityId: row.id, label: row.item, before: null, after: row })
    items.push(row)
  }
  return { items: items }
}

/** { id, bought: Quantity, pantry: {ingredientId, item, qty, lastBought?, needsReview?} } → { kitchen } */
WRITE_HANDLERS.checkGrocery = function (body, ctx) {
  var aisles = categoryToAisle_(ctx)
  var found = findGrocery_(ctx, body.id)
  var after = JSON.parse(JSON.stringify(found.obj))
  after.checked = true
  after.checkedAt = ctx.now
  after.boughtQty = requireQuantity_(body.bought, 'bought')
  putRow_(ctx.table('Grocery'), found.index, groceryItemToCells(after, aisles))
  ctx.log({ action: 'check', entity: 'grocery', entityId: after.id, label: after.item, before: found.obj, after: after })

  var patch = body.pantry
  if (patch) {
    var existing = findPantry_(ctx, itemKey(patch.ingredientId || null, patch.item))
    var base = existing ? existing.obj : { location: '', opened: '', bestBefore: '', lowThreshold: null, needsReview: false, notes: '' }
    var merged = JSON.parse(JSON.stringify(base))
    merged.ingredientId = patch.ingredientId || null
    merged.item = existing ? existing.obj.item : patch.item
    merged.qty = patch.qty
    if (patch.lastBought) merged.lastBought = patch.lastBought
    if (patch.needsReview !== undefined) merged.needsReview = patch.needsReview
    upsertPantry_(ctx, merged)
  }
  return { kitchen: kitchenFromContext_(ctx) }
}

/** { id } → { kitchen }. Leaves the pantry alone on purpose. */
WRITE_HANDLERS.uncheckGrocery = function (body, ctx) {
  var aisles = categoryToAisle_(ctx)
  var found = findGrocery_(ctx, body.id)
  var after = JSON.parse(JSON.stringify(found.obj))
  after.checked = false
  after.checkedAt = ''
  after.boughtQty = null
  putRow_(ctx.table('Grocery'), found.index, groceryItemToCells(after, aisles))
  ctx.log({ action: 'uncheck', entity: 'grocery', entityId: after.id, label: after.item, before: found.obj, after: after })
  return { kitchen: kitchenFromContext_(ctx) }
}

/** {} → { kitchen } */
WRITE_HANDLERS.clearChecked = function (_body, ctx) {
  var table = ctx.table('Grocery')
  var checked = rowsOf_(table, function (row, h) { return mapRowToGroceryItem(row, h, {}) }).filter(function (r) { return r.obj.checked })
  removeRows_(table, checked.map(function (r) { return r.index }))
  checked.forEach(function (r) {
    ctx.log({ entity: 'grocery', entityId: r.obj.id, label: r.obj.item, before: r.obj, after: null })
  })
  return { kitchen: kitchenFromContext_(ctx) }
}

// ---------------------------------------------------------------------------
// Ingredients
// ---------------------------------------------------------------------------

/** { ingredient: Ingredient } → { ingredient }. An empty id mints one from the English name. */
WRITE_HANDLERS.saveIngredient = function (body, ctx) {
  var input = body.ingredient
  if (!input) throw new Error('ingredient is required')
  var names = input.names || {}
  var en = requireText_(names.en, 'names.en')
  var unit = cellToString(input.defaultUnit).toLowerCase() || 'g'
  if (unitCodes_().indexOf(unit) === -1) throw new Error('defaultUnit is unknown: ' + input.defaultUnit)
  var table = ctx.table('Ingredients')
  var aisles = categoryToAisle_(ctx)
  var rows = rowsOf_(table, function (row, h) { return mapRowToIngredient(row, h, aisles) })
  var id = cellToString(input.id)
  var existing = null
  if (id) {
    existing = rows.filter(function (r) { return r.obj.id === id })[0] || null
    if (!existing) throw new Error('no ingredient ' + id + ' (leave id empty to create one)')
  } else {
    id = mintIngredientId(en, rows.map(function (r) { return r.obj.id }))
  }
  var aliases = []
  ;(input.aliases || []).forEach(function (a) {
    var s = cellToString(a)
    if (s && aliases.indexOf(s) === -1) aliases.push(s)
  })
  var category = cellToString(input.category)
  var ingredient = {
    id: id,
    names: { en: en, it: cellToString(names.it), es: cellToString(names.es) },
    aliases: aliases,
    category: category,
    aisle: deriveAisle(category, aisles),
    defaultUnit: unit,
    gramsPerPiece: nullableNumber_(input.gramsPerPiece, 'gramsPerPiece'),
    gramsPerMl: nullableNumber_(input.gramsPerMl, 'gramsPerMl'),
    staple: !!input.staple,
    notes: cellToString(input.notes),
    archived: existing ? existing.obj.archived : false,
  }
  putRow_(table, existing ? existing.index : -1, ingredientToCells(ingredient, aisles))
  ctx.log({ entity: 'ingredient', entityId: id, label: en, before: existing ? existing.obj : null, after: ingredient })
  return { ingredient: ingredient }
}

/** A conversion number: null when blank, positive and finite otherwise (0 means unknown, so it is refused). */
function nullableNumber_(v, field) {
  if (v === null || v === undefined || v === '') return null
  var n = numberCell(v, field)
  if (n <= 0) throw new Error(field + ' must be positive, or blank when unknown')
  return n
}

/** { id, archived = true } → { ingredient } */
WRITE_HANDLERS.archiveIngredient = function (body, ctx) {
  var aisles = categoryToAisle_(ctx)
  var table = ctx.table('Ingredients')
  var found = rowsOf_(table, function (row, h) { return mapRowToIngredient(row, h, aisles) })
    .filter(function (r) { return r.obj.id === body.id })[0]
  if (!found) throw new Error('no ingredient ' + body.id)
  var after = JSON.parse(JSON.stringify(found.obj))
  after.archived = body.archived === undefined ? true : !!body.archived
  putRow_(table, found.index, ingredientToCells(after, aisles))
  ctx.log({ action: after.archived ? 'archive' : 'unarchive', entity: 'ingredient', entityId: after.id, label: after.names.en, before: found.obj, after: after })
  return { ingredient: after }
}

// ---------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------

/** A recipe as History sees it: lines and steps flattened to readable text. */
function recipeForHistory_(card, lines, steps) {
  var copy = JSON.parse(JSON.stringify(card))
  copy.ingredients = (lines || []).map(function (l) { return historyText(l.qty) + ' ' + l.item })
  copy.steps = (steps || []).map(function (s) { return s.text })
  return copy
}

/** The recipe row with its lines and steps, from the working tables. */
function findRecipe_(ctx, id) {
  var recipes = ctx.table('Recipes')
  var card = rowsOf_(recipes, mapRowToRecipe).filter(function (r) { return r.obj.id === id })[0]
  if (!card) return null
  var lines = rowsOf_(ctx.table('RecipeIngredients'), mapRowToRecipeIngredient).filter(function (r) { return r.obj.recipeId === id })
  var steps = rowsOf_(ctx.table('RecipeSteps'), mapRowToRecipeStep).filter(function (r) { return r.obj.recipeId === id })
  return {
    card: card,
    lines: lines.sort(function (a, b) { return a.obj.sort - b.obj.sort }),
    steps: steps.sort(function (a, b) { return a.obj.step - b.obj.step }),
  }
}

/** The RecipeFull response for a recipe in the working tables. */
function recipeFromContext_(ctx, id) {
  var tabs = {}
  ;['Recipes', 'RecipeIngredients', 'RecipeSteps'].forEach(function (name) {
    var t = ctx.table(name)
    tabs[name] = [t.header].concat(t.rows)
  })
  return readRecipe(function (name) { return tabs[name] || [] }, id)
}

/**
 * { recipe: RecipeFull } → { recipe }. An empty id mints one; the card, its
 * lines and its steps are replaced together. Cook counts, favorite and archived
 * are kept from the sheet: they have their own actions.
 */
WRITE_HANDLERS.saveRecipe = function (body, ctx) {
  var input = body.recipe
  if (!input) throw new Error('recipe is required')
  var title = requireText_(input.title, 'title')
  var existingIds = rowsOf_(ctx.table('Recipes'), mapRowToRecipe).map(function (r) { return r.obj.id })
  var id = cellToString(input.id)
  var existing = null
  if (id) {
    existing = findRecipe_(ctx, id)
    if (!existing) throw new Error('no recipe ' + id + ' (leave id empty to create one)')
  } else {
    var lists = ctx.table('Lists')
    id = mintRecipeId(title, input.course, parseLists([lists.header].concat(lists.rows)).courseCodes, existingIds)
  }

  var lines = (input.ingredients || []).map(function (l, i) {
    return {
      recipeId: id,
      sort: i + 1,
      ingredientId: requireKnownIngredient_(ctx, l.ingredientId, 'ingredients[' + i + '].ingredientId'),
      item: requireText_(l.item, 'ingredients[' + i + '].item'),
      qty: requireQuantity_(l.qty, 'ingredients[' + i + '].qty'),
      prepNote: cellToString(l.prepNote),
      optional: !!l.optional,
      group: cellToString(l.group),
    }
  })
  var steps = (input.steps || []).map(function (s, i) {
    return {
      recipeId: id,
      step: i + 1,
      text: requireText_(s.text, 'steps[' + i + '].text'),
      minutes: s.minutes === null || s.minutes === undefined || s.minutes === '' ? null : quantityCell(s.minutes, 'steps[' + i + '].minutes'),
      timer: !!s.timer,
      group: cellToString(s.group),
    }
  })
  var servings = numberCell(input.servings, 'servings')
  if (servings === '' || servings <= 0) throw new Error('servings must be a positive number')
  var keep = existing ? existing.card.obj : { timesCooked: 0, lastCooked: '', favorite: false, archived: false }
  var card = {
    id: id, title: title,
    course: cellToString(input.course), cuisine: cellToString(input.cuisine),
    servings: servings,
    prepMin: input.prepMin, cookMin: input.cookMin, restMin: input.restMin,
    difficulty: input.difficulty, tags: input.tags || [], language: input.language,
    source: input.source, sourceUrl: input.sourceUrl, imageUrl: input.imageUrl,
    summary: input.summary, notes: input.notes,
    timesCooked: keep.timesCooked, lastCooked: keep.lastCooked, favorite: keep.favorite, archived: keep.archived,
  }

  var recipes = ctx.table('Recipes')
  putRow_(recipes, existing ? existing.card.index : -1, recipeToCells(card, lines))
  var lineTable = ctx.table('RecipeIngredients')
  removeRows_(lineTable, existing ? existing.lines.map(function (r) { return r.index }) : [])
  lines.forEach(function (l) { putRow_(lineTable, -1, recipeIngredientToCells(l)) })
  var stepTable = ctx.table('RecipeSteps')
  removeRows_(stepTable, existing ? existing.steps.map(function (r) { return r.index }) : [])
  steps.forEach(function (s) { putRow_(stepTable, -1, recipeStepToCells(s)) })

  var saved = recipeFromContext_(ctx, id)
  ctx.log({
    entity: 'recipe', entityId: id, label: title,
    before: existing ? recipeForHistory_(existing.card.obj, existing.lines.map(function (r) { return r.obj }), existing.steps.map(function (r) { return r.obj })) : null,
    after: recipeForHistory_(saved, saved.ingredients, saved.steps),
  })
  return { recipe: saved }
}

/** Applies a change to one recipe card and logs it. */
function updateRecipeCard_(ctx, id, action, change) {
  var found = findRecipe_(ctx, id)
  if (!found) throw new Error('no recipe ' + id)
  var before = found.card.obj
  var after = JSON.parse(JSON.stringify(before))
  change(after)
  putRow_(ctx.table('Recipes'), found.card.index, recipeToCells(after, found.lines.map(function (r) { return r.obj })))
  ctx.log({ action: action, entity: 'recipe', entityId: id, label: after.title, before: before, after: after })
  return recipeFromContext_(ctx, id)
}

/** { id, archived = true } → { recipe } */
WRITE_HANDLERS.archiveRecipe = function (body, ctx) {
  var archived = body.archived === undefined ? true : !!body.archived
  return { recipe: updateRecipeCard_(ctx, body.id, archived ? 'archive' : 'unarchive', function (r) { r.archived = archived }) }
}

/** { id, favorite? } → { recipe }. Without `favorite`, flips it. */
WRITE_HANDLERS.toggleFavorite = function (body, ctx) {
  return {
    recipe: updateRecipeCard_(ctx, body.id, 'favorite', function (r) {
      r.favorite = body.favorite === undefined ? !r.favorite : !!body.favorite
    }),
  }
}

/**
 * Smallest believable photo, in bytes. A link that answers with an error page,
 * a placeholder or a tracking pixel is smaller than this, and storing it would
 * replace a working image with a blank one.
 */
var MIN_IMAGE_BYTES = 1024

/** Filenames on the image host are the recipe id, so ids that can't be one are refused. */
var SAFE_IMAGE_ID = /^[A-Za-z0-9._-]{1,64}$/

/**
 * Puts a recipe's photo on the app's own host and returns what the write needs:
 * `{ id, imageUrl }`. Called BEFORE the lock (see `handlePost`), because
 * fetching a link and uploading to the host are two requests to other machines.
 *
 * The photo is either sent by the browser as base64 (`image`, from the camera
 * or the device) or fetched from a link found elsewhere (`url`). A link is
 * checked for being an image at all — a site that answers 404 with an HTML page
 * must not become a recipe's photo.
 *
 * @param {{id: string, image: (string|undefined), contentType: (string|undefined), url: (string|undefined)}} body
 * @param {Object} deps
 * @return {{id: string, imageUrl: string}}
 */
function prepareRecipeImage_(body, deps) {
  var id = cellToString(body.id)
  if (!id) throw new Error('recipe id is required')
  if (!SAFE_IMAGE_ID.test(id)) throw new Error('bad recipe id: ' + id)
  // Checked here so a recipe that does not exist costs no upload. The tab is
  // read once per request, so the write's own check reuses these values.
  if (!recipeExists_(deps.readTab, id)) throw new Error('no recipe ' + id)

  // A data URL is accepted as well as bare base64: it is what a browser hands
  // out, and stripping it here is cheaper than a mistake per caller.
  var image = cellToString(body.image).replace(/^data:[^,]*,/, '')
  var contentType = cellToString(body.contentType) || 'image/jpeg'
  if (!image) {
    var url = cellToString(body.url)
    if (!url) throw new Error('provide an image or a link to one')
    if (!/^https?:\/\//i.test(url)) throw new Error('the image link must start with http')
    var got = deps.fetchImage(url)
    // Sites behind bot protection (Akamai, Cloudflare…) show their images to a
    // browser and refuse every server, Google's included. Nothing here can get
    // past that, so the message says what does work instead.
    if (got && (got.status === 401 || got.status === 403)) {
      throw new Error('that site only shows its images to browsers (HTTP ' + got.status + '): save the picture to your device and use "upload a photo" instead')
    }
    if (!got || got.status !== 200) throw new Error('could not fetch that image (HTTP ' + ((got && got.status) || '?') + ')')
    if (cellToString(got.contentType).indexOf('image/') !== 0) {
      throw new Error('that link is not an image (' + (cellToString(got.contentType) || 'no type') + ')')
    }
    if (!(got.bytes >= MIN_IMAGE_BYTES)) throw new Error('that image looks empty')
    image = got.image
    contentType = got.contentType
  }

  var stored = deps.uploadImage(id, image, contentType)
  if (!stored || !stored.ok || !stored.url) {
    throw new Error('the image host refused it: ' + ((stored && stored.error) || 'unknown'))
  }
  // Cache-buster: the file is named after the recipe, so a replacement photo
  // lands on the same url and would otherwise keep showing the old one.
  return { id: id, imageUrl: stored.url + (stored.url.indexOf('?') === -1 ? '?' : '&') + 'v=' + deps.now.getTime() }
}

/** Whether the Recipes tab has a row with this id. */
function recipeExists_(readTab, id) {
  return mapRows(readTab('Recipes'), mapRowToRecipe).some(function (r) { return r.id === id })
}

/** { id, imageUrl } → { recipe }, after `prepareRecipeImage_` has stored the file. */
WRITE_HANDLERS.saveRecipeImage = function (body, ctx) {
  return {
    recipe: updateRecipeCard_(ctx, body.id, 'image', function (r) { r.imageUrl = body.imageUrl }),
  }
}

// ---------------------------------------------------------------------------
// Meal plan
// ---------------------------------------------------------------------------

/** Finds the plan row for (date, slot), or null. */
function findPlan_(ctx, date, slot) {
  return rowsOf_(ctx.table('MealPlan'), mapRowToMealPlanEntry).filter(function (r) {
    return r.obj.date === date && r.obj.slot === slot
  })[0] || null
}

/** { entry: MealPlanEntry } → { kitchen }. Keyed by (date, slot). */
WRITE_HANDLERS.savePlanEntry = function (body, ctx) {
  var input = body.entry
  if (!input) throw new Error('entry is required')
  var date = isoDateCell(input.date, 'date')
  var slot = requireText_(input.slot, 'slot')
  var recipeId = cellToString(input.recipeId) || null
  var title = cellToString(input.title)
  if (recipeId) {
    var recipe = findRecipe_(ctx, recipeId)
    if (!recipe) throw new Error('no recipe ' + recipeId)
    if (!title) title = recipe.card.obj.title
  }
  if (!recipeId && !title) throw new Error('a plan entry needs a recipe or a title')
  var existing = findPlan_(ctx, date, slot)
  var entry = {
    date: date, slot: slot, recipeId: recipeId, title: title,
    servings: input.servings === null || input.servings === undefined || input.servings === '' ? null : quantityCell(input.servings, 'servings'),
    note: cellToString(input.note),
    status: MEAL_STATUSES.indexOf(input.status) === -1 ? 'planned' : input.status,
    addedBy: existing ? existing.obj.addedBy : ctx.actor,
  }
  putRow_(ctx.table('MealPlan'), existing ? existing.index : -1, mealPlanEntryToCells(entry))
  ctx.log({ entity: 'plan', entityId: date + ' ' + slot, label: title, before: existing ? existing.obj : null, after: entry })
  return { kitchen: kitchenFromContext_(ctx) }
}

/** { date, slot } → { kitchen } */
WRITE_HANDLERS.deletePlanEntry = function (body, ctx) {
  var existing = findPlan_(ctx, cellToString(body.date), cellToString(body.slot))
  if (!existing) throw new Error('no plan entry for ' + body.date + ' ' + body.slot)
  removeRows_(ctx.table('MealPlan'), [existing.index])
  ctx.log({ entity: 'plan', entityId: existing.obj.date + ' ' + existing.obj.slot, label: existing.obj.title, before: existing.obj, after: null })
  return { kitchen: kitchenFromContext_(ctx) }
}

/**
 * { recipeId, date?, slot? } → { recipe, kitchen }. Counts a cook and dates it
 * today; with a date and slot, marks that plan entry cooked too. Pantry
 * deduction is separate and opt-in: the client sends savePantry for it.
 */
WRITE_HANDLERS.recordCooked = function (body, ctx) {
  var recipe = updateRecipeCard_(ctx, body.recipeId, 'cooked', function (r) {
    r.timesCooked = (r.timesCooked || 0) + 1
    r.lastCooked = ctx.today
  })
  if (body.date && body.slot) {
    var plan = findPlan_(ctx, cellToString(body.date), cellToString(body.slot))
    if (plan && plan.obj.status !== 'cooked') {
      var after = JSON.parse(JSON.stringify(plan.obj))
      after.status = 'cooked'
      putRow_(ctx.table('MealPlan'), plan.index, mealPlanEntryToCells(after))
      ctx.log({ action: 'cooked', entity: 'plan', entityId: after.date + ' ' + after.slot, label: after.title, before: plan.obj, after: after })
    }
  }
  return { recipe: recipe, kitchen: kitchenFromContext_(ctx) }
}

/** The kitchen as it will be once this request's changes are written. */
function kitchenFromContext_(ctx) {
  var tabs = {}
  ;['Lists', 'Pantry', 'Grocery', 'MealPlan'].forEach(function (name) {
    var t = ctx.table(name)
    tabs[name] = [t.header].concat(t.rows)
  })
  return readKitchen(function (name) { return tabs[name] || [] })
}
