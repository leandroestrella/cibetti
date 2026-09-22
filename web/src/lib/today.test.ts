import { describe, expect, it } from 'vitest'
import { MOCK_GROCERY, MOCK_INGREDIENTS, MOCK_PANTRY, MOCK_PLAN, MOCK_RECIPES, toCard } from '@/api/mock'
import { buildIngredientIndex } from './ingredients'
import { todayOverview } from './today'

const index = buildIngredientIndex(MOCK_INGREDIENTS)
const cards = MOCK_RECIPES.map(toCard)
const full = Object.fromEntries(MOCK_RECIPES.map((r) => [r.id, r]))
const base = { cards, full, pantry: MOCK_PANTRY, grocery: MOCK_GROCERY, index, plan: MOCK_PLAN }

describe('todayOverview', () => {
  it('renders every section from the fixtures', () => {
    // 2026-08-28 is carbonara night in the fixture plan.
    const o = todayOverview({ ...base, today: '2026-08-28' })
    expect(o.meals.map((m) => [m.card?.id, m.status])).toEqual([['PRI-CAR-001', 'almost']])
    expect(o.suggestions.length).toBeGreaterThan(0)
    expect(o.suggestions[0].status).toBe('ready')
    expect(o.low.map((l) => [l.row.ingredientId, l.why])).toEqual([['pecorino', 'running-out']])
    expect(o.openGrocery).toBe(MOCK_GROCERY.filter((g) => !g.checked).length)
    expect(o.owl).toEqual({ key: 'planMissing', params: { title: 'spaghetti alla carbonara', count: 1 } })
  })

  it('never suggests a bookmark, which has no lines and would always read ready', () => {
    const o = todayOverview({ ...base, today: '2026-08-28', maxSuggestions: 99 })
    expect(o.suggestions.some((s) => s.card.bookmark)).toBe(false)
  })

  it('has an empty state for each section', () => {
    const o = todayOverview({ ...base, today: '2026-09-16', plan: [], pantry: [], grocery: [], full: {} })
    expect(o.meals).toEqual([])
    expect(o.suggestions).toEqual([])
    expect(o.low).toEqual([])
    expect(o.openGrocery).toBe(0)
    expect(o.owl).toEqual({ key: 'quiet', params: {} })
  })

  it('skipped meals are not tonight\'s dinner, and a free-text meal has no status', () => {
    const plan = [
      { ...MOCK_PLAN[0], date: '2026-09-16', status: 'skipped' as const },
      { ...MOCK_PLAN[2], date: '2026-09-16' },
    ]
    const o = todayOverview({ ...base, today: '2026-09-16', plan })
    expect(o.meals.map((m) => [m.entry.title, m.status])).toEqual([['leftovers', null]])
  })

  it('suggests ready before almost, and a recipe not cooked in a while first', () => {
    const recent = cards.map((c) => (c.id === 'SEC-TOR-002' ? { ...c, lastCooked: '2026-09-10', timesCooked: 3 } : c))
    const o = todayOverview({ ...base, cards: recent, today: '2026-09-16', plan: [] })
    const statuses = o.suggestions.map((s) => s.status)
    expect(statuses).toEqual([...statuses].sort((a, b) => (a === b ? 0 : a === 'ready' ? -1 : 1)))
    expect(o.owl.key).toBe('haveEverything')
  })

  it('the owl says one true thing, in priority order', () => {
    const forgotten = cards.map((c) => (c.id === 'SEC-TOR-002' ? { ...c, lastCooked: '2026-05-01', timesCooked: 2 } : c))
    expect(todayOverview({ ...base, cards: forgotten, today: '2026-09-16', plan: [] }).owl)
      .toEqual({ key: 'forgotten', params: { title: 'tortilla de papas' } })

    const expired = MOCK_PANTRY.map((p) => (p.ingredientId === 'milk' ? { ...p, bestBefore: '2026-09-01' } : p))
    const o = todayOverview({ ...base, pantry: expired, today: '2026-09-16', plan: [], full: {} })
    expect(o.low.find((l) => l.row.ingredientId === 'milk')?.why).toBe('past-best-before')
    expect(o.owl).toEqual({ key: 'pastBest', params: { name: 'latte' } })
  })
})
