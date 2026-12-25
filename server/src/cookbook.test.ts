import { describe, expect, it } from 'vitest'
import { q, backend, get, post, remove, onSheet, done, latest, recipe } from './testkitchen.ts'

describe('recipes', () => {
  it('saves a new one with its lines and steps, as one entry in the log', async () => {
    const { json } = await post('/cookbook', { recipe: recipe() })
    expect(json.recipe).toMatchObject({ id: 'PRI-RIS-003', totalMin: 30, ingredientIds: ['onion'], timesCooked: 0, favorite: false })
    expect(json.recipe.ingredients.map((l: any) => [l.lineId, l.item, l.prepNote])).toEqual([['PRI-RIS-003#1', 'cipolla', 'chopped'], ['PRI-RIS-003#2', 'riso', '']])
    const { entries, total } = await done()
    expect(total).toBe(1)
    expect(entries[0]).toMatchObject({ actor: 'cook', action: 'create', entity: 'recipes', entityId: 'PRI-RIS-003', label: 'Risotto ai funghi' })
    expect(entries[0].changes).toContain('ingredients: 1 pcs cipolla, 320 g riso')
    expect((await onSheet('RecipeIngredients')).filter((r) => r['Recipe ID'] === 'PRI-RIS-003').map((r) => [r.ID, r.Sort, r.Item])).toEqual([
      ['PRI-RIS-003-01', 1, 'cipolla'], ['PRI-RIS-003-02', 2, 'riso'],
    ])
    expect((await onSheet('Recipes')).at(-1)).toMatchObject({ ID: 'PRI-RIS-003', 'Total min': 30, 'Ingredient IDs': 'onion' })
  })

  it('replaces lines and steps, touching only the rows that changed, and keeps cook counts and favorite', async () => {
    const before = (await get('/cookbook/PRI-CAR-001')).json.recipe
    const { json } = await post('/cookbook', { recipe: { ...before, timesCooked: 99, favorite: false, steps: [], ingredients: [before.ingredients[0], { ...before.ingredients[1], qty: q(100, 'g') }] } })
    expect(json.recipe).toMatchObject({ timesCooked: 3, favorite: true, steps: [] })
    expect((await latest()).changes).toMatch(/^ingredients: 200 g spaghetti, 80 g guanciale, qb pepe nero → 200 g spaghetti, 100 g guanciale; steps: /)
    expect((await onSheet('RecipeIngredients')).map((r) => [r.ID, r.Qty])).toEqual([['PRI-CAR-001-01', 200], ['PRI-CAR-001-02', 100]])
    expect(await onSheet('RecipeSteps')).toEqual([])
    const rows = (await backend.call('GET', '/recipeIngredients')).json.rows
    expect(rows.map((r: any) => r.rev)).toEqual([1, 2])
  })

  it('logs nothing when nothing changed', async () => {
    const before = (await get('/cookbook/PRI-CAR-001')).json.recipe
    await post('/cookbook', { recipe: before })
    expect((await done()).total).toBe(0)
  })

  it('keeps a bookmark without lines, and turns it into a recipe under the same id', async () => {
    const bookmark = recipe({ title: 'Ramen', course: '', bookmark: true, sourceUrl: 'https://example.com/ramen', servings: null, ingredients: [], steps: [] })
    const { json } = await post('/cookbook', { recipe: bookmark })
    expect(json.recipe).toMatchObject({ id: 'MIS-RAM-001', bookmark: true, servings: 1 })
    const turned = await post('/cookbook', { recipe: recipe({ id: 'MIS-RAM-001', title: 'Ramen' }) })
    expect(turned.json.recipe).toMatchObject({ id: 'MIS-RAM-001', bookmark: false })
    expect((await post('/cookbook', { recipe: { ...bookmark, sourceUrl: 'nope' } })).status).toBe(422)
    expect((await post('/cookbook', { recipe: { ...bookmark, steps: [{ text: 'cook' }] } })).status).toBe(422)
  })

  it('refuses what does not add up, writing none of it', async () => {
    for (const [bad, message] of [
      [{ title: ' ' }, 'title is required'],
      [{ servings: 0 }, 'servings must be a positive number'],
      [{ ingredients: [{ ingredientId: 'unobtainium', item: 'x', qty: q(1, 'g') }] }, 'not in the catalog: unobtainium'],
      [{ ingredients: [{ item: 'x', qty: q(1, 'handful') }] }, 'unknown unit: handful'],
      [{ id: 'PRI-NOP-009' }, 'no recipe PRI-NOP-009'],
    ] as const) {
      const { json } = await post('/cookbook', { recipe: recipe(bad) })
      expect(json.error).toContain(message)
    }
    expect((await get('/bootstrap')).json.recipes).toHaveLength(3)
    expect((await done()).total).toBe(0)
  })

  it('is refused while planned, removed whole once cooked, and its number never comes back', async () => {
    const refused = await remove('/cookbook/PRI-CAR-001')
    expect([refused.status, refused.json.error]).toEqual([422, 'recipe in use: 1 planned meal(s); take it off the plan first'])
    await post('/cookbook/PRI-CAR-001/cooked', { date: '2026-09-17', slot: 'dinner' })
    expect((await remove('/cookbook/PRI-CAR-001')).status).toBe(200)
    expect((await latest()).changes).toContain('steps: boil the pasta, mix off the heat')
    expect(await onSheet('RecipeIngredients')).toEqual([])
    expect((await onSheet('Recipes')).map((r) => r.ID)).toEqual(['PRI-POM-002', 'DOL-TIR-001'])
    const last = (await post('/cookbook', { recipe: recipe() })).json.recipe.id
    await remove(`/cookbook/${last}`)
    expect((await post('/cookbook', { recipe: recipe() })).json.recipe.id).toBe('PRI-RIS-004')
  })

  it('counts a cook on the household\'s own day', async () => {
    backend.env.TIME_ZONE = 'Europe/Rome'
    const { json } = await post('/cookbook/PRI-CAR-001/cooked', { date: '2026-09-17', slot: 'dinner' })
    expect(json.recipe).toMatchObject({ timesCooked: 4, lastCooked: '2026-09-17' })
    expect(json.kitchen.plan[0].status).toBe('cooked')
  })

  it('archives and stars, changing nothing else', async () => {
    expect((await post('/cookbook/PRI-CAR-001/archive')).json.recipe.archived).toBe(true)
    expect((await latest())).toMatchObject({ action: 'archive', changes: 'archived:  → true' })
    expect((await post('/cookbook/PRI-CAR-001/archive', { archived: false })).json.recipe.archived).toBe(false)
    expect((await post('/cookbook/PRI-CAR-001/favorite')).json.recipe.favorite).toBe(false)
    expect((await post('/cookbook/PRI-CAR-001/favorite', { favorite: true })).json.recipe).toMatchObject({ favorite: true, title: 'carbonara' })
  })
})

describe('the catalog', () => {
  it('mints a slug and works out the aisle; an update keeps the id', async () => {
    const herb = { id: '', names: { en: 'Old herb', it: 'erba' }, aliases: ['a', 'a', ' '], category: 'herbs', gramsPerPiece: null }
    const { json } = await post('/catalog', { ingredient: herb })
    expect(json.ingredient).toMatchObject({ id: 'old-herb-2', aisle: 'produce', aliases: ['a'], defaultUnit: 'g' })
    const again = await post('/catalog', { ingredient: { ...json.ingredient, aliases: ['a', 'b'] } })
    expect(again.json.ingredient).toMatchObject({ id: 'old-herb-2', aliases: ['a', 'b'] })
    expect((await post('/catalog', { ingredient: { ...herb, gramsPerMl: 0 } })).status).toBe(422)
    expect((await post('/catalog/onion/archive')).json.ingredient.archived).toBe(true)
  })
})
