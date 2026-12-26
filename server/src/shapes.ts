/**
 * The shapes the web app works with, made from the tables' rows: quantities as
 * an amount and a unit, names by language, empty text as ''. The aisle, the
 * total time and a recipe's ingredients are worked out here, never read from
 * the cells that show them on the sheet.
 */
import type { DIFFICULTIES, LangCode, ListKey, Row } from './schema.ts'
import { VAGUE_UNITS, type Quantity, type UnitCode } from './units.ts'

export interface Term { name: string; names: Record<LangCode, string> }

export interface Lists {
  categories: Term[]
  categoryToAisle: Record<string, string>
  aisleOrder: Record<string, number>
  courses: Term[]
  courseCodes: Record<string, string>
  cuisines: string[]
  tags: Term[]
  slots: Term[]
  locations: Term[]
}

export const quantity = (amount: number | null, unit: string | null): Quantity => {
  const code = (unit ?? '').toLowerCase() as UnitCode
  return { amount: VAGUE_UNITS.includes(code) ? null : amount, unit: code }
}

export function totalMin(...parts: (number | null)[]): number | null {
  const known = parts.filter((part): part is number => part !== null)
  return known.length ? known.reduce((sum, part) => sum + part, 0) : null
}

/** The terms in the order the lists show them. */
export function inOrder(terms: Row<'terms'>[]): Row<'terms'>[] {
  return [...terms].sort((a, b) => (a.sort ?? Infinity) - (b.sort ?? Infinity) || a.id.localeCompare(b.id))
}

export function toLists(rows: Row<'terms'>[]): Lists {
  const lists: Lists = { categories: [], categoryToAisle: {}, aisleOrder: {}, courses: [], courseCodes: {}, cuisines: [], tags: [], slots: [], locations: [] }
  for (const row of inOrder(rows)) {
    const key = row.list as ListKey
    if (key === 'cuisines') {
      lists.cuisines.push(row.name)
      continue
    }
    lists[key].push({ name: row.name, names: { en: row.name, it: row.nameIt ?? '', es: row.nameEs ?? '' } })
    if (key === 'categories' && row.aisle) {
      lists.categoryToAisle[row.name] = row.aisle
      if (row.aisleOrder !== null) lists.aisleOrder[row.aisle] ??= row.aisleOrder
    }
    if (key === 'courses' && row.courseCode) lists.courseCodes[row.name] = row.courseCode.toUpperCase()
  }
  return lists
}

export function toIngredient(row: Row<'ingredients'>, aisles: Record<string, string>) {
  return {
    id: row.id,
    names: { en: row.name, it: row.nameIt ?? '', es: row.nameEs ?? '' },
    aliases: row.aliases ?? [],
    category: row.category ?? '',
    aisle: aisles[row.category ?? ''] ?? '',
    defaultUnit: (row.defaultUnit ?? '').toLowerCase() as UnitCode,
    gramsPerPiece: row.gramsPerPiece,
    gramsPerMl: row.gramsPerMl,
    staple: row.staple === true,
    notes: row.notes ?? '',
    archived: row.archived === true,
  }
}

export function toCard(row: Row<'recipes'>, ingredientIds: string[]) {
  return {
    id: row.id,
    title: row.title,
    course: row.course ?? '',
    cuisine: row.cuisine ?? '',
    servings: row.servings || 1,
    prepMin: row.prepMin,
    cookMin: row.cookMin,
    restMin: row.restMin,
    totalMin: totalMin(row.prepMin, row.cookMin, row.restMin),
    difficulty: (row.difficulty ?? '') as (typeof DIFFICULTIES)[number] | '',
    tags: row.tags ?? [],
    language: (row.language ?? 'en') as LangCode,
    source: row.source ?? '',
    sourceUrl: row.sourceUrl ?? '',
    imageUrl: row.imageUrl ?? '',
    summary: row.summary ?? '',
    notes: row.notes ?? '',
    ingredientIds,
    timesCooked: row.timesCooked ?? 0,
    lastCooked: row.lastCooked ?? '',
    favorite: row.favorite === true,
    archived: row.archived === true,
    bookmark: row.bookmark === true,
  }
}

export function toLine(row: Row<'recipeIngredients'>) {
  const sort = row.sort ?? 0
  return {
    lineId: `${row.recipeId}#${sort}`,
    recipeId: row.recipeId,
    sort,
    ingredientId: row.ingredientId,
    item: row.item,
    qty: quantity(row.qty, row.unit),
    prepNote: row.prepNote ?? '',
    optional: row.optional === true,
    group: row.section ?? '',
  }
}

export function toStep(row: Row<'recipeSteps'>) {
  return { recipeId: row.recipeId, step: row.step ?? 0, text: row.text, minutes: row.minutes, timer: row.timer === true, group: row.section ?? '' }
}

export function toPantryItem(row: Row<'pantry'>) {
  return {
    ingredientId: row.ingredientId,
    item: row.item ?? '',
    qty: quantity(row.qty, row.unit),
    location: row.location ?? '',
    opened: row.opened ?? '',
    bestBefore: row.bestBefore ?? '',
    lastBought: row.lastBought ?? '',
    lowThreshold: row.lowThreshold,
    needsReview: row.needsReview === true,
    notes: row.notes ?? '',
  }
}

export function toGroceryItem(row: Row<'grocery'>, aisles: Record<string, string>) {
  return {
    id: row.id,
    ingredientId: row.ingredientId,
    item: row.item,
    qty: quantity(row.qty, row.unit),
    category: row.category ?? '',
    aisle: aisles[row.category ?? ''] ?? '',
    source: row.source ?? 'manual',
    sourceId: row.sourceId ?? '',
    added: row.added ?? '',
    addedBy: row.addedBy ?? '',
    checked: row.checked === true,
    checkedAt: row.checkedAt ?? '',
    boughtQty: row.boughtUnit ? quantity(row.boughtQty, row.boughtUnit) : null,
    notes: row.notes ?? '',
  }
}

export function toPlanEntry(row: Row<'plan'>) {
  return {
    date: row.date,
    slot: row.slot,
    recipeId: row.recipeId,
    title: row.title ?? '',
    servings: row.servings,
    note: row.note ?? '',
    status: row.status ?? 'planned',
    addedBy: row.addedBy ?? '',
  }
}

export function toProduct(row: Row<'products'>) {
  return {
    id: row.id,
    name: row.name,
    brand: row.brand ?? '',
    ingredientId: row.ingredientId,
    verdict: row.verdict ?? 'liked',
    shop: row.shop ?? '',
    price: row.price ?? '',
    notes: row.notes ?? '',
    imageUrl: row.imageUrl ?? '',
    link: row.link ?? '',
    archived: row.archived === true,
  }
}

export type Ingredient = ReturnType<typeof toIngredient>
export type RecipeIngredient = ReturnType<typeof toLine>
export type RecipeCard = ReturnType<typeof toCard>
export type RecipeFull = RecipeCard & { ingredients: ReturnType<typeof toLine>[]; steps: ReturnType<typeof toStep>[] }
