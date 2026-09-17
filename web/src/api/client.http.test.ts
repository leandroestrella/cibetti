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

  it('invalidates the kitchen read after changing it', async () => {
    const { getKitchen, clearCheckedGrocery, clearReadCache } = await loadClient()
    clearReadCache()
    payload = { ok: true, kitchen: { pantry: [], grocery: [], plan: [] } }
    await getKitchen()
    await getKitchen()
    expect(calls).toBe(1) // second read served from cache
    await clearCheckedGrocery()
    await getKitchen()
    expect(calls).toBe(3) // the write, then a genuinely fresh read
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

  it('shares one request between callers asking the same thing at once', async () => {
    const { fetchMe } = await loadClient()
    const fetchMock = respondWith(answer({ ok: true, authorized: false, name: '', language: '', reason: 'sign-in required' }))
    const [a, b] = await Promise.all([fetchMe(), fetchMe()])
    expect(a).toEqual(b)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
