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
import { itemKey } from '@/lib/ingredients'
import { roundForStorage, type Quantity } from '@/lib/units'
import type {
  Bootstrap, GroceryItem, GrocerySource, Kitchen, Me, PantryItem, RecipeFull,
} from './types'
import { mintGroceryId } from './ids'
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
 * Apps Script cold starts are slow enough that the browser's default would give
 * up first. 45s is generous on purpose; the UI shows a spinner throughout.
 */
const FETCH_TIMEOUT_MS = 45_000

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

async function get<T>(action: string, params: Record<string, string> = {}): Promise<T> {
  const query = new URLSearchParams({ action, ...params })
  const token = getIdToken()
  if (token) query.set('idToken', token)
  const res = await fetch(`${config.apiUrl}?${query.toString()}`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) throw new ApiError(`${res.status} ${res.statusText}`)
  return unwrap<T>((await res.json()) as ApiEnvelope<T>)
}

async function post<T>(body: Record<string, unknown>): Promise<T> {
  const token = getIdToken()
  const res = await fetch(config.apiUrl, {
    method: 'POST',
    // text/plain avoids the CORS preflight Apps Script cannot answer.
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(token ? { ...body, idToken: token } : body),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) throw new ApiError(`${res.status} ${res.statusText}`)
  return unwrap<T>((await res.json()) as ApiEnvelope<T>)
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
    return { authorized: true, email: 'dev@local', name: 'you', language: '', reason: 'mock mode' }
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
  if (!hasBackend) {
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
  }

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
  if (!hasBackend) {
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
  }

  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'checkGrocery', id, bought, pantry })
  return data.kitchen
}

/** Put something back on the list. Deliberately does NOT un-add it from the pantry. */
export async function uncheckGroceryItem(id: string): Promise<Kitchen> {
  if (!hasBackend) {
    const row = store.grocery.find((g) => g.id === id)
    if (row) {
      row.checked = false
      row.checkedAt = ''
      row.boughtQty = null
    }
    return clone(mockKitchen(store))
  }
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'uncheckGrocery', id })
  return data.kitchen
}

/** Empty the basket: drop every checked row. */
export async function clearCheckedGrocery(): Promise<Kitchen> {
  if (!hasBackend) {
    store.grocery = store.grocery.filter((g) => !g.checked)
    return clone(mockKitchen(store))
  }
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'clearChecked' })
  return data.kitchen
}

/** Write one pantry row — used by the shelf editor and by cook-mode deduction. */
export async function savePantryItem(item: PantryItem): Promise<Kitchen> {
  if (!hasBackend) {
    const key = itemKey(item.ingredientId, item.item)
    const idx = store.pantry.findIndex((p) => itemKey(p.ingredientId, p.item) === key)
    if (idx >= 0) store.pantry[idx] = clone(item)
    else store.pantry.push(clone(item))
    return clone(mockKitchen(store))
  }
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'savePantry', item })
  return data.kitchen
}

/** Remove a pantry row entirely. */
export async function deletePantryItem(ingredientId: string | null, item: string): Promise<Kitchen> {
  if (!hasBackend) {
    const key = itemKey(ingredientId, item)
    store.pantry = store.pantry.filter((p) => itemKey(p.ingredientId, p.item) !== key)
    return clone(mockKitchen(store))
  }
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'deletePantry', ingredientId, item })
  return data.kitchen
}
