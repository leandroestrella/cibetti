import { describe, expect, it } from 'vitest'
import {
  buildIngredientIndex,
  conversionOf,
  ingredientName,
  isStaple,
  itemKey,
  normalizeName,
  resolveIngredient,
} from './ingredients'
import type { Ingredient } from '@/api/types'

const make = (over: Partial<Ingredient>): Ingredient => ({
  id: 'x', names: { en: '', it: '', es: '' }, aliases: [], category: '', aisle: '',
  defaultUnit: 'pcs', gramsPerPiece: null, gramsPerMl: null, staple: false,
  notes: '', archived: false, ...over,
})

const CATALOG: Ingredient[] = [
  make({ id: 'carrot', names: { en: 'carrot', it: 'carota', es: 'zanahoria' }, gramsPerPiece: 80 }),
  make({ id: 'onion', names: { en: 'onion', it: 'cipolla', es: 'cebolla' }, gramsPerPiece: 110 }),
  make({
    id: 'cherry-tomato',
    names: { en: 'cherry tomatoes', it: 'pomodorini', es: 'tomates cherry' },
    aliases: ['pomodori ciliegino', 'datterini'],
  }),
  make({ id: 'salt', names: { en: 'salt', it: 'sale', es: 'sal' }, staple: true }),
  make({ id: 'olive-oil', names: { en: 'olive oil', it: 'olio d’oliva', es: 'aceite de oliva' }, gramsPerMl: 0.91, staple: true }),
]

const index = buildIngredientIndex(CATALOG)

describe('normalizeName', () => {
  it('strips case, accents and punctuation', () => {
    expect(normalizeName('Pomodori S. Marzano')).toBe('pomodori s marzano')
    expect(normalizeName('olio d’oliva')).toBe('olio d oliva')
    expect(normalizeName('  Cebolla  ')).toBe('cebolla')
  })
})

describe('resolveIngredient', () => {
  it('matches a name in any of the three languages', () => {
    expect(resolveIngredient('carrot', index)).toEqual({ id: 'carrot', confidence: 'exact' })
    expect(resolveIngredient('carota', index)).toEqual({ id: 'carrot', confidence: 'exact' })
    expect(resolveIngredient('Zanahoria', index)).toEqual({ id: 'carrot', confidence: 'exact' })
  })

  it('matches a taught alias', () => {
    // This is how a recipe written "pomodori ciliegino" reaches the catalog.
    expect(resolveIngredient('pomodori ciliegino', index).id).toBe('cherry-tomato')
    expect(resolveIngredient('datterini', index).id).toBe('cherry-tomato')
  })

  it('falls back to a naive inflection, and says that is what it did', () => {
    expect(resolveIngredient('carote', index)).toEqual({ id: 'carrot', confidence: 'inflected' })
    expect(resolveIngredient('cipolle', index)).toEqual({ id: 'onion', confidence: 'inflected' })
    expect(resolveIngredient('onions', index)).toEqual({ id: 'onion', confidence: 'inflected' })
  })

  it('never guesses at a near-match', () => {
    // No Levenshtein: an untaught phrasing stays unresolved so the ui can ask.
    expect(resolveIngredient('pomodoro ramato', index)).toEqual({ id: null, confidence: 'none' })
    expect(resolveIngredient('carrotte', index).id).toBeNull()
    expect(resolveIngredient('', index).id).toBeNull()
  })

  it('lets a real name outrank another word’s guessed plural', () => {
    // 'sale' is italian for salt; it is also a plural guess away from nothing
    // else in this catalog, but the real name must win regardless.
    expect(resolveIngredient('sale', index)).toEqual({ id: 'salt', confidence: 'exact' })
  })
})

describe('itemKey', () => {
  it('uses the catalog id when there is one', () => {
    expect(itemKey('carrot', 'carote')).toBe('carrot')
  })

  it('groups two spellings of the same ad-hoc item together', () => {
    expect(itemKey(null, 'Nduja')).toBe(itemKey(null, 'nduja'))
    expect(itemKey(null, 'nduja')).not.toBe(itemKey(null, 'guanciale'))
  })
})

describe('conversionOf', () => {
  it('reads the columns off the catalog', () => {
    expect(conversionOf('carrot', index)).toEqual({ gramsPerPiece: 80, gramsPerMl: null })
    expect(conversionOf('olive-oil', index)).toEqual({ gramsPerPiece: null, gramsPerMl: 0.91 })
  })

  it('returns nothing for an ad-hoc or unknown item', () => {
    expect(conversionOf(null, index)).toEqual({ gramsPerPiece: null, gramsPerMl: null })
    expect(conversionOf('nope', index)).toEqual({ gramsPerPiece: null, gramsPerMl: null })
  })
})

describe('isStaple', () => {
  it('knows the declared staples', () => {
    expect(isStaple('salt', index)).toBe(true)
    expect(isStaple('carrot', index)).toBe(false)
    expect(isStaple(null, index)).toBe(false)
  })
})

describe('ingredientName', () => {
  it('prefers the reader’s language', () => {
    const carrot = index.byId.get('carrot')!
    expect(ingredientName(carrot, 'it')).toBe('carota')
    expect(ingredientName(carrot, 'es')).toBe('zanahoria')
  })

  it('falls back rather than rendering a blank', () => {
    const partial = make({ id: 'nduja', names: { en: '', it: 'nduja', es: '' } })
    expect(ingredientName(partial, 'es')).toBe('nduja')
  })
})
