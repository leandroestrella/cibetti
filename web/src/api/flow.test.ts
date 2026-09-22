/**
 * The flow the whole app exists for, end to end against the mock store:
 *
 *   open a recipe → see what's missing → put exactly that on the list →
 *   shop → find the recipe now reads as ready.
 *
 * Every step goes through the real client and the real engine, so this is the
 * test that would catch a regression nobody notices in the unit suites: a
 * shortfall computed correctly but posted wrongly, or a check-off that banks
 * the asked-for amount instead of the bought one.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  addGroceryItems, archiveIngredient, deductPantry, getHistory, archiveRecipe, checkGroceryItem, clearCheckedGrocery, deletePantryItem,
  deletePlanEntry, fetchMe, getBootstrap, getKitchen, getRecipe, recordCooked, resetMockStore, saveIngredient,
  savePantryItem, savePlanEntry, saveRecipe, toggleFavorite, uncheckGroceryItem,
} from './client'
import { buildIngredientIndex, conversionOf, withAlias } from '@/lib/ingredients'
import { checkOffToPantry, deductForCook, groceryFromPlan, groceryFromRecipe, matchRecipe } from '@/lib/matching'
import { todayIso } from '@/lib/format'
import type { GroceryItem } from './types'

beforeEach(() => { resetMockStore() })

async function setup() {
  const boot = await getBootstrap()
  const index = buildIngredientIndex(boot.ingredients)
  const kitchen = await getKitchen()
  return { boot, index, kitchen }
}

describe('cook the carbonara', () => {
  it('walks the whole loop, and the recipe ends up cookable', async () => {
    const { index } = await setup()
    const recipe = (await getRecipe('PRI-CAR-001'))!
    let kitchen = await getKitchen()

    // 1. What's missing? The fixture pantry has pasta and eggs, 40 g of
    //    pecorino against 80 needed, and guanciale in unmeasurable pieces.
    const before = matchRecipe(recipe, kitchen.pantry, 4, index)
    // Nothing is absent outright — the pecorino is merely short — so the whole
    // recipe reads `almost`, not `missing`.
    expect(before.status).toBe('almost')
    expect(before.missingCount).toBe(0)

    const pecorino = before.lines.find((l) => l.ingredientId === 'pecorino')!
    expect(pecorino.status).toBe('partial')
    expect(pecorino.short).toEqual({ amount: 40, unit: 'g' })

    // The honest one: 2 pcs of guanciale against 150 g, with no grams-per-piece.
    const guanciale = before.lines.find((l) => l.ingredientId === 'guanciale')!
    expect(guanciale.status).toBe('unknown')
    expect(guanciale.reason).toBe('no-conversion')
    expect(before.unknownCount).toBe(1)

    // 2. Put exactly the shortfall on the list — 40 g of pecorino, not 80.
    const drafts = groceryFromRecipe(before, recipe.title)
    expect(drafts.find((d) => d.key === 'pecorino')?.qty).toEqual({ amount: 40, unit: 'g' })
    // Staples stay off it.
    expect(drafts.some((d) => d.key === 'salt' || d.key === 'pepper')).toBe(false)

    await addGroceryItems(drafts.filter((d) => d.qty).map((d) => ({
      ingredientId: d.ingredientId, item: d.item, qty: d.qty!, source: 'recipe' as const, sourceId: recipe.id,
    })))

    kitchen = await getKitchen()
    const listed = kitchen.grocery.filter((g) => g.sourceId === recipe.id && !g.checked)
    expect(listed.length).toBeGreaterThan(0)

    // 3. Shop. The pecorino tub on the shelf is 200 g, not the 40 asked for.
    for (const row of listed) {
      const bought: GroceryItem['qty'] = row.ingredientId === 'pecorino' ? { amount: 200, unit: 'g' } : row.qty
      const result = checkOffToPantry(row, bought, kitchen.pantry, conversionOf(row.ingredientId, index), todayIso())
      kitchen = await checkGroceryItem(row.id, result.grocery.boughtQty, result.pantry)
    }

    // The pantry banked what actually came home: 40 already there + 200 bought.
    expect(kitchen.pantry.find((p) => p.ingredientId === 'pecorino')?.qty).toEqual({ amount: 240, unit: 'g' })

    // 4. The recipe now reads as cookable. Note what resolved the guanciale:
    //    it was on the list precisely BECAUSE cibetti couldn't judge it, and
    //    buying it in grams replaced the unmeasurable "2 pcs" row with a real
    //    weight. The ambiguity got fixed by shopping, not by a guess.
    const after = matchRecipe(recipe, kitchen.pantry, 4, index)
    expect(after.status).toBe('ready')
    expect(after.unknownCount).toBe(0)

    // ...and the row that got overwritten says so, rather than pretending the
    // old value never existed.
    expect(kitchen.pantry.find((p) => p.ingredientId === 'guanciale')).toMatchObject({
      qty: { amount: 150, unit: 'g' },
      needsReview: true,
    })
  })

  it('teaching the catalog one number turns "can’t tell" into a real answer', async () => {
    const { boot } = await setup()
    const recipe = (await getRecipe('PRI-CAR-001'))!
    const kitchen = await getKitchen()

    // The fix a user makes on the /ingredients page: one piece of guanciale
    // weighs about 100 g. Nothing else changes.
    const taught = boot.ingredients.map((i) =>
      i.id === 'guanciale' ? { ...i, gramsPerPiece: 100 } : i)
    const index = buildIngredientIndex(taught)

    const match = matchRecipe(recipe, kitchen.pantry, 4, index)
    const guanciale = match.lines.find((l) => l.ingredientId === 'guanciale')!
    // 2 pieces × 100 g = 200 g, comfortably over the 150 g needed.
    expect(guanciale.status).toBe('enough')
    expect(match.unknownCount).toBe(0)
  })
})

describe('the shopping loop, scaled and bought differently', () => {
  it('scale to 6 → exactly the shortfalls on the list → a bigger box comes home → ready', async () => {
    const { index } = await setup()
    const recipe = (await getRecipe('PRI-CAR-001'))!
    let kitchen = await getKitchen()

    const before = matchRecipe(recipe, kitchen.pantry, 6, index)
    const drafts = groceryFromRecipe(before, recipe.title).filter((d) => d.qty)
    // For 6: pecorino needs 120 g against 40 g on the shelf, so exactly 80 g is asked.
    expect(drafts.find((d) => d.key === 'pecorino')?.qty).toEqual({ amount: 80, unit: 'g' })

    await addGroceryItems(drafts.map((d) => ({
      ingredientId: d.ingredientId, item: d.item, qty: d.qty!, source: 'recipe' as const, sourceId: recipe.id,
    })))
    kitchen = await getKitchen()
    const listed = kitchen.grocery.filter((g) => g.sourceId === recipe.id && !g.checked)
    expect(listed.map((g) => g.ingredientId).sort()).toEqual(drafts.map((d) => d.ingredientId).sort())
    // Grouped by aisle, like the page does it: every listed row carries its aisle.
    expect(listed.every((g) => g.aisle !== '')).toBe(true)

    // Asked for 80 g of pecorino, came home with a 250 g wedge.
    for (const row of listed) {
      const bought = row.ingredientId === 'pecorino' ? { amount: 250, unit: 'g' as const } : row.qty
      const result = checkOffToPantry(row, bought, kitchen.pantry, conversionOf(row.ingredientId, index), todayIso())
      kitchen = await checkGroceryItem(row.id, result.grocery.boughtQty, result.pantry)
    }

    const pecorinoRow = kitchen.grocery.find((g) => g.sourceId === recipe.id && g.ingredientId === 'pecorino')!
    expect(pecorinoRow.boughtQty).toEqual({ amount: 250, unit: 'g' })
    expect(kitchen.pantry.find((p) => p.ingredientId === 'pecorino')?.qty).toEqual({ amount: 290, unit: 'g' })
    expect(matchRecipe(recipe, kitchen.pantry, 6, index).status).toBe('ready')
  })

  it('unchecking puts the row back but leaves what was banked in the pantry', async () => {
    const { index } = await setup()
    let kitchen = await getKitchen()
    const row = kitchen.grocery.find((g) => !g.checked && g.ingredientId === 'mushroom')!
    const result = checkOffToPantry(row, row.qty, kitchen.pantry, conversionOf(row.ingredientId, index), todayIso())
    kitchen = await checkGroceryItem(row.id, result.grocery.boughtQty, result.pantry)
    const banked = kitchen.pantry.find((p) => p.ingredientId === 'mushroom')?.qty
    expect(banked).toEqual({ amount: 300, unit: 'g' })
    kitchen = await uncheckGroceryItem(row.id)
    expect(kitchen.grocery.find((g) => g.id === row.id)?.checked).toBe(false)
    expect(kitchen.pantry.find((p) => p.ingredientId === 'mushroom')?.qty).toEqual(banked)
  })

  it('a mixed-unit line stays two rows, never a wrong sum', async () => {
    await addGroceryItems([{ ingredientId: 'guanciale', item: 'guanciale', qty: { amount: 200, unit: 'g' }, source: 'manual', sourceId: '' }])
    await addGroceryItems([{ ingredientId: 'guanciale', item: 'guanciale', qty: { amount: 2, unit: 'pcs' }, source: 'manual', sourceId: '' }])
    const rows = (await getKitchen()).grocery.filter((g) => g.ingredientId === 'guanciale')
    expect(rows.map((g) => g.qty)).toEqual([{ amount: 200, unit: 'g' }, { amount: 2, unit: 'pcs' }])
  })
})

describe('scaling a recipe changes what you have to buy', () => {
  it('asks for more when you cook for more', async () => {
    const { index } = await setup()
    const recipe = (await getRecipe('PRI-CAR-001'))!
    const kitchen = await getKitchen()

    const four = matchRecipe(recipe, kitchen.pantry, 4, index)
    const eight = matchRecipe(recipe, kitchen.pantry, 8, index)

    const at4 = four.lines.find((l) => l.ingredientId === 'pecorino')!.short!
    const at8 = eight.lines.find((l) => l.ingredientId === 'pecorino')!.short!
    expect(at4).toEqual({ amount: 40, unit: 'g' })
    expect(at8).toEqual({ amount: 120, unit: 'g' }) // 160 needed, 40 on the shelf

    // ...and never scales what cannot be scaled.
    expect(eight.lines.find((l) => l.ingredientId === 'salt')!.need).toEqual({ amount: null, unit: 'qb' })
  })
})

describe('shopping for the planned week', () => {
  it('asks for onions ONCE, for the week’s total', async () => {
    const { index } = await setup()
    const kitchen = await getKitchen()
    const recipes = await Promise.all(
      ['PRI-POM-004', 'SEC-TOR-002', 'PRI-RIB-003', 'PRI-CAR-001'].map((id) => getRecipe(id)),
    )
    const plan = kitchen.plan.filter((p) => p.recipeId)

    const drafts = groceryFromPlan(
      plan,
      recipes.filter((r): r is NonNullable<typeof r> => Boolean(r)),
      kitchen.pantry,
      index,
      '2026-W35',
    )

    // The tortilla and the ribollita each want one onion; the pantry has three,
    // so the week is covered and onions must NOT appear on the list.
    expect(drafts.some((d) => d.key === 'onion')).toBe(false)

    // One line per ingredient across the whole week, never a duplicate.
    expect(new Set(drafts.map((d) => d.key)).size).toBe(drafts.length)
  })

  it('asks for the shortfall once the week outgrows the shelf', async () => {
    const { index } = await setup()
    const kitchen = await getKitchen()
    const ribollita = (await getRecipe('PRI-RIB-003'))!
    const tortilla = (await getRecipe('SEC-TOR-002'))!

    // Empty the onion basket down to one.
    const pantry = kitchen.pantry.map((p) =>
      p.ingredientId === 'onion' ? { ...p, qty: { amount: 1, unit: 'pcs' as const } } : p)

    const plan = [
      { date: '2026-08-25', slot: 'dinner', recipeId: 'SEC-TOR-002', title: '', servings: null, note: '', status: 'planned' as const, addedBy: '' },
      { date: '2026-08-27', slot: 'dinner', recipeId: 'PRI-RIB-003', title: '', servings: null, note: '', status: 'planned' as const, addedBy: '' },
    ]
    const drafts = groceryFromPlan(plan, [ribollita, tortilla], pantry, index, '2026-W35')

    // Two meals want one onion each, one is on the shelf: buy exactly one.
    expect(drafts.find((d) => d.key === 'onion')?.qty).toEqual({ amount: 1, unit: 'pcs' })
  })
})

// Every write the backend accepts has a mock twin, so the demo site keeps
// working with no Google account. One case per action.
describe('mock mode: every write', () => {
  it('me grants the demo user and never exposes an email', async () => {
    const me = await fetchMe()
    expect(me.authorized).toBe(true)
    expect(me).not.toHaveProperty('email')
  })

  it('savePantry keeps one row per item and deletePantry removes it', async () => {
    let kitchen = await savePantryItem({
      ingredientId: 'salt', item: 'sale grosso', qty: { amount: 1, unit: 'kg' }, location: 'pantry',
      opened: '', bestBefore: '', lastBought: '', lowThreshold: null, needsReview: false, notes: '',
    })
    expect(kitchen.pantry.filter((p) => p.ingredientId === 'salt')).toHaveLength(1)
    expect(kitchen.pantry.find((p) => p.ingredientId === 'salt')?.qty).toEqual({ amount: 1, unit: 'kg' })
    kitchen = await deletePantryItem('salt', 'sale grosso')
    expect(kitchen.pantry.some((p) => p.ingredientId === 'salt')).toBe(false)
  })

  it('uncheck puts a row back and clearChecked empties the basket', async () => {
    let kitchen = await uncheckGroceryItem('G-20260822-0004')
    expect(kitchen.grocery.find((g) => g.id === 'G-20260822-0004')?.checked).toBe(false)
    kitchen = await clearCheckedGrocery()
    expect(kitchen.grocery.some((g) => g.checked)).toBe(false)
    expect(kitchen.grocery.some((g) => g.id === 'G-20260822-0004')).toBe(true)
  })

  it('saveIngredient mints a slug, adds aliases, and archiving hides it', async () => {
    const created = await saveIngredient({
      id: '', names: { en: 'Onion', it: 'cipolla dorata', es: '' }, aliases: [' dorata ', 'dorata'],
      category: 'vegetables', aisle: '', defaultUnit: 'g', gramsPerPiece: null, gramsPerMl: null,
      staple: false, notes: '', archived: false,
    })
    expect(created.id).toBe('onion-2')
    expect(created.aisle).toBe('produce')
    expect(created.aliases).toEqual(['dorata'])

    const updated = await saveIngredient({ ...created, aliases: [...created.aliases, 'bionda'] })
    expect(updated.aliases).toEqual(['dorata', 'bionda'])

    await archiveIngredient(created.id)
    expect((await getBootstrap()).ingredients.some((i) => i.id === created.id)).toBe(false)
  })

  it('saveRecipe mints an Artusi number, then edits replace lines and keep the cook count', async () => {
    const saved = await saveRecipe({
      id: '', title: 'Risotto alla milanese', course: 'primi', cuisine: 'italian', servings: 4,
      prepMin: 10, cookMin: 20, restMin: null, totalMin: null, difficulty: 'medium', tags: [], language: 'it',
      source: '', sourceUrl: '', imageUrl: '', summary: '', notes: '', ingredientIds: [], timesCooked: 0,
      lastCooked: '', favorite: false, archived: false, bookmark: false,
      ingredients: [
        { lineId: '', recipeId: '', sort: 9, ingredientId: 'rice-carnaroli', item: 'riso', qty: { amount: 320, unit: 'g' }, prepNote: '', optional: false, group: '' },
        { lineId: '', recipeId: '', sort: 3, ingredientId: null, item: 'zafferano', qty: { amount: null, unit: 'pinch' }, prepNote: '', optional: false, group: '' },
      ],
      steps: [{ recipeId: '', step: 5, text: 'Tosta il riso.', minutes: 2, timer: false, group: '' }],
    })
    // The fixtures already hold PRI-…-001 to -004.
    expect(saved.id).toBe('PRI-RIS-005')
    expect(saved.totalMin).toBe(30)
    expect(saved.ingredientIds).toEqual(['rice-carnaroli'])
    expect(saved.ingredients.map((l) => l.lineId)).toEqual(['PRI-RIS-005#1', 'PRI-RIS-005#2'])
    expect(saved.steps[0].step).toBe(1)

    await recordCooked(saved.id)
    const edited = await saveRecipe({ ...saved, timesCooked: 0, ingredients: saved.ingredients.slice(0, 1) })
    expect(edited.ingredients).toHaveLength(1)
    expect(edited.timesCooked).toBe(1)
    expect((await getRecipe(saved.id))?.ingredients).toHaveLength(1)
  })

  it('toggleFavorite flips the star and archiveRecipe hides it but keeps the link', async () => {
    expect((await toggleFavorite('PRI-CAR-001')).favorite).toBe(false)
    expect((await toggleFavorite('PRI-CAR-001', true)).favorite).toBe(true)
    await archiveRecipe('PRI-CAR-001')
    expect((await getBootstrap()).recipes.find((r) => r.id === 'PRI-CAR-001')?.archived).toBe(true)
    expect((await getRecipe('PRI-CAR-001'))?.archived).toBe(true)
  })

  it('savePlanEntry upserts by date and slot, deletePlanEntry removes it', async () => {
    let kitchen = await savePlanEntry({
      date: '2026-08-29', slot: 'lunch', recipeId: 'PRI-RIS-002', title: '', servings: 2, note: '', status: 'planned', addedBy: '',
    })
    const entry = kitchen.plan.find((p) => p.date === '2026-08-29')!
    expect(entry.title).toBe((await getRecipe('PRI-RIS-002'))?.title)
    kitchen = await savePlanEntry({ ...entry, recipeId: null, title: 'pizza out' })
    expect(kitchen.plan.filter((p) => p.date === '2026-08-29')).toHaveLength(1)
    kitchen = await deletePlanEntry('2026-08-29', 'lunch')
    expect(kitchen.plan.some((p) => p.date === '2026-08-29')).toBe(false)
  })

  it('recordCooked counts the cook and marks the planned meal, leaving the pantry alone', async () => {
    const pantryBefore = (await getKitchen()).pantry
    const { recipe, kitchen } = await recordCooked('PRI-CAR-001', { date: '2026-08-28', slot: 'dinner' })
    expect(recipe.timesCooked).toBe(1)
    expect(recipe.lastCooked).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(kitchen.plan.find((p) => p.date === '2026-08-28')?.status).toBe('cooked')
    expect(kitchen.pantry).toEqual(pantryBefore)
  })
})

describe('teaching the catalog, through the client', () => {
  it('"zanahoria" in a spanish recipe matches an english pantry row once it is taught', async () => {
    const recipe = (await saveRecipe({
      id: '', title: 'guiso', course: 'secondi', cuisine: 'spanish', servings: 2, prepMin: 10, cookMin: 30,
      restMin: null, totalMin: null, difficulty: 'easy', tags: [], language: 'es', source: '', sourceUrl: '',
      imageUrl: '', summary: '', notes: '', ingredientIds: [], timesCooked: 0, lastCooked: '', favorite: false,
      archived: false, bookmark: false, steps: [],
      ingredients: [{ lineId: '', recipeId: '', sort: 1, ingredientId: null, item: 'zanahoriitas', qty: { amount: 2, unit: 'pcs' }, prepNote: '', optional: false, group: '' }],
    }))
    const kitchen = await getKitchen()

    let boot = await getBootstrap()
    const before = matchRecipe(recipe, kitchen.pantry, 2, buildIngredientIndex(boot.ingredients))
    expect(before.lines[0].ingredientId).toBeNull()
    expect(before.lines[0].status).toBe('missing')

    const carrot = boot.ingredients.find((i) => i.id === 'carrot')!
    await saveIngredient(withAlias(carrot, 'zanahoriitas')!)

    boot = await getBootstrap()
    const after = matchRecipe(recipe, kitchen.pantry, 2, buildIngredientIndex(boot.ingredients))
    expect(after.lines[0].ingredientId).toBe('carrot')
    // The fixture pantry holds 5 carrots.
    expect(after.lines[0].status).toBe('enough')
  })

  it('filling grams per piece on guanciale turns "can’t tell" into a real answer', async () => {
    const recipe = (await getRecipe('PRI-CAR-001'))!
    const kitchen = await getKitchen()
    let boot = await getBootstrap()
    expect(matchRecipe(recipe, kitchen.pantry, 4, buildIngredientIndex(boot.ingredients))
      .lines.find((l) => l.ingredientId === 'guanciale')?.status).toBe('unknown')

    const guanciale = boot.ingredients.find((i) => i.id === 'guanciale')!
    await saveIngredient({ ...guanciale, gramsPerPiece: 100 })

    boot = await getBootstrap()
    expect(matchRecipe(recipe, kitchen.pantry, 4, buildIngredientIndex(boot.ingredients))
      .lines.find((l) => l.ingredientId === 'guanciale')?.status).toBe('enough')
  })
})

describe('the planned week, end to end in mock mode', () => {
  it('generates the week\'s list: onions added up across meals, merged into the open list', async () => {
    const { previewPlanList, weekDays } = await import('@/lib/plan')
    const boot = await getBootstrap()
    const index = buildIngredientIndex(boot.ingredients)
    let kitchen = await getKitchen()
    const days = weekDays('2026-08-24')
    const ids = [...new Set(kitchen.plan.filter((p) => days.includes(p.date) && p.recipeId).map((p) => p.recipeId!))]
    const recipes = (await Promise.all(ids.map((id) => getRecipe(id)))).filter((r): r is NonNullable<typeof r> => Boolean(r))

    const preview = previewPlanList(kitchen.plan, days, recipes, kitchen.pantry, index)
    expect(new Set(preview.drafts.map((d) => d.key)).size).toBe(preview.drafts.length)
    expect(preview.lines.every((l) => l.source === 'plan' && l.sourceId === '2026-W35')).toBe(true)

    const before = kitchen.grocery.length
    await addGroceryItems(preview.lines)
    kitchen = await getKitchen()
    expect(kitchen.grocery.length).toBeGreaterThan(before)
    // Adding the same week twice merges into the open rows instead of doubling them.
    const count = kitchen.grocery.length
    await addGroceryItems(preview.lines.filter((l) => l.qty.amount !== null))
    expect((await getKitchen()).grocery.length).toBe(count)
  })
})

describe('cook mode: finishing takes out what was used', () => {
  it('clamps what ran out, skips what can\'t be measured, and writes the rest in one go', async () => {
    const { index } = await setup()
    const recipe = (await getRecipe('PRI-CAR-001'))!
    let kitchen = await getKitchen()

    // For 8: pecorino needs 160 g against 40 g on the shelf; guanciale is held in pieces with no weight.
    const match = matchRecipe(recipe, kitchen.pantry, 8, index)
    const result = deductForCook(match, {}, kitchen.pantry, (id) => conversionOf(id, index))

    expect(result.clamped.some((c) => c.name.startsWith('pecorino'))).toBe(true)
    expect(result.skipped.find((s) => s.name === 'guanciale')?.reason).toBe('no-conversion')
    expect(result.skipped.some((s) => s.reason === 'staple')).toBe(true)

    const guancialeBefore = kitchen.pantry.find((p) => p.ingredientId === 'guanciale')!.qty
    kitchen = await deductPantry(result.patches)
    expect(kitchen.pantry.find((p) => p.ingredientId === 'pecorino')?.qty).toEqual({ amount: 0, unit: 'g' })
    expect(kitchen.pantry.find((p) => p.ingredientId === 'guanciale')?.qty).toEqual(guancialeBefore)
    expect(kitchen.pantry.every((p) => p.qty.amount === null || p.qty.amount >= 0)).toBe(true)

    const { recipe: cooked } = await recordCooked(recipe.id)
    expect(cooked.timesCooked).toBe(1)
  })

  it('refuses a deduction for a row that is not on the shelf, and changes nothing', async () => {
    const before = (await getKitchen()).pantry
    await expect(deductPantry([
      { ingredientId: 'pasta', item: 'pasta', qty: { amount: 1, unit: 'g' } },
      { ingredientId: 'caviar', item: 'caviar', qty: { amount: 1, unit: 'g' } },
    ])).rejects.toThrow(/caviar/)
    expect((await getKitchen()).pantry).toEqual(before)
  })
})

describe('the activity log in mock mode', () => {
  it('records the session\'s own writes, newest first, filterable, overwrites marked', async () => {
    expect((await getHistory()).total).toBe(0)
    await toggleFavorite('PRI-RIS-002')
    await savePantryItem({
      ingredientId: 'guanciale', item: 'guanciale', qty: { amount: 150, unit: 'g' }, location: 'fridge',
      opened: '', bestBefore: '', lastBought: '', lowThreshold: null, needsReview: true, notes: 'bought as two pieces',
    })
    await uncheckGroceryItem('G-20260822-0004')

    const page = await getHistory()
    expect(page.entries.map((e) => [e.entity, e.action])).toEqual([
      ['grocery', 'uncheck'], ['pantry', 'overwrite'], ['recipe', 'favorite'],
    ])
    expect(page.entries[1].changes).toMatch(/^units could not be reconciled, old row replaced; qty: 2 pcs → 150 g/)
    expect(page.actors).toEqual(['you'])
    expect((await getHistory({ entity: 'pantry' })).entries).toHaveLength(1)
    expect((await getHistory({ limit: 1, offset: 1 })).entries[0].entity).toBe('pantry')
  })
})

describe('the sheet check in mock mode', () => {
  it('reports the conversion gaps the needs-data filter shows, and no errors', async () => {
    const { getSheetCheck, getKitchen, getBootstrap } = await import('./client')
    const { needsDataIds } = await import('@/lib/ingredients')
    const check = await getSheetCheck()
    const boot = await getBootstrap()
    const kitchen = await getKitchen()
    const local = needsDataIds(boot.ingredients, [...boot.recipes.flatMap((r) => r.ingredientIds), ...kitchen.pantry.map((p) => p.ingredientId)])
    expect(check.problems).toEqual([])
    expect(new Set(check.needsData)).toEqual(local)
  })
})
