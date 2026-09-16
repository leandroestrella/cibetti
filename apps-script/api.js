/**
 * Cibetti — the public read API (framework-free).
 *
 * `handleGet` answers every GET the web app makes. It never touches
 * SpreadsheetApp: it is handed `readTab(name)`, which returns a tab's raw 2-D
 * values (header row first, `[]` for a missing tab), so the same code runs on a
 * live sheet in Code.js and on in-memory tabs in the Node tests.
 *
 * Every response uses the envelope the web client unwraps:
 *   { ok: true, ...payload }  or  { ok: false, error: 'message' }
 *
 * These reads are public — recipes are meant to be shared by link — so nothing
 * here returns a Pantry, Grocery, MealPlan, Users or History row.
 */

/** Backend version, reported by `health`. */
var API_VERSION = '0.2.0'

/**
 * The taxonomy from the Lists tab.
 * @param {function(string): Array<Array<*>>} readTab
 * @return {Object} Lists
 */
function readLists(readTab) {
  return parseLists(readTab('Lists'))
}

/**
 * Every recipe line, grouped by recipe id and sorted by `sort`.
 * @param {function(string): Array<Array<*>>} readTab
 * @return {Object<string, Object[]>}
 */
function readLinesByRecipe_(readTab) {
  var byRecipe = {}
  var lines = mapRows(readTab('RecipeIngredients'), mapRowToRecipeIngredient)
  for (var i = 0; i < lines.length; i++) {
    var id = lines[i].recipeId
    ;(byRecipe[id] = byRecipe[id] || []).push(lines[i])
  }
  for (var key in byRecipe) {
    if (Object.prototype.hasOwnProperty.call(byRecipe, key)) {
      byRecipe[key].sort(function (a, b) { return a.sort - b.sort })
    }
  }
  return byRecipe
}

/**
 * Recipe cards with `ingredientIds` recomputed from the RecipeIngredients tab,
 * so a line edited by hand on the sheet is reflected even though the stored
 * `Ingredient IDs` cell was not updated.
 * @param {function(string): Array<Array<*>>} readTab
 * @param {Object<string, Object[]>} linesByRecipe
 * @return {Object[]}
 */
function readRecipeCards_(readTab, linesByRecipe) {
  return mapRows(readTab('Recipes'), mapRowToRecipe).map(function (card) {
    card.ingredientIds = deriveIngredientIds(linesByRecipe[card.id] || [])
    return card
  })
}

/**
 * The public collection payload: every recipe card (archived ones included and
 * flagged, so a signed-in cook can bring one back; the page hides them by
 * default), non-archived ingredients and the taxonomy, in one request.
 * @param {function(string): Array<Array<*>>} readTab
 * @return {{recipes: Object[], ingredients: Object[], lists: Object}}
 */
function readBootstrap(readTab) {
  var lists = readLists(readTab)
  var linesByRecipe = readLinesByRecipe_(readTab)
  return {
    recipes: readRecipeCards_(readTab, linesByRecipe),
    ingredients: mapRows(readTab('Ingredients'), function (row, h) {
      return mapRowToIngredient(row, h, lists.categoryToAisle)
    }).filter(function (i) { return !i.archived }),
    lists: lists,
  }
}

/**
 * One recipe with its lines (by `sort`) and steps (by `step`), or null. An
 * archived recipe is still returned: a link someone shared must keep opening.
 * @param {function(string): Array<Array<*>>} readTab
 * @param {string} id
 * @return {Object|null} RecipeFull
 */
function readRecipe(readTab, id) {
  var wanted = cellToString(id)
  if (!wanted) return null
  var linesByRecipe = readLinesByRecipe_(readTab)
  var cards = readRecipeCards_(readTab, linesByRecipe)
  var card = null
  for (var i = 0; i < cards.length; i++) {
    if (cards[i].id === wanted) {
      card = cards[i]
      break
    }
  }
  if (!card) return null
  card.ingredients = linesByRecipe[wanted] || []
  card.steps = mapRows(readTab('RecipeSteps'), mapRowToRecipeStep)
    .filter(function (s) { return s.recipeId === wanted })
    .sort(function (a, b) { return a.step - b.step })
  return card
}

/**
 * Routes a GET. Never throws: any failure becomes `{ ok: false, error }`.
 * @param {Object<string, string>} params the query string
 * @param {function(string): Array<Array<*>>} readTab
 * @return {Object} the response envelope
 */
function handleGet(params, readTab) {
  try {
    var p = params || {}
    var action = p.action || 'health'
    switch (action) {
      case 'health':
        return { ok: true, service: 'cibetti', version: API_VERSION }
      case 'bootstrap':
        var b = readBootstrap(readTab)
        return { ok: true, recipes: b.recipes, ingredients: b.ingredients, lists: b.lists }
      case 'recipe':
        if (!cellToString(p.id)) return { ok: false, error: 'recipe needs an id' }
        return { ok: true, recipe: readRecipe(readTab, p.id) }
      case 'lists':
        return { ok: true, lists: readLists(readTab) }
      default:
        return { ok: false, error: 'unknown action: ' + action }
    }
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) }
  }
}
