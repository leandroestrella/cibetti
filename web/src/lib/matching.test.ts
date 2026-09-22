import { describe, expect, it } from 'vitest'
import {
  aggregate,
  checkOffToPantry,
  dedupeAgainstList,
  deductForCook,
  groceryFromPlan,
  groceryFromRecipe,
  matchRecipe,
} from './matching'
import { buildIngredientIndex, conversionOf } from './ingredients'
import { NO_CONVERSION, qty } from './units'
import type {
  GroceryItem, Ingredient, MealPlanEntry, PantryItem, RecipeFull, RecipeIngredient,
} from '@/api/types'

// --- fixtures ---------------------------------------------------------------

const ing = (over: Partial<Ingredient>): Ingredient => ({
  id: 'x', names: { en: '', it: '', es: '' }, aliases: [], category: '', aisle: '',
  defaultUnit: 'pcs', gramsPerPiece: null, gramsPerMl: null, staple: false,
  notes: '', archived: false, ...over,
})

const CATALOG: Ingredient[] = [
  ing({ id: 'onion', names: { en: 'onion', it: 'cipolla', es: 'cebolla' }, gramsPerPiece: 110 }),
  // Deliberately carries NO conversion data — this is the ingredient that makes
  // cibetti answer "can't tell", and every unknown-path test leans on it.
  ing({ id: 'guanciale', names: { en: 'guanciale', it: 'guanciale', es: 'guanciale' } }),
  ing({ id: 'pasta', names: { en: 'pasta', it: 'pasta', es: 'pasta' } }),
  ing({ id: 'parmesan', names: { en: 'parmesan', it: 'parmigiano', es: 'parmesano' } }),
  ing({ id: 'salt', names: { en: 'salt', it: 'sale', es: 'sal' }, staple: true }),
]
const index = buildIngredientIndex(CATALOG)
const convOf = (id: string | null) => conversionOf(id, index)

let sort = 0
const line = (over: Partial<RecipeIngredient>): RecipeIngredient => {
  sort += 1
  return {
    lineId: `R#${sort}`, recipeId: 'R', sort, ingredientId: null, item: '',
    qty: qty(1, 'pcs'), prepNote: '', optional: false, group: '', ...over,
  }
}

const recipe = (over: Partial<RecipeFull>): RecipeFull => ({
  id: 'R', title: 'test', course: '', cuisine: '', servings: 4,
  prepMin: null, cookMin: null, restMin: null, totalMin: null, difficulty: '',
  tags: [], language: 'en', source: '', sourceUrl: '', imageUrl: '', summary: '',
  notes: '', ingredientIds: [], timesCooked: 0, lastCooked: '', favorite: false,
  archived: false, bookmark: false, ingredients: [], steps: [], ...over,
})

const pan = (over: Partial<PantryItem>): PantryItem => ({
  ingredientId: null, item: '', qty: qty(0, 'g'), location: '', opened: '',
  bestBefore: '', lastBought: '', lowThreshold: null, needsReview: false, notes: '', ...over,
})

// --- matchRecipe ------------------------------------------------------------

describe('matchRecipe', () => {
  const carbonara = recipe({
    servings: 4,
    ingredients: [
      line({ lineId: 'R#1', ingredientId: 'pasta', item: 'pasta', qty: qty(400, 'g') }),
      line({ lineId: 'R#2', ingredientId: 'guanciale', item: 'guanciale', qty: qty(150, 'g') }),
      line({ lineId: 'R#3', ingredientId: 'parmesan', item: 'parmigiano', qty: qty(100, 'g') }),
      line({ lineId: 'R#4', ingredientId: 'salt', item: 'sale', qty: qty(null, 'qb') }),
    ],
  })

  it('reads ready when everything is there', () => {
    const m = matchRecipe(carbonara, [
      pan({ ingredientId: 'pasta', item: 'pasta', qty: qty(1, 'kg') }),
      pan({ ingredientId: 'guanciale', item: 'guanciale', qty: qty(200, 'g') }),
      pan({ ingredientId: 'parmesan', item: 'parmigiano', qty: qty(300, 'g') }),
    ], 4, index)
    expect(m.status).toBe('ready')
    expect(m.missingCount).toBe(0)
  })

  it('counts a staple as present without a pantry row', () => {
    const m = matchRecipe(carbonara, [
      pan({ ingredientId: 'pasta', item: 'pasta', qty: qty(1, 'kg') }),
      pan({ ingredientId: 'guanciale', item: 'guanciale', qty: qty(200, 'g') }),
      pan({ ingredientId: 'parmesan', item: 'parmigiano', qty: qty(300, 'g') }),
    ], 4, index)
    expect(m.lines.find((l) => l.lineId === 'R#4')).toMatchObject({ status: 'enough', reason: 'staple' })
  })

  it('reads missing when something is absent entirely', () => {
    const m = matchRecipe(carbonara, [pan({ ingredientId: 'pasta', item: 'pasta', qty: qty(1, 'kg') })], 4, index)
    expect(m.status).toBe('missing')
    expect(m.missingCount).toBe(2)
  })

  it('reads almost when everything is present but short', () => {
    const m = matchRecipe(carbonara, [
      pan({ ingredientId: 'pasta', item: 'pasta', qty: qty(300, 'g') }),
      pan({ ingredientId: 'guanciale', item: 'guanciale', qty: qty(200, 'g') }),
      pan({ ingredientId: 'parmesan', item: 'parmigiano', qty: qty(300, 'g') }),
    ], 4, index)
    expect(m.status).toBe('almost')
    expect(m.lines.find((l) => l.lineId === 'R#1')?.short).toEqual({ amount: 100, unit: 'g' })
  })

  it('reads unsure when nothing is missing but a line cannot be judged', () => {
    const m = matchRecipe(carbonara, [
      pan({ ingredientId: 'pasta', item: 'pasta', qty: qty(1, 'kg') }),
      // guanciale carries no grams-per-piece, so "2 pcs" against "150 g" is unjudgeable
      pan({ ingredientId: 'guanciale', item: 'guanciale', qty: qty(2, 'pcs') }),
      pan({ ingredientId: 'parmesan', item: 'parmigiano', qty: qty(300, 'g') }),
    ], 4, index)
    expect(m.status).toBe('unsure')
    expect(m.unknownCount).toBe(1)
  })

  it('reports the unknown count even when the recipe already reads as missing', () => {
    // Two things missing AND one unjudgeable: say both, don't hide the second.
    const m = matchRecipe(carbonara, [
      pan({ ingredientId: 'guanciale', item: 'guanciale', qty: qty(2, 'pcs') }),
    ], 4, index)
    expect(m.status).toBe('missing')
    expect(m.missingCount).toBe(2)
    expect(m.unknownCount).toBe(1)
  })

  it('scales the need with the servings', () => {
    const m = matchRecipe(carbonara, [], 6, index)
    expect(m.scale).toBe(1.5)
    expect(m.lines[0].need).toEqual({ amount: 600, unit: 'g' })
    // ...but never the vague line.
    expect(m.lines[3].need).toEqual({ amount: null, unit: 'qb' })
  })

  it('round-trips 4 → 6 → 4', () => {
    const up = matchRecipe(carbonara, [], 6, index).lines[0].need.amount!
    const down = matchRecipe(recipe({ ...carbonara, servings: 6, ingredients: [line({ lineId: 'R#1', ingredientId: 'pasta', item: 'pasta', qty: qty(up, 'g') })] }), [], 4, index)
    expect(down.lines[0].need.amount).toBeCloseTo(400, 10)
  })

  it('excludes optional lines from the roll-up but still lists them', () => {
    const withOptional = recipe({
      ingredients: [
        line({ lineId: 'R#1', ingredientId: 'pasta', item: 'pasta', qty: qty(400, 'g') }),
        line({ lineId: 'R#2', ingredientId: 'parmesan', item: 'parmigiano', qty: qty(50, 'g'), optional: true }),
      ],
    })
    const m = matchRecipe(withOptional, [pan({ ingredientId: 'pasta', item: 'pasta', qty: qty(1, 'kg') })], 4, index)
    expect(m.status).toBe('ready')
    expect(m.lines).toHaveLength(2)
    expect(m.lines[1].status).toBe('missing')
  })

  it('resolves an ad-hoc line by name when it carries no catalog id', () => {
    const adhoc = recipe({ ingredients: [line({ lineId: 'R#1', item: 'cipolle', qty: qty(2, 'pcs') })] })
    const m = matchRecipe(adhoc, [pan({ ingredientId: 'onion', item: 'cipolla', qty: qty(3, 'pcs') })], 4, index)
    expect(m.lines[0].ingredientId).toBe('onion')
    expect(m.lines[0].status).toBe('enough')
  })

  it('treats a blank servings cell as 2 rather than dividing by zero', () => {
    const broken = recipe({ servings: 0, ingredients: [line({ lineId: 'R#1', ingredientId: 'pasta', item: 'pasta', qty: qty(200, 'g') })] })
    const m = matchRecipe(broken, [], 4, index)
    expect(m.baseServings).toBe(2)
    expect(m.lines[0].need).toEqual({ amount: 400, unit: 'g' })
  })
})

// --- aggregate --------------------------------------------------------------

describe('aggregate', () => {
  it('sums the same ingredient across sources', () => {
    const out = aggregate([
      { ingredientId: 'onion', name: 'cipolla', qty: qty(2, 'pcs'), sourceId: 'A', label: 'monday' },
      { ingredientId: 'onion', name: 'cipolla', qty: qty(2, 'pcs'), sourceId: 'B', label: 'thursday' },
    ], convOf)
    expect(out).toHaveLength(1)
    expect(out[0].total).toEqual({ amount: 4, unit: 'pcs' })
    expect(out[0].parts).toHaveLength(2)
  })

  it('sums across families when the catalog knows the weight', () => {
    const out = aggregate([
      { ingredientId: 'onion', name: 'onion', qty: qty(150, 'g'), sourceId: 'A', label: 'a' },
      { ingredientId: 'onion', name: 'onion', qty: qty(2, 'pcs'), sourceId: 'B', label: 'b' },
    ], convOf)
    expect(out[0].total).toEqual({ amount: 370, unit: 'g' }) // 150 + 2×110
    expect(out[0].mixed).toBe(false)
  })

  it('keeps the parts apart rather than inventing a sum', () => {
    const out = aggregate([
      { ingredientId: 'guanciale', name: 'guanciale', qty: qty(150, 'g'), sourceId: 'A', label: 'a' },
      { ingredientId: 'guanciale', name: 'guanciale', qty: qty(2, 'pcs'), sourceId: 'B', label: 'b' },
    ], convOf)
    expect(out[0].mixed).toBe(true)
    expect(out[0].total).toBeNull()
    expect(out[0].parts).toHaveLength(2)
  })

  it('carries vague parts separately — they never sum', () => {
    const out = aggregate([
      { ingredientId: 'salt', name: 'sale', qty: qty(null, 'qb'), sourceId: 'A', label: 'a' },
      { ingredientId: 'salt', name: 'sale', qty: qty(null, 'qb'), sourceId: 'B', label: 'b' },
    ], convOf)
    expect(out[0].total).toBeNull()
    expect(out[0].vague).toHaveLength(2)
    expect(out[0].mixed).toBe(false)
  })

  it('groups two spellings of the same ad-hoc item', () => {
    const out = aggregate([
      { ingredientId: null, name: 'Nduja', qty: qty(50, 'g'), sourceId: 'A', label: 'a' },
      { ingredientId: null, name: 'nduja', qty: qty(50, 'g'), sourceId: 'B', label: 'b' },
    ], convOf)
    expect(out).toHaveLength(1)
    expect(out[0].total).toEqual({ amount: 100, unit: 'g' })
  })
})

// --- groceryFromRecipe ------------------------------------------------------

describe('groceryFromRecipe', () => {
  const r = recipe({
    ingredients: [
      line({ lineId: 'R#1', ingredientId: 'pasta', item: 'pasta', qty: qty(500, 'g') }),
      line({ lineId: 'R#2', ingredientId: 'parmesan', item: 'parmigiano', qty: qty(100, 'g') }),
      line({ lineId: 'R#3', ingredientId: 'salt', item: 'sale', qty: qty(null, 'qb') }),
    ],
  })

  it('adds only the shortfall for a partial line, not the whole amount', () => {
    // 300 g already in the cupboard: buy 200, not 500.
    const m = matchRecipe(r, [pan({ ingredientId: 'pasta', item: 'pasta', qty: qty(300, 'g') })], 4, index)
    const drafts = groceryFromRecipe(m, 'test')
    expect(drafts.find((d) => d.key === 'pasta')?.qty).toEqual({ amount: 200, unit: 'g' })
  })

  it('adds the whole need for a missing line', () => {
    const m = matchRecipe(r, [], 4, index)
    expect(groceryFromRecipe(m, 'test').find((d) => d.key === 'pasta')?.qty).toEqual({ amount: 500, unit: 'g' })
  })

  it('leaves out what is already covered', () => {
    const m = matchRecipe(r, [
      pan({ ingredientId: 'pasta', item: 'pasta', qty: qty(1, 'kg') }),
      pan({ ingredientId: 'parmesan', item: 'parmigiano', qty: qty(200, 'g') }),
    ], 4, index)
    expect(groceryFromRecipe(m, 'test')).toHaveLength(0)
  })

  it('leaves staples off unless asked', () => {
    const m = matchRecipe(r, [], 4, index)
    expect(groceryFromRecipe(m, 'test').some((d) => d.key === 'salt')).toBe(false)
    expect(groceryFromRecipe(m, 'test', { includeStaples: true }).some((d) => d.key === 'salt')).toBe(true)
  })

  it('buys an unjudgeable line to be safe, but can be told not to', () => {
    const withUnknown = recipe({
      ingredients: [line({ lineId: 'R#1', ingredientId: 'guanciale', item: 'guanciale', qty: qty(150, 'g') })],
    })
    const m = matchRecipe(withUnknown, [pan({ ingredientId: 'guanciale', item: 'guanciale', qty: qty(2, 'pcs') })], 4, index)
    expect(m.lines[0].status).toBe('unknown')
    expect(groceryFromRecipe(m, 'test')).toHaveLength(1)
    expect(groceryFromRecipe(m, 'test', { includeUnknown: false })).toHaveLength(0)
  })
})

// --- groceryFromPlan: the one that matters ---------------------------------

describe('groceryFromPlan', () => {
  const monday = recipe({
    id: 'MON', title: 'monday', servings: 2,
    ingredients: [line({ lineId: 'MON#1', ingredientId: 'onion', item: 'cipolla', qty: qty(2, 'pcs') })],
  })
  const thursday = recipe({
    id: 'THU', title: 'thursday', servings: 2,
    ingredients: [line({ lineId: 'THU#1', ingredientId: 'onion', item: 'cipolla', qty: qty(2, 'pcs') })],
  })
  const plan = (recipeIds: string[]): MealPlanEntry[] =>
    recipeIds.map((id, i) => ({
      date: `2026-08-${24 + i}`, slot: 'dinner', recipeId: id, title: id,
      servings: null, note: '', status: 'planned', addedBy: '',
    }))

  it('sums two meals that both want onions into ONE line for the total', () => {
    // The bug this guards: comparing per-recipe first lets one onion satisfy
    // both days, and you come home one onion short.
    const drafts = groceryFromPlan(plan(['MON', 'THU']), [monday, thursday], [], index, '2026-W35')
    expect(drafts).toHaveLength(1)
    expect(drafts[0].qty).toEqual({ amount: 4, unit: 'pcs' })
  })

  it('subtracts the pantry ONCE, from the week’s total', () => {
    const pantry = [pan({ ingredientId: 'onion', item: 'cipolla', qty: qty(3, 'pcs') })]
    const drafts = groceryFromPlan(plan(['MON', 'THU']), [monday, thursday], pantry, index, '2026-W35')
    expect(drafts[0].qty).toEqual({ amount: 1, unit: 'pcs' })
  })

  it('buys nothing when the week is already covered', () => {
    const pantry = [pan({ ingredientId: 'onion', item: 'cipolla', qty: qty(6, 'pcs') })]
    expect(groceryFromPlan(plan(['MON', 'THU']), [monday, thursday], pantry, index, '2026-W35')).toHaveLength(0)
  })

  it('shows the parts rather than a wrong sum when units cannot be reconciled', () => {
    const a = recipe({ id: 'A', title: 'a', servings: 2, ingredients: [line({ lineId: 'A#1', ingredientId: 'guanciale', item: 'guanciale', qty: qty(2, 'pcs') })] })
    const b = recipe({ id: 'B', title: 'b', servings: 2, ingredients: [line({ lineId: 'B#1', ingredientId: 'guanciale', item: 'guanciale', qty: qty(150, 'g') })] })
    const drafts = groceryFromPlan(plan(['A', 'B']), [a, b], [], index, '2026-W35')
    expect(drafts).toHaveLength(1)
    expect(drafts[0].mixed).toBe(true)
    expect(drafts[0].qty).toBeNull()
    expect(drafts[0].parts.map((p) => p.qty)).toEqual([{ amount: 2, unit: 'pcs' }, { amount: 150, unit: 'g' }])
  })

  it('honours a per-meal servings override', () => {
    const entries = plan(['MON'])
    entries[0].servings = 4 // double the recipe's base of 2
    expect(groceryFromPlan(entries, [monday], [], index, '2026-W35')[0].qty).toEqual({ amount: 4, unit: 'pcs' })
  })

  it('skips a meal that was skipped, and a slot with no recipe', () => {
    const entries = plan(['MON', 'THU'])
    entries[0].status = 'skipped'
    entries[1].recipeId = null
    expect(groceryFromPlan(entries, [monday, thursday], [], index, '2026-W35')).toHaveLength(0)
  })

  it('does not put a staple on the week’s list', () => {
    const salty = recipe({ id: 'S', title: 's', servings: 2, ingredients: [line({ lineId: 'S#1', ingredientId: 'salt', item: 'sale', qty: qty(null, 'qb') })] })
    expect(groceryFromPlan(plan(['S']), [salty], [], index, '2026-W35')).toHaveLength(0)
  })
})

// --- dedupeAgainstList ------------------------------------------------------

describe('dedupeAgainstList', () => {
  const groc = (over: Partial<GroceryItem>): GroceryItem => ({
    id: 'G1', ingredientId: null, item: '', qty: qty(0, 'g'), category: '', aisle: '',
    source: 'manual', sourceId: '', added: '', addedBy: '', checked: false,
    checkedAt: '', boughtQty: null, notes: '', ...over,
  })

  it('merges into an open row instead of adding a second line', () => {
    const drafts = [{
      ingredientId: 'pasta', key: 'pasta', item: 'pasta', qty: qty(200, 'g'), parts: [], vague: [],
      mixed: false, source: 'recipe' as const, sourceId: 'R', status: 'missing' as const, reason: '' as const,
    }]
    const out = dedupeAgainstList(drafts, [groc({ id: 'G1', ingredientId: 'pasta', item: 'pasta', qty: qty(300, 'g') })], convOf)
    expect(out.add).toHaveLength(0)
    expect(out.merge[0]).toMatchObject({ id: 'G1', qty: { amount: 500, unit: 'g' } })
  })

  it('never merges into a row already in the trolley', () => {
    const drafts = [{
      ingredientId: 'pasta', key: 'pasta', item: 'pasta', qty: qty(200, 'g'), parts: [], vague: [],
      mixed: false, source: 'recipe' as const, sourceId: 'R', status: 'missing' as const, reason: '' as const,
    }]
    const out = dedupeAgainstList(drafts, [groc({ id: 'G1', ingredientId: 'pasta', item: 'pasta', qty: qty(300, 'g'), checked: true })], convOf)
    expect(out.add).toHaveLength(1)
    expect(out.merge).toHaveLength(0)
  })
})

// --- check-off --------------------------------------------------------------

describe('checkOffToPantry', () => {
  const item: GroceryItem = {
    id: 'G1', ingredientId: 'pasta', item: 'pasta', qty: qty(400, 'g'), category: '', aisle: '',
    source: 'recipe', sourceId: 'R', added: '', addedBy: '', checked: false, checkedAt: '',
    boughtQty: null, notes: '',
  }

  it('creates a pantry row when there is none', () => {
    const out = checkOffToPantry(item, null, [], NO_CONVERSION, '2026-08-23')
    expect(out.pantry).toMatchObject({ ingredientId: 'pasta', qty: { amount: 400, unit: 'g' }, lastBought: '2026-08-23' })
    expect(out.reviewed).toBe(false)
  })

  it('banks what you ACTUALLY bought, not what was asked', () => {
    // A 400 g ask comes home as a 500 g box.
    const out = checkOffToPantry(item, qty(500, 'g'), [], NO_CONVERSION, '2026-08-23')
    expect(out.pantry.qty).toEqual({ amount: 500, unit: 'g' })
    expect(out.grocery.boughtQty).toEqual({ amount: 500, unit: 'g' })
  })

  it('adds to what is already on the shelf', () => {
    const pantry = [pan({ ingredientId: 'pasta', item: 'pasta', qty: qty(300, 'g') })]
    expect(checkOffToPantry(item, qty(500, 'g'), pantry, NO_CONVERSION, '2026-08-23').pantry.qty)
      .toEqual({ amount: 800, unit: 'g' })
  })

  it('overwrites and flags for review when it cannot reconcile', () => {
    const pantry = [pan({ ingredientId: 'pasta', item: 'pasta', qty: qty(2, 'pcs') })]
    const out = checkOffToPantry(item, qty(500, 'g'), pantry, NO_CONVERSION, '2026-08-23')
    expect(out.pantry).toMatchObject({ qty: { amount: 500, unit: 'g' }, needsReview: true })
    expect(out.reviewed).toBe(true)
    expect(out.previous).toEqual({ amount: 2, unit: 'pcs' })
  })

  it('keeps float drift out of the cell', () => {
    const pantry = [pan({ ingredientId: 'pasta', item: 'pasta', qty: qty(0.1, 'kg') })]
    const out = checkOffToPantry(item, qty(0.2, 'kg'), pantry, NO_CONVERSION, '2026-08-23')
    expect(out.pantry.qty.amount).toBe(0.3)
  })
})

// --- cook-finish deduction --------------------------------------------------

describe('deductForCook', () => {
  const r = recipe({
    ingredients: [
      line({ lineId: 'R#1', ingredientId: 'pasta', item: 'pasta', qty: qty(400, 'g') }),
      line({ lineId: 'R#2', ingredientId: 'parmesan', item: 'parmigiano', qty: qty(100, 'g') }),
      line({ lineId: 'R#3', ingredientId: 'salt', item: 'sale', qty: qty(null, 'qb') }),
      line({ lineId: 'R#4', ingredientId: 'guanciale', item: 'guanciale', qty: qty(150, 'g') }),
    ],
  })
  const pantry = [
    pan({ ingredientId: 'pasta', item: 'pasta', qty: qty(1, 'kg') }),
    pan({ ingredientId: 'parmesan', item: 'parmigiano', qty: qty(60, 'g') }),
    pan({ ingredientId: 'guanciale', item: 'guanciale', qty: qty(2, 'pcs') }),
  ]

  it('subtracts what was used', () => {
    const m = matchRecipe(r, pantry, 4, index)
    const out = deductForCook(m, {}, pantry, convOf)
    expect(out.patches.find((p) => p.ingredientId === 'pasta')?.qty).toEqual({ amount: 0.6, unit: 'kg' })
  })

  it('clamps at zero and reports it rather than showing a negative', () => {
    const m = matchRecipe(r, pantry, 4, index)
    const out = deductForCook(m, {}, pantry, convOf)
    expect(out.patches.find((p) => p.ingredientId === 'parmesan')?.qty).toEqual({ amount: 0, unit: 'g' })
    expect(out.clamped).toEqual([
      { lineId: 'R#2', name: 'parmigiano', had: { amount: 60, unit: 'g' }, wanted: { amount: 100, unit: 'g' } },
    ])
  })

  it('leaves a row alone entirely when it cannot measure the deduction', () => {
    // guanciale: 2 pcs on the shelf, 150 g needed, no grams-per-piece. A wrong
    // deduction here would silently corrupt every later comparison.
    const m = matchRecipe(r, pantry, 4, index)
    const out = deductForCook(m, {}, pantry, convOf)
    expect(out.patches.some((p) => p.ingredientId === 'guanciale')).toBe(false)
    expect(out.skipped).toContainEqual({ lineId: 'R#4', name: 'guanciale', reason: 'no-conversion' })
  })

  it('never deducts a staple or a vague need', () => {
    const m = matchRecipe(r, pantry, 4, index)
    expect(deductForCook(m, {}, pantry, convOf).skipped).toContainEqual({ lineId: 'R#3', name: 'sale', reason: 'staple' })
  })

  it('honours the cook’s checkboxes', () => {
    const m = matchRecipe(r, pantry, 4, index)
    const out = deductForCook(m, { 'R#1': false }, pantry, convOf)
    expect(out.patches.some((p) => p.ingredientId === 'pasta')).toBe(false)
    expect(out.skipped).toContainEqual({ lineId: 'R#1', name: 'pasta', reason: 'not-used' })
  })

  it('leaves optional lines out unless the cook says otherwise', () => {
    const withOptional = recipe({
      ingredients: [line({ lineId: 'R#1', ingredientId: 'pasta', item: 'pasta', qty: qty(100, 'g'), optional: true })],
    })
    const m = matchRecipe(withOptional, pantry, 4, index)
    expect(deductForCook(m, {}, pantry, convOf).patches).toHaveLength(0)
    expect(deductForCook(m, { 'R#1': true }, pantry, convOf).patches).toHaveLength(1)
  })
})
