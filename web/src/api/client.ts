/**
 * Typed API client for the cibetti backend.
 *
 * Two modes, chosen automatically from `VITE_API_URL`:
 *  - **backend mode** — public reads via GET, everything else via POST. Writes
 *    deliberately use `Content-Type: text/plain` so the browser treats them as
 *    "simple" requests and skips the CORS preflight an Apps Script web app
 *    cannot answer; the backend parses the JSON string body itself.
 *  - **mock mode** — no backend at all: an in-memory copy of the fixtures in
 *    `mock.ts`, mutated in place. The whole UI works with no Google account and
 *    writes persist for the session.
 *
 * The read cache is here from day one rather than bolted on later. Every Apps
 * Script call has a fixed latency floor of roughly a second even for a trivial
 * response, so an uncached UI feels broken no matter how fast the sheet is.
 * Georgie shipped without it and its own carry-over notes flag that as the
 * biggest missed win.
 */
import { config, hasBackend } from '@/config'
import { itemKey, needsDataIds } from '@/lib/ingredients'
import { roundForStorage, type Quantity } from '@/lib/units'
import type {
  Bootstrap, GroceryItem, GrocerySource, HistoryEntry, Ingredient, Kitchen, MealPlanEntry, Me, PantryItem, RecipeFull,
} from './types'
import { historyEntry } from '@/lib/history'
import { mintGroceryId, mintIngredientId, mintRecipeId } from './ids'
import { freshMockStore, mockBootstrap, mockKitchen, type MockStore } from './mock'

/** Shape of every backend JSON response. */
type ApiEnvelope<T> = ({ ok: true } & T) | { ok: false; error: string }

/** Raised when the backend returns `{ ok: false }` or the request fails. */
export class ApiError extends Error {}

/** Supplies the signed-in user's ID token for gated calls. Wired up in Phase 3. */
let getIdToken: () => string | null = () => null

export function setIdTokenProvider(provider: () => string | null): void {
  getIdToken = provider
}

/**
 * How long one attempt may take. A cold Apps Script can take tens of seconds,
 * so these are generous; reads are also retried (below), so they give up on a
 * stuck attempt sooner than a write, which is never sent twice.
 */
const READ_TIMEOUT_MS = 45_000
const WRITE_TIMEOUT_MS = 45_000

/**
 * Pauses before retrying a read. After the script has been idle, Google spins
 * up a fresh instance per concurrent request: some of those take half a minute
 * and some come back as Google's own "page not found" HTML instead of our JSON.
 * A second try reaches a warm instance.
 */
const RETRY_DELAYS_MS = [1_000, 3_000]

/** POST actions that only read, and so are safe to send again. */
const READ_ACTIONS = new Set(['me', 'kitchen', 'history', 'validate'])

// ---------------------------------------------------------------------------
// Read cache
// ---------------------------------------------------------------------------

const CACHE_TTL_MS = 30_000

const cache = new Map<string, { value: unknown; expires: number }>()

/**
 * Cache a read for 30s. Values are cloned on the way IN and on the way OUT, so
 * a caller mutating what it got back can never corrupt the next reader's copy.
 */
async function cached<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && hit.expires > Date.now()) return structuredClone(hit.value) as T
  const value = await fetcher()
  cache.set(key, { value: structuredClone(value), expires: Date.now() + CACHE_TTL_MS })
  return value
}

/** Drop specific keys after a write that could have changed them. */
function invalidate(...keys: string[]): void {
  for (const key of keys) cache.delete(key)
}

/** Drop everything — on sign-out, so one account never sees another's rows. */
export function clearReadCache(): void {
  cache.clear()
}

const KEY = {
  bootstrap: 'bootstrap',
  kitchen: 'kitchen',
  recipe: (id: string) => `recipe:${id}`,
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

function unwrap<T>(payload: ApiEnvelope<T>): T {
  if (!payload || typeof payload !== 'object') throw new ApiError('malformed response')
  if (!('ok' in payload) || payload.ok !== true) {
    throw new ApiError('error' in payload ? payload.error : 'unknown error')
  }
  const { ok: _ok, ...rest } = payload as { ok: true } & T
  return rest as T
}

/**
 * The request never got an answer from our backend: a network error, a timeout,
 * or Google answering in our place. As opposed to an `ok: false`, which is the
 * backend's real answer and is never retried.
 */
export class TransientApiError extends ApiError {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function attempt<T>(url: string, init: RequestInit, timeoutMs: number): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch (err) {
    throw new TransientApiError(`request failed: ${String(err)}`)
  }
  if (!res.ok) throw new TransientApiError(`${res.status} ${res.statusText}`)
  let payload: ApiEnvelope<T>
  try {
    payload = (await res.json()) as ApiEnvelope<T>
  } catch {
    throw new TransientApiError('the response was not JSON')
  }
  return unwrap<T>(payload)
}

/** Identical reads already on their way: a second caller waits for the first. */
const inFlight = new Map<string, Promise<unknown>>()

/**
 * Sends a request. Reads are shared while in flight (fewer concurrent requests
 * means fewer cold instances) and retried on a transient failure; writes go
 * exactly once, since a write that timed out may still have been applied.
 */
function send<T>(url: string, init: RequestInit, read: boolean): Promise<T> {
  if (!read) return attempt<T>(url, init, WRITE_TIMEOUT_MS)
  const key = `${init.method ?? 'GET'} ${url} ${String(init.body ?? '')}`
  const pending = inFlight.get(key)
  if (pending) return pending as Promise<T>
  const run = (async () => {
    for (let i = 0; ; i++) {
      try {
        return await attempt<T>(url, init, READ_TIMEOUT_MS)
      } catch (err) {
        if (!(err instanceof TransientApiError) || i >= RETRY_DELAYS_MS.length) throw err
        await sleep(RETRY_DELAYS_MS[i])
      }
    }
  })().finally(() => inFlight.delete(key))
  inFlight.set(key, run)
  return run
}

async function get<T>(action: string, params: Record<string, string> = {}): Promise<T> {
  const query = new URLSearchParams({ action, ...params })
  const token = getIdToken()
  if (token) query.set('idToken', token)
  return send<T>(`${config.apiUrl}?${query.toString()}`, {}, true)
}

async function post<T>(body: Record<string, unknown>): Promise<T> {
  const token = getIdToken()
  return send<T>(config.apiUrl, {
    method: 'POST',
    // text/plain avoids the CORS preflight Apps Script cannot answer.
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(token ? { ...body, idToken: token } : body),
  }, READ_ACTIONS.has(String(body.action)))
}

// ---------------------------------------------------------------------------
// The mock store
// ---------------------------------------------------------------------------

let store: MockStore = freshMockStore()

/** Reset between tests, and when leaving demo mode. */
export function resetMockStore(): void {
  store = freshMockStore()
  clearReadCache()
}

const clone = <T,>(value: T): T => structuredClone(value)

function nextGroceryId(): string {
  const today = new Date()
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  return mintGroceryId(day, store.grocery.map((g) => g.id))
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** The public payload: recipe cards, the ingredient catalog and the taxonomy. */
export async function getBootstrap(): Promise<Bootstrap> {
  if (!hasBackend) return clone(mockBootstrap(store))
  return cached(KEY.bootstrap, () => get<Bootstrap>('bootstrap'))
}

/** One recipe, with its ingredient and step rows. */
export async function getRecipe(id: string): Promise<RecipeFull | null> {
  if (!hasBackend) return clone(store.recipes.find((r) => r.id === id) ?? null)
  return cached(KEY.recipe(id), async () => {
    const data = await get<{ recipe: RecipeFull | null }>('recipe', { id })
    return data.recipe
  })
}

/** Everything behind the sign-in gate, in one request. */
export async function getKitchen(): Promise<Kitchen> {
  if (!hasBackend) return clone(mockKitchen(store))
  return cached(KEY.kitchen, async () => {
    const data = await post<{ kitchen: Kitchen }>({ action: 'kitchen' })
    return data.kitchen
  })
}

/**
 * Who the backend thinks you are. In mock mode there is no sign-in, so we grant
 * access — otherwise the whole write half of the UI would be unreachable on a
 * fresh clone.
 */
export async function fetchMe(): Promise<Me> {
  if (!hasBackend) {
    return { authorized: true, name: 'you', language: '', reason: 'mock mode' }
  }
  return post<Me>({ action: 'me' })
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export interface NewGroceryLine {
  ingredientId: string | null
  item: string
  qty: Quantity
  source: GrocerySource
  sourceId: string
  notes?: string
}

/** Add lines to the shopping list, merging into open rows for the same thing. */
export async function addGroceryItems(lines: NewGroceryLine[]): Promise<GroceryItem[]> {
  if (!hasBackend) return mockWrite(() => {
    const added: GroceryItem[] = []
    for (const line of lines) {
      const key = itemKey(line.ingredientId, line.item)
      const open = store.grocery.find((g) => !g.checked && itemKey(g.ingredientId, g.item) === key)
      const ing = store.ingredients.find((i) => i.id === line.ingredientId)
      if (open && open.qty.unit === line.qty.unit && open.qty.amount !== null && line.qty.amount !== null) {
        open.qty = { amount: roundForStorage(open.qty.amount + line.qty.amount), unit: open.qty.unit }
        added.push(clone(open))
        continue
      }
      const row: GroceryItem = {
        id: nextGroceryId(),
        ingredientId: line.ingredientId,
        item: line.item,
        qty: line.qty,
        category: ing?.category ?? '',
        aisle: ing?.aisle ?? '',
        source: line.source,
        sourceId: line.sourceId,
        added: new Date().toISOString(),
        addedBy: 'you',
        checked: false,
        checkedAt: '',
        boughtQty: null,
        notes: line.notes ?? '',
      }
      store.grocery.push(row)
      added.push(clone(row))
    }
    return added
  })

  invalidate(KEY.kitchen)
  const data = await post<{ items: GroceryItem[] }>({ action: 'addGrocery', lines })
  return data.items
}

/** Tick something off. `pantry` is the patch the engine computed for the shelf. */
export async function checkGroceryItem(
  id: string,
  bought: Quantity,
  pantry: { ingredientId: string | null; item: string; qty: Quantity; lastBought?: string; needsReview?: boolean },
): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    const row = store.grocery.find((g) => g.id === id)
    if (row) {
      row.checked = true
      row.checkedAt = new Date().toISOString()
      row.boughtQty = bought
    }
    const key = itemKey(pantry.ingredientId, pantry.item)
    const existing = store.pantry.find((p) => itemKey(p.ingredientId, p.item) === key)
    if (existing) {
      existing.qty = pantry.qty
      if (pantry.lastBought) existing.lastBought = pantry.lastBought
      if (pantry.needsReview !== undefined) existing.needsReview = pantry.needsReview
    } else {
      store.pantry.push({
        ingredientId: pantry.ingredientId, item: pantry.item, qty: pantry.qty,
        location: '', opened: '', bestBefore: '', lastBought: pantry.lastBought ?? '',
        lowThreshold: null, needsReview: pantry.needsReview ?? false, notes: '',
      })
    }
    return clone(mockKitchen(store))
  })

  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'checkGrocery', id, bought, pantry })
  return data.kitchen
}

/** Put something back on the list. Deliberately does NOT un-add it from the pantry. */
export async function uncheckGroceryItem(id: string): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    const row = store.grocery.find((g) => g.id === id)
    if (row) {
      row.checked = false
      row.checkedAt = ''
      row.boughtQty = null
    }
    return clone(mockKitchen(store))
  })
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'uncheckGrocery', id })
  return data.kitchen
}

/** Empty the basket: drop every checked row. */
export async function clearCheckedGrocery(): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    store.grocery = store.grocery.filter((g) => !g.checked)
    return clone(mockKitchen(store))
  })
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'clearChecked' })
  return data.kitchen
}

/** Write one pantry row — used by the shelf editor and by cook-mode deduction. */
export async function savePantryItem(item: PantryItem): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    const key = itemKey(item.ingredientId, item.item)
    const idx = store.pantry.findIndex((p) => itemKey(p.ingredientId, p.item) === key)
    if (idx >= 0) store.pantry[idx] = clone(item)
    else store.pantry.push(clone(item))
    return clone(mockKitchen(store))
  })
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'savePantry', item })
  return data.kitchen
}

/**
 * Cook mode's deduction: new quantities for rows already on the shelf, written
 * together in one request (all or nothing). Nothing but the quantity changes.
 */
export async function deductPantry(
  patches: Array<{ ingredientId: string | null; item: string; qty: Quantity }>,
): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    const rows = patches.map((p) => {
      const key = itemKey(p.ingredientId, p.item)
      const row = store.pantry.find((r) => itemKey(r.ingredientId, r.item) === key)
      if (!row) throw new ApiError(`no pantry row for ${p.ingredientId ?? p.item}`)
      return { row, qty: p.qty }
    })
    for (const { row, qty } of rows) row.qty = { ...qty }
    return clone(mockKitchen(store))
  })
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'deductPantry', patches })
  return data.kitchen
}

/** Remove a pantry row entirely. */
export async function deletePantryItem(ingredientId: string | null, item: string): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    const key = itemKey(ingredientId, item)
    store.pantry = store.pantry.filter((p) => itemKey(p.ingredientId, p.item) !== key)
    return clone(mockKitchen(store))
  })
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'deletePantry', ingredientId, item })
  return data.kitchen
}

// ---------------------------------------------------------------------------
// Catalog, recipes and the plan
// ---------------------------------------------------------------------------

/** Today as ISO `YYYY-MM-DD`, in local time. */
function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * Create or update a catalog ingredient. An empty `id` creates one, with a slug
 * minted from the English name; adding an alias is just saving with a longer
 * `aliases` list.
 */
export async function saveIngredient(ingredient: Ingredient): Promise<Ingredient> {
  if (!hasBackend) return mockWrite(() => {
    const aisle = store.lists.categoryToAisle[ingredient.category] ?? ''
    const aliases = [...new Set(ingredient.aliases.map((a) => a.trim()).filter(Boolean))]
    if (!ingredient.id) {
      const created: Ingredient = {
        ...clone(ingredient), aliases, aisle, archived: false,
        id: mintIngredientId(ingredient.names.en, store.ingredients.map((i) => i.id)),
      }
      store.ingredients.push(created)
      return clone(created)
    }
    const idx = store.ingredients.findIndex((i) => i.id === ingredient.id)
    if (idx === -1) throw new ApiError(`no ingredient ${ingredient.id}`)
    store.ingredients[idx] = { ...clone(ingredient), aliases, aisle, archived: store.ingredients[idx].archived }
    return clone(store.ingredients[idx])
  })
  invalidate(KEY.bootstrap)
  const data = await post<{ ingredient: Ingredient }>({ action: 'saveIngredient', ingredient })
  return data.ingredient
}

/** Hide an ingredient from the catalog (or bring it back). Recipes that use it keep working. */
export async function archiveIngredient(id: string, archived = true): Promise<Ingredient> {
  if (!hasBackend) return mockWrite(() => {
    const ing = store.ingredients.find((i) => i.id === id)
    if (!ing) throw new ApiError(`no ingredient ${id}`)
    ing.archived = archived
    return clone(ing)
  })
  invalidate(KEY.bootstrap)
  const data = await post<{ ingredient: Ingredient }>({ action: 'archiveIngredient', id, archived })
  return data.ingredient
}

/**
 * Create or update a recipe with its lines and steps, replaced together. An
 * empty `id` mints an Artusi number. Cook counts, favorite and archived are
 * kept from the stored recipe: they have their own calls.
 */
export async function saveRecipe(recipe: RecipeFull): Promise<RecipeFull> {
  if (!hasBackend) return mockWrite(() => {
    const existing = recipe.id ? store.recipes.find((r) => r.id === recipe.id) : undefined
    if (recipe.id && !existing) throw new ApiError(`no recipe ${recipe.id}`)
    const id = recipe.id || mintRecipeId(recipe.title, recipe.course, store.lists.courseCodes, store.recipes.map((r) => r.id))
    const ingredients = recipe.ingredients.map((l, i) => ({ ...clone(l), recipeId: id, sort: i + 1, lineId: `${id}#${i + 1}` }))
    const steps = recipe.steps.map((s, i) => ({ ...clone(s), recipeId: id, step: i + 1 }))
    const parts = [recipe.prepMin, recipe.cookMin, recipe.restMin].filter((n): n is number => n !== null)
    const saved: RecipeFull = {
      ...clone(recipe),
      id,
      ingredients,
      steps,
      totalMin: parts.length ? parts.reduce((a, b) => a + b, 0) : null,
      ingredientIds: [...new Set(ingredients.map((l) => l.ingredientId).filter((x): x is string => Boolean(x)))],
      timesCooked: existing?.timesCooked ?? 0,
      lastCooked: existing?.lastCooked ?? '',
      favorite: existing?.favorite ?? false,
      archived: existing?.archived ?? false,
    }
    if (existing) store.recipes[store.recipes.indexOf(existing)] = saved
    else store.recipes.push(saved)
    return clone(saved)
  })
  invalidate(KEY.bootstrap, KEY.recipe(recipe.id))
  const data = await post<{ recipe: RecipeFull }>({ action: 'saveRecipe', recipe })
  invalidate(KEY.recipe(data.recipe.id))
  return data.recipe
}

function mockRecipe(id: string): RecipeFull {
  const recipe = store.recipes.find((r) => r.id === id)
  if (!recipe) throw new ApiError(`no recipe ${id}`)
  return recipe
}

/** Hide a recipe from the collection (or bring it back). Its link keeps opening. */
export async function archiveRecipe(id: string, archived = true): Promise<RecipeFull> {
  if (!hasBackend) return mockWrite(() => {
    mockRecipe(id).archived = archived
    return clone(mockRecipe(id))
  })
  invalidate(KEY.bootstrap, KEY.recipe(id))
  const data = await post<{ recipe: RecipeFull }>({ action: 'archiveRecipe', id, archived })
  return data.recipe
}

/** Star or unstar a recipe; without `favorite`, flips it. */
export async function toggleFavorite(id: string, favorite?: boolean): Promise<RecipeFull> {
  if (!hasBackend) return mockWrite(() => {
    const recipe = mockRecipe(id)
    recipe.favorite = favorite ?? !recipe.favorite
    return clone(recipe)
  })
  invalidate(KEY.bootstrap, KEY.recipe(id))
  const data = await post<{ recipe: RecipeFull }>({ action: 'toggleFavorite', id, favorite })
  return data.recipe
}

/** Plan a meal, keyed by (date, slot): saving the same slot again replaces it. */
export async function savePlanEntry(entry: MealPlanEntry): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    const recipe = entry.recipeId ? mockRecipe(entry.recipeId) : null
    const idx = store.plan.findIndex((p) => p.date === entry.date && p.slot === entry.slot)
    const saved: MealPlanEntry = {
      ...clone(entry),
      title: entry.title || recipe?.title || '',
      addedBy: idx >= 0 ? store.plan[idx].addedBy : 'you',
    }
    if (idx >= 0) store.plan[idx] = saved
    else store.plan.push(saved)
    store.plan.sort((a, b) => (a.date === b.date ? a.slot.localeCompare(b.slot) : a.date.localeCompare(b.date)))
    return clone(mockKitchen(store))
  })
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'savePlanEntry', entry })
  return data.kitchen
}

/** Take a meal off the plan. */
export async function deletePlanEntry(date: string, slot: string): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    store.plan = store.plan.filter((p) => !(p.date === date && p.slot === slot))
    return clone(mockKitchen(store))
  })
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'deletePlanEntry', date, slot })
  return data.kitchen
}

/**
 * Count a cook and date it today; with a plan date and slot, mark that meal
 * cooked. Taking ingredients out of the pantry is separate and opt-in
 * (`savePantryItem` per line).
 */
export async function recordCooked(
  recipeId: string,
  plan?: { date: string; slot: string },
): Promise<{ recipe: RecipeFull; kitchen: Kitchen }> {
  if (!hasBackend) return mockWrite(() => {
    const recipe = mockRecipe(recipeId)
    recipe.timesCooked += 1
    recipe.lastCooked = localToday()
    const entry = plan && store.plan.find((p) => p.date === plan.date && p.slot === plan.slot)
    if (entry) entry.status = 'cooked'
    return { recipe: clone(recipe), kitchen: clone(mockKitchen(store)) }
  })
  invalidate(KEY.kitchen, KEY.bootstrap, KEY.recipe(recipeId))
  return post<{ recipe: RecipeFull; kitchen: Kitchen }>({ action: 'recordCooked', recipeId, ...plan })
}

// ---------------------------------------------------------------------------
// Mock History: every mock write is logged the way the backend logs real ones
// ---------------------------------------------------------------------------

type Snapshot = Pick<MockStore, 'pantry' | 'grocery' | 'plan' | 'ingredients' | 'recipes'>

/** A recipe as History shows it: lines and steps flattened to text. */
function recipeForHistory(r: RecipeFull): object {
  return {
    ...r,
    ingredients: r.ingredients.map((l) => `${l.qty.amount === null ? '' : `${l.qty.amount} `}${l.qty.unit} ${l.item}`),
    steps: r.steps.map((s) => s.text),
  }
}

/**
 * Runs a mock write and records what it changed, entity by entity, by
 * comparing the store before and after — so the activity page works in mock
 * mode without every write describing itself.
 */
function mockWrite<T>(fn: () => T): T {
  const before: Snapshot = clone({
    pantry: store.pantry, grocery: store.grocery, plan: store.plan, ingredients: store.ingredients, recipes: store.recipes,
  })
  try {
    return fn()
  } finally {
    const timestamp = new Date().toISOString()
    const log = (entity: HistoryEntry['entity'], entityId: string, label: string, a: object | undefined, b: object | undefined, action?: string) => {
      const entry = historyEntry({ timestamp, actor: 'you', action, entity, entityId, label, before: a ?? null, after: b ?? null })
      if (entry) store.history.push(entry)
    }
    const diff = <R,>(entity: HistoryEntry['entity'], was: R[], now: R[], key: (r: R) => string, label: (r: R) => string, shape: (r: R) => object = (r) => r as object, actionOf?: (a: R, b: R) => string | undefined) => {
      const old = new Map(was.map((r) => [key(r), r]))
      const cur = new Map(now.map((r) => [key(r), r]))
      for (const [k, r] of cur) {
        const prev = old.get(k)
        log(entity, k, label(r), prev && shape(prev), shape(r), prev && actionOf ? actionOf(prev, r) : undefined)
      }
      for (const [k, r] of old) if (!cur.has(k)) log(entity, k, label(r), shape(r), undefined)
    }
    diff('pantry', before.pantry, store.pantry, (p) => itemKey(p.ingredientId, p.item).replace(/^~/, ''), (p) => p.item, undefined,
      (a, b) => (a.qty.unit !== b.qty.unit ? 'overwrite' : undefined))
    diff('grocery', before.grocery, store.grocery, (g) => g.id, (g) => g.item, undefined,
      (a, b) => (a.checked !== b.checked ? (b.checked ? 'check' : 'uncheck') : undefined))
    diff('plan', before.plan, store.plan, (e) => `${e.date} ${e.slot}`, (e) => e.title)
    diff('ingredient', before.ingredients, store.ingredients, (i) => i.id, (i) => i.names.en, undefined,
      (a, b) => (a.archived !== b.archived ? (b.archived ? 'archive' : 'unarchive') : undefined))
    diff('recipe', before.recipes, store.recipes, (r) => r.id, (r) => r.title, recipeForHistory,
      (a, b) => (a.timesCooked !== b.timesCooked ? 'cooked' : a.archived !== b.archived ? (b.archived ? 'archive' : 'unarchive') : a.favorite !== b.favorite ? 'favorite' : undefined))
  }
}

/** One page of the activity log, newest first. */
export interface HistoryPage {
  entries: HistoryEntry[]
  total: number
  actors: string[]
}

/** The activity log: every change anyone made, newest first, filterable. */
export async function getHistory(query: { offset?: number; limit?: number; entity?: string; actor?: string } = {}): Promise<HistoryPage> {
  if (!hasBackend) {
    const all = [...store.history].reverse()
    const filtered = all.filter((e) => (!query.entity || e.entity === query.entity) && (!query.actor || e.actor === query.actor))
    const offset = query.offset ?? 0
    return clone({
      entries: filtered.slice(offset, offset + (query.limit ?? 50)),
      total: filtered.length,
      actors: [...new Set(all.map((e) => e.actor))].sort(),
    })
  }
  const data = await post<HistoryPage>({ action: 'history', ...query })
  return data
}

/** One finding of the sheet check: where, what, and what to do about it. */
export interface SheetProblem {
  tab: string
  /** The sheet row number (header is row 1), or '' for a whole-ingredient finding. */
  row: number | ''
  problem: string
  fix: string
  /** 'error': inconsistent data. 'data': consistent, but missing a conversion. */
  kind: 'error' | 'data'
}

export interface SheetCheck {
  problems: SheetProblem[]
  /** Ingredients in use with no grams per piece or per ml. */
  needsData: string[]
}

/**
 * The backend's sheet check, the same one `validateSheet` writes to the
 * Validation tab. Mock data is written by the app, so it only has conversion gaps.
 */
export async function getSheetCheck(): Promise<SheetCheck> {
  if (!hasBackend) {
    const used = [...store.recipes.flatMap((r) => r.ingredients.map((l) => l.ingredientId)), ...store.pantry.map((p) => p.ingredientId)]
    return { problems: [], needsData: [...needsDataIds(store.ingredients, used)] }
  }
  const data = await post<SheetCheck>({ action: 'validate' })
  return { problems: data.problems, needsData: data.needsData }
}
