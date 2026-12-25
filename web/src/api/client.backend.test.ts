/**
 * The client against the backend itself: the real app from ../server on a D1
 * database from wrangler's local runtime, a pretend Google for sign-in, and a
 * spreadsheet kept in memory. Nothing is stubbed between the two but the
 * network: every request the client makes is handed to the app.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { testBackend } from '../../../server/src/testing'

const q = (amount: number, unit: 'g' | 'pcs') => ({ amount, unit })
let server: Awaited<ReturnType<typeof testBackend>>
let requests: string[]
let broken: number

/** A visit to the app: its modules loaded afresh, on the same device. */
async function visit(email?: string) {
  vi.resetModules()
  const backend = await import('@/backend')
  const client = await import('./client')
  if (email) await backend.auth.credential(await server.google.sign({ sub: email, email, given_name: 'someone', picture: 'p.jpg' }))
  else await backend.auth.restore()
  requests = []
  return { ...client, auth: backend.auth }
}

/** What someone else saves meanwhile. */
async function elsewhere(path: string, body: unknown) {
  return server.call('POST', path, { token: await server.signIn('guest@example.com'), body })
}

beforeEach(async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v) },
    removeItem: (k: string) => { storage.delete(k) },
    key: (i: number) => [...storage.keys()][i] ?? null,
    get length() { return storage.size },
  })
  server = await testBackend()
  await server.syncNow()
  requests = []
  broken = 0
  vi.stubEnv('VITE_API_URL', 'https://cibetti.example.workers.dev')
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    requests.push(`${request.method} ${new URL(request.url).pathname.replace('/api/v1', '')}`)
    if (broken > 0) {
      broken -= 1
      throw new TypeError('network down')
    }
    return server.ask(request)
  })
})
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  await server.dispose()
})

describe('a visitor', () => {
  it('reads the cookbook, and nothing of the kitchen', async () => {
    const app = await visit()
    expect((await app.getBootstrap()).recipes).toHaveLength(3)
    expect((await app.getRecipe('PRI-CAR-001'))?.ingredients).toHaveLength(3)
    expect(await app.getRecipe('NOPE')).toBeNull()
    await expect(app.getKitchen()).rejects.toMatchObject({ status: 401 })
    expect(app.auth.getState()).toMatchObject({ status: 'anonymous', authorized: false })
  })

  it('is told apart when Google knows them and the list does not', async () => {
    const app = await visit('stranger@example.com')
    expect(app.auth.getState()).toMatchObject({ status: 'signed-in', authorized: false, name: 'someone' })
  })
})

describe('someone on the list', () => {
  it('opens the next visit signed in, in their language, on the copies kept here', async () => {
    const first = await visit('cook@example.com')
    expect(first.auth.getState()).toMatchObject({ authorized: true, name: 'cook', language: 'it' })
    expect(first.peekKitchen()).toBeNull()
    const kitchen = await first.getKitchen()
    await first.getBootstrap()
    await first.getRecipe('PRI-CAR-001')
    const next = await visit()
    expect(next.auth.getState().authorized).toBe(true)
    expect(next.peekKitchen()).toEqual(kitchen)
    expect(next.peekBootstrap()?.recipes).toHaveLength(3)
    expect(next.peekRecipe('PRI-CAR-001')?.title).toBe('carbonara')
  })

  it('leaves nothing of the kitchen behind on sign-out, or for someone else', async () => {
    const mine = await visit('cook@example.com')
    await mine.getKitchen()
    await mine.getBootstrap()
    expect((await visit('guest@example.com')).peekKitchen()).toBeNull()
    const again = await visit('cook@example.com')
    expect(again.peekKitchen()).not.toBeNull()
    await again.auth.signOut()
    const after = await visit('cook@example.com')
    expect(after.peekKitchen()).toBeNull()
    expect(after.peekBootstrap()).not.toBeNull() // public, so it stays
  })

  it('saves their language on the account', async () => {
    const app = await visit('cook@example.com')
    await app.auth.setLanguage('es')
    expect((await visit()).auth.getState().language).toBe('es')
    await server.settle()
    expect(server.sheet.tabs.Users![1]).toContain('es')
  })
})

describe('writes', () => {
  it('do every action the pages have', async () => {
    const app = await visit('cook@example.com')
    const blank = { opened: '', bestBefore: '', lastBought: '', lowThreshold: null, needsReview: false, notes: '', location: '' }
    const [line] = await app.addGroceryItems([{ ingredientId: 'pasta', item: 'pasta', qty: q(500, 'g'), source: 'manual', sourceId: '' }])
    const checked = await app.checkGroceryItem(line.id, q(500, 'g'), { ingredientId: 'pasta', item: 'pasta', qty: q(1500, 'g') })
    expect(checked.pantry.find((p) => p.ingredientId === 'pasta')?.qty).toEqual(q(1500, 'g'))
    expect((await app.uncheckGroceryItem(line.id)).grocery.find((g) => g.id === line.id)?.checked).toBe(false)
    expect((await app.clearCheckedGrocery()).grocery).toHaveLength(2)
    expect((await app.savePantryItem({ ingredientId: 'onion', item: 'onion', qty: q(3, 'pcs'), ...blank })).pantry).toHaveLength(4)
    expect((await app.deductPantry([{ ingredientId: 'onion', item: 'onion', qty: q(1, 'pcs') }])).pantry.find((p) => p.item === 'onion')?.qty.amount).toBe(1)
    expect((await app.deletePantryItem('onion', 'onion')).pantry).toHaveLength(3)

    const bootstrap = await app.getBootstrap()
    const onion = bootstrap.ingredients.find((i) => i.id === 'onion')!
    expect((await app.saveIngredient({ ...onion, notes: 'red' })).notes).toBe('red')
    expect((await app.archiveIngredient('onion')).archived).toBe(true)

    const carbonara = (await app.getRecipe('PRI-CAR-001'))!
    const copy = await app.saveRecipe({ ...carbonara, id: '', title: 'gricia' })
    expect(copy.id).toBe('PRI-GRI-003')
    expect((await app.archiveRecipe(copy.id)).archived).toBe(true)
    expect((await app.toggleFavorite(copy.id)).favorite).toBe(true)
    await app.deleteRecipe(copy.id)
    expect(await app.getRecipe(copy.id)).toBeNull()

    const entry = { date: '2026-09-20', slot: 'lunch', recipeId: 'PRI-CAR-001', title: '', servings: 2, note: '', status: 'planned' as const, addedBy: '' }
    expect((await app.savePlanEntry(entry)).plan).toHaveLength(2)
    const cooked = await app.recordCooked('PRI-CAR-001', { date: '2026-09-20', slot: 'lunch' })
    expect([cooked.recipe.timesCooked, cooked.kitchen.plan[1].status]).toEqual([4, 'cooked'])
    expect((await app.deletePlanEntry('2026-09-20', 'lunch')).plan).toHaveLength(1)

    const rummo = checked.products![0]
    const saved = await app.saveProduct({ ...rummo, id: '', name: 'De Cecco' })
    expect([saved.product.id, saved.kitchen.products!.length]).toEqual(['PRD-002', 2])
    expect((await app.archiveProduct('PRD-002')).product.archived).toBe(true)

    expect((await app.saveTerm({ list: 'cuisines', name: 'Greek', names: { en: '', it: '', es: '' } })).cuisines).toContain('Greek')
    expect((await app.deleteTerm('cuisines', 'Greek')).cuisines).not.toContain('Greek')
    expect((await app.getSheetCheck()).needsData).toContain('guanciale')
  })

  it('say what the backend said when it refuses, and are never sent twice', async () => {
    const app = await visit('cook@example.com')
    await expect(app.deleteRecipe('PRI-CAR-001')).rejects.toThrow('recipe in use')
    requests = []
    broken = 1
    await expect(app.toggleFavorite('PRI-CAR-001')).rejects.toThrow('no answer')
    expect(requests).toEqual(['POST /cookbook/PRI-CAR-001/favorite'])
  })

  it('give a photo longer than the rest', async () => {
    const app = await visit('cook@example.com')
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    await app.saveRecipeImage('PRI-CAR-001', { url: 'nope' }).catch(() => undefined)
    // not "last": an ordinary read may be under way in the background
    expect(timeout).toHaveBeenCalledWith(120_000)
    timeout.mockClear()
    await app.toggleFavorite('PRI-CAR-001')
    expect(timeout).toHaveBeenCalled()
    expect(timeout).not.toHaveBeenCalledWith(120_000)
  })
})

describe('a write made from a copy kept on the device', () => {
  const bread = { lines: [{ item: 'bread', qty: q(1, 'pcs') }] }

  it('is sent once the copy proves right', async () => {
    await (await visit('cook@example.com')).getKitchen()
    const page = await visit()
    expect(page.peekKitchen()).not.toBeNull()
    await page.clearCheckedGrocery()
    expect(requests).toEqual(['GET /kitchen', 'POST /kitchen/grocery/clear'])
  })

  it('is refused when it changed meanwhile, and the page gets the fresh one', async () => {
    await (await visit('cook@example.com')).getKitchen()
    await elsewhere('/kitchen/grocery', bread)
    const page = await visit()
    const seen: number[] = []
    page.onFreshKitchen((kitchen) => seen.push(kitchen.grocery.length))
    page.peekKitchen()
    await expect(page.clearCheckedGrocery()).rejects.toBeInstanceOf(page.OutdatedDataError)
    expect(requests).toEqual(['GET /kitchen'])
    expect(seen).toEqual([3])
    expect((await page.clearCheckedGrocery()).grocery).toHaveLength(2) // now made from the fresh one
  })

  it('goes straight out once the page shows the fresh one', async () => {
    await (await visit('cook@example.com')).getKitchen()
    await elsewhere('/kitchen/grocery', bread)
    const page = await visit()
    page.peekKitchen()
    await page.getKitchen()
    requests = []
    await page.clearCheckedGrocery()
    expect(requests).toEqual(['POST /kitchen/grocery/clear'])
  })
})

describe('the activity log', () => {
  it('reads in the words the page has for things', async () => {
    const app = await visit('cook@example.com')
    await app.toggleFavorite('PRI-CAR-001')
    await app.savePantryItem({ ingredientId: 'guanciale', item: 'guanciale', qty: q(300, 'g'), location: 'fridge', opened: '', bestBefore: '', lastBought: '', lowThreshold: null, needsReview: false, notes: '' })
    const page = await app.getHistory({ limit: 2, actor: 'cook' })
    expect(page.total).toBe(2)
    expect(page.entries).toMatchObject([
      { entity: 'pantry', action: 'overwrite', changes: 'units could not be reconciled, old row replaced; qty: 2 pcs → 300 g' },
      { entity: 'recipe', action: 'favorite', entityId: 'PRI-CAR-001', changes: 'favorite: true → false' },
    ])
    expect((await app.getHistory({ entity: 'recipe', actor: 'cook' })).total).toBe(1)
  })
})
