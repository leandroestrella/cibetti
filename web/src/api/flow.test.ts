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
  addGroceryItems, checkGroceryItem, getBootstrap, getKitchen, getRecipe, resetMockStore,
} from './client'
import { buildIngredientIndex, conversionOf } from '@/lib/ingredients'
import { checkOffToPantry, groceryFromPlan, groceryFromRecipe, matchRecipe } from '@/lib/matching'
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
