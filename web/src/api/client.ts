/**
 * Typed API client for the cibetti backend: a Cloudflare Worker with a JSON API
 * under `/api/v1` (see `server/README.md`). Pages call the functions here and
 * never the network themselves.
 *
 * Two modes, chosen automatically from `VITE_API_URL`:
 *  - **backend mode** — every call goes to the Worker, through pomuku's client
 *    (`backend.ts`), which carries the session, retries reads and keeps what it
 *    read on the device, so a page opens on the last copy while the fresh one
 *    is on its way (`peekBootstrap`, `peekKitchen`, `peekRecipe`).
 *  - **mock mode** — no backend at all: an in-memory copy of the fixtures in
 *    `mock.ts`, mutated in place. The whole UI works with no Google account and
 *    writes persist for the session.
 */
import { ApiError as BackendError, OutdatedDataError as BackendOutdated } from '@lndrstrll/pomuku-data'
import { onSignOut, real } from '@/backend'
import { hasBackend } from '@/config'
import { itemKey, needsDataIds } from '@/lib/ingredients'
import { isWebUrl } from '@/lib/bookmark'
import { termInUse, termUsage, withoutTerm } from '@/lib/terms'
import { roundForStorage, type Quantity } from '@/lib/units'
import type { LangCode } from '@/lib/parse'
import type {
  Bootstrap, GroceryItem, GrocerySource, HistoryEntry, Ingredient, Kitchen, ListKey, Lists, MealPlanEntry,
  PantryItem, Product, RecipeFull, Term,
} from './types'
import { historyEntry, OVERWRITE_NOTE } from '@/lib/history'
import { mintGroceryId, mintIngredientId, mintProductId, mintRecipeId } from './ids'
import { freshMockStore, MOCK_IMPORT_REPLY, MOCK_IMPORT_SOURCE, mockBootstrap, mockKitchen, type MockStore } from './mock'

/** Raised when the backend refuses a request or can't be reached; mock mode raises it as a refusal. */
export class ApiError extends BackendError {
  constructor(message: string) {
    super(422, message)
  }
}

/**
 * A write was refused: the page was showing a copy that has changed since. The
 * page now has the fresh data, so the person can look again and repeat the change.
 */
export class OutdatedDataError extends BackendOutdated {
  constructor(message: string) {
    super(message, null)
  }
}

// ---------------------------------------------------------------------------
// The backend
// ---------------------------------------------------------------------------

/** What is read whole and kept on the device: where from, and whose it is. */
interface Kept<T> {
  key: string
  path: string
  scope: 'public' | 'account'
  pick: (answer: any) => T
}

const BOOTSTRAP: Kept<Bootstrap> = { key: 'bootstrap', path: '/bootstrap', scope: 'public', pick: (answer) => answer }
const KITCHEN: Kept<Kitchen> = { key: 'larder', path: '/kitchen', scope: 'account', pick: (answer) => answer.kitchen }
const RECIPE = (id: string): Kept<RecipeFull | null> => (
  { key: `cookbook:${id}`, path: `/cookbook/${encodeURIComponent(id)}`, scope: 'public', pick: (answer) => answer.recipe }
)

const read = async <T,>(kept: Kept<T>): Promise<T> => kept.pick(await real!.read(kept.key, kept.path, kept.scope))

/**
 * Copies handed to a page from the device and not yet compared with the
 * backend: what was shown, and the read that will tell whether it changed.
 */
interface ShownCopy {
  json: string
  read: () => Promise<unknown>
  fresh: Promise<unknown>
}
const shown = new Map<string, ShownCopy>()
onSignOut(() => shown.clear())

/** The copy kept on the device, for a page to show at once, with the fresh read on its way. Null when there is none. */
function peek<T>(kept: Kept<T>): T | null {
  if (!real) return null
  // asked for first: the client files an account's copies apart once it knows a read is the account's
  const fresh = read(kept)
  fresh.catch(() => undefined)
  const copy = real.peek<unknown>(kept.key)
  if (copy === null) return null
  const value = kept.pick(copy)
  if (!shown.has(kept.key)) {
    const entry: ShownCopy = { json: JSON.stringify(value), read: () => read(kept), fresh }
    shown.set(kept.key, entry)
    // once it arrives the page shows it, so a write made from then on is made from fresh data
    fresh.then(() => { if (!checking && shown.get(kept.key) === entry) shown.delete(kept.key) }, () => undefined)
  }
  return value
}

/** Writes waiting for a shown copy to be compared: until they have, its entry stays. */
let checking = 0

/**
 * Before a write: a copy from the device still unconfirmed when the write
 * starts may be what the page computed the write from, so it is compared with
 * the backend's first. If that had changed, the write is refused; the page has
 * already received the fresh value. A copy confirmed earlier had already been
 * replaced on screen, so it holds nothing up.
 */
async function confirmShown(): Promise<void> {
  const pending = [...shown.entries()]
  if (!pending.length) return
  checking += 1
  try {
    const now = await Promise.all(pending.map(([, entry]) => entry.fresh.catch(() => entry.read())))
    for (const [key, entry] of pending) if (shown.get(key) === entry) shown.delete(key)
    if (pending.some(([, entry], i) => JSON.stringify(now[i]) !== entry.json)) {
      throw new OutdatedDataError('the data changed since this page opened; it now shows the latest, check and try again')
    }
  } catch (err) {
    if (err instanceof OutdatedDataError) throw err
    throw new OutdatedDataError('could not check the latest data; try again')
  } finally {
    checking -= 1
  }
}

/** A write: sent once, after the data it was computed from has been confirmed. */
async function save<T>(path: string, body: unknown = {}, method = 'POST'): Promise<T> {
  await confirmShown()
  return real!.request<T>(method, path, method === 'DELETE' ? undefined : body)
}

const at = (id: string) => encodeURIComponent(id)

/** Tells `listener` about every fresh copy, whoever asked for it. */
const onFresh = <T,>(kept: Kept<T>, listener: (value: T) => void): (() => void) =>
  real ? real.onFresh(kept.key, (answer) => listener(kept.pick(answer))) : () => undefined

// ---------------------------------------------------------------------------
// The mock store
// ---------------------------------------------------------------------------

let store: MockStore = freshMockStore()

/** Reset between tests. */
export function resetMockStore(): void {
  store = freshMockStore()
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
  return read(BOOTSTRAP)
}

/** One recipe, with its ingredient and step rows. */
export async function getRecipe(id: string): Promise<RecipeFull | null> {
  if (!hasBackend) return clone(store.recipes.find((r) => r.id === id) ?? null)
  return read(RECIPE(id))
}

/** Everything behind the sign-in gate, in one request. */
export async function getKitchen(): Promise<Kitchen> {
  if (!hasBackend) return clone(mockKitchen(store))
  return read(KITCHEN)
}

/** The bootstrap kept on the device, to show while `getBootstrap` fetches the fresh one. */
export function peekBootstrap(): Bootstrap | null {
  return peek(BOOTSTRAP)
}

/** A recipe kept on the device, to show while `getRecipe` fetches the fresh one. */
export function peekRecipe(id: string): RecipeFull | null {
  return peek(RECIPE(id))
}

/** The signed-in account's kitchen kept on the device, to show while `getKitchen` fetches it. */
export function peekKitchen(): Kitchen | null {
  return peek(KITCHEN)
}

/** Called with every fresh bootstrap read from the backend, whoever asked for it. */
export function onFreshBootstrap(listener: (value: Bootstrap) => void): () => void {
  return onFresh(BOOTSTRAP, listener)
}

/** Called with every fresh kitchen read from the backend, whoever asked for it. */
export function onFreshKitchen(listener: (value: Kitchen) => void): () => void {
  return onFresh(KITCHEN, listener)
}

/** Called with every fresh copy of one recipe read from the backend, whoever asked for it. */
export function onFreshRecipe(id: string, listener: (value: RecipeFull | null) => void): () => void {
  return onFresh(RECIPE(id), listener)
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

  const data = await save<{ items: GroceryItem[] }>('/kitchen/grocery', { lines })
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

  const data = await save<{ kitchen: Kitchen }>(`/kitchen/grocery/${at(id)}/check`, { bought, pantry })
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
  const data = await save<{ kitchen: Kitchen }>(`/kitchen/grocery/${at(id)}/uncheck`)
  return data.kitchen
}

/** Empty the basket: drop every checked row. */
export async function clearCheckedGrocery(): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    store.grocery = store.grocery.filter((g) => !g.checked)
    return clone(mockKitchen(store))
  })
  const data = await save<{ kitchen: Kitchen }>('/kitchen/grocery/clear')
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
  const data = await save<{ kitchen: Kitchen }>('/kitchen/pantry', { item })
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
  const data = await save<{ kitchen: Kitchen }>('/kitchen/pantry/deduct', { patches })
  return data.kitchen
}

/** Remove a pantry row entirely. */
export async function deletePantryItem(ingredientId: string | null, item: string): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    const key = itemKey(ingredientId, item)
    store.pantry = store.pantry.filter((p) => itemKey(p.ingredientId, p.item) !== key)
    return clone(mockKitchen(store))
  })
  const data = await save<{ kitchen: Kitchen }>('/kitchen/pantry/remove', { ingredientId, item })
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
  const data = await save<{ ingredient: Ingredient }>('/catalog', { ingredient })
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
  const data = await save<{ ingredient: Ingredient }>(`/catalog/${at(id)}/archive`, { archived })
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
    if (recipe.bookmark && !isWebUrl(recipe.sourceUrl)) throw new ApiError('sourceUrl must be a web link starting with http:// or https://')
    if (recipe.bookmark && (recipe.ingredients.length || recipe.steps.length)) throw new ApiError('a bookmark has no ingredients or steps: save it as a recipe instead')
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
      bookmark: Boolean(recipe.bookmark),
    }
    if (existing) store.recipes[store.recipes.indexOf(existing)] = saved
    else store.recipes.push(saved)
    return clone(saved)
  })
  const data = await save<{ recipe: RecipeFull }>('/cookbook', { recipe })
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
  const data = await save<{ recipe: RecipeFull }>(`/cookbook/${at(id)}/archive`, { archived })
  return data.recipe
}

/**
 * Delete a recipe for good: its card, lines and steps. The backend refuses one
 * still on a planned meal. History keeps what it was.
 */
export async function deleteRecipe(id: string): Promise<void> {
  if (!hasBackend) return mockWrite(() => {
    mockRecipe(id)
    if (store.plan.some((p) => p.recipeId === id && p.status !== 'cooked')) {
      throw new ApiError('recipe in use: take it off the plan first')
    }
    store.recipes = store.recipes.filter((r) => r.id !== id)
  })
  await save<{ id: string }>(`/cookbook/${at(id)}`, undefined, 'DELETE')
}

/** Star or unstar a recipe; without `favorite`, flips it. */
export async function toggleFavorite(id: string, favorite?: boolean): Promise<RecipeFull> {
  if (!hasBackend) return mockWrite(() => {
    const recipe = mockRecipe(id)
    recipe.favorite = favorite ?? !recipe.favorite
    return clone(recipe)
  })
  const data = await save<{ recipe: RecipeFull }>(`/cookbook/${at(id)}/favorite`, { favorite })
  return data.recipe
}

/**
 * Put a recipe's photo on the app's own host: either bytes from the camera or
 * the device (`image`, base64 — see `fileToUpload`), or a copy of a picture
 * hosted elsewhere (`url`), which the backend fetches itself, so the other
 * site's CORS rules never come into it. Returns the recipe with its stored
 * `imageUrl`, already saved on the sheet.
 *
 * Mock mode has no host, so it keeps the picked photo as a data URL: the app
 * behaves the same, and nothing leaves the device.
 */
export async function saveRecipeImage(
  id: string,
  source: { url: string } | { image: string; contentType: string },
): Promise<RecipeFull> {
  if (!hasBackend) return mockWrite(() => {
    const recipe = mockRecipe(id)
    recipe.imageUrl = 'url' in source ? source.url : `data:${source.contentType};base64,${source.image}`
    return clone(recipe)
  })
  const data = await save<{ recipe: RecipeFull }>(`/cookbook/${at(id)}/image`, source)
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
  const data = await save<{ kitchen: Kitchen }>('/kitchen/plan', { entry })
  return data.kitchen
}

/** Take a meal off the plan. */
export async function deletePlanEntry(date: string, slot: string): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    store.plan = store.plan.filter((p) => !(p.date === date && p.slot === slot))
    return clone(mockKitchen(store))
  })
  const data = await save<{ kitchen: Kitchen }>('/kitchen/plan/remove', { date, slot })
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
  const data = await save<{ recipe: RecipeFull; kitchen: Kitchen }>(`/cookbook/${at(recipeId)}/cooked`, plan)
  return data
}

// ---------------------------------------------------------------------------
// Mock History: every mock write is logged the way the backend logs real ones
// ---------------------------------------------------------------------------

type Snapshot = Pick<MockStore, 'pantry' | 'grocery' | 'plan' | 'ingredients' | 'recipes' | 'products'>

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
    products: store.products,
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
    diff('product', before.products, store.products, (p) => p.id, (p) => p.name, undefined,
      (a, b) => (a.archived !== b.archived ? (b.archived ? 'archive' : 'unarchive') : a.imageUrl !== b.imageUrl ? 'image' : undefined))
    diff('recipe', before.recipes, store.recipes, (r) => r.id, (r) => r.title, recipeForHistory,
      (a, b) => (a.timesCooked !== b.timesCooked ? 'cooked' : a.archived !== b.archived ? (b.archived ? 'archive' : 'unarchive') : a.favorite !== b.favorite ? 'favorite' : undefined))
  }
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

function mockProduct(id: string): Product {
  const product = store.products.find((p) => p.id === id)
  if (!product) throw new ApiError(`no product ${id}`)
  return product
}

/**
 * Save a product the household liked or didn't; an empty id creates one. The
 * ingredient it's a kind of is required. Answers with the saved product and
 * the kitchen as it now reads.
 */
export async function saveProduct(product: Product): Promise<{ product: Product; kitchen: Kitchen }> {
  if (!hasBackend) return mockWrite(() => {
    if (!product.name.trim()) throw new ApiError('name is required')
    if (!product.ingredientId) throw new ApiError('ingredientId is required: pick the ingredient this product is a kind of')
    let saved: Product
    if (!product.id) {
      saved = { ...clone(product), name: product.name.trim(), id: mintProductId(store.products.map((p) => p.id)), archived: false }
      store.products.push(saved)
    } else {
      const current = mockProduct(product.id)
      saved = { ...clone(product), name: product.name.trim(), archived: current.archived }
      store.products[store.products.indexOf(current)] = saved
    }
    return clone({ product: saved, kitchen: mockKitchen(store) })
  })
  const data = await save<{ product: Product; kitchen: Kitchen }>('/kitchen/products', { product })
  return { product: data.product, kitchen: data.kitchen }
}

/** Hide a product from the list (or bring it back). */
export async function archiveProduct(id: string, archived = true): Promise<{ product: Product; kitchen: Kitchen }> {
  if (!hasBackend) return mockWrite(() => {
    mockProduct(id).archived = archived
    return clone({ product: mockProduct(id), kitchen: mockKitchen(store) })
  })
  const data = await save<{ product: Product; kitchen: Kitchen }>(`/kitchen/products/${at(id)}/archive`, { archived })
  return { product: data.product, kitchen: data.kitchen }
}

/**
 * Store a product's photo on the app's own host, like a recipe's (see
 * `saveRecipeImage`). Mock mode keeps it as a data URL.
 */
export async function saveProductImage(
  id: string,
  source: { url: string } | { image: string; contentType: string },
): Promise<{ product: Product; kitchen: Kitchen }> {
  if (!hasBackend) return mockWrite(() => {
    mockProduct(id).imageUrl = 'url' in source ? source.url : `data:${source.contentType};base64,${source.image}`
    return clone({ product: mockProduct(id), kitchen: mockKitchen(store) })
  })
  const data = await save<{ product: Product; kitchen: Kitchen }>(`/kitchen/products/${at(id)}/image`, source)
  return { product: data.product, kitchen: data.kitchen }
}

/** What the activity page calls each of the backend's tables: a recipe is its card, its lines and its steps. */
const ENTITY: Record<string, HistoryEntry['entity']> = {
  recipes: 'recipe', recipeIngredients: 'recipe', recipeSteps: 'recipe', ingredients: 'ingredient', products: 'product',
  pantry: 'pantry', grocery: 'grocery', plan: 'plan', terms: 'list',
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
  const params = new URLSearchParams()
  if (query.offset) params.set('offset', String(query.offset))
  if (query.limit) params.set('limit', String(query.limit))
  if (query.actor) params.set('actor', query.actor)
  if (query.entity) params.set('entity', Object.keys(ENTITY).filter((table) => ENTITY[table] === query.entity).join(','))
  const page = await real!.request<HistoryPage>('GET', `/activity?${params}`)
  return {
    ...page,
    entries: page.entries.map((entry) => ({
      ...entry,
      entity: ENTITY[entry.entity] ?? entry.entity,
      changes: entry.action === 'overwrite' ? `${OVERWRITE_NOTE}; ${entry.changes}` : entry.changes,
    })),
  }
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
 * The backend's sheet check, the same check `validateSheet` wrote to the
 * `Validation` tab before. Mock data is written by the app, so it only has conversion gaps.
 */
export async function getSheetCheck(): Promise<SheetCheck> {
  if (!hasBackend) {
    const used = [...store.recipes.flatMap((r) => r.ingredients.map((l) => l.ingredientId)), ...store.pantry.map((p) => p.ingredientId)]
    return { problems: [], needsData: [...needsDataIds(store.ingredients, used)] }
  }
  const data = await real!.request<SheetCheck>('GET', '/check')
  return { problems: data.problems, needsData: data.needsData }
}

// ---------------------------------------------------------------------------
// The taxonomy and the account
// ---------------------------------------------------------------------------

/**
 * A term on its way to the `Lists` tab. `name` is the English name every other
 * tab stores, and the key the backend finds an existing term by; `names` holds
 * the translations, ignored for `cuisines`, which is not translated. A category
 * says which aisle it belongs to (and where a brand-new aisle goes in the walk
 * round the shop); a course says which three letters its recipe ids open with.
 */
export interface TermDraft {
  list: ListKey
  name: string
  names: Record<LangCode, string>
  aisle?: string
  aisleOrder?: number | null
  courseCode?: string
}

/**
 * One History entry for a mock write that `mockWrite` cannot see: it diffs the
 * row collections, and these writes change the taxonomy and the account.
 */
function mockLog(entity: HistoryEntry['entity'], entityId: string, label: string, before: object | null, after: object | null): void {
  const entry = historyEntry({ timestamp: new Date().toISOString(), actor: 'you', entity, entityId, label, before, after })
  if (entry) store.history.push(entry)
}

/**
 * Add a term to one of the taxonomy lists, or change the one already there.
 * Answers with the whole taxonomy as it now reads, so the caller can show the
 * new term without waiting for another bootstrap.
 */
export async function saveTerm(draft: TermDraft): Promise<Lists> {
  if (!hasBackend) {
    const name = draft.name.trim()
    if (!name) throw new ApiError('name is required')
    const logged = (before: object | null, after: object) => {
      mockLog('list', `${draft.list}:${(after as { name: string }).name}`, (after as { name: string }).name, before, after)
      return clone(store.lists)
    }
    if (draft.list === 'cuisines') {
      const at = store.lists.cuisines.findIndex((c) => c.toLowerCase() === name.toLowerCase())
      const kept = at === -1 ? name : store.lists.cuisines[at]
      if (at === -1) store.lists.cuisines = [...store.lists.cuisines, name]
      const shape = { list: draft.list, name: kept, names: { en: kept, it: '', es: '' } }
      return logged(at === -1 ? null : shape, shape)
    }
    const terms = store.lists[draft.list]
    const at = terms.findIndex((tm) => tm.name.toLowerCase() === name.toLowerCase())
    // An existing term keeps the spelling the recipes and pantry rows store.
    const kept = at === -1 ? name : terms[at].name
    const before = at === -1 ? null : {
      list: draft.list, name: kept, names: terms[at].names,
      aisle: store.lists.categoryToAisle[kept] ?? '',
      aisleOrder: store.lists.aisleOrder[store.lists.categoryToAisle[kept]] ?? null,
      courseCode: store.lists.courseCodes[kept] ?? '',
    }
    const term: Term = { name: kept, names: { ...draft.names, en: kept } }
    store.lists[draft.list] = at === -1 ? [...terms, term] : terms.map((tm, i) => (i === at ? term : tm))
    const after = { list: draft.list, name: kept, names: term.names, aisle: '', aisleOrder: null as number | null, courseCode: '' }
    if (draft.list === 'categories') {
      const aisle = (draft.aisle ?? '').trim()
      if (!aisle) throw new ApiError('aisle is required')
      const order = draft.aisleOrder ?? store.lists.aisleOrder[aisle]
      if (order === undefined) throw new ApiError(`aisleOrder is required for a new aisle: ${aisle}`)
      store.lists.categoryToAisle[kept] = aisle
      store.lists.aisleOrder[aisle] = order
      after.aisle = aisle
      after.aisleOrder = order
    }
    if (draft.list === 'courses') {
      const code = (draft.courseCode ?? '').trim().toUpperCase()
      if (!/^[A-Z]{3}$/.test(code)) throw new ApiError(`courseCode must be three letters, got: ${draft.courseCode ?? ''}`)
      const clash = Object.entries(store.lists.courseCodes).find(([course, c]) => c === code && course !== kept)
      if (clash) throw new ApiError(`courseCode ${code} already belongs to ${clash[0]}`)
      store.lists.courseCodes[kept] = code
      after.courseCode = code
    }
    return logged(before, after)
  }
  const data = await save<{ lists: Lists }>('/lists', draft)
  return data.lists
}

/**
 * Drop a term from its list: the last step of a rename, once every row that
 * used it has moved to another word. A term still in use is refused, here and
 * by the backend, with where it's used. Answers with the whole taxonomy as it
 * now reads.
 */
export async function deleteTerm(list: ListKey, name: string): Promise<Lists> {
  if (!hasBackend) {
    const usage = termUsage(list, name, store)
    if (termInUse(usage)) {
      const tabs = { recipes: 'Recipes', ingredients: 'Ingredients', pantry: 'Pantry', grocery: 'Grocery', plan: 'MealPlan' } as const
      const where = (Object.keys(tabs) as (keyof typeof tabs)[]).filter((k) => usage[k] > 0).map((k) => `${tabs[k]} ${usage[k]}`)
      throw new ApiError(`still in use: ${where.join(', ')}`)
    }
    const wanted = name.trim().toLowerCase()
    const term = list === 'cuisines'
      ? store.lists.cuisines.find((c) => c.toLowerCase() === wanted)
      : store.lists[list].find((tm) => tm.name.toLowerCase() === wanted)?.name
    if (term === undefined) return clone(store.lists)
    const before = {
      list, name: term,
      names: list === 'cuisines' ? { en: term, it: '', es: '' } : store.lists[list].find((tm) => tm.name === term)!.names,
      aisle: list === 'categories' ? store.lists.categoryToAisle[term] ?? '' : '',
      aisleOrder: list === 'categories' ? store.lists.aisleOrder[store.lists.categoryToAisle[term]] ?? null : null,
      courseCode: list === 'courses' ? store.lists.courseCodes[term] ?? '' : '',
    }
    store.lists = withoutTerm(store.lists, list, term)
    mockLog('list', `${list}:${term}`, term, before, null)
    return clone(store.lists)
  }
  const data = await save<{ lists: Lists }>('/lists/remove', { list, name })
  return data.lists
}

// ---------------------------------------------------------------------------
// Starting a recipe from a link or a text
// ---------------------------------------------------------------------------

/**
 * What a recipe page gives to read: its schema.org Recipe data, or its text,
 * and the photo that data names ('' when none), read without the model.
 */
export interface RecipePageSource {
  source: string
  kind: 'recipe-data' | 'page-text'
  imageUrl: string
}

/**
 * Fetches a recipe page through the backend (a browser can't read another
 * site's page) for the copy-the-prompt route. A page that can't be read fails
 * with an error starting "page unreadable".
 */
export async function readRecipePage(url: string): Promise<RecipePageSource> {
  if (!hasBackend) return { source: MOCK_IMPORT_SOURCE, kind: 'page-text', imageUrl: '' }
  const data = await real!.request<RecipePageSource>('POST', '/import/page', { url })
  return { source: data.source, kind: data.kind, imageUrl: data.imageUrl ?? '' }
}

/**
 * Sends the import prompt to the AI model through the backend, with the page at
 * `url` or the pasted `text` put in as its source, and answers with the model's
 * raw reply, plus the photo a page's Recipe data names ('' when none). Mock
 * mode answers with a sample reply, as the model would.
 */
export async function importRecipe(
  prompt: { system: string; user: string },
  from: { url: string } | { text: string },
): Promise<{ reply: string; imageUrl: string }> {
  if (!hasBackend) {
    await new Promise((resolve) => setTimeout(resolve, 600))
    return { reply: MOCK_IMPORT_REPLY, imageUrl: '' }
  }
  const data = await real!.request<{ reply: string; imageUrl?: string }>('POST', '/import/recipe', { ...prompt, ...from })
  return { reply: data.reply, imageUrl: data.imageUrl ?? '' }
}
