import { describe, expect, it } from 'vitest'
import { MOCK_GROCERY, MOCK_INGREDIENTS, MOCK_PANTRY } from '@/api/mock'
import { buildIngredientIndex } from './ingredients'
import {
  draftFromText, draftsFromText, findExisting, isRunningOut, mergeChoice, newPantryRow, openSiblings, quantityFromText, quantityToText,
  restockSuggestions, splitPantryText,
} from './pantry'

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

describe('restock', () => {
  it('flags a row at or below its threshold, in its own unit', () => {
    const pecorino = MOCK_PANTRY.find((p) => p.ingredientId === 'pecorino')!
    expect(isRunningOut(pecorino)).toBe(true)
    expect(isRunningOut({ ...pecorino, qty: { amount: 60, unit: 'g' } })).toBe(false)
    // The threshold is in the row's own unit: 50 on a row held in kg means 50 kg.
    expect(isRunningOut({ ...pecorino, qty: { amount: 0.06, unit: 'kg' } })).toBe(true)
    expect(isRunningOut({ ...pecorino, lowThreshold: null })).toBe(false)
    expect(isRunningOut({ ...pecorino, qty: { amount: null, unit: 'qb' } })).toBe(false)
  })

  it('suggests running-out rows that are not already waiting on the list', () => {
    expect(restockSuggestions(MOCK_PANTRY, MOCK_GROCERY)).toEqual([
      { ingredientId: 'pecorino', item: 'pecorino', qty: { amount: 50, unit: 'g' } },
    ])
    const listed = [...MOCK_GROCERY, { ...MOCK_GROCERY[0], id: 'G-x', ingredientId: 'pecorino', item: 'pecorino', checked: false }]
    expect(restockSuggestions(MOCK_PANTRY, listed)).toEqual([])
    const inTrolley = [...MOCK_GROCERY, { ...MOCK_GROCERY[0], id: 'G-y', ingredientId: 'pecorino', item: 'pecorino', checked: true }]
    expect(restockSuggestions(MOCK_PANTRY, inTrolley)).toHaveLength(1)
  })
})

describe('openSiblings: the same thing listed twice in units that do not add', () => {
  it('finds the other open rows for the same key, never checked ones', () => {
    const grams = { ...MOCK_GROCERY[5], id: 'G-1', ingredientId: 'guanciale', item: 'guanciale', qty: { amount: 200, unit: 'g' as const } }
    const pieces = { ...grams, id: 'G-2', qty: { amount: 2, unit: 'pcs' as const } }
    const done = { ...grams, id: 'G-3', checked: true }
    expect(openSiblings(grams, [grams, pieces, done]).map((g) => g.id)).toEqual(['G-2'])
    expect(openSiblings(done, [grams, pieces, done])).toEqual([])
  })
})

describe('quantityFromText / quantityToText: the edit fields', () => {
  it('reads a quantity typed on its own', () => {
    expect(quantityFromText('500 g')).toEqual({ amount: 500, unit: 'g' })
    expect(quantityFromText('2')).toEqual({ amount: 2, unit: 'pcs' })
    expect(quantityFromText('1,5 kg')).toEqual({ amount: 1.5, unit: 'kg' })
    expect(quantityFromText('q.b.', 'it')).toEqual({ amount: null, unit: 'qb' })
  })

  it('refuses what is not a quantity', () => {
    expect(quantityFromText('')).toBeNull()
    expect(quantityFromText('lots')).toBeNull()
    expect(quantityFromText('500 g pasta')).toBeNull()
  })

  it('round-trips what it writes', () => {
    for (const q of [{ amount: 500, unit: 'g' as const }, { amount: 2, unit: 'pcs' as const }, { amount: 0.75, unit: 'l' as const }]) {
      for (const lang of ['en', 'it', 'es'] as const) {
        expect(quantityFromText(quantityToText(q, lang), lang), `${lang} ${quantityToText(q, lang)}`).toEqual(q)
      }
    }
  })
})

describe('splitPantryText / draftsFromText: several items at once', () => {
  it('splits on commas and lines, keeping decimal commas', () => {
    expect(splitPantryText('1,5 kg farina, 2 uova,sale\npepe nero, ')).toEqual(['1,5 kg farina', '2 uova', 'sale', 'pepe nero'])
    expect(splitPantryText('')).toEqual([])
  })

  it('reads every item of a long comma-separated list', () => {
    const drafts = draftsFromText('peperoncino, pepe nero, curcuma, origano, paprika dolce', index, 'it')
    expect(drafts.map((d) => d.item)).toEqual(['peperoncino', 'pepe nero', 'curcuma', 'origano', 'paprika dolce'])
    expect(drafts.every((d) => d.qty.unit === 'qb')).toBe(true)
  })
})
