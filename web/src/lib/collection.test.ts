import { describe, expect, it } from 'vitest'
import { MOCK_INGREDIENTS, MOCK_PANTRY, MOCK_RECIPES, toCard } from '@/api/mock'
import { buildIngredientIndex } from './ingredients'
import { matchRecipe } from './matching'
import {
  cardStatus, cookableNow, DEFAULT_FILTERS, filterAndSort, filtersFromParams, filtersToParams, presenceStatus,
} from './collection'

const index = buildIngredientIndex(MOCK_INGREDIENTS)
const cards = MOCK_RECIPES.map(toCard)
const fullOf = (id: string) => MOCK_RECIPES.find((r) => r.id === id)

describe('filters in the URL', () => {
  it('round-trips, keeps unrelated params, and drops defaults', () => {
    const f = { ...DEFAULT_FILTERS, q: 'pasta', course: 'primi', tag: 'quick', maxTime: 30, cookNow: true, favorites: true, sort: 'quickest' as const }
    const params = filtersToParams(f, new URLSearchParams('diag=lndr176&q=old'))
    expect(params.get('diag')).toBe('lndr176')
    expect(filtersFromParams(params)).toEqual(f)
    expect(filtersToParams(DEFAULT_FILTERS).toString()).toBe('')
  })

  it('ignores malformed values', () => {
    expect(filtersFromParams(new URLSearchParams('max=soon&sort=random&now=yes'))).toEqual(DEFAULT_FILTERS)
  })
})

describe('card status', () => {
  it('presence-only can rule a recipe out but never in', () => {
    const card = cards.find((c) => c.id === 'PRI-RIS-002')!
    expect(presenceStatus(card, MOCK_PANTRY, index)).toEqual({ status: 'missing', unknownCount: 0, presenceOnly: true })
    expect(presenceStatus({ ...card, ingredientIds: ['pasta', 'salt'] }, MOCK_PANTRY, index).status).toBe('unsure')
    // A staple is assumed present even when no pantry row exists.
    const noSalt = MOCK_PANTRY.filter((p) => p.ingredientId !== 'salt')
    expect(presenceStatus({ ...card, ingredientIds: ['pasta', 'salt'] }, noSalt, index).status).toBe('unsure')
  })

  it('uses the full match when the recipe is loaded, unknown count included', () => {
    const card = cards.find((c) => c.id === 'PRI-CAR-001')!
    const s = cardStatus(card, fullOf('PRI-CAR-001'), MOCK_PANTRY, index)
    const expected = matchRecipe(fullOf('PRI-CAR-001')!, MOCK_PANTRY, card.servings, index)
    expect(s).toEqual({ status: expected.status, unknownCount: expected.unknownCount, presenceOnly: false })
    expect(s.unknownCount).toBeGreaterThan(0)
  })
})

describe('filterAndSort', () => {
  const statusOf = (c: (typeof cards)[number]) => cardStatus(c, fullOf(c.id), MOCK_PANTRY, index)

  it('"cook now" shows exactly the fixtures whose full match is ready or almost', () => {
    const shown = filterAndSort(cards, { ...DEFAULT_FILTERS, cookNow: true }, statusOf).map((c) => c.id).sort()
    const expected = MOCK_RECIPES
      .filter((r) => !r.archived && !r.bookmark && ['ready', 'almost'].includes(matchRecipe(r, MOCK_PANTRY, r.servings, index).status))
      .map((r) => r.id).sort()
    expect(shown).toEqual(expected)
    expect(shown.length).toBeGreaterThan(0)
  })

  it('hides archived unless asked, and then shows only archived', () => {
    const withArchived = cards.map((c, i) => (i === 0 ? { ...c, archived: true } : c))
    expect(filterAndSort(withArchived, DEFAULT_FILTERS, statusOf).some((c) => c.archived)).toBe(false)
    expect(filterAndSort(withArchived, { ...DEFAULT_FILTERS, archived: true }, statusOf).map((c) => c.id)).toEqual([withArchived[0].id])
  })

  it('filters by course, tag, cuisine, favorites, time and text', () => {
    const f = (patch: Partial<typeof DEFAULT_FILTERS>) => filterAndSort(cards, { ...DEFAULT_FILTERS, ...patch }, statusOf)
    expect(f({ course: 'dolci' }).every((c) => c.course === 'dolci')).toBe(true)
    expect(f({ favorites: true }).map((c) => c.id)).toEqual(['PRI-CAR-001'])
    expect(f({ maxTime: 30 }).every((c) => c.totalMin !== null && c.totalMin <= 30)).toBe(true)
    expect(f({ q: 'CARBONARA' }).map((c) => c.id)).toEqual(['PRI-CAR-001'])
    const tag = cards.find((c) => c.tags.length)!.tags[0]
    expect(f({ tag }).every((c) => c.tags.includes(tag))).toBe(true)
  })

  it('lists bookmarks with the recipes, finds them by site, and never counts them as cookable', () => {
    const f = (patch: Partial<typeof DEFAULT_FILTERS>) => filterAndSort(cards, { ...DEFAULT_FILTERS, ...patch }, statusOf)
    expect(f({}).some((c) => c.bookmark)).toBe(true)
    expect(f({ q: 'wikipedia' }).every((c) => c.bookmark)).toBe(true)
    expect(f({ q: 'wikipedia' }).length).toBeGreaterThan(0)
    const everything = () => ({ status: 'ready' as const, unknownCount: 0, presenceOnly: false })
    expect(filterAndSort(cards, { ...DEFAULT_FILTERS, cookNow: true }, everything).some((c) => c.bookmark)).toBe(false)
  })

  it('sorts quickest first, and puts never-cooked recipes first when looking for forgotten ones', () => {
    const quick = filterAndSort(cards, { ...DEFAULT_FILTERS, sort: 'quickest' }, statusOf)
    const times = quick.map((c) => c.totalMin ?? Infinity)
    expect(times).toEqual([...times].sort((a, b) => a - b))

    const cooked = cards.map((c) => (c.id === 'PRI-CAR-001' ? { ...c, lastCooked: '2026-09-01' } : c.id === 'PRI-RIB-003' ? { ...c, lastCooked: '2026-06-01' } : c))
    expect(filterAndSort(cooked, { ...DEFAULT_FILTERS, sort: 'recent' }, statusOf).slice(0, 2).map((c) => c.id)).toEqual(['PRI-CAR-001', 'PRI-RIB-003'])
    const forgotten = filterAndSort(cooked, { ...DEFAULT_FILTERS, sort: 'forgotten' }, statusOf).map((c) => c.id)
    expect(forgotten.slice(-2)).toEqual(['PRI-RIB-003', 'PRI-CAR-001'])
  })

  it('cookableNow lets presence-only "not sure" through but not a full "not sure"', () => {
    expect(cookableNow({ status: 'unsure', unknownCount: 0, presenceOnly: true })).toBe(true)
    expect(cookableNow({ status: 'unsure', unknownCount: 1, presenceOnly: false })).toBe(false)
    expect(cookableNow({ status: 'missing', unknownCount: 0, presenceOnly: true })).toBe(false)
  })
})
