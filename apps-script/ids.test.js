/**
 * Unit tests for id minting (run with `npm test` → node --test). The table of
 * cases lives in ids.vectors.json and is shared with web/src/api/ids.test.ts,
 * so the Apps Script and TypeScript implementations are held to the same
 * answers.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const ids = require('./ids.js')
const vectors = require('./ids.vectors.json')

test('threeOf matches the shared vectors', () => {
  for (const v of vectors.threeOf) {
    assert.equal(ids.threeOf(v.text), v.expected, v.text)
  }
})

test('mintRecipeId matches the shared vectors', () => {
  for (const v of vectors.recipeId) {
    assert.equal(ids.mintRecipeId(v.title, v.course, v.courseCodes, v.existing), v.expected, v.case)
  }
})

test('mintGroceryId matches the shared vectors', () => {
  for (const v of vectors.groceryId) {
    assert.equal(ids.mintGroceryId(v.day, v.existing), v.expected, v.case)
  }
})

test('mintIngredientId matches the shared vectors', () => {
  for (const v of vectors.ingredientId) {
    assert.equal(ids.mintIngredientId(v.name, v.existing), v.expected, v.case)
  }
})

test('mintGroceryId refuses a day that is not an ISO date', () => {
  assert.throws(() => ids.mintGroceryId('22/08/2026', []), /ISO date/)
  assert.throws(() => ids.mintGroceryId('', []), /ISO date/)
})

test('minting tolerates missing inputs', () => {
  assert.equal(ids.mintRecipeId('Frittata', undefined, undefined, undefined), 'MIS-FRI-001')
  assert.equal(ids.mintIngredientId('salt', undefined), 'salt')
})
