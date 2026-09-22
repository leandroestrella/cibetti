import type { GroceryItem, Ingredient, ListKey, Lists, MealPlanEntry, PantryItem, RecipeCard } from '@/api/types'

/** Everything that can hold a term from one of the lists. */
export interface TermHolders {
  recipes: Pick<RecipeCard, 'course' | 'cuisine' | 'tags'>[]
  ingredients: Pick<Ingredient, 'category' | 'archived'>[]
  pantry: Pick<PantryItem, 'location'>[]
  grocery: Pick<GroceryItem, 'category'>[]
  plan: Pick<MealPlanEntry, 'slot'>[]
}

export type TermUsage = Record<keyof TermHolders, number>

/**
 * How many recipes, ingredients, pantry rows, shopping lines and planned meals
 * still use a term, matched case-insensitively like the backend. A term in use
 * can't be removed: those rows would be left holding a word the list no
 * longer has. An archived ingredient is gone from the app, so it doesn't
 * count; an archived recipe can still be opened and changed, so it does.
 * Mirrors termUsage_ in apps-script/writes.js.
 */
export function termUsage(list: ListKey, name: string, holders: TermHolders): TermUsage {
  const wanted = name.toLowerCase()
  const is = (value: string | undefined) => (value ?? '').toLowerCase() === wanted
  const count = <T>(rows: T[], uses: (row: T) => boolean) => rows.filter(uses).length
  return {
    recipes: count(holders.recipes, (r) =>
      (list === 'courses' && is(r.course))
      || (list === 'cuisines' && is(r.cuisine))
      || (list === 'tags' && r.tags.some(is))),
    ingredients: list === 'categories' ? count(holders.ingredients, (i) => !i.archived && is(i.category)) : 0,
    pantry: list === 'locations' ? count(holders.pantry, (p) => is(p.location)) : 0,
    grocery: list === 'categories' ? count(holders.grocery, (g) => is(g.category)) : 0,
    plan: list === 'slots' ? count(holders.plan, (e) => is(e.slot)) : 0,
  }
}

/** Whether any row still uses the term. */
export function termInUse(usage: TermUsage): boolean {
  return Object.values(usage).some((n) => n > 0)
}

/**
 * The lists with one term dropped. A category takes its aisle with it; the
 * aisle keeps its position while another category is still in it.
 */
export function withoutTerm(lists: Lists, list: ListKey, name: string): Lists {
  const wanted = name.toLowerCase()
  const next: Lists = structuredClone(lists)
  if (list === 'cuisines') {
    next.cuisines = next.cuisines.filter((c) => c.toLowerCase() !== wanted)
    return next
  }
  const gone = next[list].filter((term) => term.name.toLowerCase() === wanted).map((term) => term.name)
  next[list] = next[list].filter((term) => term.name.toLowerCase() !== wanted)
  for (const term of gone) {
    if (list === 'categories') {
      const aisle = next.categoryToAisle[term]
      delete next.categoryToAisle[term]
      if (aisle && !Object.values(next.categoryToAisle).includes(aisle)) delete next.aisleOrder[aisle]
    }
    if (list === 'courses') delete next.courseCodes[term]
  }
  return next
}
