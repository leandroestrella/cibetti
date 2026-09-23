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
 *   deps.fetchPage(url)         another site's page: status, type and HTML
 *   deps.askModel(system, user) the AI model's raw reply (importer.js)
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

/** Gated actions that read or write nothing on the sheet: starting a recipe from a link or text (importer.js). */
var IMPORT_ACTIONS = ['readRecipePage', 'importRecipe']

/** Actions that change the sheet, and so take the lock. */
var WRITE_ACTIONS = [
  'savePantry', 'deletePantry', 'deductPantry', 'addGrocery', 'checkGrocery', 'uncheckGrocery', 'clearChecked',
  'saveIngredient', 'archiveIngredient', 'saveRecipe', 'archiveRecipe', 'deleteRecipe', 'toggleFavorite', 'saveRecipeImage',
  'savePlanEntry', 'deletePlanEntry', 'recordCooked', 'saveTerm', 'deleteTerm', 'saveLanguage',
  'saveProduct', 'archiveProduct', 'saveProductImage',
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
    var isImport = IMPORT_ACTIONS.indexOf(action) !== -1
    if (action !== 'me' && action !== 'kitchen' && action !== 'history' && action !== 'validate' && !isWrite && !isImport) {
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
    if (action === 'readRecipePage') {
      var read = handleReadRecipePage(b, deps)
      return { ok: true, source: read.source, kind: read.kind, imageUrl: read.imageUrl }
    }
    if (action === 'importRecipe') {
      var imported = handleImportRecipe(b, deps)
      return { ok: true, reply: imported.reply, kind: imported.kind, imageUrl: imported.imageUrl }
    }

    // Storing an image talks to two other hosts, which can take seconds; it
    // happens before the lock is taken so it never holds up another write.
    var work = action === 'saveRecipeImage' ? prepareRecipeImage_(b, deps)
      : action === 'saveProductImage' ? prepareProductImage_(b, deps)
        : b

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
 * Pantry, grocery list, meal plan and saved products, for a signed-in user.
 * @param {function(string): Array<Array<*>>} readTab
 * @return {{pantry: Object[], grocery: Object[], plan: Object[], products: Object[]}}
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
    // A sheet set up before products existed has no tab yet: that reads as none.
    products: mapRows(readTab('Products'), mapRowToProduct),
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
    // Only `saveLanguage` uses this, to find the caller's own row on the Users
    // tab. It is never written to a sheet, and never leaves in a response.
    email: who.email,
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

/** A web link (http or https), trimmed. */
function requireWebUrl_(value, field) {
  var s = requireText_(value, field)
  if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(s)) throw new Error(field + ' must be a web link starting with http:// or https://')
  return s
}

/**
 * Adds a header the table doesn't have yet at the end, padding every row, so a
 * sheet set up before the column existed takes the new value instead of
 * silently dropping it. Running `setupSheets` does the same, with formatting.
 */
function ensureColumn_(table, name) {
  if (table.h[name] !== undefined) return
  table.header.push(name)
  table.h = indexHeaders(table.header)
  table.rows = table.rows.map(function (r) {
    var row = r.slice()
    while (row.length < table.header.length) row.push('')
    return row
  })
  table.dirty = true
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
 *
 * A bookmark (`bookmark: true`) is a recipe that lives on another site: it
 * needs a web link in `sourceUrl`, has no lines or steps, and servings are
 * optional. Saving it with `bookmark: false` and its lines turns it into a
 * recipe, keeping its id.
 */
WRITE_HANDLERS.saveRecipe = function (body, ctx) {
  var input = body.recipe
  if (!input) throw new Error('recipe is required')
  var title = requireText_(input.title, 'title')
  var bookmark = !!input.bookmark
  if (bookmark) {
    requireWebUrl_(input.sourceUrl, 'sourceUrl')
    if ((input.ingredients || []).length || (input.steps || []).length) {
      throw new Error('a bookmark has no ingredients or steps: save it as a recipe instead')
    }
  }
  var existingIds = usedRecipeIds_(ctx)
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
  if (bookmark && servings !== '' && servings <= 0) servings = ''
  if (!bookmark && (servings === '' || servings <= 0)) throw new Error('servings must be a positive number')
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
    bookmark: bookmark,
  }

  var recipes = ctx.table('Recipes')
  if (bookmark) ensureColumn_(recipes, COLUMNS.Recipes.bookmark)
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

/**
 * Every recipe id the sheet has used: the ones on it, and the deleted ones
 * History remembers. Minting past all of them means a deleted recipe's number
 * is never given to another, so an old shared link can't open the wrong dish.
 */
function usedRecipeIds_(ctx) {
  var ids = rowsOf_(ctx.table('Recipes'), mapRowToRecipe).map(function (r) { return r.obj.id })
  rowsOf_(ctx.table('History'), mapRowToHistoryEntry).forEach(function (r) {
    if (r.obj.entity === 'recipe') ids.push(r.obj.entityId)
  })
  return ids
}

/**
 * { id } → { id }. Deletes a recipe for good: its card, lines and steps. A
 * recipe still on a planned meal is refused, so the plan never points at
 * nothing; a meal already cooked keeps its own title and doesn't count. History
 * keeps the whole recipe as its "before", which is the way back.
 */
WRITE_HANDLERS.deleteRecipe = function (body, ctx) {
  var id = cellToString(body.id)
  var found = findRecipe_(ctx, id)
  if (!found) throw new Error('no recipe ' + id)
  var planned = rowsOf_(ctx.table('MealPlan'), mapRowToMealPlanEntry).filter(function (r) {
    return r.obj.recipeId === id && r.obj.status !== 'cooked'
  })
  if (planned.length) {
    throw new Error('recipe in use: ' + planned.length + ' planned meal(s); take it off the plan first')
  }
  var before = recipeFromContext_(ctx, id)
  removeRows_(ctx.table('Recipes'), [found.card.index])
  removeRows_(ctx.table('RecipeIngredients'), found.lines.map(function (r) { return r.index }))
  removeRows_(ctx.table('RecipeSteps'), found.steps.map(function (r) { return r.index }))
  ctx.log({ action: 'delete', entity: 'recipe', entityId: id, label: before.title, before: recipeForHistory_(before, before.ingredients, before.steps), after: null })
  return { id: id }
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
  return storeImage_(id, body, deps)
}

/**
 * The same for a product's photo, stored under the product's id (`PRD-004`),
 * which can never be a recipe id.
 * @param {{id: string, image: (string|undefined), contentType: (string|undefined), url: (string|undefined)}} body
 * @param {Object} deps
 * @return {{id: string, imageUrl: string}}
 */
function prepareProductImage_(body, deps) {
  var id = cellToString(body.id)
  if (!id) throw new Error('product id is required')
  if (!SAFE_IMAGE_ID.test(id)) throw new Error('bad product id: ' + id)
  if (!mapRows(deps.readTab('Products'), mapRowToProduct).some(function (p) { return p.id === id })) {
    throw new Error('no product ' + id)
  }
  return storeImage_(id, body, deps)
}

/**
 * Fetches (when given a link) and stores one photo under `id`.
 * @param {string} id
 * @param {Object} body
 * @param {Object} deps
 * @return {{id: string, imageUrl: string}}
 */
function storeImage_(id, body, deps) {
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

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

/**
 * Every product id the sheet has used, archived and deleted ones included (the
 * latter through History), so a number is never handed out twice.
 */
function usedProductIds_(ctx) {
  var ids = rowsOf_(ctx.table('Products'), mapRowToProduct).map(function (r) { return r.obj.id })
  rowsOf_(ctx.table('History'), mapRowToHistoryEntry).forEach(function (r) {
    if (r.obj.entity === 'product') ids.push(r.obj.entityId)
  })
  return ids
}

/** The next `PRD-NNN` after every id used so far. */
function mintProductId_(used) {
  var max = 0
  used.forEach(function (id) {
    var m = /^PRD-(\d+)$/.exec(String(id || ''))
    if (m) max = Math.max(max, Number(m[1]))
  })
  return 'PRD-' + String(max + 1).padStart(3, '0')
}

/** Finds a product row by id, or null. */
function findProduct_(ctx, id) {
  return rowsOf_(ctx.table('Products'), mapRowToProduct).filter(function (r) { return r.obj.id === id })[0] || null
}

/**
 * { product } → { product, kitchen }. An empty id mints one. A product is always
 * a kind of some catalog ingredient ("red wine"): that link is what puts it on
 * the ingredient and next to the shopping list's row, so it is required.
 * Archived is kept from the sheet: it has its own action. A sheet set up before
 * products existed gets the tab with its first save.
 */
WRITE_HANDLERS.saveProduct = function (body, ctx) {
  var input = body.product
  if (!input) throw new Error('product is required')
  var name = requireText_(input.name, 'name')
  var ingredientId = requireKnownIngredient_(ctx, input.ingredientId, 'ingredientId')
  if (!ingredientId) throw new Error('ingredientId is required: pick the ingredient this product is a kind of')
  var link = cellToString(input.link)
  if (link) requireWebUrl_(link, 'link')
  var id = cellToString(input.id)
  var existing = null
  if (id) {
    existing = findProduct_(ctx, id)
    if (!existing) throw new Error('no product ' + id + ' (leave id empty to create one)')
  } else {
    id = mintProductId_(usedProductIds_(ctx))
  }
  var product = {
    id: id,
    name: name,
    brand: cellToString(input.brand),
    ingredientId: ingredientId,
    verdict: oneOf(input.verdict, PRODUCT_VERDICTS, 'liked'),
    shop: cellToString(input.shop),
    price: cellToString(input.price),
    notes: cellToString(input.notes),
    imageUrl: cellToString(input.imageUrl),
    link: link,
    archived: existing ? existing.obj.archived : false,
  }
  putRow_(ctx.table('Products'), existing ? existing.index : -1, productToCells(product))
  ctx.log({ entity: 'product', entityId: id, label: name, before: existing ? existing.obj : null, after: product })
  return { product: product, kitchen: kitchenFromContext_(ctx) }
}

/** Applies a change to one product and logs it. */
function updateProduct_(ctx, id, action, change) {
  var found = findProduct_(ctx, cellToString(id))
  if (!found) throw new Error('no product ' + id)
  var after = JSON.parse(JSON.stringify(found.obj))
  change(after)
  putRow_(ctx.table('Products'), found.index, productToCells(after))
  ctx.log({ action: action, entity: 'product', entityId: after.id, label: after.name, before: found.obj, after: after })
  return { product: after, kitchen: kitchenFromContext_(ctx) }
}

/** { id, archived = true } → { product, kitchen } */
WRITE_HANDLERS.archiveProduct = function (body, ctx) {
  var archived = body.archived === undefined ? true : !!body.archived
  return updateProduct_(ctx, body.id, archived ? 'archive' : 'unarchive', function (p) { p.archived = archived })
}

/** { id, imageUrl } → { product, kitchen }, after `prepareProductImage_` has stored the file. */
WRITE_HANDLERS.saveProductImage = function (body, ctx) {
  return updateProduct_(ctx, body.id, 'image', function (p) { p.imageUrl = body.imageUrl })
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
  ;['Lists', 'Pantry', 'Grocery', 'MealPlan', 'Products'].forEach(function (name) {
    var t = ctx.table(name)
    tabs[name] = [t.header].concat(t.rows)
  })
  return readKitchen(function (name) { return tabs[name] || [] })
}

// ---------------------------------------------------------------------------
// Lists and the signed-in account
// ---------------------------------------------------------------------------

/**
 * The column indexes one term of `spec` occupies on a row: its English name,
 * its translations, and the cells paired with it (a category's aisle, a
 * course's code). Columns the tab doesn't have are skipped.
 * @param {Object} table from ctx.table('Lists')
 * @param {{column: string, localized: boolean, paired: string[]}} spec
 * @return {number[]}
 */
function termColumns_(table, spec) {
  var idx = []
  var push = function (i) { if (i !== undefined && idx.indexOf(i) === -1) idx.push(i) }
  push(table.h[spec.column])
  if (spec.localized) {
    var langCols = localizedColumns_(table.h, spec.column)
    for (var lang in langCols) {
      if (Object.prototype.hasOwnProperty.call(langCols, lang)) push(langCols[lang])
    }
  }
  for (var p = 0; p < spec.paired.length; p++) push(table.h[spec.paired[p]])
  return idx
}

/**
 * One row's term for `spec`, as the shape saveTerm logs and writes back, or
 * null when that row holds no term for this list.
 * @param {Array<*>} row
 * @param {Object} table
 * @param {string} key the list's name in the Lists shape
 * @param {Object} spec
 * @return {Object|null}
 */
function listTermOf_(row, table, key, spec) {
  var L = COLUMNS.Lists
  var name = cellToString(cell(row, table.h, spec.column))
  if (!name) return null
  var names = { en: name, it: '', es: '' }
  if (spec.localized) {
    var langCols = localizedColumns_(table.h, spec.column)
    for (var l = 0; l < LANG_CODES.length; l++) {
      var lang = LANG_CODES[l]
      if (lang !== 'en' && langCols[lang] !== undefined) names[lang] = cellToString(row[langCols[lang]])
    }
  }
  return {
    list: key,
    name: name,
    names: names,
    aisle: key === 'categories' ? cellToString(cell(row, table.h, L.aisle)) : '',
    aisleOrder: key === 'categories' ? parseNumber(cell(row, table.h, L.aisleOrder)) : null,
    courseCode: key === 'courses' ? cellToString(cell(row, table.h, L.courseCode)).toUpperCase() : '',
  }
}

/**
 * The row already holding this term, matched case-insensitively so a second
 * "Dessert" updates "dessert" instead of sitting beside it.
 * @return {{obj: Object, index: number}|null}
 */
function findTerm_(table, key, spec, name) {
  var wanted = name.toLowerCase()
  for (var r = 0; r < table.rows.length; r++) {
    var term = listTermOf_(table.rows[r], table, key, spec)
    if (term && term.name.toLowerCase() === wanted) return { obj: term, index: r }
  }
  return null
}

/**
 * Where a new term goes: the first row with every one of this list's cells
 * empty — the tab is columns of different lengths, so there are usually plenty
 * — or -1 to append a row. Requiring the paired cells to be empty too keeps a
 * new category off the row that places some other category's aisle.
 * @return {number}
 */
function blankTermRow_(table, spec) {
  var idx = termColumns_(table, spec)
  for (var r = 0; r < table.rows.length; r++) {
    var free = true
    for (var c = 0; c < idx.length; c++) {
      if (cellToString(table.rows[r][idx[c]])) { free = false; break }
    }
    if (free) return r
  }
  return -1
}

/** A term as cells, keyed by header name; translations only for a localized list. */
function termToCells_(term, table, spec) {
  var L = COLUMNS.Lists
  var cells = {}
  cells[spec.column] = term.name
  if (spec.localized) {
    for (var l = 0; l < LANG_CODES.length; l++) {
      var lang = LANG_CODES[l]
      if (lang === 'en') continue
      var header = spec.column + ' (' + lang + ')'
      if (table.h[header] !== undefined) cells[header] = term.names[lang] || ''
    }
  }
  if (term.list === 'categories') {
    cells[L.aisle] = term.aisle
    cells[L.aisleOrder] = term.aisleOrder === null ? '' : term.aisleOrder
  }
  if (term.list === 'courses') cells[L.courseCode] = term.courseCode
  return cells
}

/** The Lists tab as it will read once this request's changes are written. */
function listsFromContext_(ctx) {
  var t = ctx.table('Lists')
  return parseLists([t.header].concat(t.rows))
}

/**
 * { list, name, names, aisle, aisleOrder, courseCode } → { lists }
 *
 * Adds a term to one of the `Lists` vocabularies, or updates the one already
 * there. The English name is what every other tab stores, so it is the key a
 * term is found by and the one thing a save never rewrites: renaming it here
 * would leave the rows that use it pointing at a word the list no longer has
 * (the way to rename is to add the new term, move the rows, then drop the old
 * one with deleteTerm). What a save does change is the translations and the
 * paired cells.
 */
WRITE_HANDLERS.saveTerm = function (body, ctx) {
  var specs = listSpecs()
  var key = cellToString(body.list)
  if (!Object.prototype.hasOwnProperty.call(specs, key)) throw new Error('unknown list: ' + body.list)
  var spec = specs[key]
  var table = ctx.table('Lists')
  if (table.h[spec.column] === undefined) throw new Error('the Lists tab has no ' + spec.column + ' column')

  var name = requireText_(body.name, 'name')
  var existing = findTerm_(table, key, spec, name)
  var term = {
    list: key,
    // An existing term keeps the spelling the other tabs already store.
    name: existing ? existing.obj.name : name,
    names: { en: existing ? existing.obj.name : name, it: '', es: '' },
    aisle: '',
    aisleOrder: null,
    courseCode: '',
  }
  if (spec.localized) {
    var given = body.names || {}
    for (var l = 0; l < LANG_CODES.length; l++) {
      var lang = LANG_CODES[l]
      if (lang !== 'en') term.names[lang] = cellToString(given[lang])
    }
  }

  if (key === 'categories') {
    term.aisle = requireText_(body.aisle, 'aisle')
    // Every aisle needs a position, or shopping mode can't sort the walk round
    // the shop. One already placed lends its own; a new one has to say.
    var placed = listsFromContext_(ctx).aisleOrder
    if (body.aisleOrder === null || body.aisleOrder === undefined || body.aisleOrder === '') {
      if (!Object.prototype.hasOwnProperty.call(placed, term.aisle)) {
        throw new Error('aisleOrder is required for a new aisle: ' + term.aisle)
      }
      term.aisleOrder = placed[term.aisle]
    } else {
      term.aisleOrder = numberCell(body.aisleOrder, 'aisleOrder')
    }
  }

  if (key === 'courses') {
    term.courseCode = requireText_(body.courseCode, 'courseCode').toUpperCase()
    if (!/^[A-Z]{3}$/.test(term.courseCode)) {
      throw new Error('courseCode must be three letters, got: ' + body.courseCode)
    }
    // Recipe ids open with this code and are minted once, so two courses
    // sharing one would file their recipes together for good.
    var codes = listsFromContext_(ctx).courseCodes
    for (var course in codes) {
      if (!Object.prototype.hasOwnProperty.call(codes, course)) continue
      if (codes[course] === term.courseCode && course !== term.name) {
        throw new Error('courseCode ' + term.courseCode + ' already belongs to ' + course)
      }
    }
  }

  putRow_(table, existing ? existing.index : blankTermRow_(table, spec), termToCells_(term, table, spec))
  ctx.log({
    entity: 'list', entityId: key + ':' + term.name, label: term.name,
    before: existing ? existing.obj : null, after: term,
  })
  return { lists: listsFromContext_(ctx) }
}

/**
 * Where each list's terms are used: the tab, the column, and whether the cell
 * holds several terms (a recipe's tags). An archived ingredient is gone from
 * the app, so it doesn't hold a category; an archived recipe can still be
 * opened and changed, so it does hold its course, cuisine and tags.
 */
function termUses_() {
  return {
    categories: [
      { tab: 'Ingredients', column: COLUMNS.Ingredients.category, skipArchived: true },
      { tab: 'Grocery', column: COLUMNS.Grocery.category },
    ],
    courses: [{ tab: 'Recipes', column: COLUMNS.Recipes.course }],
    cuisines: [{ tab: 'Recipes', column: COLUMNS.Recipes.cuisine }],
    tags: [{ tab: 'Recipes', column: COLUMNS.Recipes.tags, multi: true }],
    slots: [{ tab: 'MealPlan', column: COLUMNS.MealPlan.slot }],
    locations: [{ tab: 'Pantry', column: COLUMNS.Pantry.location }],
  }
}

/**
 * How many rows of each tab still use a term, matched case-insensitively,
 * keyed by tab. Tabs where it isn't used are left out.
 * @return {Object<string, number>}
 */
function termUsage_(ctx, key, name) {
  var wanted = name.toLowerCase()
  var uses = termUses_()[key] || []
  var out = {}
  for (var u = 0; u < uses.length; u++) {
    var use = uses[u]
    var table = ctx.table(use.tab)
    if (table.h[use.column] === undefined) continue
    var count = 0
    for (var r = 0; r < table.rows.length; r++) {
      var row = table.rows[r]
      if (use.skipArchived && parseBool(cell(row, table.h, COLUMNS.Ingredients.archived))) continue
      var value = cellToString(row[table.h[use.column]])
      var words = use.multi ? splitMulti(value) : [value]
      for (var w = 0; w < words.length; w++) {
        if (words[w].toLowerCase() === wanted) { count++; break }
      }
    }
    if (count) out[use.tab] = (out[use.tab] || 0) + count
  }
  return out
}

/**
 * { list, name } → { lists }
 *
 * Drops a term from its list: the last step of a rename (add the new term,
 * move the rows over, then drop the old one). A term some row still uses is
 * refused, with the count per tab, so no recipe, ingredient, pantry, grocery
 * or plan row is left holding a word the list no longer has. The Lists tab is
 * columns of different lengths, so only this list's cells on the term's row
 * are cleared — a category's aisle and aisle order with it — and the other
 * lists sharing the row keep theirs. A term already gone is not an error, so
 * a retried request lands once.
 */
WRITE_HANDLERS.deleteTerm = function (body, ctx) {
  var L = COLUMNS.Lists
  var specs = listSpecs()
  var key = cellToString(body.list)
  if (!Object.prototype.hasOwnProperty.call(specs, key)) throw new Error('unknown list: ' + body.list)
  var spec = specs[key]
  var table = ctx.table('Lists')
  if (table.h[spec.column] === undefined) throw new Error('the Lists tab has no ' + spec.column + ' column')
  var name = requireText_(body.name, 'name')

  var usage = termUsage_(ctx, key, name)
  var inUse = Object.keys(usage)
  if (inUse.length) {
    throw new Error('still in use: ' + inUse.map(function (tab) { return tab + ' ' + usage[tab] }).join(', '))
  }

  var wanted = name.toLowerCase()
  var idx = termColumns_(table, spec)
  var removed = null
  for (var r = 0; r < table.rows.length; r++) {
    var term = listTermOf_(table.rows[r], table, key, spec)
    if (!term || term.name.toLowerCase() !== wanted) continue
    if (!removed) removed = term
    for (var c = 0; c < idx.length; c++) table.rows[r][idx[c]] = ''
    table.dirty = true
  }
  if (!removed) return { lists: listsFromContext_(ctx) }

  // Another category may still be in this aisle without a position of its own,
  // having leant on the row just cleared: hand the position to it, so the
  // aisle keeps its place in the walk. The last category out takes the aisle
  // with it.
  if (key === 'categories' && removed.aisle && removed.aisleOrder !== null) {
    var aisleCol = table.h[L.aisle]
    var orderCol = table.h[L.aisleOrder]
    var heir = -1
    var placed = false
    for (var a = 0; a < table.rows.length && aisleCol !== undefined; a++) {
      if (cellToString(table.rows[a][aisleCol]) !== removed.aisle) continue
      if (parseNumber(cell(table.rows[a], table.h, L.aisleOrder)) !== null) { placed = true; break }
      if (heir === -1) heir = a
    }
    if (!placed && heir !== -1 && orderCol !== undefined) table.rows[heir][orderCol] = removed.aisleOrder
  }

  ctx.log({ entity: 'list', entityId: key + ':' + removed.name, label: removed.name, before: removed, after: null })
  return { lists: listsFromContext_(ctx) }
}

/**
 * { language } → { me }
 *
 * The caller's own interface language, on their row of the `Users` tab, so the
 * app opens in it on every device. '' clears it: the browser decides again.
 * Nobody can write anyone else's row — the email comes from the verified token,
 * never from the request.
 */
WRITE_HANDLERS.saveLanguage = function (body, ctx) {
  var C = COLUMNS.Users
  var language = cellToString(body.language).toLowerCase()
  if (language && LANG_CODES.indexOf(language) === -1) {
    throw new Error('language must be one of ' + LANG_CODES.join(', ') + ', got: ' + body.language)
  }
  var table = ctx.table('Users')
  var rows = rowsOf_(table, mapRowToUser)
  var mine = null
  for (var i = 0; i < rows.length; i++) if (rows[i].obj.email === ctx.email) mine = rows[i]
  if (!mine) throw new Error('not on the allowlist')

  var after = { name: mine.obj.name, language: language }
  var cells = {}
  cells[C.language] = language
  putRow_(table, mine.index, cells)
  ctx.log({
    entity: 'user', entityId: mine.obj.name || 'you', label: mine.obj.name || 'you',
    before: { name: mine.obj.name, language: mine.obj.language }, after: after,
  })
  return { me: { authorized: true, name: ctx.actor, language: language, reason: '' } }
}
