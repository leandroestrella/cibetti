/**
 * Backend-mode tests. `hasBackend` is decided when `config.ts` is evaluated, so
 * these stub the env and re-import the module rather than trying to flip it
 * afterwards. Everything else in the suite runs in mock mode, which bypasses
 * the cache entirely — this file is the only place the cache is exercised.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import bootstrapFixture from '../../../apps-script/fixtures/bootstrap.json'
import recipeFixture from '../../../apps-script/fixtures/recipe.json'
import missingFixture from '../../../apps-script/fixtures/recipe-missing.json'

const API = 'https://example.test/exec'

async function loadClient() {
  vi.resetModules()
  vi.stubEnv('VITE_API_URL', API)
  return import('./client')
}

let calls: number
let payload: unknown

beforeEach(() => {
  // Reads are kept on the device; each test starts with empty storage.
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v) },
    removeItem: (k: string) => { storage.delete(k) },
    key: (i: number) => [...storage.keys()][i] ?? null,
    get length() { return storage.size },
  })
  calls = 0
  payload = { ok: true, recipes: [{ id: 'R1', title: 'first' }], ingredients: [], lists: {} }
  vi.stubGlobal('fetch', vi.fn(async () => {
    calls += 1
    return { ok: true, status: 200, statusText: 'OK', json: async () => payload } as Response
  }))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('the read cache', () => {
  it('serves a second read without hitting the network', async () => {
    const { getBootstrap, clearReadCache } = await loadClient()
    clearReadCache()
    await getBootstrap()
    await getBootstrap()
    expect(calls).toBe(1)
  })

  it('hands out a fresh copy each time, so one caller cannot poison the next', async () => {
    const { getBootstrap, clearReadCache } = await loadClient()
    clearReadCache()
    const first = await getBootstrap()
    first.recipes[0].title = 'vandalised'
    const second = await getBootstrap()
    expect(second.recipes[0].title).toBe('first')
  })

  it('goes back to the network after the cache is cleared', async () => {
    const { getBootstrap, clearReadCache } = await loadClient()
    clearReadCache()
    await getBootstrap()
    clearReadCache()
    await getBootstrap()
    expect(calls).toBe(2)
  })

  it('caches each recipe separately', async () => {
    const { getRecipe, clearReadCache } = await loadClient()
    clearReadCache()
    payload = { ok: true, recipe: { id: 'R1' } }
    await getRecipe('R1')
    await getRecipe('R1')
    expect(calls).toBe(1)
    await getRecipe('R2')
    expect(calls).toBe(2)
  })
})

describe('recorded backend responses', () => {
  // Real handleGet output from apps-script/fixtures (see contract.test.ts).
  it('getBootstrap unwraps a recorded bootstrap into recipes, ingredients and lists', async () => {
    const { getBootstrap, clearReadCache } = await loadClient()
    clearReadCache()
    payload = bootstrapFixture
    const { ok: _ok, ...expected } = bootstrapFixture
    expect(await getBootstrap()).toEqual(expected)
    const [url] = (globalThis.fetch as unknown as { mock: { calls: [string][] } }).mock.calls[0]
    expect(url).toBe(`${API}?action=bootstrap`)
  })

  it('getRecipe asks by id and returns the recorded recipe', async () => {
    const { getRecipe, clearReadCache } = await loadClient()
    clearReadCache()
    payload = recipeFixture
    const recipe = await getRecipe(recipeFixture.recipe.id)
    expect(recipe).toEqual(recipeFixture.recipe)
    const [url] = (globalThis.fetch as unknown as { mock: { calls: [string][] } }).mock.calls[0]
    expect(url).toBe(`${API}?action=recipe&id=${recipeFixture.recipe.id}`)
  })

  it('getRecipe returns null for an id the sheet does not have', async () => {
    const { getRecipe, clearReadCache } = await loadClient()
    clearReadCache()
    payload = missingFixture
    expect(await getRecipe('PRI-XXX-999')).toBeNull()
  })
})

describe('the envelope', () => {
  it('raises the backend’s own message on { ok: false }', async () => {
    const { getBootstrap, clearReadCache, ApiError } = await loadClient()
    clearReadCache()
    payload = { ok: false, error: 'not authorized: not on the allowlist' }
    await expect(getBootstrap()).rejects.toBeInstanceOf(ApiError)
    await expect(getBootstrap()).rejects.toThrow('not on the allowlist')
  })

  it('raises on a malformed response rather than returning junk', async () => {
    const { getBootstrap, clearReadCache, ApiError } = await loadClient()
    clearReadCache()
    payload = 'not json at all'
    await expect(getBootstrap()).rejects.toBeInstanceOf(ApiError)
  })

  it('does not cache a failure', async () => {
    const { getBootstrap, clearReadCache } = await loadClient()
    clearReadCache()
    payload = { ok: false, error: 'boom' }
    await expect(getBootstrap()).rejects.toThrow()
    await expect(getBootstrap()).rejects.toThrow()
    expect(calls).toBe(2)
  })
})

describe('writes', () => {
  it('posts as text/plain, so no CORS preflight is triggered', async () => {
    const { clearCheckedGrocery } = await loadClient()
    payload = { ok: true, kitchen: { pantry: [], grocery: [], plan: [] } }
    await clearCheckedGrocery()
    const [url, init] = (globalThis.fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(url).toBe(API)
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['Content-Type']).toMatch(/^text\/plain/)
  })

  it('invalidates the collection and that recipe after saving it', async () => {
    const { getBootstrap, getRecipe, toggleFavorite, clearReadCache } = await loadClient()
    clearReadCache()
    payload = { ok: true, recipes: [], ingredients: [], lists: {} }
    await getBootstrap()
    payload = { ok: true, recipe: { id: 'R1' } }
    await getRecipe('R1')
    expect(calls).toBe(2)
    await toggleFavorite('R1')
    const [, init] = (globalThis.fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[2]
    expect(JSON.parse(init.body as string)).toEqual({ action: 'toggleFavorite', id: 'R1' })
    await getRecipe('R1')
    payload = { ok: true, recipes: [], ingredients: [], lists: {} }
    await getBootstrap()
    expect(calls).toBe(5) // the write, then both reads fresh
  })

  it('keeps the kitchen a write returned, instead of reading it again', async () => {
    const { getKitchen, clearCheckedGrocery, clearReadCache } = await loadClient()
    clearReadCache()
    payload = { ok: true, kitchen: { pantry: [], grocery: [], plan: [] } }
    await getKitchen()
    await getKitchen()
    expect(calls).toBe(1) // second read served from cache
    payload = { ok: true, kitchen: { pantry: [], grocery: [{ id: 'G1' }], plan: [] } }
    await clearCheckedGrocery()
    expect(await getKitchen()).toEqual({ pantry: [], grocery: [{ id: 'G1' }], plan: [] })
    expect(calls).toBe(2) // the write's own answer is the fresh kitchen
  })
})

describe('a cold backend', () => {
  // After the script has been idle, Google answers some requests with its own
  // "page not found" HTML, or takes long enough to time out.
  const notFound = { ok: false, status: 404, statusText: 'Not Found', json: async () => { throw new SyntaxError('not JSON') } } as unknown as Response
  const html = { ok: true, status: 200, statusText: 'OK', json: async () => { throw new SyntaxError('not JSON') } } as unknown as Response
  const answer = (body: unknown) => ({ ok: true, status: 200, statusText: 'OK', json: async () => body }) as Response

  function respondWith(...responses: Array<Response | Error>) {
    const fetchMock = vi.fn(async () => {
      const next = responses.shift() ?? answer({ ok: true })
      if (next instanceof Error) throw next
      return next
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('retries a read that Google answered in our place, until the backend answers', async () => {
    const { fetchMe } = await loadClient()
    const fetchMock = respondWith(notFound, html, answer({ ok: true, authorized: true, name: 'Leandro', language: 'it', reason: '' }))
    const me = fetchMe()
    await vi.runAllTimersAsync()
    await expect(me).resolves.toMatchObject({ authorized: true, name: 'Leandro' })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('gives up after three attempts with an error that says it was transient', async () => {
    const { fetchMe, TransientApiError } = await loadClient()
    respondWith(notFound, new TypeError('network down'), notFound)
    const me = fetchMe().catch((err: unknown) => err)
    await vi.runAllTimersAsync()
    expect(await me).toBeInstanceOf(TransientApiError)
  })

  it('never retries the backend saying no', async () => {
    const { getKitchen, TransientApiError, ApiError } = await loadClient()
    const fetchMock = respondWith(answer({ ok: false, error: 'not authorized: not on the allowlist' }))
    const err = await getKitchen().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).not.toBeInstanceOf(TransientApiError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('sends a write exactly once, even when it may not have arrived', async () => {
    const { savePantryItem, TransientApiError } = await loadClient()
    const fetchMock = respondWith(notFound)
    const err = await savePantryItem({
      ingredientId: 'salt', item: 'sale', qty: { amount: 1, unit: 'kg' }, location: '', opened: '', bestBefore: '',
      lastBought: '', lowThreshold: null, needsReview: false, notes: '',
    }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TransientApiError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('retries a term or language save, which lands the same however often it runs', async () => {
    const { saveTerm, saveLanguage } = await loadClient()
    const lists = { categories: [], categoryToAisle: {}, aisleOrder: {}, courses: [], courseCodes: {}, cuisines: ['japanese'], tags: [], slots: [], locations: [] }
    let fetchMock = respondWith(notFound, answer({ ok: true, lists }))
    const term = saveTerm({ list: 'cuisines', name: 'japanese', names: { en: '', it: '', es: '' } })
    await vi.runAllTimersAsync()
    await expect(term).resolves.toEqual(lists)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    fetchMock = respondWith(html, answer({ ok: true, me: { authorized: true, name: 'Leandro', language: 'it', reason: '' } }))
    const me = saveLanguage('it')
    await vi.runAllTimersAsync()
    await expect(me).resolves.toMatchObject({ language: 'it' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('shares one request between callers asking the same thing at once', async () => {
    const { fetchMe } = await loadClient()
    const fetchMock = respondWith(answer({ ok: true, authorized: false, name: '', language: '', reason: 'sign-in required' }))
    const [a, b] = await Promise.all([fetchMe(), fetchMe()])
    expect(a).toEqual(b)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('how long a write waits', () => {
  const answer = (body: unknown) => ({ ok: true, status: 200, statusText: 'OK', json: async () => body }) as Response

  it('gives a photo save longer than other writes, since it uploads before it writes', async () => {
    const { saveRecipeImage, toggleFavorite } = await loadClient()
    vi.stubGlobal('fetch', vi.fn(async () => answer({ ok: true, recipe: { id: 'R1', imageUrl: 'https://host/R1.jpg' } })))
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    await saveRecipeImage('R1', { url: 'https://elsewhere.test/r1.jpg' })
    expect(timeout).toHaveBeenLastCalledWith(120_000)
    await toggleFavorite('R1')
    expect(timeout).toHaveBeenLastCalledWith(45_000)
  })
})

describe('a slow read', () => {
  // Google sometimes sits on one request for tens of seconds while a second one
  // sent at the same moment answers at once.
  const answer = (body: unknown) => ({ ok: true, status: 200, statusText: 'OK', json: async () => body }) as Response

  /** A fetch that never answers until it is cancelled. */
  const hang = (signal?: AbortSignal | null) => new Promise<Response>((_, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
  })

  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('sends a second attempt after five seconds and takes whichever answers first', async () => {
    const { getBootstrap, clearReadCache } = await loadClient()
    clearReadCache()
    const signals: Array<AbortSignal | null | undefined> = []
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      signals.push(init?.signal)
      if (signals.length === 1) return hang(init?.signal)
      return answer({ ok: true, recipes: [{ id: 'R1' }], ingredients: [], lists: {} })
    })
    vi.stubGlobal('fetch', fetchMock)
    const read = getBootstrap()
    await vi.advanceTimersByTimeAsync(4_999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(read).resolves.toMatchObject({ recipes: [{ id: 'R1' }] })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(signals[0]?.aborted).toBe(true) // the slow attempt is cancelled
  })

  it('sends nothing more when the first attempt answers in time', async () => {
    const { getBootstrap, clearReadCache } = await loadClient()
    clearReadCache()
    const fetchMock = vi.fn(async () => answer({ ok: true, recipes: [], ingredients: [], lists: {} }))
    vi.stubGlobal('fetch', fetchMock)
    await getBootstrap()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('waits for the second attempt when the first fails after it started', async () => {
    const { fetchMe } = await loadClient()
    let n = 0
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      n += 1
      if (n === 1) {
        await new Promise((resolve) => setTimeout(resolve, 8_000))
        return { ok: false, status: 404, statusText: 'Not Found' } as Response
      }
      await new Promise((resolve) => setTimeout(resolve, 4_000))
      if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError')
      return answer({ ok: true, authorized: true, name: 'Leandro', language: 'it', reason: '' })
    })
    vi.stubGlobal('fetch', fetchMock)
    const me = fetchMe()
    await vi.advanceTimersByTimeAsync(9_000)
    await expect(me).resolves.toMatchObject({ authorized: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('copies kept on the device', () => {
  const kitchen = (grocery: unknown[] = []) => ({ pantry: [], grocery, plan: [] })

  /** An unsigned JWT with just the claims the client reads. */
  const tokenFor = (sub: string) => `x.${btoa(JSON.stringify({ sub, exp: 9_999_999_999 }))}.y`

  /** A fresh client, as on a new visit, signed in as `sub` (or signed out). */
  async function visit(sub?: string) {
    const client = await loadClient()
    client.setIdTokenProvider(() => (sub ? tokenFor(sub) : null))
    return client
  }

  it('opens a new visit on the last copy of the collection', async () => {
    const first = await visit()
    expect(first.peekBootstrap()).toBeNull()
    payload = { ok: true, recipes: [{ id: 'R1' }], ingredients: [], lists: {} }
    await first.getBootstrap()
    const second = await visit()
    expect(second.peekBootstrap()).toEqual({ recipes: [{ id: 'R1' }], ingredients: [], lists: {} })
  })

  it('keeps the kitchen per account, and forgets it on sign-out', async () => {
    const mine = await visit('u1')
    payload = { ok: true, kitchen: kitchen([{ id: 'G1' }]) }
    await mine.getKitchen()
    payload = { ok: true, recipes: [], ingredients: [], lists: {} }
    await mine.getBootstrap()
    expect((await visit('u2')).peekKitchen()).toBeNull()
    const again = await visit('u1')
    expect(again.peekKitchen()).toEqual(kitchen([{ id: 'G1' }]))
    again.clearReadCache()
    expect((await visit('u1')).peekKitchen()).toBeNull()
    expect((await visit('u1')).peekBootstrap()).not.toBeNull() // public, so it stays
  })

  it('checks a shown copy against the sheet before a write, and sends the write when nothing changed', async () => {
    const first = await visit('u1')
    payload = { ok: true, kitchen: kitchen([{ id: 'G1' }]) }
    await first.getKitchen()
    const page = await visit('u1')
    expect(page.peekKitchen()).toEqual(kitchen([{ id: 'G1' }]))
    calls = 0
    await page.clearCheckedGrocery()
    const bodies = (globalThis.fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls
      .slice(-2).map(([, init]) => JSON.parse(init.body as string).action)
    expect(bodies).toEqual(['kitchen', 'clearChecked'])
  })

  it('refuses a write computed from a copy the sheet has since changed, and hands the page the fresh one', async () => {
    const first = await visit('u1')
    payload = { ok: true, kitchen: kitchen([{ id: 'G1' }]) }
    await first.getKitchen()
    const page = await visit('u1')
    page.peekKitchen()
    const seen: unknown[] = []
    page.onFreshKitchen((k) => seen.push(k))
    payload = { ok: true, kitchen: kitchen([{ id: 'G2' }]) } // someone else changed it
    calls = 0
    await expect(page.clearCheckedGrocery()).rejects.toBeInstanceOf(page.OutdatedDataError)
    expect(calls).toBe(1) // the check read only; the write was not sent
    expect(seen).toEqual([kitchen([{ id: 'G2' }])])
    await page.clearCheckedGrocery() // now computed from the fresh kitchen
    expect(calls).toBe(2)
  })

  it('does not hold up a write once the shown copy was already replaced on screen', async () => {
    const first = await visit('u1')
    payload = { ok: true, kitchen: kitchen([{ id: 'G1' }]) }
    await first.getKitchen()
    const page = await visit('u1')
    page.peekKitchen()
    payload = { ok: true, kitchen: kitchen([{ id: 'G2' }]) }
    await page.getKitchen() // the page's own refresh lands first
    calls = 0
    await page.clearCheckedGrocery()
    expect(calls).toBe(1)
  })
})
