import { describe, expect, it } from 'vitest'
import { NOW, q, get, post, remove, onSheet, done, latest } from './testkitchen.ts'

describe('the pantry', () => {
  it('keeps one row per thing, by catalog id or by name', async () => {
    const saved = await post('/kitchen/pantry', { item: { ingredientId: null, item: 'fish  SAUCE', qty: q(0.33333333, 'l') } })
    expect(saved.json.kitchen.pantry.filter((p: any) => /fish/i.test(p.item))).toMatchObject([{ item: 'fish  SAUCE', qty: q(0.3333, 'l') }])
    expect((await latest()).action).toBe('overwrite')
    const less = await post('/kitchen/pantry', { item: { ingredientId: 'pasta', item: 'pasta', qty: q(-30, 'g') } })
    expect(less.json.kitchen.pantry.find((p: any) => p.ingredientId === 'pasta').qty.amount).toBe(0)
    expect((await post('/kitchen/pantry/remove', { ingredientId: 'pasta', item: 'pasta' })).json.kitchen.pantry).toHaveLength(2)
    expect((await onSheet('Pantry')).map((r) => r.ID)).toEqual(['guanciale', 'fish-sauce'])
  })

  it('takes out what was cooked: all of it, or none', async () => {
    const patches = [{ ingredientId: 'pasta', item: 'pasta', qty: q(800, 'g') }, { ingredientId: 'milk', item: 'milk', qty: q(0, 'l') }]
    expect((await post('/kitchen/pantry/deduct', { patches })).status).toBe(404)
    expect((await get('/kitchen')).json.kitchen.pantry.find((p: any) => p.item === 'pasta').qty.amount).toBe(1000)
    const done = await post('/kitchen/pantry/deduct', { patches: patches.slice(0, 1) })
    expect(done.json.kitchen.pantry.find((p: any) => p.item === 'pasta')).toMatchObject({ qty: q(800, 'g') })
  })
})

describe('the shopping list', () => {
  it('adds up with an open row in the same unit, and mints fresh ids otherwise', async () => {
    const { json } = await post('/kitchen/grocery', { lines: [
      { ingredientId: 'onion', item: 'onion', qty: q(3, 'pcs'), source: 'manual', sourceId: '' },
      { ingredientId: 'onion', item: 'onion', qty: q(500, 'g'), source: 'recipe', sourceId: 'PRI-CAR-001' },
      { ingredientId: null, item: 'bread', qty: q(1, 'pcs') },
      { ingredientId: null, item: 'Bread', qty: q(1, 'pcs') },
    ] })
    expect(json.items.map((i: any) => [i.id, i.qty.amount, i.aisle])).toEqual([
      ['G-20260916-0001', 5, 'produce'], ['G-20260916-0003', 500, 'produce'], ['G-20260916-0004', 2, ''], ['G-20260916-0004', 2, ''],
    ])
    expect(json.items[1]).toMatchObject({ addedBy: 'cook', source: 'recipe', added: NOW.toISOString() })
  })

  it('never reuses the id of a row that was cleared', async () => {
    const cleared = await post('/kitchen/grocery/clear')
    expect(cleared.json.kitchen.grocery.map((g: any) => g.id)).toEqual(['G-20260916-0001'])
    const { json } = await post('/kitchen/grocery', { lines: [{ item: 'bread', qty: q(1, 'pcs') }] })
    expect(json.items[0].id).toBe('G-20260916-0003')
  })

  it('ticks off with what was bought and puts it on the shelf, then back without taking it off', async () => {
    const pantry = { ingredientId: 'guanciale', item: 'guanciale', qty: q(5, 'pcs'), lastBought: '2026-09-16' }
    const { json } = await post('/kitchen/grocery/G-20260916-0001/check', { bought: q(3, 'pcs'), pantry })
    expect(json.kitchen.grocery[1]).toMatchObject({ id: 'G-20260916-0001', checked: true, boughtQty: q(3, 'pcs'), checkedAt: NOW.toISOString() })
    expect(json.kitchen.pantry.find((p: any) => p.item === 'guanciale')).toMatchObject({ qty: q(5, 'pcs'), location: 'fridge', lastBought: '2026-09-16' })
    const back = await post('/kitchen/grocery/G-20260916-0001/uncheck')
    expect(back.json.kitchen.grocery[1]).toMatchObject({ checked: false, boughtQty: null, checkedAt: '' })
    expect(back.json.kitchen.pantry.find((p: any) => p.item === 'guanciale').qty.amount).toBe(5)
  })
})

describe('the plan', () => {
  it('keeps one meal per day and slot', async () => {
    const { json } = await post('/kitchen/plan', { entry: { date: '2026-09-17', slot: 'dinner', recipeId: 'PRI-POM-002', title: '', servings: 2 } })
    expect(json.kitchen.plan).toMatchObject([{ recipeId: 'PRI-POM-002', title: 'pasta al pomodoro', servings: 2, addedBy: 'cook' }])
    const more = await post('/kitchen/plan', { entry: { date: '2026-09-17', slot: 'lunch', recipeId: null, title: 'leftovers' } })
    expect(more.json.kitchen.plan.map((p: any) => p.title)).toEqual(['pasta al pomodoro', 'leftovers'])
    expect((await post('/kitchen/plan', { entry: { date: '2026-09-17', slot: 'lunch' } })).status).toBe(422)
    expect((await post('/kitchen/plan/remove', { date: '2026-09-17', slot: 'dinner' })).json.kitchen.plan).toHaveLength(1)
    expect((await onSheet('MealPlan')).map((r) => [r.ID, r.Date])).toEqual([['2026-09-17-lunch', 46282]])
  })
})

describe('products', () => {
  it('needs a name, an ingredient and a real link; numbers are never reused', async () => {
    const product = { id: '', name: 'De Cecco', ingredientId: 'pasta', verdict: 'disliked', link: '' }
    const { json } = await post('/kitchen/products', { product })
    expect(json.product).toMatchObject({ id: 'PRD-002', verdict: 'disliked', archived: false })
    expect(json.kitchen.products).toHaveLength(2)
    for (const bad of [{ name: '' }, { ingredientId: null }, { link: 'nope' }]) expect((await post('/kitchen/products', { product: { ...product, ...bad } })).status).toBe(422)
    expect((await post('/kitchen/products/PRD-002/archive')).json.product.archived).toBe(true)
    expect((await post('/kitchen/products', { product: { ...json.product, shop: 'market' } })).json.product).toMatchObject({ archived: true, shop: 'market' })
    await remove('/products/PRD-002')
    expect((await post('/kitchen/products', { product })).json.product.id).toBe('PRD-003')
  })
})

describe('saves at the same moment', () => {
  it('lets one in and refuses the other whole, or both land in turn', async () => {
    const both = await Promise.all([1, 2].map((n) => post('/kitchen/grocery/G-20260916-0001/check', { bought: q(n, 'pcs') })))
    const { grocery } = (await get('/kitchen')).json.kitchen
    const row = grocery.find((g: any) => g.id === 'G-20260916-0001')
    const kept = both.filter((answer) => answer.status === 200).length
    expect(both.every((answer) => [200, 409].includes(answer.status))).toBe(true)
    expect(row.checked).toBe(true)
    expect((await done()).total).toBe(kept)
  })
})
