/**
 * What's inconsistent in the data without being wrong in any one cell: a line
 * of a recipe that's gone, a word that names two ingredients. Report only: the
 * right fix depends on what was meant. (A cell that can't be read, like a
 * mistyped unit, is caught by the sync and listed on the sheet instead.)
 */
import { itemKey, normalizeName } from './ids.ts'
import type { Row } from './schema.ts'

export interface Problem {
  tab: string
  row: ''
  problem: string
  fix: string
  /** 'error': inconsistent. 'data': consistent, but missing what a comparison needs. */
  kind: 'error' | 'data'
}

export interface Checked {
  recipes: Pick<Row<'recipes'>, 'id'>[]
  lines: Row<'recipeIngredients'>[]
  steps: Row<'recipeSteps'>[]
  ingredients: Row<'ingredients'>[]
  pantry: Row<'pantry'>[]
  grocery: Row<'grocery'>[]
  products: Row<'products'>[]
}

/** The shape an app-minted recipe id has: course code, title letters, serial. */
const RECIPE_ID = /^[A-Z0-9]{3}-[A-Z0-9]{3}-\d{3,}$/

/** Ingredients in use, not staples, with neither weight: a comparison across units can only say "can't tell". */
export function needsData({ lines, pantry, ingredients }: Pick<Checked, 'lines' | 'pantry' | 'ingredients'>): string[] {
  const used = new Set([...lines, ...pantry].map((row) => row.ingredientId))
  return ingredients.filter((row) => used.has(row.id) && !row.staple && row.gramsPerPiece === null && row.gramsPerMl === null).map((row) => row.id)
}

export function check(data: Checked): Problem[] {
  const out: Problem[] = []
  const report = (tab: string, problem: string, fix: string, kind: Problem['kind'] = 'error') => out.push({ tab, row: '', problem, fix, kind })
  const recipes = new Set(data.recipes.map((row) => row.id))
  const known = new Set(data.ingredients.map((row) => row.id))

  const children = [
    ['RecipeIngredients', 'Sort', data.lines.map((row) => ({ id: row.id, recipeId: row.recipeId, position: row.sort }))],
    ['RecipeSteps', 'Step', data.steps.map((row) => ({ id: row.id, recipeId: row.recipeId, position: row.step }))],
  ] as const
  for (const [tab, header, rows] of children) {
    const seen = new Set<string>()
    for (const row of rows) {
      if (!recipes.has(row.recipeId)) report(tab, `${row.id}: recipe ${row.recipeId} does not exist`, 'point it at an existing recipe, or delete the row')
      const key = `${row.recipeId}#${row.position}`
      if (seen.has(key)) report(tab, `${row.id}: ${header} ${row.position ?? 'empty'} is used twice in ${row.recipeId}`, 'renumber one of the two')
      seen.add(key)
    }
  }

  for (const [tab, rows] of [['RecipeIngredients', data.lines], ['Pantry', data.pantry], ['Grocery', data.grocery]] as const) {
    for (const row of rows) {
      if (row.ingredientId && !known.has(row.ingredientId)) {
        report(tab, `${row.id}: ingredient ${row.ingredientId} is not in the catalog`, 'add it to Ingredients, fix the id, or clear it to keep the row as free text')
      }
    }
  }
  for (const row of data.products) {
    if (!row.ingredientId) report('Products', `${row.id}: no ingredient`, 'set the ingredient this product is a kind of')
    else if (!known.has(row.ingredientId)) report('Products', `${row.id}: ingredient ${row.ingredientId} is not in the catalog`, 'add it to Ingredients or fix the id')
  }

  const owners = new Map<string, Set<string>>()
  for (const row of data.ingredients) {
    for (const word of [row.id, row.name, row.nameIt, row.nameEs, ...(row.aliases ?? [])]) {
      const key = normalizeName(word)
      if (key) owners.set(key, (owners.get(key) ?? new Set()).add(row.id))
    }
  }
  for (const [word, ids] of [...owners].sort(([a], [b]) => a.localeCompare(b))) {
    if (ids.size > 1) report('Ingredients', `"${word}" names more than one ingredient: ${[...ids].join(', ')}`, 'keep the word on one ingredient only')
  }

  const shelf = new Set<string>()
  for (const row of data.pantry) {
    const key = itemKey(row.ingredientId, row.item)
    if (shelf.has(key)) report('Pantry', `${row.id}: a second row for ${key.replace(/^~/, '')}`, 'merge the two rows into one')
    shelf.add(key)
  }

  for (const row of data.recipes) {
    if (!RECIPE_ID.test(row.id)) report('Recipes', `id ${row.id} is not in the COURSE-TTL-NNN format`, 'leave it if links to it are shared')
  }
  for (const id of needsData(data)) {
    report('Ingredients', `${id} has no Grams per piece or Grams per ml, so some comparisons say "can't tell"`, 'fill in whichever one applies', 'data')
  }
  return out
}
