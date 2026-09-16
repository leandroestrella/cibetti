import { describe, expect, it } from 'vitest'
import { MOCK_INGREDIENTS, MOCK_PANTRY } from '@/api/mock'
import { buildIngredientIndex } from './ingredients'
import { draftFromText, findExisting, mergeChoice, newPantryRow } from './pantry'

const index = buildIngredientIndex(MOCK_INGREDIENTS)

describe('draftFromText', () => {
  it('resolves amount, unit and catalog ingredient from one line', () => {
    expect(draftFromText('300 g pasta', index)).toMatchObject({ ingredientId: 'pasta', item: 'pasta', qty: { amount: 300, unit: 'g' } })
    expect(draftFromText('2 cipolle', index, 'it')).toMatchObject({ ingredientId: 'onion', qty: { amount: 2, unit: 'pcs' } })
  })

  it('reads a bare name as "there is some"', () => {
    expect(draftFromText('sale', index, 'it')).toMatchObject({ ingredientId: 'salt', qty: { amount: null, unit: 'qb' } })
  })

  it('keeps an unknown name as an ad-hoc row', () => {
    expect(draftFromText('150 g nduja', index)).toMatchObject({ ingredientId: null, item: 'nduja', qty: { amount: 150, unit: 'g' }, confidence: 'none' })
  })

  it('refuses a line with no name', () => {
    expect(draftFromText('300 g', index)).toBeNull()
    expect(draftFromText('   ', index)).toBeNull()
  })
})

describe('findExisting', () => {
  it('matches by ingredient id, or by normalized name for ad-hoc rows', () => {
    expect(findExisting({ ingredientId: 'pasta', item: 'spaghetti' }, MOCK_PANTRY)?.item).toBe('pasta')
    const pantry = [newPantryRow({ ingredientId: null, item: 'Nduja', qty: { amount: 1, unit: 'pcs' }, confidence: 'none' }, '')]
    expect(findExisting({ ingredientId: null, item: 'nduja ' }, pantry)).toBe(pantry[0])
    expect(findExisting({ ingredientId: 'caviar', item: 'caviar' }, MOCK_PANTRY)).toBeNull()
  })
})

describe('mergeChoice: adding to what is already on the shelf', () => {
  const none = { gramsPerPiece: null, gramsPerMl: null }

  it('adds within a family, in the existing unit', () => {
    expect(mergeChoice({ amount: 1.2, unit: 'kg' }, { amount: 500, unit: 'g' }, none)).toEqual({
      added: { amount: 1.7, unit: 'kg' },
      replaced: { amount: 500, unit: 'g' },
    })
  })

  it('adds across families only with the ingredient’s own conversion', () => {
    expect(mergeChoice({ amount: 3, unit: 'pcs' }, { amount: 220, unit: 'g' }, { gramsPerPiece: 110, gramsPerMl: null }).added)
      .toEqual({ amount: 5, unit: 'pcs' })
  })

  it('says it can’t tell instead of guessing', () => {
    // guanciale: 2 pieces on the shelf, no grams-per-piece in the catalog.
    const choice = mergeChoice({ amount: 2, unit: 'pcs' }, { amount: 150, unit: 'g' }, none)
    expect(choice.added).toBeNull()
    expect(choice.replaced).toEqual({ amount: 150, unit: 'g' })
  })

  it('never sums vague amounts', () => {
    expect(mergeChoice({ amount: null, unit: 'qb' }, { amount: 1, unit: 'kg' }, none).added).toBeNull()
    expect(mergeChoice({ amount: 1, unit: 'kg' }, { amount: null, unit: 'pinch' }, none).added).toBeNull()
  })

  it('rounds away float drift before anything is stored', () => {
    expect(mergeChoice({ amount: 0.1, unit: 'l' }, { amount: 200, unit: 'ml' }, none).added).toEqual({ amount: 0.3, unit: 'l' })
  })
})
