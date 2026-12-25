/**
 * The response-shape contract with the backend: what the real one answers for
 * its own test kitchen, held against the shapes the SPA is written for, using
 * the mock fixtures as the reference: same keys, same value types, and the
 * domain rules the engine relies on (known unit codes, vague units with no
 * amount, `recipeId#sort` line ids).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testBackend } from '../../../server/src/testing'
import { LANG_CODES } from '@/lib/parse'
import { isUnitCode, isVague } from '@/lib/units'
import { freshMockStore, MOCK_INGREDIENTS, MOCK_LISTS, MOCK_RECIPES, mockKitchen, toCard } from './mock'
import type { Bootstrap, Kitchen, RecipeFull } from './types'

/** Keys whose objects are maps with data-dependent keys: only value types are compared. */
const RECORD_KEYS = new Set(['names', 'categoryToAisle', 'aisleOrder', 'courseCodes'])

/**
 * Differences between `actual` and the reference value's shape. A null on
 * either side matches anything, because nullable fields (`gramsPerPiece`,
 * `restMin`, `qty.amount`…) are null in some rows and set in others.
 */
function shapeErrors(actual: unknown, reference: unknown, path = '$'): string[] {
  if (actual === null || reference === null) return []
  if (Array.isArray(reference)) {
    if (!Array.isArray(actual)) return [`${path}: expected an array, got ${typeof actual}`]
    if (!reference.length) return []
    return actual.flatMap((item, i) => shapeErrors(item, reference[0], `${path}[${i}]`))
  }
  if (typeof reference === 'object') {
    if (typeof actual !== 'object' || Array.isArray(actual)) return [`${path}: expected an object`]
    const a = actual as Record<string, unknown>
    const r = reference as Record<string, unknown>
    const key = path.split('.').pop() ?? ''
    if (RECORD_KEYS.has(key)) {
      const sample = Object.values(r)[0]
      return Object.entries(a).flatMap(([k, v]) => shapeErrors(v, sample, `${path}.${k}`))
    }
    const errors: string[] = []
    for (const k of Object.keys(r)) if (!(k in a)) errors.push(`${path}.${k}: missing`)
    for (const k of Object.keys(a)) if (!(k in r)) errors.push(`${path}.${k}: not in the TypeScript shape`)
    for (const k of Object.keys(r)) if (k in a) errors.push(...shapeErrors(a[k], r[k], `${path}.${k}`))
    return errors
  }
  return typeof actual === typeof reference ? [] : [`${path}: expected ${typeof reference}, got ${typeof actual}`]
}

// The fullest mock rows make the best references: no empty arrays to skip.
const REF_INGREDIENT = MOCK_INGREDIENTS.find((i) => i.aliases.length && i.gramsPerPiece !== null)!
const REF_RECIPE = MOCK_RECIPES.find((r) => r.tags.length && r.ingredientIds.length && r.steps.length)!

let bootstrap: Bootstrap
let recipe: RecipeFull
let kitchen: Kitchen
let missing: unknown
let server: Awaited<ReturnType<typeof testBackend>>

beforeAll(async () => {
  server = await testBackend()
  await server.syncNow()
  const { ok: _ok, ...rest } = (await server.call('GET', '/bootstrap')).json
  bootstrap = rest
  recipe = (await server.call('GET', '/cookbook/PRI-CAR-001')).json.recipe
  missing = (await server.call('GET', '/cookbook/NOPE')).json
  kitchen = (await server.call('GET', '/kitchen', { token: await server.signIn('cook@example.com') })).json.kitchen
})
afterAll(() => server?.dispose())

describe('bootstrap response', () => {
  it('has exactly recipes, ingredients and lists', () => {
    expect(Object.keys(bootstrap).sort()).toEqual(['ingredients', 'lists', 'recipes'])
    expect(bootstrap.recipes.length).toBeGreaterThan(0)
    expect(bootstrap.ingredients.length).toBeGreaterThan(0)
  })

  it('recipe cards match RecipeCard', () => {
    expect(bootstrap.recipes.flatMap((r) => shapeErrors(r, toCard(REF_RECIPE)))).toEqual([])
  })

  it('ingredients match Ingredient', () => {
    expect(bootstrap.ingredients.flatMap((i) => shapeErrors(i, REF_INGREDIENT))).toEqual([])
  })

  it('lists match Lists', () => {
    expect(shapeErrors(bootstrap.lists, MOCK_LISTS)).toEqual([])
  })

  it('every ingredient speaks all three languages and a known default unit', () => {
    for (const ing of bootstrap.ingredients) {
      expect(Object.keys(ing.names).sort(), ing.id).toEqual([...LANG_CODES].sort())
      expect(ing.names.en, ing.id).not.toBe('')
      expect(isUnitCode(ing.defaultUnit), `${ing.id}: ${ing.defaultUnit}`).toBe(true)
      expect(ing.aisle, ing.id).not.toBe('')
    }
  })

  it('every aisle a category maps to has a shop position', () => {
    for (const aisle of Object.values(bootstrap.lists.categoryToAisle)) {
      expect(bootstrap.lists.aisleOrder[aisle], aisle).toBeTypeOf('number')
    }
  })

  it('cards only index ingredients that exist in the catalog', () => {
    const known = new Set(bootstrap.ingredients.map((i) => i.id))
    for (const card of bootstrap.recipes) {
      for (const id of card.ingredientIds) expect(known.has(id), `${card.id}: ${id}`).toBe(true)
      expect(LANG_CODES).toContain(card.language)
    }
  })
})

describe('recipe response', () => {
  it('matches RecipeFull', () => {
    expect(shapeErrors(recipe, REF_RECIPE)).toEqual([])
  })

  it('lines carry recipeId#sort ids, known units, and no amount for vague units', () => {
    for (const line of recipe.ingredients) {
      expect(line.lineId).toBe(`${recipe.id}#${line.sort}`)
      expect(isUnitCode(line.qty.unit), line.lineId).toBe(true)
      if (isVague(line.qty.unit)) expect(line.qty.amount, line.lineId).toBeNull()
    }
  })

  it('lines and steps arrive in order', () => {
    const sorts = recipe.ingredients.map((l) => l.sort)
    expect(sorts).toEqual([...sorts].sort((a, b) => a - b))
    const steps = recipe.steps.map((s) => s.step)
    expect(steps).toEqual([...steps].sort((a, b) => a - b))
  })

  it('an unknown id is a successful envelope with a null recipe', () => {
    expect(missing).toEqual({ ok: true, recipe: null })
  })
})

describe('kitchen response', () => {
  it('matches Kitchen, part by part', () => {
    const reference = mockKitchen(freshMockStore())
    for (const part of ['pantry', 'grocery', 'plan', 'products'] as const) {
      expect(kitchen[part]!.length, part).toBeGreaterThan(0)
      expect(shapeErrors(kitchen[part], reference[part], part)).toEqual([])
    }
  })
})

describe('the shape checker itself', () => {
  it('catches a missing key, an extra key and a wrong type', () => {
    const { imageUrl: _dropped, ...card } = toCard(REF_RECIPE)
    expect(shapeErrors(card, toCard(REF_RECIPE))).toEqual(['$.imageUrl: missing'])
    expect(shapeErrors({ ...toCard(REF_RECIPE), extra: 1 }, toCard(REF_RECIPE))).toEqual(['$.extra: not in the TypeScript shape'])
    expect(shapeErrors({ ...toCard(REF_RECIPE), servings: '4' }, toCard(REF_RECIPE))).toEqual(['$.servings: expected number, got string'])
  })
})
