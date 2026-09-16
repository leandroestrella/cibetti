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
