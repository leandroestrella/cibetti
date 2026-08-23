import { beforeEach, describe, expect, it } from 'vitest'
import {
  addGroceryItems, checkGroceryItem, clearCheckedGrocery, fetchMe, getBootstrap,
  getKitchen, getRecipe, resetMockStore, savePantryItem, uncheckGroceryItem,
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
