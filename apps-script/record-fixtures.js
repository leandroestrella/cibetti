#!/usr/bin/env node
/**
 * Records the backend's real responses for the web app's contract tests.
 *
 * Builds an in-memory sheet exactly as `setupSheets` would lay it out (seeded
 * Lists and Ingredients) plus two example recipes written through the same
 * `*ToCells` functions the write endpoints will use, then runs `handleGet` on
 * it and saves the envelopes to fixtures/. web/src/api/contract.test.ts checks
 * them against the TypeScript shapes; api.test.js fails if they go stale.
 *
 * Run `npm run fixtures` after changing anything that affects a response.
 */
const fs = require('node:fs')
const path = require('node:path')
const { loadGas } = require('./gas-context.js')

const FIXTURES_DIR = path.join(__dirname, 'fixtures')

/**
 * @param {Object} gas a context from loadGas()
 * @return {Object<string, Array<Array<*>>>} tab name → values, header first
 */
function buildExampleTabs(gas) {
  const tabs = {}
  const header = (tab) => gas.headersFor(tab)
  tabs.Lists = [header('Lists')].concat(gas.seedListsRows(header('Lists')))
  tabs.Ingredients = [header('Ingredients')].concat(gas.seedIngredientsRows(header('Ingredients')))

  const lists = gas.parseLists(tabs.Lists)
  const mint = (title, course, taken) => gas.mintRecipeId(title, course, lists.courseCodes, taken)
  const pomodoro = mint('Pasta al pomodoro', 'primi', [])
  const tiramisu = mint('Tiramisù', 'dolci', [pomodoro])

  const q = (amount, unit) => ({ amount, unit })
  const line = (recipeId, sort, ingredientId, item, qty, extra = {}) => ({
    recipeId, sort, ingredientId, item, qty, prepNote: '', optional: false, group: '', ...extra,
  })
  const pomodoroLines = [
    line(pomodoro, 1, 'pasta', 'spaghetti', q(320, 'g')),
    line(pomodoro, 2, 'passata', 'passata di pomodoro', q(500, 'ml')),
    line(pomodoro, 3, 'garlic', 'aglio', q(1, 'pcs'), { prepNote: 'schiacciato' }),
    line(pomodoro, 4, 'olive-oil', 'olio extravergine', q(3, 'tbsp')),
    line(pomodoro, 5, 'basil', 'basilico', q(null, 'qb')),
    line(pomodoro, 6, 'salt', 'sale', q(null, 'qb')),
    // Ad-hoc line: no catalog entry, kept and shown as written.
    line(pomodoro, 7, null, 'ricotta salata', q(40, 'g'), { optional: true, group: 'per servire' }),
  ]
  const tiramisuLines = [
    line(tiramisu, 1, 'mascarpone', 'mascarpone', q(500, 'g')),
    line(tiramisu, 2, 'egg', 'uova', q(4, 'pcs')),
    line(tiramisu, 3, 'savoiardi', 'savoiardi', q(300, 'g')),
  ]

  const card = (id, title, course, extra) => ({
    id, title, course, cuisine: 'italian', servings: 2, prepMin: 5, cookMin: 15, restMin: null,
    totalMin: null, difficulty: 'easy', tags: ['quick', 'vegetarian'], language: 'it', source: '',
    sourceUrl: '', imageUrl: '', summary: '', notes: '', ingredientIds: [], timesCooked: 0,
    lastCooked: '', favorite: false, archived: false, ...extra,
  })
  const recipes = [
    [card(pomodoro, 'pasta al pomodoro', 'primi', { summary: 'la prova del nove di qualsiasi cucina.', favorite: true }), pomodoroLines],
    [card(tiramisu, 'tiramisù', 'dolci', { servings: 6, prepMin: 30, cookMin: null, restMin: 240, archived: true }), tiramisuLines],
  ]
  tabs.Recipes = [header('Recipes')].concat(
    recipes.map(([r, lines]) => gas.cellsToRow(gas.recipeToCells(r, lines), header('Recipes'))))
  // Written out of order on purpose: responses must come back sorted.
  tabs.RecipeIngredients = [header('RecipeIngredients')].concat(
    pomodoroLines.concat(tiramisuLines).reverse()
      .map((l) => gas.cellsToRow(gas.recipeIngredientToCells(l), header('RecipeIngredients'))))

  const step = (recipeId, n, text, extra = {}) => ({ recipeId, step: n, text, minutes: null, timer: false, group: '', ...extra })
  tabs.RecipeSteps = [header('RecipeSteps')].concat([
    step(pomodoro, 2, 'Aggiungi la passata e cuoci il sugo.', { minutes: 15, timer: true }),
    step(pomodoro, 1, 'Scalda l’olio con l’aglio schiacciato.'),
    step(pomodoro, 3, 'Scola la pasta al dente e mantecala nel sugo con il basilico.'),
    step(tiramisu, 1, 'Monta il mascarpone con i tuorli.'),
  ].map((s) => gas.cellsToRow(gas.recipeStepToCells(s), header('RecipeSteps'))))

  return { tabs, ids: { pomodoro, tiramisu } }
}

/**
 * The responses to record, keyed by fixture file name.
 * @return {Object<string, Object>}
 */
function recordResponses() {
  const gas = loadGas()
  const { tabs, ids } = buildExampleTabs(gas)
  const readTab = (name) => tabs[name] || []
  // JSON round-trip: plain data, no vm-realm prototypes.
  const run = (params) => JSON.parse(JSON.stringify(gas.handleGet(params, readTab)))
  return {
    'bootstrap.json': run({ action: 'bootstrap' }),
    'recipe.json': run({ action: 'recipe', id: ids.pomodoro }),
    'recipe-missing.json': run({ action: 'recipe', id: 'PRI-XXX-999' }),
  }
}

if (require.main === module) {
  fs.mkdirSync(FIXTURES_DIR, { recursive: true })
  for (const [name, body] of Object.entries(recordResponses())) {
    fs.writeFileSync(path.join(FIXTURES_DIR, name), JSON.stringify(body, null, 2) + '\n')
    console.log('recorded fixtures/' + name)
  }
}

module.exports = { FIXTURES_DIR, buildExampleTabs, recordResponses }
