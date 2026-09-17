import { describe, expect, it } from 'vitest'
import vectors from '../../../apps-script/ids.vectors.json'
import { mintGroceryId, mintIngredientId, mintRecipeId, threeOf } from './ids'

// The same table apps-script/ids.test.js runs: both implementations must agree.
describe('ids — shared vectors with apps-script/ids.js', () => {
  it.each(vectors.threeOf)('threeOf($text) → $expected', ({ text, expected }) => {
    expect(threeOf(text)).toBe(expected)
  })

  it.each(vectors.recipeId)('recipe id: $case', ({ title, course, courseCodes, existing, expected }) => {
    expect(mintRecipeId(title, course, courseCodes as Record<string, string>, existing)).toBe(expected)
  })

  it.each(vectors.groceryId)('grocery id: $case', ({ day, existing, expected }) => {
    expect(mintGroceryId(day, existing)).toBe(expected)
  })

  it.each(vectors.ingredientId)('ingredient id: $case', ({ name, existing, expected }) => {
    expect(mintIngredientId(name, existing)).toBe(expected)
  })
})

describe('mintGroceryId', () => {
  it('refuses a day that is not an ISO date', () => {
    expect(() => mintGroceryId('22/08/2026', [])).toThrow(/ISO date/)
  })
})
