import { beforeEach, describe, expect, it } from 'vitest'
import {
  addGroceryItems, checkGroceryItem, clearCheckedGrocery, deleteTerm, fetchMe, getBootstrap, getHistory,
  getKitchen, getRecipe, resetMockStore, saveLanguage, savePantryItem, saveTerm, uncheckGroceryItem,
} from './client'
import { itemKey } from '@/lib/ingredients'
import { qty } from '@/lib/units'

// vitest.config.ts forces VITE_API_URL empty, so every test here is mock mode.
beforeEach(() => { resetMockStore() })

describe('mock-mode reads', () => {
  it('serves the public payload', async () => {
    const b = await getBootstrap()
    expect(b.recipes.length).toBeGreaterThan(5)
    expect(b.ingredients.length).toBeGreaterThan(20)
    expect(b.lists.aisleOrder.produce).toBe(1)
  })

  it('serves recipe cards WITHOUT the heavy rows', async () => {
    const b = await getBootstrap()
    expect(b.recipes[0]).not.toHaveProperty('ingredients')
    expect(b.recipes[0]).not.toHaveProperty('steps')
    // ...but keeps the presence index, which is what makes "cook now" cheap.
    expect(b.recipes[0].ingredientIds.length).toBeGreaterThan(0)
  })

  it('serves one recipe in full', async () => {
    const r = await getRecipe('PRI-CAR-001')
    expect(r?.title).toBe('spaghetti alla carbonara')
    expect(r?.ingredients.length).toBe(6)
    expect(r?.steps.length).toBe(5)
  })

  it('returns null for a recipe that is not there', async () => {
    expect(await getRecipe('NOPE-000')).toBeNull()
  })

  it('grants access so the write ui is reachable on a fresh clone', async () => {
    expect(await fetchMe()).toMatchObject({ authorized: true, reason: 'mock mode' })
  })

  it('hands out copies, so a caller mutating a read cannot corrupt the store', async () => {
    const first = await getBootstrap()
    first.recipes[0].title = 'vandalised'
    expect((await getBootstrap()).recipes[0].title).not.toBe('vandalised')
  })
})

describe('the shopping list', () => {
  it('adds a new line', async () => {
    const before = (await getKitchen()).grocery.length
    await addGroceryItems([{ ingredientId: 'pecorino', item: 'pecorino', qty: qty(200, 'g'), source: 'recipe', sourceId: 'PRI-CAR-001' }])
    const after = await getKitchen()
    expect(after.grocery).toHaveLength(before + 1)
    expect(after.grocery.at(-1)).toMatchObject({ item: 'pecorino', aisle: 'dairy' })
  })

  it('merges into an open row rather than listing the same thing twice', async () => {
    const before = (await getKitchen()).grocery.length
    // 'funghi porcini' is already on the fixture list, unchecked, at 300 g.
    await addGroceryItems([{ ingredientId: 'mushroom', item: 'funghi', qty: qty(200, 'g'), source: 'recipe', sourceId: 'X' }])
    const after = await getKitchen()
    expect(after.grocery).toHaveLength(before)
    expect(after.grocery.find((g) => g.ingredientId === 'mushroom')?.qty).toEqual({ amount: 500, unit: 'g' })
  })

  it('clears only what is in the basket', async () => {
    const before = await getKitchen()
    const checked = before.grocery.filter((g) => g.checked).length
    expect(checked).toBeGreaterThan(0)
    const after = await clearCheckedGrocery()
    expect(after.grocery).toHaveLength(before.grocery.length - checked)
    expect(after.grocery.every((g) => !g.checked)).toBe(true)
  })
})

describe('check-off', () => {
  it('marks the row and banks what was bought', async () => {
    const kitchen = await checkGroceryItem(
      'G-20260822-0001',
      qty(500, 'g'),
      { ingredientId: 'mushroom', item: 'funghi porcini', qty: qty(500, 'g'), lastBought: '2026-08-23' },
    )
    expect(kitchen.grocery.find((g) => g.id === 'G-20260822-0001')).toMatchObject({
      checked: true, boughtQty: { amount: 500, unit: 'g' },
    })
    const shelf = kitchen.pantry.find((p) => p.ingredientId === 'mushroom')
    expect(shelf).toMatchObject({ qty: { amount: 500, unit: 'g' }, lastBought: '2026-08-23' })
  })

  it('puts something back without un-buying it', async () => {
    await checkGroceryItem('G-20260822-0001', qty(300, 'g'), {
      ingredientId: 'mushroom', item: 'funghi porcini', qty: qty(300, 'g'),
    })
    const after = await uncheckGroceryItem('G-20260822-0001')
    expect(after.grocery.find((g) => g.id === 'G-20260822-0001')).toMatchObject({ checked: false, boughtQty: null })
    // The pantry keeps what arrived: you cannot un-buy a thing.
    expect(after.pantry.find((p) => p.ingredientId === 'mushroom')?.qty).toEqual({ amount: 300, unit: 'g' })
  })
})

describe('the pantry', () => {
  it('updates a row in place, keyed the same way matching keys it', async () => {
    const kitchen = await getKitchen()
    const row = kitchen.pantry.find((p) => p.ingredientId === 'pasta')!
    const after = await savePantryItem({ ...row, qty: qty(400, 'g') })
    expect(after.pantry.filter((p) => itemKey(p.ingredientId, p.item) === 'pasta')).toHaveLength(1)
    expect(after.pantry.find((p) => p.ingredientId === 'pasta')?.qty).toEqual({ amount: 400, unit: 'g' })
  })
})

describe('resetMockStore', () => {
  it('undoes a session’s writes', async () => {
    const before = (await getKitchen()).grocery.length
    await addGroceryItems([{ ingredientId: 'flour', item: 'farina', qty: qty(1, 'kg'), source: 'manual', sourceId: '' }])
    expect((await getKitchen()).grocery).toHaveLength(before + 1)
    resetMockStore()
    expect((await getKitchen()).grocery).toHaveLength(before)
  })
})

describe('the taxonomy', () => {
  it('adds a term to a translated list and answers with the whole taxonomy', async () => {
    const lists = await saveTerm({ list: 'locations', name: 'cellar', names: { en: '', it: 'cantina', es: 'sótano' } })
    expect(lists.locations.at(-1)).toEqual({ name: 'cellar', names: { en: 'cellar', it: 'cantina', es: 'sótano' } })
    expect((await getBootstrap()).lists.locations.at(-1)?.name).toBe('cellar')
  })

  it('adds a cuisine, which carries no translations', async () => {
    const lists = await saveTerm({ list: 'cuisines', name: 'japanese', names: { en: '', it: '', es: '' } })
    expect(lists.cuisines).toContain('japanese')
  })

  it('changes the term already there instead of adding a second spelling', async () => {
    const lists = await saveTerm({ list: 'tags', name: 'QUICK', names: { en: '', it: 'rapido', es: 'ligero' } })
    const quick = lists.tags.filter((tm) => tm.name.toLowerCase() === 'quick')
    expect(quick).toHaveLength(1)
    // The stored spelling is the one every recipe's tag list already carries.
    expect(quick[0]).toEqual({ name: 'quick', names: { en: 'quick', it: 'rapido', es: 'ligero' } })
  })

  it('files a category under an aisle, and refuses a new aisle with nowhere to go', async () => {
    await expect(saveTerm({ list: 'categories', name: 'pet food', names: { en: '', it: '', es: '' }, aisle: 'pets' }))
      .rejects.toThrow('aisleOrder is required for a new aisle: pets')
    const lists = await saveTerm({ list: 'categories', name: 'pet food', names: { en: '', it: '', es: '' }, aisle: 'pets', aisleOrder: 9 })
    expect(lists.categoryToAisle['pet food']).toBe('pets')
    expect(lists.aisleOrder.pets).toBe(9)
  })

  it('refuses a course code that is not three letters, or that another course already opens with', async () => {
    const draft = { list: 'courses', names: { en: '', it: '', es: '' } } as const
    await expect(saveTerm({ ...draft, name: 'street food', courseCode: 'STREET' }))
      .rejects.toThrow('courseCode must be three letters, got: STREET')
    await expect(saveTerm({ ...draft, name: 'street food', courseCode: 'pri' }))
      .rejects.toThrow('courseCode PRI already belongs to primi')
    expect((await saveTerm({ ...draft, name: 'street food', courseCode: 'stf' })).courseCodes['street food']).toBe('STF')
  })

  it('logs what it changed, the way the sheet would', async () => {
    await saveTerm({ list: 'cuisines', name: 'japanese', names: { en: '', it: '', es: '' } })
    expect((await getHistory()).entries[0]).toMatchObject({
      entity: 'list', action: 'create', entityId: 'cuisines:japanese', label: 'japanese',
    })
  })
})

describe('removing a term', () => {
  it('drops an unused term, logs it, and answers with the taxonomy without it', async () => {
    await saveTerm({ list: 'locations', name: 'cellar', names: { en: '', it: 'cantina', es: 'sótano' } })
    const lists = await deleteTerm('locations', 'Cellar')
    expect(lists.locations.some((l) => l.name === 'cellar')).toBe(false)
    expect((await getBootstrap()).lists.locations.some((l) => l.name === 'cellar')).toBe(false)
    expect((await getHistory()).entries[0]).toMatchObject({ entity: 'list', action: 'delete', entityId: 'locations:cellar' })
  })

  it('refuses a term something still uses, saying where', async () => {
    await expect(deleteTerm('courses', 'primi')).rejects.toThrow(/^still in use: Recipes \d+$/)
    expect((await getBootstrap()).lists.courses.some((c) => c.name === 'primi')).toBe(true)
  })

  it('takes a new aisle out of the walk with its last category', async () => {
    await saveTerm({ list: 'categories', name: 'pet food', names: { en: '', it: '', es: '' }, aisle: 'pets', aisleOrder: 9 })
    expect((await deleteTerm('categories', 'pet food')).aisleOrder.pets).toBeUndefined()
  })
})

describe('the account language', () => {
  it('remembers the choice and hands it back to the next sign-in check', async () => {
    expect((await fetchMe()).language).toBe('')
    expect((await saveLanguage('it')).language).toBe('it')
    expect((await fetchMe()).language).toBe('it')
    expect((await getHistory()).entries[0]).toMatchObject({ entity: 'user', action: 'update', changes: 'language:  → it' })
  })

  it('clears the choice, which hands the decision back to the browser', async () => {
    await saveLanguage('es')
    expect((await saveLanguage('')).language).toBe('')
    expect((await fetchMe()).language).toBe('')
  })
})
