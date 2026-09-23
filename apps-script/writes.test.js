/**
 * Tests for the gated API in writes.js (run with `npm test`), against an
 * in-memory sheet seeded like a real one, with a signed-in user on the Users
 * tab and a fake tokeninfo.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadGas } = require('./gas-context.js')
const { buildExampleTabs } = require('./record-fixtures.js')

const gas = loadGas()
const plain = (v) => JSON.parse(JSON.stringify(v))

const CLIENT = 'client-123.apps.googleusercontent.com'
const NOW = new Date('2026-09-16T10:00:00.000Z')
const GOOD = 'good-token'

/** A believable photo: bigger than the size below which an image is refused. */
const PHOTO = Buffer.alloc(4096, 7).toString('base64')

/** A fresh sheet plus deps that record writes, lock use and image traffic. */
function world({ tokens, remote, host } = {}) {
  const { tabs, ids } = buildExampleTabs(gas)
  const header = (tab) => plain(gas.headersFor(tab))
  const row = (tab, cells) => plain(gas.cellsToRow(cells, gas.headersFor(tab)))
  tabs.Users = [header('Users'), row('Users', { Email: 'leandro@example.com', Name: 'Leandro', Language: 'it' })]
  tabs.Pantry = [header('Pantry'),
    row('Pantry', gas.pantryItemToCells({ ingredientId: 'guanciale', item: 'guanciale', qty: { amount: 2, unit: 'pcs' }, location: 'fridge' })),
    row('Pantry', gas.pantryItemToCells({ ingredientId: 'pasta', item: 'pasta', qty: { amount: 1000, unit: 'g' }, location: 'pantry' })),
  ]
  tabs.Grocery = [header('Grocery'),
    row('Grocery', gas.groceryItemToCells({ id: 'G-20260916-0001', ingredientId: 'onion', item: 'cipolle', qty: { amount: 2, unit: 'pcs' }, category: 'vegetables', source: 'manual', added: '2026-09-16T08:00:00Z', addedBy: 'Leandro' }, {})),
    row('Grocery', gas.groceryItemToCells({ id: 'G-20260916-0002', ingredientId: 'milk', item: 'latte', qty: { amount: 1, unit: 'l' }, category: 'dairy', checked: true, checkedAt: '2026-09-16T09:00:00Z', boughtQty: { amount: 2, unit: 'l' } }, {})),
  ]
  tabs.MealPlan = [header('MealPlan'),
    row('MealPlan', gas.mealPlanEntryToCells({ date: '2026-09-17', slot: 'dinner', recipeId: ids.pomodoro, title: 'pasta al pomodoro', status: 'planned', addedBy: 'Leandro' })),
  ]
  // A grocery id that was used and later cleared: must never be minted again.
  tabs.History = [header('History'),
    row('History', gas.historyEntryToCells({ timestamp: '2026-09-16T09:30:00Z', actor: 'Leandro', action: 'delete', entity: 'grocery', entityId: 'G-20260916-0003', label: 'pane', changes: 'item: pane' })),
  ]

  const writes = []
  const uploads = []
  const fetches = []
  let locks = 0
  const validTokens = tokens || {
    [GOOD]: { aud: CLIENT, email: 'leandro@example.com', email_verified: 'true', exp: String(NOW.getTime() / 1000 + 600) },
  }
  const deps = {
    readTab: (name) => tabs[name] || [],
    writeTab: (name, values) => { writes.push(name); tabs[name] = plain(values) },
    verifyToken: (t) => validTokens[t] || null,
    clientId: CLIENT,
    now: NOW,
    today: '2026-09-16',
    withLock: (fn) => { locks += 1; return fn() },
    // Image hosting: a fake web with one photo on it, and a fake host that
    // accepts everything unless the test says otherwise.
    fetchImage: (url) => {
      fetches.push(url)
      return (remote || {})[url] || { status: 404, contentType: 'text/html', bytes: 300, image: '' }
    },
    uploadImage: (id, image, contentType) => {
      uploads.push({ id, image, contentType })
      return host ? host(id) : { ok: true, url: `https://cibetti.example.com/recipe-images/${id}.jpg`, error: '' }
    },
  }
  const post = (body) => plain(gas.handlePost({ idToken: GOOD, ...body }, deps))
  const read = (tab, mapRow) => plain(gas.mapRows(tabs[tab], mapRow))
  const history = () => read('History', gas.mapRowToHistoryEntry).slice(1)
  return { tabs, ids, deps, post, read, history, writes, uploads, fetches, locks: () => locks }
}

const q = (amount, unit) => ({ amount, unit })

// ---------------------------------------------------------------------------
// Sign-in gating
// ---------------------------------------------------------------------------

const GATED = ['kitchen', 'history', 'validate', ...['savePantry', 'deletePantry', 'deductPantry', 'addGrocery', 'checkGrocery', 'uncheckGrocery', 'clearChecked',
  'saveIngredient', 'archiveIngredient', 'saveRecipe', 'archiveRecipe', 'deleteRecipe', 'toggleFavorite', 'saveRecipeImage',
  'savePlanEntry', 'deletePlanEntry', 'recordCooked', 'saveTerm', 'deleteTerm', 'saveLanguage',
  'saveProduct', 'archiveProduct', 'saveProductImage'], 'readRecipePage', 'importRecipe']

test('every gated action refuses a missing, invalid, expired, foreign, unverified or unlisted token', () => {
  const exp = String(NOW.getTime() / 1000 + 600)
  const tokens = {
    expired: { aud: CLIENT, email: 'leandro@example.com', email_verified: 'true', exp: String(NOW.getTime() / 1000 - 1) },
    foreign: { aud: 'other-app', email: 'leandro@example.com', email_verified: 'true', exp },
    unverified: { aud: CLIENT, email: 'leandro@example.com', email_verified: 'false', exp },
    stranger: { aud: CLIENT, email: 'stranger@example.com', email_verified: 'true', exp },
  }
  const cases = [
    [undefined, 'sign-in required'],
    ['garbage', 'invalid or expired token'],
    ['expired', 'token expired'],
    ['foreign', 'token audience mismatch'],
    ['unverified', 'email not verified'],
    ['stranger', 'not on the allowlist'],
  ]
  for (const action of GATED) {
    for (const [token, reason] of cases) {
      const w = world({ tokens })
      const res = plain(gas.handlePost({ action, idToken: token }, w.deps))
      assert.deepEqual(res, { ok: false, error: `not authorized: ${reason}` }, `${action} with ${token}`)
      assert.deepEqual(w.writes, [], `${action} wrote with ${token}`)
      assert.equal(w.locks(), 0)
    }
  }
})

test('without OAUTH_CLIENT_ID the server refuses everyone', () => {
  const w = world()
  w.deps.clientId = ''
  assert.deepEqual(w.post({ action: 'kitchen' }), { ok: false, error: 'not authorized: server missing OAUTH_CLIENT_ID' })
})

test('me reports status without the email, and never fails', () => {
  const w = world()
  assert.deepEqual(w.post({ action: 'me' }), { ok: true, authorized: true, name: 'Leandro', language: 'it', reason: '' })
  const anon = plain(gas.handlePost({ action: 'me' }, w.deps))
  assert.deepEqual(anon, { ok: true, authorized: false, name: '', language: '', reason: 'sign-in required' })
  assert.ok(!JSON.stringify(w.post({ action: 'me' })).includes('@'))
})

test('unknown actions are refused before any token check', () => {
  const w = world()
  assert.deepEqual(plain(gas.handlePost({ action: 'dropTables' }, w.deps)), { ok: false, error: 'unknown action: dropTables' })
})

test('kitchen returns pantry, grocery and plan for a signed-in user, without locking', () => {
  const w = world()
  const res = w.post({ action: 'kitchen' })
  assert.equal(res.ok, true)
  assert.equal(res.kitchen.pantry.length, 2)
  assert.equal(res.kitchen.grocery[0].aisle, 'produce')
  assert.equal(res.kitchen.plan[0].slot, 'dinner')
  assert.equal(w.locks(), 0)
})

// ---------------------------------------------------------------------------
// Writes are locked, validated and all-or-nothing
// ---------------------------------------------------------------------------

test('a write takes the lock and logs History', () => {
  const w = world()
  const res = w.post({ action: 'savePantry', item: { ingredientId: 'salt', item: 'sale', qty: q(1, 'kg') } })
  assert.equal(res.ok, true)
  assert.equal(w.locks(), 1)
  assert.deepEqual(w.writes, ['Pantry', 'History'])
  const [entry] = w.history()
  assert.equal(entry.actor, 'Leandro')
  assert.equal(entry.action, 'create')
  assert.equal(entry.entityId, 'salt')
})

test('a rejected write changes nothing at all', () => {
  const w = world()
  const before = JSON.stringify(w.tabs)
  const bad = [
    { action: 'savePantry', item: { ingredientId: 'salt', item: 'sale', qty: q(NaN, 'g') } },
    { action: 'savePantry', item: { ingredientId: 'unobtainium', item: 'x', qty: q(1, 'g') } },
    { action: 'savePantry', item: { ingredientId: 'salt', item: 'sale', qty: q(1, 'handfuls') } },
    { action: 'addGrocery', lines: [{ ingredientId: 'salt', item: 'sale', qty: q(1, 'kg') }, { ingredientId: null, item: '', qty: q(1, 'g') }] },
    { action: 'checkGrocery', id: 'G-19990101-0001', bought: q(1, 'l') },
    { action: 'saveRecipe', recipe: { title: 'no servings', servings: 0, ingredients: [], steps: [] } },
    { action: 'saveIngredient', ingredient: { names: { en: 'mystery' }, gramsPerPiece: 0 } },
    { action: 'savePlanEntry', entry: { date: '17/09/2026', slot: 'dinner', title: 'pizza' } },
    { action: 'deletePlanEntry', date: '2030-01-01', slot: 'lunch' },
  ]
  for (const body of bad) {
    const res = w.post(body)
    assert.equal(res.ok, false, JSON.stringify(body))
  }
  assert.deepEqual(w.writes, [])
  assert.equal(JSON.stringify(w.tabs), before)
})

// ---------------------------------------------------------------------------
// Pantry
// ---------------------------------------------------------------------------

test('savePantry keeps one row per ingredient, clamps and rounds', () => {
  const w = world()
  w.post({ action: 'savePantry', item: { ingredientId: 'pasta', item: 'spaghetti', qty: q(799.99999999, 'g'), location: 'pantry' } })
  const pasta = w.read('Pantry', gas.mapRowToPantryItem).filter((p) => p.ingredientId === 'pasta')
  assert.equal(pasta.length, 1)
  assert.deepEqual(pasta[0].qty, q(800, 'g'))
  const [entry] = w.history()
  assert.equal(entry.action, 'update')
  assert.equal(entry.changes, 'item: pasta → spaghetti; qty: 1000 g → 800 g')

  w.post({ action: 'savePantry', item: { ingredientId: 'pasta', item: 'pasta', qty: q(-5, 'g') } })
  assert.deepEqual(w.read('Pantry', gas.mapRowToPantryItem).find((p) => p.ingredientId === 'pasta').qty, q(0, 'g'))
})

test('savePantry keys ad-hoc rows by normalized name', () => {
  const w = world()
  w.post({ action: 'savePantry', item: { ingredientId: null, item: 'Nduja', qty: q(100, 'g') } })
  w.post({ action: 'savePantry', item: { ingredientId: null, item: 'nduja ', qty: q(50, 'g') } })
  const nduja = w.read('Pantry', gas.mapRowToPantryItem).filter((p) => p.ingredientId === null)
  assert.equal(nduja.length, 1)
  assert.deepEqual(nduja[0].qty, q(50, 'g'))
})

test('overwriting a pantry row held in other units is logged as an overwrite', () => {
  const w = world()
  w.post({ action: 'savePantry', item: { ingredientId: 'guanciale', item: 'guanciale', qty: q(150, 'g'), location: 'fridge' } })
  const [entry] = w.history()
  assert.equal(entry.action, 'overwrite')
  assert.equal(entry.changes, 'units could not be reconciled, old row replaced; qty: 2 pcs → 150 g')
})

test('deletePantry removes the row and logs what it was', () => {
  const w = world()
  const res = w.post({ action: 'deletePantry', ingredientId: 'guanciale', item: 'guanciale' })
  assert.equal(res.kitchen.pantry.some((p) => p.ingredientId === 'guanciale'), false)
  const [entry] = w.history()
  assert.equal(entry.action, 'delete')
  assert.match(entry.changes, /qty: 2 pcs/)
})

test('deductPantry changes only quantities, all rows or none', () => {
  const w = world()
  const res = w.post({
    action: 'deductPantry',
    patches: [
      { ingredientId: 'pasta', item: 'pasta', qty: q(680, 'g') },
      { ingredientId: 'guanciale', item: 'guanciale', qty: q(0, 'pcs') },
    ],
  })
  assert.equal(res.ok, true)
  assert.deepEqual(res.kitchen.pantry.find((p) => p.ingredientId === 'pasta'), {
    ingredientId: 'pasta', item: 'pasta', qty: q(680, 'g'), location: 'pantry', opened: '', bestBefore: '',
    lastBought: '', lowThreshold: null, needsReview: false, notes: '',
  })
  assert.deepEqual(w.history().map((e) => [e.action, e.entityId]), [['cooked', 'pasta'], ['cooked', 'guanciale']])
  assert.deepEqual(w.writes, ['Pantry', 'History'])

  const w2 = world()
  const before = JSON.stringify(w2.tabs)
  const bad = w2.post({ action: 'deductPantry', patches: [{ ingredientId: 'pasta', item: 'pasta', qty: q(1, 'g') }, { ingredientId: 'caviar', item: 'caviar', qty: q(1, 'g') }] })
  assert.match(bad.error, /no pantry row for caviar/)
  assert.equal(JSON.stringify(w2.tabs), before)
})

// ---------------------------------------------------------------------------
// Grocery
// ---------------------------------------------------------------------------

test('addGrocery merges into an open row in the same unit, and mints fresh ids otherwise', () => {
  const w = world()
  const res = w.post({
    action: 'addGrocery',
    lines: [
      { ingredientId: 'onion', item: 'cipolla', qty: q(1, 'pcs'), source: 'recipe', sourceId: w.ids.pomodoro },
      { ingredientId: 'milk', item: 'latte', qty: q(1, 'l'), source: 'manual', sourceId: '' },
      { ingredientId: null, item: 'nduja', qty: q(150, 'g'), source: 'bogus', sourceId: '', notes: 'if they have it' },
    ],
  })
  assert.equal(res.ok, true)
  assert.deepEqual(res.items.map((i) => i.id), ['G-20260916-0001', 'G-20260916-0004', 'G-20260916-0005'])
  assert.deepEqual(res.items[0].qty, q(3, 'pcs'))
  // The checked milk row is not merged into; 0003 was used and cleared, so it is skipped.
  assert.equal(res.items[1].category, 'dairy')
  assert.equal(res.items[1].aisle, 'dairy')
  assert.equal(res.items[1].addedBy, 'Leandro')
  assert.equal(res.items[2].source, 'manual')
  assert.deepEqual(w.history().map((e) => e.action), ['update', 'create', 'create'])
})

test('checkGrocery records the bought amount and banks it in the pantry', () => {
  const w = world()
  const res = w.post({
    action: 'checkGrocery', id: 'G-20260916-0001', bought: q(3, 'pcs'),
    pantry: { ingredientId: 'onion', item: 'cipolle', qty: q(3, 'pcs'), lastBought: '2026-09-16' },
  })
  const row = res.kitchen.grocery.find((g) => g.id === 'G-20260916-0001')
  assert.equal(row.checked, true)
  assert.equal(row.checkedAt, NOW.toISOString())
  assert.deepEqual(row.boughtQty, q(3, 'pcs'))
  const onion = res.kitchen.pantry.find((p) => p.ingredientId === 'onion')
  assert.deepEqual(onion.qty, q(3, 'pcs'))
  assert.equal(onion.lastBought, '2026-09-16')
  assert.deepEqual(w.history().map((e) => `${e.entity}:${e.action}`), ['grocery:check', 'pantry:create'])
})

test('uncheckGrocery puts it back and leaves the pantry alone', () => {
  const w = world()
  const res = w.post({ action: 'uncheckGrocery', id: 'G-20260916-0002' })
  const milk = res.kitchen.grocery.find((g) => g.id === 'G-20260916-0002')
  assert.equal(milk.checked, false)
  assert.equal(milk.boughtQty, null)
  assert.deepEqual(w.writes, ['Grocery', 'History'])
})

test('clearChecked removes checked rows and logs each one', () => {
  const w = world()
  const res = w.post({ action: 'clearChecked' })
  assert.deepEqual(res.kitchen.grocery.map((g) => g.id), ['G-20260916-0001'])
  const [entry] = w.history()
  assert.equal(entry.action, 'delete')
  assert.equal(entry.entityId, 'G-20260916-0002')
})

// ---------------------------------------------------------------------------
// Ingredients
// ---------------------------------------------------------------------------

test('saveIngredient mints a slug for a new ingredient and derives its aisle', () => {
  const w = world()
  const res = w.post({
    action: 'saveIngredient',
    ingredient: { id: '', names: { en: 'Onion', it: 'cipolla dorata', es: '' }, aliases: ['dorata', 'dorata', ''], category: 'vegetables', defaultUnit: 'g', gramsPerPiece: '' },
  })
  assert.equal(res.ingredient.id, 'onion-2')
  assert.equal(res.ingredient.aisle, 'produce')
  assert.deepEqual(res.ingredient.aliases, ['dorata'])
  assert.equal(res.ingredient.gramsPerPiece, null)
  assert.equal(w.history()[0].action, 'create')
})

test('saveIngredient updates an existing ingredient, e.g. adding an alias', () => {
  const w = world()
  const onion = plain(gas.readBootstrap(w.deps.readTab).ingredients.find((i) => i.id === 'onion'))
  const res = w.post({ action: 'saveIngredient', ingredient: { ...onion, aliases: [...onion.aliases, 'cipollotto rosso'] } })
  assert.ok(res.ingredient.aliases.includes('cipollotto rosso'))
  const [entry] = w.history()
  assert.equal(entry.action, 'update')
  assert.match(entry.changes, /^aliases: .* → .*cipollotto rosso$/)
  assert.equal(w.post({ action: 'saveIngredient', ingredient: { ...onion, id: 'nope' } }).ok, false)
})

test('archiveIngredient hides it from bootstrap and logs the archive', () => {
  const w = world()
  w.post({ action: 'archiveIngredient', id: 'onion' })
  assert.equal(gas.readBootstrap(w.deps.readTab).ingredients.some((i) => i.id === 'onion'), false)
  assert.equal(w.history()[0].action, 'archive')
})

// ---------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------

const newRecipe = (extra = {}) => ({
  id: '', title: 'Risotto ai funghi', course: 'primi', cuisine: 'italian', servings: 4,
  prepMin: 10, cookMin: 25, restMin: null, difficulty: 'medium', tags: ['comfort'], language: 'it',
  source: '', sourceUrl: '', imageUrl: '', summary: 'un mestolo alla volta.', notes: '',
  ingredients: [
    { ingredientId: 'rice-carnaroli', item: 'riso carnaroli', qty: q(320, 'g'), prepNote: '', optional: false, group: '' },
    { ingredientId: 'porcini', item: 'porcini', qty: q(300, 'g'), prepNote: 'a fette', optional: false, group: '' },
    { ingredientId: null, item: 'un bicchiere di vino', qty: q(null, 'qb'), prepNote: '', optional: true, group: '' },
  ],
  steps: [{ text: 'Tosta il riso.', minutes: 2, timer: false, group: '' }, { text: 'Brodo, un mestolo alla volta.', minutes: 18, timer: true, group: '' }],
  ...extra,
})

test('saveRecipe mints an Artusi number and stores card, lines and steps together', () => {
  const w = world()
  const res = w.post({ action: 'saveRecipe', recipe: newRecipe() })
  assert.equal(res.ok, true)
  assert.equal(res.recipe.id, 'PRI-RIS-002')
  assert.equal(res.recipe.totalMin, 35)
  assert.deepEqual(res.recipe.ingredientIds, ['rice-carnaroli', 'porcini'])
  assert.deepEqual(res.recipe.ingredients.map((l) => l.lineId), ['PRI-RIS-002#1', 'PRI-RIS-002#2', 'PRI-RIS-002#3'])
  assert.deepEqual(res.recipe.steps.map((s) => s.step), [1, 2])
  assert.deepEqual(plain(gas.readRecipe(w.deps.readTab, 'PRI-RIS-002')), res.recipe)
  const [entry] = w.history()
  assert.equal(entry.action, 'create')
  assert.match(entry.changes, /ingredients: 320 g riso carnaroli, 300 g porcini, qb un bicchiere di vino/)
})

test('saveRecipe on an existing id replaces its lines and steps, keeps cook counts and favorite', () => {
  const w = world()
  const created = w.post({ action: 'saveRecipe', recipe: newRecipe() }).recipe
  w.post({ action: 'toggleFavorite', id: created.id })
  w.post({ action: 'recordCooked', recipeId: created.id })
  const edited = { ...created, title: 'Risotto ai porcini', favorite: false, timesCooked: 99, ingredients: created.ingredients.slice(0, 2), steps: created.steps.slice(1) }
  const res = w.post({ action: 'saveRecipe', recipe: edited })
  assert.equal(res.recipe.id, created.id)
  assert.equal(res.recipe.title, 'Risotto ai porcini')
  assert.equal(res.recipe.ingredients.length, 2)
  assert.deepEqual(res.recipe.steps.map((s) => [s.step, s.text]), [[1, 'Brodo, un mestolo alla volta.']])
  assert.equal(res.recipe.favorite, true)
  assert.equal(res.recipe.timesCooked, 1)
  // Other recipes' rows are untouched.
  assert.equal(plain(gas.readRecipe(w.deps.readTab, w.ids.pomodoro)).ingredients.length, 7)
  const last = w.history().at(-1)
  assert.equal(last.action, 'update')
  assert.match(last.changes, /title: Risotto ai funghi → Risotto ai porcini/)
})

const newBookmark = (extra = {}) => newRecipe({
  title: 'Pasta alla Norma', servings: null, prepMin: null, cookMin: null, difficulty: '',
  sourceUrl: 'https://www.example.com/norma', ingredients: [], steps: [], bookmark: true, ...extra,
})

test('saveRecipe stores a bookmark: a link, no lines or steps, servings optional', () => {
  const w = world()
  const res = w.post({ action: 'saveRecipe', recipe: newBookmark() })
  assert.equal(res.ok, true)
  assert.match(res.recipe.id, /^PRI-PAS-\d{3}$/)
  assert.equal(res.recipe.bookmark, true)
  assert.equal(res.recipe.sourceUrl, 'https://www.example.com/norma')
  assert.deepEqual([res.recipe.ingredients, res.recipe.steps], [[], []])
  assert.equal(w.history().at(-1).action, 'create')
})

test('saveRecipe adds the Bookmark column to a Recipes tab set up before it existed', () => {
  const w = world()
  const header = w.tabs.Recipes[0]
  const at = header.indexOf('Bookmark')
  w.tabs.Recipes = w.tabs.Recipes.map((r) => r.filter((_c, i) => i !== at))
  const res = w.post({ action: 'saveRecipe', recipe: newBookmark() })
  assert.equal(res.recipe.bookmark, true)
  assert.equal(w.tabs.Recipes[0].at(-1), 'Bookmark')
  assert.ok(w.tabs.Recipes.every((r) => r.length === w.tabs.Recipes[0].length))
  // The recipes already there keep reading the same.
  assert.equal(plain(gas.readRecipe(w.deps.readTab, w.ids.pomodoro)).ingredients.length, 7)
})

test('saveRecipe turns a bookmark into a recipe, keeping its id', () => {
  const w = world()
  const saved = w.post({ action: 'saveRecipe', recipe: newBookmark() }).recipe
  const full = newRecipe({ id: saved.id, title: saved.title, sourceUrl: saved.sourceUrl, bookmark: false })
  const res = w.post({ action: 'saveRecipe', recipe: full })
  assert.equal(res.recipe.id, saved.id)
  assert.equal(res.recipe.bookmark, false)
  assert.equal(res.recipe.ingredients.length, 3)
  assert.match(w.history().at(-1).changes, /bookmark: true → false/)
})

test('saveRecipe refuses a bookmark without a web link, or with lines', () => {
  const w = world()
  assert.match(w.post({ action: 'saveRecipe', recipe: newBookmark({ sourceUrl: '' }) }).error, /sourceUrl is required/)
  assert.match(w.post({ action: 'saveRecipe', recipe: newBookmark({ sourceUrl: 'javascript:alert(1)' }) }).error, /web link/)
  assert.match(w.post({ action: 'saveRecipe', recipe: newBookmark({ sourceUrl: 'example.com/norma' }) }).error, /web link/)
  assert.match(w.post({ action: 'saveRecipe', recipe: newBookmark({ steps: [{ text: 'Friggi.' }] }) }).error, /no ingredients or steps/)
})

test('saveRecipe refuses unknown ingredients, units and ids', () => {
  const w = world()
  assert.match(w.post({ action: 'saveRecipe', recipe: newRecipe({ ingredients: [{ ingredientId: 'dragon', item: 'drago', qty: q(1, 'pcs') }] }) }).error, /not in the catalog/)
  assert.match(w.post({ action: 'saveRecipe', recipe: newRecipe({ ingredients: [{ ingredientId: null, item: 'x', qty: q(1, 'fistful') }] }) }).error, /unknown unit/)
  assert.match(w.post({ action: 'saveRecipe', recipe: newRecipe({ id: 'PRI-NOP-999' }) }).error, /no recipe/)
  assert.match(w.post({ action: 'saveRecipe', recipe: newRecipe({ steps: [{ text: ' ' }] }) }).error, /steps\[0\]\.text is required/)
})

test('archiveRecipe and toggleFavorite change only their flag', () => {
  const w = world()
  const fav = w.post({ action: 'toggleFavorite', id: w.ids.pomodoro })
  assert.equal(fav.recipe.favorite, false)
  assert.equal(w.post({ action: 'toggleFavorite', id: w.ids.pomodoro, favorite: true }).recipe.favorite, true)
  const archived = w.post({ action: 'archiveRecipe', id: w.ids.pomodoro })
  assert.equal(archived.recipe.archived, true)
  assert.equal(gas.readBootstrap(w.deps.readTab).recipes.find((r) => r.id === w.ids.pomodoro).archived, true)
  assert.deepEqual(w.history().map((e) => e.action), ['favorite', 'favorite', 'archive'])
})

test('deleteRecipe removes the card, its lines and its steps, keeping it all in History', () => {
  const w = world()
  const id = w.ids.tiramisu
  const lines = w.tabs.RecipeIngredients.length
  const had = gas.readRecipe(w.deps.readTab, id)
  assert.deepEqual(w.post({ action: 'deleteRecipe', id }), { ok: true, id })
  assert.equal(gas.readRecipe(w.deps.readTab, id), null)
  assert.equal(gas.readBootstrap(w.deps.readTab).recipes.some((r) => r.id === id), false)
  assert.equal(w.read('RecipeIngredients', gas.mapRowToRecipeIngredient).some((l) => l.recipeId === id), false)
  assert.equal(w.read('RecipeSteps', gas.mapRowToRecipeStep).some((st) => st.recipeId === id), false)
  assert.equal(w.tabs.RecipeIngredients.length, lines - had.ingredients.length)
  const last = w.history().at(-1)
  assert.equal(last.action, 'delete')
  assert.equal(last.entityId, id)
  assert.equal(w.locks(), 1)
  assert.match(w.post({ action: 'deleteRecipe', id }).error, /no recipe/)
})

test('deleteRecipe refuses a recipe still on a planned meal, and allows it once cooked', () => {
  const w = world()
  const id = w.ids.pomodoro
  assert.match(w.post({ action: 'deleteRecipe', id }).error, /recipe in use: 1 planned meal/)
  assert.notEqual(gas.readRecipe(w.deps.readTab, id), null)
  w.post({ action: 'savePlanEntry', entry: { date: '2026-09-17', slot: 'dinner', recipeId: id, title: 'pasta al pomodoro', status: 'cooked' } })
  assert.equal(w.post({ action: 'deleteRecipe', id }).ok, true)
})

test('a deleted recipe number is never minted again', () => {
  const w = world()
  const id = w.ids.tiramisu
  const { course } = gas.readRecipe(w.deps.readTab, id)
  w.post({ action: 'deleteRecipe', id })
  const next = w.post({ action: 'saveRecipe', recipe: newRecipe({ title: 'panna cotta', course }) }).recipe.id
  assert.equal(next.slice(0, 3), id.slice(0, 3))
  assert.notEqual(next.split('-')[2], id.split('-')[2])
})

const wine = (extra = {}) => ({
  id: '', name: 'Solemoro Salice Salentino', brand: 'Cantine Due Palme', ingredientId: 'onion', verdict: 'liked',
  shop: 'Esselunga', price: '€9', notes: 'great with the ragù', imageUrl: '', link: '', ...extra,
})

test('saveProduct creates the Products tab on a sheet without one, minting PRD ids', () => {
  const w = world()
  assert.equal(w.tabs.Products, undefined)
  const res = w.post({ action: 'saveProduct', product: wine() })
  assert.equal(res.ok, true)
  assert.equal(res.product.id, 'PRD-001')
  assert.deepEqual(plain(w.tabs.Products[0]), plain(gas.headersFor('Products')))
  assert.deepEqual(res.kitchen.products.map((p) => p.name), ['Solemoro Salice Salentino'])
  assert.equal(w.post({ action: 'saveProduct', product: wine({ name: 'Primitivo', verdict: 'disliked' }) }).product.id, 'PRD-002')
  const back = plain(gas.readKitchen(w.deps.readTab).products)
  assert.deepEqual(back.map((p) => [p.id, p.verdict, p.archived]), [['PRD-001', 'liked', false], ['PRD-002', 'disliked', false]])
  assert.equal(back[0].ingredientId, 'onion')
  const h = w.history().filter((e) => e.entity === 'product')
  assert.deepEqual(h.map((e) => [e.action, e.entityId]), [['create', 'PRD-001'], ['create', 'PRD-002']])
})

test('saveProduct needs a name and a catalog ingredient, and checks the link', () => {
  const w = world()
  assert.match(w.post({ action: 'saveProduct', product: wine({ name: ' ' }) }).error, /name is required/)
  assert.match(w.post({ action: 'saveProduct', product: wine({ ingredientId: null }) }).error, /ingredientId is required/)
  assert.match(w.post({ action: 'saveProduct', product: wine({ ingredientId: 'dragon' }) }).error, /not in the catalog/)
  assert.match(w.post({ action: 'saveProduct', product: wine({ link: 'not a link' }) }).error, /web link/)
  assert.match(w.post({ action: 'saveProduct', product: wine({ id: 'PRD-999' }) }).error, /no product/)
  assert.deepEqual(w.writes, [])
})

test('editing a product keeps its id and archived flag; archive and unarchive log as such', () => {
  const w = world()
  const id = w.post({ action: 'saveProduct', product: wine() }).product.id
  assert.equal(w.post({ action: 'archiveProduct', id }).product.archived, true)
  const edited = w.post({ action: 'saveProduct', product: wine({ id, price: '€11', archived: false }) }).product
  assert.deepEqual([edited.id, edited.price, edited.archived], [id, '€11', true])
  assert.equal(w.post({ action: 'archiveProduct', id, archived: false }).product.archived, false)
  assert.deepEqual(w.history().filter((e) => e.entity === 'product').map((e) => e.action), ['create', 'archive', 'update', 'unarchive'])
})

test('a product number is never minted twice, even after its row is gone', () => {
  const w = world()
  w.post({ action: 'saveProduct', product: wine() })
  w.tabs.Products = [w.tabs.Products[0]] // removed by hand on the sheet
  assert.equal(w.post({ action: 'saveProduct', product: wine() }).product.id, 'PRD-002')
})

test('saveProductImage stores the photo under the product id', () => {
  const w = world()
  const id = w.post({ action: 'saveProduct', product: wine() }).product.id
  const res = w.post({ action: 'saveProductImage', id, image: PHOTO, contentType: 'image/jpeg' })
  assert.equal(res.ok, true)
  assert.deepEqual(w.uploads.map((u) => u.id), [id])
  assert.equal(res.product.imageUrl, `https://cibetti.example.com/recipe-images/${id}.jpg?v=${NOW.getTime()}`)
  assert.match(w.post({ action: 'saveProductImage', id: 'PRD-404', image: PHOTO }).error, /no product/)
  assert.equal(w.uploads.length, 1)
})

test('saveRecipeImage stores a photo from the device and points the recipe at it', () => {
  const w = world()
  const res = w.post({ action: 'saveRecipeImage', id: w.ids.pomodoro, image: PHOTO, contentType: 'image/jpeg' })
  assert.equal(res.ok, true)
  assert.deepEqual(w.uploads, [{ id: w.ids.pomodoro, image: PHOTO, contentType: 'image/jpeg' }])
  assert.deepEqual(w.fetches, [])
  // Stored under the recipe id, with a cache-buster so a replacement shows at once.
  assert.equal(res.recipe.imageUrl, `https://cibetti.example.com/recipe-images/${w.ids.pomodoro}.jpg?v=${NOW.getTime()}`)
  assert.equal(gas.readRecipe(w.deps.readTab, w.ids.pomodoro).imageUrl, res.recipe.imageUrl)
  const last = w.history().at(-1)
  assert.equal(last.action, 'image')
  assert.match(last.changes, /imageUrl: .*recipe-images/)
})

test('saveRecipeImage accepts a data URL, as a browser hands it out', () => {
  const w = world()
  w.post({ action: 'saveRecipeImage', id: w.ids.pomodoro, image: `data:image/jpeg;base64,${PHOTO}`, contentType: 'image/jpeg' })
  assert.deepEqual(w.uploads, [{ id: w.ids.pomodoro, image: PHOTO, contentType: 'image/jpeg' }])
})

test('saveRecipeImage copies a photo hosted elsewhere onto our own host', () => {
  const url = 'https://example.com/photos/risotto.jpg'
  const w = world({ remote: { [url]: { status: 200, contentType: 'image/jpeg', bytes: 3072, image: PHOTO } } })
  const res = w.post({ action: 'saveRecipeImage', id: w.ids.pomodoro, url })
  assert.equal(res.ok, true)
  assert.deepEqual(w.fetches, [url])
  assert.deepEqual(w.uploads, [{ id: w.ids.pomodoro, image: PHOTO, contentType: 'image/jpeg' }])
  assert.match(res.recipe.imageUrl, /^https:\/\/cibetti\.example\.com\/recipe-images\//)
})

test('saveRecipeImage refuses a link that is not a usable photo, and stores nothing', () => {
  const pixel = 'https://example.com/pixel.gif'
  const page = 'https://example.com/moved'
  const remote = {
    [page]: { status: 200, contentType: 'text/html', bytes: 4000, image: PHOTO },
    [pixel]: { status: 200, contentType: 'image/gif', bytes: 43, image: 'R0lGOD' },
  }
  remote['https://guarded.example.com/photo.jpg'] = { status: 403, contentType: 'text/html', bytes: 287, image: '' }
  const cases = [
    [{ url: 'https://example.com/gone.jpg' }, /could not fetch that image \(HTTP 404\)/],
    [{ url: 'https://guarded.example.com/photo.jpg' }, /only shows its images to browsers \(HTTP 403\).*upload a photo/],
    [{ url: page }, /that link is not an image \(text\/html\)/],
    [{ url: pixel }, /that image looks empty/],
    [{ url: 'ftp://example.com/x.jpg' }, /must start with http/],
    [{}, /provide an image or a link to one/],
  ]
  for (const [source, expected] of cases) {
    const w = world({ remote })
    const res = w.post({ action: 'saveRecipeImage', id: w.ids.pomodoro, ...source })
    assert.match(res.error, expected)
    assert.deepEqual(w.uploads, [])
    assert.deepEqual(w.writes, [])
    assert.equal(w.locks(), 0)
  }
})

test('saveRecipeImage checks the recipe before uploading anything', () => {
  const w = world()
  const res = w.post({ action: 'saveRecipeImage', id: 'PRI-NOP-999', image: PHOTO })
  assert.match(res.error, /no recipe PRI-NOP-999/)
  assert.deepEqual(w.uploads, [])
  assert.equal(w.locks(), 0)
  // An id that cannot be a filename never reaches the host either.
  const bad = world().post({ action: 'saveRecipeImage', id: '../../etc/passwd', image: PHOTO })
  assert.match(bad.error, /bad recipe id/)
  assert.match(world().post({ action: 'saveRecipeImage', image: PHOTO }).error, /recipe id is required/)
})

test('saveRecipeImage reports what the image host said and leaves the recipe alone', () => {
  const w = world({ host: () => ({ ok: false, url: '', error: 'bad secret' }) })
  const res = w.post({ action: 'saveRecipeImage', id: w.ids.pomodoro, image: PHOTO })
  assert.match(res.error, /the image host refused it: bad secret/)
  assert.equal(gas.readRecipe(w.deps.readTab, w.ids.pomodoro).imageUrl, '')
  assert.deepEqual(w.writes, [])
  assert.equal(w.locks(), 0)
})

// ---------------------------------------------------------------------------
// Meal plan and cooking
// ---------------------------------------------------------------------------

test('savePlanEntry upserts by date and slot, filling the title from the recipe', () => {
  const w = world()
  let res = w.post({ action: 'savePlanEntry', entry: { date: '2026-09-18', slot: 'lunch', recipeId: w.ids.pomodoro, servings: 2 } })
  const added = res.kitchen.plan.find((p) => p.date === '2026-09-18')
  assert.equal(added.title, 'pasta al pomodoro')
  assert.equal(added.addedBy, 'Leandro')
  res = w.post({ action: 'savePlanEntry', entry: { date: '2026-09-18', slot: 'lunch', recipeId: null, title: 'leftovers' } })
  assert.equal(res.kitchen.plan.filter((p) => p.date === '2026-09-18').length, 1)
  assert.equal(res.kitchen.plan.find((p) => p.date === '2026-09-18').recipeId, null)
  assert.match(w.post({ action: 'savePlanEntry', entry: { date: '2026-09-19', slot: 'lunch', recipeId: null, title: '' } }).error, /recipe or a title/)
  assert.match(w.post({ action: 'savePlanEntry', entry: { date: '2026-09-19', slot: 'lunch', recipeId: 'PRI-NOP-001' } }).error, /no recipe/)
  // Dates stay text in the sheet.
  const h = gas.indexHeaders(w.tabs.MealPlan[0])
  assert.ok(w.tabs.MealPlan.slice(1).every((r) => typeof r[h.Date] === 'string'))
})

test('deletePlanEntry removes one entry', () => {
  const w = world()
  const res = w.post({ action: 'deletePlanEntry', date: '2026-09-17', slot: 'dinner' })
  assert.deepEqual(res.kitchen.plan, [])
  assert.equal(w.history()[0].action, 'delete')
})

test('recordCooked counts a cook, dates it today and marks the plan entry', () => {
  const w = world()
  const res = w.post({ action: 'recordCooked', recipeId: w.ids.pomodoro, date: '2026-09-17', slot: 'dinner' })
  assert.equal(res.recipe.timesCooked, 1)
  assert.equal(res.recipe.lastCooked, '2026-09-16')
  assert.equal(res.kitchen.plan[0].status, 'cooked')
  assert.deepEqual(w.history().map((e) => `${e.entity}:${e.action}`), ['recipe:cooked', 'plan:cooked'])
  // The pantry is not touched: deduction is a separate, opt-in savePantry.
  assert.ok(!w.writes.includes('Pantry'))
})

test('history reads newest first, pages and filters, without the lock', () => {
  const w = world()
  w.post({ action: 'savePantry', item: { ingredientId: 'salt', item: 'sale', qty: q(1, 'kg') } })
  w.post({ action: 'uncheckGrocery', id: 'G-20260916-0002' })
  w.post({ action: 'toggleFavorite', id: w.ids.pomodoro })
  const locks = w.locks()

  const all = w.post({ action: 'history' })
  assert.equal(all.ok, true)
  assert.equal(w.locks(), locks)
  assert.equal(all.total, 4) // three writes plus the seeded entry
  assert.deepEqual(all.entries.map((e) => e.entity), ['recipe', 'grocery', 'pantry', 'grocery'])
  assert.deepEqual(all.actors, ['Leandro'])

  const page = w.post({ action: 'history', offset: 1, limit: 2 })
  assert.deepEqual(page.entries.map((e) => e.entity), ['grocery', 'pantry'])
  assert.equal(page.total, 4)

  const groceryOnly = w.post({ action: 'history', entity: 'grocery' })
  assert.deepEqual(groceryOnly.entries.map((e) => e.action), ['uncheck', 'delete'])
  assert.equal(w.post({ action: 'history', actor: 'Someone else' }).total, 0)
})

test('validate reports the sheet check to a signed-in user', () => {
  const w = world()
  w.tabs.Pantry.push(plain(w.tabs.Pantry[1]))
  const res = w.post({ action: 'validate' })
  assert.equal(res.ok, true)
  // This test sheet writes its grocery rows without aisles, which the check also catches.
  assert.deepEqual(res.problems.filter((p) => p.kind === 'error').map((p) => [p.tab, p.row]), [['Pantry', 4], ['Grocery', 2], ['Grocery', 3]])
  assert.ok(res.needsData.includes('pasta'))
  assert.deepEqual(w.writes, [], 'read only')
})

// ---------------------------------------------------------------------------
// Lists and the signed-in account
// ---------------------------------------------------------------------------

test('saveTerm adds a term to a plain list, on a row that list has not reached', () => {
  const w = world()
  const before = w.tabs.Lists.length
  const res = w.post({ action: 'saveTerm', list: 'locations', name: 'cellar', names: { it: 'cantina', es: 'sótano' } })
  assert.equal(res.ok, true)
  assert.deepEqual(res.lists.locations.at(-1), { name: 'cellar', names: { en: 'cellar', it: 'cantina', es: 'sótano' } })
  // The seed fills three location rows out of thirteen, so this one lands on
  // the fourth rather than growing the tab.
  assert.equal(w.tabs.Lists.length, before)
  // And it lands there without disturbing the category that shares the row.
  assert.equal(res.lists.categories[3].name, 'bakery')
  assert.deepEqual(w.history().map((e) => [e.entity, e.action, e.entityId, e.changes]),
    [['list', 'create', 'locations:cellar', 'list: locations; name: cellar; names: {"en":"cellar","it":"cantina","es":"sótano"}']])
})

test('saveTerm appends a row when every row of that list is taken', () => {
  const w = world()
  const before = w.tabs.Lists.length
  const res = w.post({ action: 'saveTerm', list: 'categories', name: 'sweets', names: { it: 'dolciumi', es: 'dulces' }, aisle: 'bakery' })
  assert.equal(res.ok, true)
  assert.equal(w.tabs.Lists.length, before + 1)
  assert.equal(res.lists.categoryToAisle.sweets, 'bakery')
  // An aisle already placed in the walk lends its position rather than asking again.
  assert.equal(res.lists.aisleOrder.bakery, 2)
})

test('saveTerm updates the term already there, keeping the spelling other tabs store', () => {
  const w = world()
  const res = w.post({ action: 'saveTerm', list: 'tags', name: 'QUICK', names: { it: 'rapido', es: 'ligero' } })
  assert.equal(res.ok, true)
  const quick = res.lists.tags.filter((t) => t.name.toLowerCase() === 'quick')
  assert.equal(quick.length, 1, 'no second row for a different capitalisation')
  assert.deepEqual(quick[0], { name: 'quick', names: { en: 'quick', it: 'rapido', es: 'ligero' } })
  assert.deepEqual(w.history().map((e) => [e.action, e.changes]),
    [['update', 'names: {"en":"quick","it":"veloce","es":"rápido"} → {"en":"quick","it":"rapido","es":"ligero"}']])
})

test('saveTerm refuses an unknown list, a blank name, a new aisle with no position and a taken course code', () => {
  const w = world()
  const fails = [
    [{ list: 'colours', name: 'red' }, 'unknown list: colours'],
    [{ list: 'cuisines', name: '  ' }, 'name is required'],
    [{ list: 'categories', name: 'pet food' }, 'aisle is required'],
    [{ list: 'categories', name: 'pet food', aisle: 'pets' }, 'aisleOrder is required for a new aisle: pets'],
    [{ list: 'courses', name: 'street food' }, 'courseCode is required'],
    [{ list: 'courses', name: 'street food', courseCode: 'STREET' }, 'courseCode must be three letters, got: STREET'],
    [{ list: 'courses', name: 'street food', courseCode: 'pri' }, 'courseCode PRI already belongs to primi'],
  ]
  for (const [body, error] of fails) {
    const res = w.post({ action: 'saveTerm', ...body })
    assert.deepEqual(res, { ok: false, error }, JSON.stringify(body))
  }
  assert.deepEqual(w.writes, [], 'a rejected request writes nothing')
})

test('saveTerm places a brand-new aisle where the request says it goes', () => {
  const w = world()
  const res = w.post({ action: 'saveTerm', list: 'categories', name: 'pet food', aisle: 'pets', aisleOrder: 9 })
  assert.equal(res.ok, true)
  assert.equal(res.lists.aisleOrder.pets, 9)
  assert.equal(res.lists.categoryToAisle['pet food'], 'pets')
})

test('saveTerm takes a cuisine, which carries no translations', () => {
  const w = world()
  const res = w.post({ action: 'saveTerm', list: 'cuisines', name: 'japanese', names: { it: 'giapponese' } })
  assert.equal(res.ok, true)
  assert.ok(res.lists.cuisines.includes('japanese'))
  assert.deepEqual(w.history().map((e) => e.changes), ['list: cuisines; name: japanese; names: {"en":"japanese","it":"","es":""}'])
})

test('deleteTerm refuses a term some row still uses, saying where', () => {
  const w = world()
  assert.deepEqual(w.post({ action: 'deleteTerm', list: 'locations', name: 'FRIDGE' }), { ok: false, error: 'still in use: Pantry 1' })
  const res = w.post({ action: 'deleteTerm', list: 'categories', name: 'dairy' })
  assert.equal(res.ok, false)
  assert.match(res.error, /^still in use: Ingredients \d+, Grocery 1$/)
  assert.equal(w.post({ action: 'deleteTerm', list: 'slots', name: 'dinner' }).error, 'still in use: MealPlan 1')
  assert.deepEqual(w.post({ action: 'deleteTerm', list: 'colours', name: 'red' }), { ok: false, error: 'unknown list: colours' })
  assert.deepEqual(w.writes, [], 'a refused delete writes nothing')
})

test('deleteTerm drops an unused term, leaving the other lists on its row alone, and lands once when retried', () => {
  const w = world()
  w.post({ action: 'saveTerm', list: 'locations', name: 'cellar', names: { it: 'cantina', es: 'sótano' } })
  const res = w.post({ action: 'deleteTerm', list: 'locations', name: 'Cellar' })
  assert.equal(res.ok, true)
  assert.ok(!res.lists.locations.some((l) => l.name === 'cellar'))
  // The category that shares the row stays where it was.
  assert.equal(res.lists.categories[3].name, 'bakery')
  const again = w.post({ action: 'deleteTerm', list: 'locations', name: 'cellar' })
  assert.deepEqual(again.lists, res.lists)
  assert.deepEqual(w.history().slice(-1).map((e) => [e.entity, e.action, e.entityId]), [['list', 'delete', 'locations:cellar']])
  assert.equal(w.history().filter((e) => e.action === 'delete' && e.entity === 'list').length, 1)
})

test('deleteTerm takes the last category of an aisle out of the walk, and hands the position on otherwise', () => {
  const w = world()
  w.post({ action: 'saveTerm', list: 'categories', name: 'pet food', aisle: 'pets', aisleOrder: 9 })
  w.post({ action: 'saveTerm', list: 'categories', name: 'pet toys', aisle: 'pets' })
  // A hand-edited sheet: only the first pets row carries the position.
  const h = gas.indexHeaders(w.tabs.Lists[0])
  const toys = w.tabs.Lists.findIndex((r) => r[h.Categories] === 'pet toys')
  w.tabs.Lists[toys][h['Aisle order']] = ''
  let res = w.post({ action: 'deleteTerm', list: 'categories', name: 'pet food' })
  assert.equal(res.ok, true)
  assert.equal(res.lists.aisleOrder.pets, 9, 'pet toys keeps the aisle in its place')
  res = w.post({ action: 'deleteTerm', list: 'categories', name: 'pet toys' })
  assert.equal(res.ok, true)
  assert.equal(res.lists.aisleOrder.pets, undefined)
  assert.equal(res.lists.categoryToAisle['pet toys'], undefined)
})

test('deleteTerm drops a cuisine, and a tag only once no recipe carries it', () => {
  const w = world()
  w.post({ action: 'saveTerm', list: 'cuisines', name: 'japanese' })
  assert.ok(!w.post({ action: 'deleteTerm', list: 'cuisines', name: 'japanese' }).lists.cuisines.includes('japanese'))
  const tagged = w.post({ action: 'deleteTerm', list: 'tags', name: 'quick' })
  assert.match(tagged.error, /^still in use: Recipes \d+$/)
})

test('saveLanguage writes the caller own row, and only that row', () => {
  const w = world()
  const header = (tab) => plain(gas.headersFor(tab))
  const row = (tab, cells) => plain(gas.cellsToRow(cells, gas.headersFor(tab)))
  w.tabs.Users.push(row('Users', { Email: 'other@example.com', Name: 'Other', Language: 'es' }))
  assert.deepEqual(header('Users'), ['Email', 'Name', 'Language'])

  const res = w.post({ action: 'saveLanguage', language: 'en' })
  assert.deepEqual(res, { ok: true, me: { authorized: true, name: 'Leandro', language: 'en', reason: '' } })
  const users = w.read('Users', gas.mapRowToUser)
  assert.deepEqual(users.map((u) => [u.email, u.language]), [['leandro@example.com', 'en'], ['other@example.com', 'es']])
  assert.deepEqual(w.history().map((e) => [e.entity, e.action, e.label, e.changes]), [['user', 'update', 'Leandro', 'language: it → en']])
})

test('saveLanguage clears the choice, and refuses a language the app does not ship', () => {
  const w = world()
  assert.equal(w.post({ action: 'saveLanguage', language: '' }).me.language, '')
  assert.equal(w.read('Users', gas.mapRowToUser)[0].language, '')
  assert.deepEqual(w.post({ action: 'saveLanguage', language: 'de' }),
    { ok: false, error: 'language must be one of en, it, es, got: de' })
})

test('saveTerm and saveLanguage can run twice, as the client retries them, and land once', () => {
  const w = world()
  const body = { action: 'saveTerm', list: 'categories', name: 'pet food', names: { it: 'cibo per animali' }, aisle: 'pets', aisleOrder: 9 }
  const first = w.post(body)
  const rows = w.tabs.Lists.length
  const again = w.post(body)
  assert.deepEqual(again.lists, first.lists)
  assert.equal(w.tabs.Lists.length, rows, 'no second row')
  w.post({ action: 'saveLanguage', language: 'en' })
  w.post({ action: 'saveLanguage', language: 'en' })
  assert.deepEqual(w.history().map((e) => `${e.entity}:${e.action}`), ['list:create', 'user:update'])
})
