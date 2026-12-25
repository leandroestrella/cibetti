import { describe, expect, it } from 'vitest'
import { NOW, q, asked, backend, get, post, tab } from './testkitchen.ts'

describe('the sheet', () => {
  it('loads every tab, and never touches the old Validation tab', async () => {
    expect(tab('Validation')).toEqual([['Tab', 'Row', 'Problem'], ['Recipes', 3, 'left as it was']])
    expect(tab('Sync problems')).toBeUndefined()
    expect((await get('/kitchen')).json.kitchen.plan[0]).toMatchObject({ date: '2026-09-17', slot: 'dinner', recipeId: 'PRI-CAR-001' })
  })

  it('gives an id to a row typed in without one', async () => {
    backend.sheet.edit((tabs) => {
      tabs.Pantry!.push(['', 'milk', 'latte', 1, 'l'])
      tabs.RecipeSteps!.push(['', 'PRI-CAR-001', 3, 'serve'])
    })
    await backend.syncNow()
    expect(tab('Pantry').at(-1)![0]).toBe('milk')
    expect(tab('RecipeSteps').at(-1)![0]).toBe('PRI-CAR-001-03')
  })

  it('lists a cell it cannot read on its own tab', async () => {
    backend.sheet.edit((tabs) => void (tabs.Pantry![2]![4] = 'handfuls'))
    await backend.syncNow()
    expect(JSON.stringify(tab('Sync problems'))).toContain('handfuls')
    expect(tab('Validation')).toHaveLength(2)
  })
})

describe('who may do what', () => {
  it('lets anyone read the cookbook, archived recipes flagged', async () => {
    const { json } = await backend.call('GET', '/bootstrap')
    expect(json.recipes.map((r: any) => [r.id, r.archived])).toEqual([['DOL-TIR-001', false], ['PRI-CAR-001', false], ['PRI-POM-002', true]])
    expect(json.recipes[1]).toMatchObject({ ingredientIds: ['pasta', 'guanciale'], totalMin: 25, timesCooked: 3 })
    expect(json.ingredients.map((i: any) => i.id)).toEqual(['guanciale', 'milk', 'onion', 'pasta'])
    expect(json.ingredients[2]).toMatchObject({ names: { en: 'onion', it: 'cipolla', es: '' }, aliases: ['cipolle', 'cebolla'], aisle: 'produce' })
    expect(json.lists).toMatchObject({ courseCodes: { primi: 'PRI', dolci: 'DOL' }, cuisines: ['Italian', 'Thai'], aisleOrder: { produce: 1, butcher: 3 } })
    const one = await backend.call('GET', '/cookbook/PRI-CAR-001')
    expect(one.json.recipe.ingredients[2]).toMatchObject({ lineId: 'PRI-CAR-001#3', item: 'pepe nero', qty: q(null, 'qb'), ingredientId: null })
    expect(one.json.recipe.steps).toHaveLength(2)
    expect((await backend.call('GET', '/cookbook/NOPE')).json).toEqual({ ok: true, recipe: null })
  })

  it('keeps everything else for the people on the list', async () => {
    const gated = [
      ['GET', '/kitchen'], ['GET', '/activity'], ['GET', '/check'], ['GET', '/pantry'], ['GET', '/grocery'], ['GET', '/plan'], ['GET', '/products'],
      ['DELETE', '/cookbook/PRI-CAR-001'],
      ...['/cookbook', '/cookbook/PRI-CAR-001/archive', '/cookbook/PRI-CAR-001/favorite', '/cookbook/PRI-CAR-001/cooked', '/cookbook/PRI-CAR-001/image',
        '/catalog', '/catalog/onion/archive', '/kitchen/pantry', '/kitchen/pantry/remove', '/kitchen/pantry/deduct', '/kitchen/grocery', '/kitchen/grocery/clear',
        '/kitchen/grocery/G-20260916-0001/check', '/kitchen/grocery/G-20260916-0001/uncheck', '/kitchen/plan', '/kitchen/plan/remove', '/kitchen/products',
        '/kitchen/products/PRD-001/archive', '/kitchen/products/PRD-001/image', '/lists', '/lists/remove', '/import/page', '/import/recipe'].map((path) => ['POST', path]),
    ]
    for (const [method, path] of gated) {
      const answer = await backend.call(method!, path!, { body: method === 'POST' ? {} : undefined })
      expect([path, answer.status]).toEqual([path, 401])
    }
    expect(asked).toEqual([])
  })
})

describe('the log and the check', () => {
  it('pages and filters', async () => {
    await post('/cookbook/PRI-CAR-001/favorite')
    await post('/kitchen/pantry/remove', { ingredientId: 'pasta', item: 'pasta' })
    const guest = await backend.signIn('guest@example.com')
    await backend.call('POST', '/kitchen/grocery/clear', { token: guest, body: {} })
    const all = (await get('/activity?limit=2')).json
    expect([all.entries.length, all.actors]).toEqual([2, ['cook', 'guest', 'sheet']])
    expect(all.total).toBeGreaterThan(3)
    expect(all.entries[0]).toMatchObject({ actor: 'guest', entity: 'grocery', action: 'delete', timestamp: NOW.toISOString() })
    expect((await get('/activity?entity=pantry,recipes&actor=cook')).json.total).toBe(2)
    expect((await get('/activity?actor=guest')).json.total).toBe(1)
    expect(JSON.stringify(all)).not.toContain('@example.com')
  })

  it('reports what is inconsistent, and what a comparison lacks', async () => {
    backend.sheet.edit((tabs) => {
      tabs.RecipeSteps!.push(['x-01', 'PRI-GON-001', 1, 'lost'])
      tabs.Ingredients!.push(['cipolla', 'cipolla'])
    })
    await backend.syncNow()
    const { json } = await get('/check')
    expect(json.needsData).toEqual(['guanciale', 'pasta'])
    const errors = json.problems.filter((p: any) => p.kind === 'error').map((p: any) => `${p.tab}: ${p.problem}`)
    expect(errors).toEqual(['RecipeSteps: x-01: recipe PRI-GON-001 does not exist', 'Ingredients: "cipolla" names more than one ingredient: cipolla, onion'])
  })
})
