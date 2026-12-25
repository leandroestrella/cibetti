import { describe, expect, it } from 'vitest'
import vectors from './ids.vectors.json' with { type: 'json' }
import { itemKey, mintGroceryId, mintIngredientId, mintProductId, mintRecipeId, threeOf } from './ids.ts'

describe('ids', () => {
  it.each(vectors.threeOf)('three letters of "$text"', ({ text, expected }) => expect(threeOf(text)).toBe(expected))
  it.each(vectors.recipeId)('recipe: $case', (v) => expect(mintRecipeId(v.title, v.course, v.courseCodes as Record<string, string>, v.existing)).toBe(v.expected))
  it.each(vectors.groceryId)('grocery: $case', (v) => expect(mintGroceryId(v.day, v.existing)).toBe(v.expected))
  it.each(vectors.ingredientId)('ingredient: $case', (v) => expect(mintIngredientId(v.name, v.existing)).toBe(v.expected))
  it('counts products on, past the highest', () => expect(mintProductId(['PRD-002', 'PRD-010'])).toBe('PRD-011'))
  it('tells things apart by catalog id, or by name when there is none', () => {
    expect(itemKey('milk', 'latte')).toBe('milk')
    expect(itemKey(null, 'Crème  Fraîche')).toBe(itemKey('', 'creme fraiche'))
  })
})
