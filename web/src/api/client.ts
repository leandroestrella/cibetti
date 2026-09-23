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
 *
 * On top of that floor, Google serves some Apps Script web apps erratically: for
 * stretches of hours the same trivial request takes 1 s or 60 s, or ends in
 * Google's own "page not found" page, while a second request sent at the same
 * moment often answers at once. It happens to a one-line test script too, and a
 * fresh deployment doesn't escape it, so it is not something the backend can
 * fix. The client copes in two ways: a slow read gets a second attempt in
 * parallel (`hedged`), and every read is also kept on the device, so a page
 * opens on the last copy while the fresh one is on its way (`peekBootstrap`,
 * `peekKitchen`, `peekRecipe`).
 */
import { decodeJwt } from '@/auth/token'
import { config, hasBackend } from '@/config'
import { itemKey, needsDataIds } from '@/lib/ingredients'
import { isWebUrl } from '@/lib/bookmark'
import { termInUse, termUsage, withoutTerm } from '@/lib/terms'
import { roundForStorage, type Quantity } from '@/lib/units'
import type { LangCode } from '@/lib/parse'
import type {
  Bootstrap, GroceryItem, GrocerySource, HistoryEntry, Ingredient, Kitchen, ListKey, Lists, MealPlanEntry, Me,
  PantryItem, Product, RecipeFull, Term,
} from './types'
import { historyEntry } from '@/lib/history'
import { mintGroceryId, mintIngredientId, mintRecipeId } from './ids'
import { freshMockStore, MOCK_IMPORT_REPLY, MOCK_IMPORT_SOURCE, mockBootstrap, mockKitchen, type MockStore } from './mock'

/** Shape of every backend JSON response. */
type ApiEnvelope<T> = ({ ok: true } & T) | { ok: false; error: string }

/** Raised when the backend returns `{ ok: false }` or the request fails. */
export class ApiError extends Error {}

/**
 * A write was refused before it was sent: the page was showing the copy kept on
 * the device, and the sheet turned out to have changed since. The page now has
 * the fresh data, so the person can look again and repeat the change.
 */
export class OutdatedDataError extends ApiError {}

/** Supplies the signed-in user's ID token for gated calls. Wired up in Phase 3. */
let getIdToken: () => string | null = () => null

export function setIdTokenProvider(provider: () => string | null): void {
  getIdToken = provider
}

/**
 * How long one attempt may take. A slow Apps Script answer can take tens of
 * seconds, so these are generous; reads also get a parallel attempt and retries
 * (below), while a write is never sent twice unless it is repeatable (below).
 */
const READ_TIMEOUT_MS = 45_000
const WRITE_TIMEOUT_MS = 45_000

/**
 * A photo save waits longer. Its upload to the image host takes seconds, but it
 * then queues for the lock and the sheet write like any other write, and on a
 * slow day the whole answer arrives well past 45 s — with the photo already
 * stored, so giving up early reports a failure for something that worked.
 */
const IMAGE_WRITE_TIMEOUT_MS = 120_000

/**
 * A read with no answer after this long gets a second attempt alongside the
 * first; whichever answers first wins. A healthy request answers in 1–2 s.
 */
const HEDGE_AFTER_MS = 5_000

/**
 * Pauses before retrying a read whose attempts all failed, e.g. when both came
 * back as Google's "page not found" HTML instead of our JSON.
 */
const RETRY_DELAYS_MS = [1_000, 3_000]

/**
 * A recipe import waits longer too: the backend may fetch another site's page
 * and then waits for the AI model, which alone can take tens of seconds.
 */
const IMPORT_TIMEOUT_MS = 120_000

/** POST actions that only read, and so are safe to send again. */
const READ_ACTIONS = new Set(['me', 'kitchen', 'history', 'validate', 'readRecipePage'])

// ---------------------------------------------------------------------------
// Read cache
// ---------------------------------------------------------------------------

const CACHE_TTL_MS = 30_000

const cache = new Map<string, { value: unknown; expires: number }>()

/**
 * Cache a read for 30s. Values are cloned on the way IN and on the way OUT, so
 * a caller mutating what it got back can never corrupt the next reader's copy.
 * Every value fetched is also kept on the device and announced to listeners.
 */
async function cached<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && hit.expires > Date.now()) return structuredClone(hit.value) as T
  const value = await fetcher()
  remember(key, value)
  settleShown(key, value)
  announce(key, value)
  return value
}

/** Store a value the backend just returned, in memory and on the device. */
function remember<T>(key: string, value: T): T {
  cache.set(key, { value: structuredClone(value), expires: Date.now() + CACHE_TTL_MS })
  writeDevice(key, value)
  return value
}

/** Drop specific keys after a write that could have changed them. */
function invalidate(...keys: string[]): void {
  for (const key of keys) cache.delete(key)
}

/**
 * Drop everything read for the current account — on sign-out, so one account
 * never sees another's rows. The public copies on the device (recipes and the
 * catalog) stay; the kitchen copies go.
 */
export function clearReadCache(): void {
  cache.clear()
  shown.clear()
  if (!hasBackend) return // mock mode keeps nothing on the device
  forEachDeviceKey((storageKey) => {
    if (storageKey.startsWith(`${DEVICE_PREFIX}${KEY.kitchen}.`)) localStorage.removeItem(storageKey)
  })
}

const KEY = {
  bootstrap: 'bootstrap',
  kitchen: 'kitchen',
  recipe: (id: string) => `recipe:${id}`,
}

// ---------------------------------------------------------------------------
// Copies kept on the device
// ---------------------------------------------------------------------------

const DEVICE_PREFIX = 'cibetti.data.'

/** The signed-in account's Google id, from the token the backend will check. */
function accountId(): string | null {
  const token = getIdToken()
  if (!token) return null
  try {
    const sub = decodeJwt(token).sub
    return typeof sub === 'string' && sub ? sub : null
  } catch {
    return null
  }
}

/** Where a read lives in `localStorage`; the kitchen is kept per account, and only when signed in. */
function deviceKey(key: string): string | null {
  if (key !== KEY.kitchen) return `${DEVICE_PREFIX}${key}`
  const account = accountId()
  return account ? `${DEVICE_PREFIX}${key}.${account}` : null
}

function writeDevice(key: string, value: unknown): void {
  const storageKey = deviceKey(key)
  if (!storageKey) return
  try {
    localStorage.setItem(storageKey, JSON.stringify(value))
  } catch {
    // Storage full or blocked: the page just waits for the network next time.
  }
}

function readDevice<T>(key: string): { value: T; json: string } | null {
  const storageKey = deviceKey(key)
  if (!storageKey) return null
  try {
    const json = localStorage.getItem(storageKey)
    return json === null ? null : { value: JSON.parse(json) as T, json }
  } catch {
    return null
  }
}

function forEachDeviceKey(fn: (storageKey: string) => void): void {
  try {
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k?.startsWith(DEVICE_PREFIX)) keys.push(k)
    }
    keys.forEach(fn)
  } catch {
    // Storage blocked: nothing was kept.
  }
}

/**
 * Copies handed to a page from the device and not yet compared with the sheet:
 * what was shown, how to fetch the fresh value, and (once compared) whether the
 * sheet had changed.
 */
interface ShownCopy {
  json: string
  refresh: () => Promise<unknown>
  changed?: boolean
}
const shown = new Map<string, ShownCopy>()

/**
 * The last value kept on the device, for a page to show at once. Null when
 * there is none, in mock mode, or when memory already has a fresh value (the
 * normal read returns that without waiting).
 */
function peek<T>(key: string, refresh: () => Promise<unknown>): T | null {
  if (!hasBackend) return null
  const hit = cache.get(key)
  if (hit && hit.expires > Date.now()) return structuredClone(hit.value) as T
  const copy = readDevice<T>(key)
  if (!copy) return null
  if (!shown.has(key)) shown.set(key, { json: copy.json, refresh })
  return copy.value
}

/** A fresh value arrived: compare it with the copy a page was shown, if any. */
function settleShown(key: string, value: unknown): void {
  const entry = shown.get(key)
  if (!entry) return
  shown.delete(key)
  entry.changed = JSON.stringify(value) !== entry.json
}

/**
 * Before a write: a copy from the device still unconfirmed when the write
 * starts may be what the page computed the write from, so it is compared with
 * the sheet first. If the sheet had changed, the write is refused; listeners
 * have already received the fresh value, so the page shows it. A copy confirmed
 * earlier had already been replaced on screen, so it holds nothing up.
 */
async function confirmShownData(): Promise<void> {
  const pending = [...shown.entries()]
  if (!pending.length) return
  await Promise.all(pending.map(([, entry]) => entry.refresh().catch(() => undefined)))
  if (pending.some(([key, entry]) => shown.get(key) === entry)) {
    throw new OutdatedDataError('could not check the latest data from the sheet; try again')
  }
  if (pending.some(([, entry]) => entry.changed)) {
    throw new OutdatedDataError('the data changed since this page opened; it now shows the latest, check and try again')
  }
}

type FreshListener = (value: unknown) => void
const listeners = new Map<string, Set<FreshListener>>()

function announce(key: string, value: unknown): void {
  for (const listener of listeners.get(key) ?? []) listener(structuredClone(value))
}

function subscribe(key: string, listener: FreshListener): () => void {
  const set = listeners.get(key) ?? new Set<FreshListener>()
  set.add(listener)
  listeners.set(key, set)
  return () => { set.delete(listener) }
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

async function attempt<T>(url: string, init: RequestInit, timeoutMs: number, cancel?: AbortSignal): Promise<T> {
  let res: Response
  try {
    const timeout = AbortSignal.timeout(timeoutMs)
    res = await fetch(url, { ...init, signal: cancel ? AbortSignal.any([timeout, cancel]) : timeout })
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

/**
 * One round of a read: an attempt, plus a second one if the first hasn't
 * answered within `HEDGE_AFTER_MS`. The first answer wins and the other attempt
 * is cancelled. The round fails on the backend's own refusal, or once every
 * attempt it started has failed.
 */
function hedged<T>(url: string, init: RequestInit): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const controllers: AbortController[] = []
    let failures = 0
    let done = false
    const finish = (winner?: AbortController) => {
      done = true
      clearTimeout(timer)
      for (const c of controllers) if (c !== winner) c.abort()
    }
    const launch = () => {
      const controller = new AbortController()
      controllers.push(controller)
      attempt<T>(url, init, READ_TIMEOUT_MS, controller.signal).then(
        (value) => {
          if (done) return
          finish(controller)
          resolve(value)
        },
        (err: unknown) => {
          if (done) return
          failures += 1
          if (!(err instanceof TransientApiError) || failures === controllers.length) {
            finish()
            reject(err)
          }
        },
      )
    }
    const timer = setTimeout(() => { if (!done) launch() }, HEDGE_AFTER_MS)
    launch()
  })
}

/** Identical reads already on their way: a second caller waits for the first. */
const inFlight = new Map<string, Promise<unknown>>()

/**
 * Sends a request. Reads are shared while in flight, hedged, and retried on a
 * transient failure; writes go exactly once, since a write that timed out may
 * still have been applied, and only after the data they were computed from has
 * been confirmed against the sheet.
 */
function send<T>(url: string, init: RequestInit, read: boolean, writeTimeoutMs = WRITE_TIMEOUT_MS): Promise<T> {
  if (!read) return confirmShownData().then(() => attempt<T>(url, init, writeTimeoutMs))
  const key = `${init.method ?? 'GET'} ${url} ${String(init.body ?? '')}`
  const pending = inFlight.get(key)
  if (pending) return pending as Promise<T>
  const run = (async () => {
    for (let i = 0; ; i++) {
      try {
        return await hedged<T>(url, init)
      } catch (err) {
        if (!(err instanceof TransientApiError) || i >= RETRY_DELAYS_MS.length) throw err
        await sleep(RETRY_DELAYS_MS[i])
      }
    }
  })().finally(() => inFlight.delete(key))
  inFlight.set(key, run)
  return run
}

/**
 * Writes that land the sheet in the same state however many times they run:
 * saving a term or a language again finds it already there, changes nothing and
 * logs nothing. Google answers roughly one request in three with its own 404
 * page even when our script ran, so these get the retries a read gets instead
 * of reporting an error for a save that worked. Every other write still goes
 * exactly once — replaying "add to the list" would add it twice.
 */
const REPEATABLE_WRITES = new Set(['saveTerm', 'deleteTerm', 'saveLanguage'])

/** A repeatable write: confirmed like any write, then retried on a transient failure. */
async function sendRepeatable<T>(url: string, init: RequestInit): Promise<T> {
  await confirmShownData()
  for (let i = 0; ; i++) {
    try {
      return await attempt<T>(url, init, WRITE_TIMEOUT_MS)
    } catch (err) {
      if (!(err instanceof TransientApiError) || i >= RETRY_DELAYS_MS.length) throw err
      await sleep(RETRY_DELAYS_MS[i])
    }
  }
}

async function get<T>(action: string, params: Record<string, string> = {}): Promise<T> {
  const query = new URLSearchParams({ action, ...params })
  const token = getIdToken()
  if (token) query.set('idToken', token)
  return send<T>(`${config.apiUrl}?${query.toString()}`, {}, true)
}

async function post<T>(body: Record<string, unknown>, writeTimeoutMs = WRITE_TIMEOUT_MS): Promise<T> {
  const token = getIdToken()
  const init: RequestInit = {
    method: 'POST',
    // text/plain avoids the CORS preflight Apps Script cannot answer.
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(token ? { ...body, idToken: token } : body),
  }
  if (REPEATABLE_WRITES.has(String(body.action))) return sendRepeatable<T>(config.apiUrl, init)
  // An import writes nothing, so there is no shown data to confirm first; it is
  // sent once all the same, since each try spends the AI model's quota.
  if (body.action === 'importRecipe') return attempt<T>(config.apiUrl, init, writeTimeoutMs)
  return send<T>(config.apiUrl, init, READ_ACTIONS.has(String(body.action)), writeTimeoutMs)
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

/** The bootstrap kept on the device, to show while `getBootstrap` fetches the fresh one. */
export function peekBootstrap(): Bootstrap | null {
  return peek<Bootstrap>(KEY.bootstrap, getBootstrap)
}

/** A recipe kept on the device, to show while `getRecipe` fetches the fresh one. */
export function peekRecipe(id: string): RecipeFull | null {
  return peek<RecipeFull | null>(KEY.recipe(id), () => getRecipe(id))
}

/** The signed-in account's kitchen kept on the device, to show while `getKitchen` fetches it. */
export function peekKitchen(): Kitchen | null {
  return peek<Kitchen>(KEY.kitchen, getKitchen)
}

/** Called with every fresh bootstrap read from the sheet, whoever asked for it. */
export function onFreshBootstrap(listener: (value: Bootstrap) => void): () => void {
  return subscribe(KEY.bootstrap, listener as FreshListener)
}

/** Called with every fresh kitchen read from the sheet, whoever asked for it. */
export function onFreshKitchen(listener: (value: Kitchen) => void): () => void {
  return subscribe(KEY.kitchen, listener as FreshListener)
}

/** Called with every fresh copy of one recipe read from the sheet, whoever asked for it. */
export function onFreshRecipe(id: string, listener: (value: RecipeFull | null) => void): () => void {
  return subscribe(KEY.recipe(id), listener as FreshListener)
}

/**
 * Who the backend thinks you are. In mock mode there is no sign-in, so we grant
 * access — otherwise the whole write half of the UI would be unreachable on a
 * fresh clone.
 */
export async function fetchMe(): Promise<Me> {
  if (!hasBackend) {
    return { authorized: true, name: 'you', language: store.language, reason: 'mock mode' }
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
  return remember(KEY.kitchen, data.kitchen)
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
  return remember(KEY.kitchen, data.kitchen)
}

/** Empty the basket: drop every checked row. */
export async function clearCheckedGrocery(): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    store.grocery = store.grocery.filter((g) => !g.checked)
    return clone(mockKitchen(store))
  })
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'clearChecked' })
  return remember(KEY.kitchen, data.kitchen)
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
  return remember(KEY.kitchen, data.kitchen)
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
  return remember(KEY.kitchen, data.kitchen)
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
  return remember(KEY.kitchen, data.kitchen)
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
  invalidate(KEY.bootstrap, KEY.recipe(id))
  await post<{ id: string }>({ action: 'deleteRecipe', id })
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
  invalidate(KEY.bootstrap, KEY.recipe(id))
  const data = await post<{ recipe: RecipeFull }>({ action: 'saveRecipeImage', id, ...source }, IMAGE_WRITE_TIMEOUT_MS)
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
  return remember(KEY.kitchen, data.kitchen)
}

/** Take a meal off the plan. */
export async function deletePlanEntry(date: string, slot: string): Promise<Kitchen> {
  if (!hasBackend) return mockWrite(() => {
    store.plan = store.plan.filter((p) => !(p.date === date && p.slot === slot))
    return clone(mockKitchen(store))
  })
  invalidate(KEY.kitchen)
  const data = await post<{ kitchen: Kitchen }>({ action: 'deletePlanEntry', date, slot })
  return remember(KEY.kitchen, data.kitchen)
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
  const data = await post<{ recipe: RecipeFull; kitchen: Kitchen }>({ action: 'recordCooked', recipeId, ...plan })
  remember(KEY.kitchen, data.kitchen)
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
      const max = Math.max(0, ...store.products.map((p) => Number(/^PRD-(\d+)$/.exec(p.id)?.[1] ?? 0)))
      saved = { ...clone(product), name: product.name.trim(), id: `PRD-${String(max + 1).padStart(3, '0')}`, archived: false }
      store.products.push(saved)
    } else {
      const current = mockProduct(product.id)
      saved = { ...clone(product), name: product.name.trim(), archived: current.archived }
      store.products[store.products.indexOf(current)] = saved
    }
    return clone({ product: saved, kitchen: mockKitchen(store) })
  })
  invalidate(KEY.kitchen)
  const data = await post<{ product: Product; kitchen: Kitchen }>({ action: 'saveProduct', product })
  return { product: data.product, kitchen: remember(KEY.kitchen, data.kitchen) }
}

/** Hide a product from the list (or bring it back). */
export async function archiveProduct(id: string, archived = true): Promise<{ product: Product; kitchen: Kitchen }> {
  if (!hasBackend) return mockWrite(() => {
    mockProduct(id).archived = archived
    return clone({ product: mockProduct(id), kitchen: mockKitchen(store) })
  })
  invalidate(KEY.kitchen)
  const data = await post<{ product: Product; kitchen: Kitchen }>({ action: 'archiveProduct', id, archived })
  return { product: data.product, kitchen: remember(KEY.kitchen, data.kitchen) }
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
  invalidate(KEY.kitchen)
  const data = await post<{ product: Product; kitchen: Kitchen }>({ action: 'saveProductImage', id, ...source }, IMAGE_WRITE_TIMEOUT_MS)
  return { product: data.product, kitchen: remember(KEY.kitchen, data.kitchen) }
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
  invalidate(KEY.bootstrap)
  const data = await post<{ lists: Lists }>({ action: 'saveTerm', ...draft })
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
  invalidate(KEY.bootstrap)
  const data = await post<{ lists: Lists }>({ action: 'deleteTerm', list, name })
  return data.lists
}

/**
 * The interface language to open in, saved on the signed-in account's row of
 * the `Users` tab so it follows them to every device. '' clears it and lets the
 * browser decide again.
 */
export async function saveLanguage(language: LangCode | ''): Promise<Me> {
  if (!hasBackend) {
    const before = store.language
    store.language = language
    mockLog('user', 'you', 'you', { name: 'you', language: before }, { name: 'you', language })
    return { authorized: true, name: 'you', language, reason: 'mock mode' }
  }
  const data = await post<{ me: Me }>({ action: 'saveLanguage', language })
  return data.me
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
  const data = await post<RecipePageSource>({ action: 'readRecipePage', url })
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
    await sleep(600)
    return { reply: MOCK_IMPORT_REPLY, imageUrl: '' }
  }
  const data = await post<{ reply: string; imageUrl?: string }>({ action: 'importRecipe', ...prompt, ...from }, IMPORT_TIMEOUT_MS)
  return { reply: data.reply, imageUrl: data.imageUrl ?? '' }
}
