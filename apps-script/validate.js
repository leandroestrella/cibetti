/**
 * Cibetti — the sheet check (framework-free).
 *
 * The sheet is edited by hand, so it drifts: a recipe line outlives its recipe,
 * a unit gets typed as "gr", two ingredients end up sharing an alias. The
 * checks here find those and say where. They never change anything: fixing is
 * the maintainer's call, because the right fix depends on what was meant.
 *
 * `validateTabs(readTab)` returns one problem per finding as
 *   { tab, row, problem, fix, kind }
 * where `row` is the sheet row number (the header is row 1) or '' for a finding
 * about a whole ingredient, and `kind` is 'error' (the data is inconsistent) or
 * 'data' (consistent, but missing what a comparison needs). Code.js writes them
 * to the Validation tab; the `validate` action returns them to the app.
 */

/** The tab validateSheet writes its report to. */
var VALIDATION_TAB = 'Validation'

/** The shape a minted recipe id has: course code, title letters, serial. */
var RECIPE_ID_PATTERN = /^[A-Z0-9]{3}-[A-Z0-9]{3}-\d{3,}$/

/**
 * A tab's data rows with their sheet row numbers, skipping blank rows.
 * @param {Array<Array<*>>} values header first
 * @return {{h: Object<string, number>, rows: Array<{n: number, row: Array<*>}>}}
 */
function sheetRows_(values) {
  if (!values || !values.length) return { h: {}, rows: [] }
  var rows = []
  for (var r = 1; r < values.length; r++) {
    var row = values[r]
    if (row.some(function (v) { return cellToString(v) !== '' && v !== false })) rows.push({ n: r + 1, row: row })
  }
  return { h: indexHeaders(values[0]), rows: rows }
}

/** @return {Object} a problem */
function problem_(tab, row, problem, fix, kind) {
  return { tab: tab, row: row, problem: problem, fix: fix, kind: kind || 'error' }
}

/** Case-, accent- and punctuation-insensitive form of a name; mirrors normalizeName in the web app. */
function normalizeName_(text) {
  return cellToString(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim()
}

/**
 * Recipe lines and steps whose recipe is gone, and two lines (or steps) sharing
 * a position within one recipe.
 * @param {function(string): Array<Array<*>>} readTab
 * @return {Object[]}
 */
function checkRecipeChildren(readTab) {
  var out = []
  var recipes = {}
  mapRows(readTab('Recipes'), mapRowToRecipe).forEach(function (r) { recipes[r.id] = true })
  var children = [
    ['RecipeIngredients', COLUMNS.RecipeIngredients.sort],
    ['RecipeSteps', COLUMNS.RecipeSteps.step],
  ]
  children.forEach(function (child) {
    var tab = child[0]
    var positionHeader = child[1]
    var t = sheetRows_(readTab(tab))
    var seen = {}
    t.rows.forEach(function (r) {
      var recipeId = cellToString(cell(r.row, t.h, 'Recipe ID'))
      if (!recipeId) {
        out.push(problem_(tab, r.n, 'no Recipe ID', 'fill in the recipe this row belongs to, or delete the row'))
        return
      }
      if (!recipes[recipeId]) {
        out.push(problem_(tab, r.n, 'recipe ' + recipeId + ' does not exist', 'point it at an existing recipe, or delete the row'))
      }
      var position = cellToString(cell(r.row, t.h, positionHeader))
      var key = recipeId + '#' + position
      if (seen[key]) {
        out.push(problem_(tab, r.n, positionHeader + ' ' + position + ' is used twice in ' + recipeId + ' (also row ' + seen[key] + ')', 'renumber one of the two'))
      } else {
        seen[key] = r.n
      }
    })
  })
  return out
}

/**
 * Ingredient ids that aren't in the catalog, and names or aliases that point at
 * two different ingredients (the app refuses to guess between them).
 * @param {function(string): Array<Array<*>>} readTab
 * @return {Object[]}
 */
function checkIngredientRefs(readTab) {
  var out = []
  var ingredients = mapRows(readTab('Ingredients'), function (row, h) { return mapRowToIngredient(row, h, {}) })
  var known = {}
  ingredients.forEach(function (i) { known[i.id] = true })

  ;['RecipeIngredients', 'Pantry', 'Grocery'].forEach(function (tab) {
    var t = sheetRows_(readTab(tab))
    t.rows.forEach(function (r) {
      var id = cellToString(cell(r.row, t.h, 'Ingredient ID'))
      if (id && !known[id]) {
        out.push(problem_(tab, r.n, 'ingredient ' + id + ' is not in the catalog', 'add it to Ingredients, fix the id, or clear it to keep the row as free text'))
      }
    })
  })
  // A product is always a kind of some ingredient: an unknown or missing one
  // leaves it off its ingredient and the shopping list.
  var products = sheetRows_(readTab('Products'))
  products.rows.forEach(function (r) {
    if (!cellToString(cell(r.row, products.h, COLUMNS.Products.id))) return
    var id = cellToString(cell(r.row, products.h, COLUMNS.Products.ingredientId))
    if (!id) out.push(problem_('Products', r.n, 'no ingredient', 'set the ingredient this product is a kind of'))
    else if (!known[id]) out.push(problem_('Products', r.n, 'ingredient ' + id + ' is not in the catalog', 'add it to Ingredients or fix the id'))
  })

  var owners = {}
  ingredients.forEach(function (ing) {
    var words = [ing.id, ing.names.en, ing.names.it, ing.names.es].concat(ing.aliases)
    words.forEach(function (word) {
      var key = normalizeName_(word)
      if (!key) return
      if (!owners[key]) owners[key] = []
      if (owners[key].indexOf(ing.id) === -1) owners[key].push(ing.id)
    })
  })
  Object.keys(owners).sort().forEach(function (key) {
    if (owners[key].length > 1) {
      out.push(problem_('Ingredients', '', '"' + key + '" names more than one ingredient: ' + owners[key].join(', '), 'keep the word on one ingredient only'))
    }
  })
  return out
}

/**
 * More than one pantry row for the same ingredient (or the same free-text
 * item). The app keeps one row per thing and adds to it.
 * @param {function(string): Array<Array<*>>} readTab
 * @return {Object[]}
 */
function checkPantryKeys(readTab) {
  var out = []
  var t = sheetRows_(readTab('Pantry'))
  var seen = {}
  t.rows.forEach(function (r) {
    var key = itemKey(cellToString(cell(r.row, t.h, 'Ingredient ID')), cell(r.row, t.h, 'Item'))
    if (seen[key]) {
      out.push(problem_('Pantry', r.n, 'a second row for ' + key.replace(/^~/, '') + ' (first is row ' + seen[key] + ')', 'merge the two rows into one'))
    } else {
      seen[key] = r.n
    }
  })
  return out
}

/**
 * Unit cells holding something that isn't in the unit table.
 * @param {function(string): Array<Array<*>>} readTab
 * @return {Object[]}
 */
function checkUnits(readTab) {
  var out = []
  var codes = UNIT_TABLE.map(function (u) { return u.code })
  var columns = [
    ['Ingredients', 'Default unit', false],
    ['RecipeIngredients', 'Unit', true],
    ['Pantry', 'Unit', true],
    ['Grocery', 'Unit', true],
    ['Grocery', 'Bought unit', false],
  ]
  columns.forEach(function (c) {
    var t = sheetRows_(readTab(c[0]))
    t.rows.forEach(function (r) {
      var raw = cell(r.row, t.h, c[1])
      var unit = parseUnit(raw)
      if (!unit) {
        if (c[2]) out.push(problem_(c[0], r.n, c[1] + ' is empty', 'pick a unit from the Units tab (qb when there is no amount)'))
        return
      }
      if (codes.indexOf(unit) === -1) {
        out.push(problem_(c[0], r.n, c[1] + ' "' + cellToString(raw) + '" is not a known unit', 'use one of: ' + codes.join(', ')))
      }
    })
  })
  return out
}

/**
 * The ids of catalog ingredients a recipe or the pantry uses that have neither
 * Grams per piece nor Grams per ml, so a comparison across units can only say
 * "can't tell". Staples are left out: they're assumed present, so a weight would
 * change nothing. Same rule as needsDataIds in the web app.
 * @param {function(string): Array<Array<*>>} readTab
 * @return {string[]}
 */
function needsDataIngredientIds(readTab) {
  var used = {}
  mapRows(readTab('RecipeIngredients'), mapRowToRecipeIngredient).forEach(function (l) { if (l.ingredientId) used[l.ingredientId] = true })
  mapRows(readTab('Pantry'), mapRowToPantryItem).forEach(function (p) { if (p.ingredientId) used[p.ingredientId] = true })
  return mapRows(readTab('Ingredients'), function (row, h) { return mapRowToIngredient(row, h, {}) })
    .filter(function (i) { return used[i.id] && !i.staple && i.gramsPerPiece === null && i.gramsPerMl === null })
    .map(function (i) { return i.id })
}

/** @param {function(string): Array<Array<*>>} readTab @return {Object[]} */
function checkConversions(readTab) {
  return needsDataIngredientIds(readTab).map(function (id) {
    return problem_('Ingredients', '', id + ' has no Grams per piece or Grams per ml, so some comparisons say "can\'t tell"',
      'fill in whichever one applies', 'data')
  })
}

/**
 * Columns the server derives (Aisle, Total min, Ingredient IDs) that no longer
 * match what they're derived from, and plan dates that aren't ISO text.
 * @param {function(string): Array<Array<*>>} readTab
 * @return {Object[]}
 */
function checkDerived(readTab) {
  var out = []
  var categoryToAisle = parseLists(readTab('Lists')).categoryToAisle

  ;['Ingredients', 'Grocery'].forEach(function (tab) {
    var t = sheetRows_(readTab(tab))
    if (t.h.Aisle === undefined) return
    t.rows.forEach(function (r) {
      var stored = cellToString(cell(r.row, t.h, 'Aisle'))
      var derived = deriveAisle(cell(r.row, t.h, 'Category'), categoryToAisle)
      if (stored !== derived) {
        out.push(problem_(tab, r.n, 'Aisle is "' + stored + '" but its category is shelved in "' + derived + '"', 'set Aisle to "' + derived + '" (or save the row from the app)'))
      }
    })
  })

  var linesByRecipe = {}
  mapRows(readTab('RecipeIngredients'), mapRowToRecipeIngredient).forEach(function (l) {
    ;(linesByRecipe[l.recipeId] = linesByRecipe[l.recipeId] || []).push(l)
  })
  var R = COLUMNS.Recipes
  var recipes = sheetRows_(readTab('Recipes'))
  recipes.rows.forEach(function (r) {
    var id = cellToString(cell(r.row, recipes.h, R.id))
    if (!id) return
    var total = deriveTotalMin(parseNumber(cell(r.row, recipes.h, R.prepMin)), parseNumber(cell(r.row, recipes.h, R.cookMin)), parseNumber(cell(r.row, recipes.h, R.restMin)))
    var storedTotal = parseNumber(cell(r.row, recipes.h, R.totalMin))
    if (recipes.h[R.totalMin] !== undefined && storedTotal !== total) {
      out.push(problem_('Recipes', r.n, 'Total min is ' + (storedTotal === null ? 'empty' : storedTotal) + ' but prep + cook + rest is ' + (total === null ? 'empty' : total), 'set Total min to ' + (total === null ? 'empty' : total)))
    }
    var lines = (linesByRecipe[id] || []).slice().sort(function (a, b) { return a.sort - b.sort })
    var ids = deriveIngredientIds(lines).join(', ')
    var storedIds = splitMulti(cell(r.row, recipes.h, R.ingredientIds)).join(', ')
    if (recipes.h[R.ingredientIds] !== undefined && storedIds !== ids) {
      out.push(problem_('Recipes', r.n, 'Ingredient IDs do not match the recipe\'s lines', 'set Ingredient IDs to "' + ids + '" (or save the recipe from the app)'))
    }
    if (!RECIPE_ID_PATTERN.test(id)) {
      out.push(problem_('Recipes', r.n, 'id ' + id + ' is not in the COURSE-TTL-NNN format', 'leave it if links to it are shared; otherwise give it a minted id and update its lines, steps and plan entries'))
    }
  })

  var plan = sheetRows_(readTab('MealPlan'))
  plan.rows.forEach(function (r) {
    var raw = cell(r.row, plan.h, 'Date')
    var text = cellToString(raw)
    if (raw instanceof Date || Object.prototype.toString.call(raw) === '[object Date]') {
      out.push(problem_('MealPlan', r.n, 'Date is a date cell, not text', 'format the column as plain text and type the date as YYYY-MM-DD'))
    } else if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || isNaN(new Date(text + 'T00:00:00Z').getTime())) {
      out.push(problem_('MealPlan', r.n, 'Date "' + text + '" is not YYYY-MM-DD', 'type the date as YYYY-MM-DD'))
    }
  })
  return out
}

/**
 * Every check, in the order the Validation tab lists them.
 * @param {function(string): Array<Array<*>>} readTab
 * @return {Object[]}
 */
function validateTabs(readTab) {
  return [].concat(
    checkRecipeChildren(readTab),
    checkIngredientRefs(readTab),
    checkPantryKeys(readTab),
    checkUnits(readTab),
    checkDerived(readTab),
    checkConversions(readTab))
}

/**
 * The Validation tab's values, header first. An empty report still says so,
 * so an old report never lingers looking current.
 * @param {Object[]} problems
 * @param {string} when ISO timestamp of the run
 * @return {Array<Array<*>>}
 */
function validationTabValues(problems, when) {
  var rows = [['Tab', 'Row', 'Problem', 'Suggested fix', 'Kind', 'Checked at']]
  if (!problems.length) return rows.concat([['', '', 'no problems found', '', '', when]])
  return rows.concat(problems.map(function (p) { return [p.tab, p.row, p.problem, p.fix, p.kind, when] }))
}
