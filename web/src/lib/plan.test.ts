import { describe, expect, it } from 'vitest'
import { MOCK_INGREDIENTS } from '@/api/mock'
import type { MealPlanEntry, PantryItem, RecipeFull } from '@/api/types'
import { buildIngredientIndex } from './ingredients'
import { addDays, previewPlanList, weekDays, weekKey } from './plan'

const index = buildIngredientIndex(MOCK_INGREDIENTS)

const recipe = (id: string, lines: Array<[string | null, string, number | null, RecipeFull['ingredients'][number]['qty']['unit']]>): RecipeFull => ({
  id, title: id, course: '', cuisine: '', servings: 2, prepMin: null, cookMin: null, restMin: null, totalMin: null,
  difficulty: '', tags: [], language: 'en', source: '', sourceUrl: '', imageUrl: '', summary: '', notes: '',
  ingredientIds: [], timesCooked: 0, lastCooked: '', favorite: false, archived: false, bookmark: false, steps: [],
  ingredients: lines.map(([ingredientId, item, amount, unit], i) => ({
    lineId: `${id}#${i + 1}`, recipeId: id, sort: i + 1, ingredientId, item, qty: { amount, unit }, prepNote: '', optional: false, group: '',
  })),
})
const meal = (date: string, recipeId: string, extra: Partial<MealPlanEntry> = {}): MealPlanEntry => ({
  date, slot: 'dinner', recipeId, title: '', servings: null, note: '', status: 'planned', addedBy: '', ...extra,
})
const shelf = (ingredientId: string, amount: number, unit: PantryItem['qty']['unit']): PantryItem => ({
  ingredientId, item: ingredientId, qty: { amount, unit }, location: '', opened: '', bestBefore: '', lastBought: '',
  lowThreshold: null, needsReview: false, notes: '',
})

describe('week arithmetic on ISO strings', () => {
  it('lists Monday to Sunday for any day of the week, across month and year ends', () => {
    expect(weekDays('2026-09-16')).toEqual(['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20'])
    expect(weekDays('2026-09-20')[0]).toBe('2026-09-14')
    expect(weekDays('2027-01-01')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'])
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01')
    expect(addDays('2026-09-14', -7)).toBe('2026-09-07')
  })

  it('names ISO weeks, including the ones that belong to the other year', () => {
    expect(weekKey('2026-09-16')).toBe('2026-W38')
    expect(weekKey('2026-12-31')).toBe('2026-W53')
    expect(weekKey('2027-01-03')).toBe('2026-W53')
    expect(weekKey('2027-01-04')).toBe('2027-W01')
    expect(weekKey('2024-12-30')).toBe('2025-W01')
  })
})

describe('one list for the whole week', () => {
  const week = weekDays('2026-09-14')

  it('two meals needing 2 onions each, with 1 on the shelf, add one line for 3', () => {
    const recipes = [recipe('A', [['onion', 'onions', 2, 'pcs']]), recipe('B', [['onion', 'cipolle', 2, 'pcs']])]
    const plan = [meal('2026-09-14', 'A'), meal('2026-09-17', 'B')]
    const preview = previewPlanList(plan, week, recipes, [shelf('onion', 1, 'pcs')], index)
    expect(preview.lines).toEqual([
      { ingredientId: 'onion', item: 'onions', qty: { amount: 3, unit: 'pcs' }, source: 'plan', sourceId: '2026-W38' },
    ])
    expect(preview.mixedCount).toBe(0)
  })

  it('mixed units with no conversion data make one mixed line, posted as both parts', () => {
    const recipes = [recipe('A', [['guanciale', 'guanciale', 150, 'g']]), recipe('B', [['guanciale', 'guanciale', 2, 'pcs']])]
    const plan = [meal('2026-09-15', 'A'), meal('2026-09-16', 'B')]
    const preview = previewPlanList(plan, week, recipes, [], index)
    expect(preview.drafts).toHaveLength(1)
    expect(preview.drafts[0]).toMatchObject({ mixed: true, qty: null })
    expect(preview.mixedCount).toBe(1)
    expect(preview.unknownCount).toBe(1)
    expect(preview.lines.map((l) => [l.qty, l.notes])).toEqual([[{ amount: 150, unit: 'g' }, 'A'], [{ amount: 2, unit: 'pcs' }, 'B']])
  })

  it('ignores meals outside the week, skipped meals and meals with no recipe', () => {
    const recipes = [recipe('A', [['onion', 'onion', 2, 'pcs']])]
    const plan = [
      meal('2026-09-21', 'A'),
      meal('2026-09-15', 'A', { status: 'skipped' }),
      meal('2026-09-16', '', { recipeId: null, title: 'pizza out' }),
    ]
    expect(previewPlanList(plan, week, recipes, [], index).lines).toEqual([])
  })

  it('scales a meal to its own servings', () => {
    const recipes = [recipe('A', [['pasta', 'pasta', 200, 'g']])]
    const plan = [meal('2026-09-14', 'A', { servings: 5 })]
    expect(previewPlanList(plan, week, recipes, [], index).lines[0].qty).toEqual({ amount: 500, unit: 'g' })
  })
})
