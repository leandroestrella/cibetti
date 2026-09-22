/**
 * The seven-in-the-evening question, answered from real state: what's planned
 * today and whether it can be cooked, what else could be, what's running low,
 * and one line from the owl. Pure: the date and the loaded recipes come in.
 */
import type { GroceryItem, MealPlanEntry, PantryItem, RecipeCard, RecipeFull } from '@/api/types'
import type { IngredientIndex } from './ingredients'
import { matchRecipe, type RecipeStatus } from './matching'
import { isRunningOut } from './pantry'
import { addDays } from './plan'

export interface TodaysMeal {
  entry: MealPlanEntry
  card: RecipeCard | null
  status: RecipeStatus | null
  missingCount: number
}

export interface Suggestion {
  card: RecipeCard
  status: 'ready' | 'almost'
}

export interface LowRow {
  row: PantryItem
  why: 'running-out' | 'past-best-before'
}

/** One translated line; `key` under `owl.` in the locale files. */
export interface OwlLine {
  key: string
  params: Record<string, string | number>
}

export interface TodayOverview {
  meals: TodaysMeal[]
  suggestions: Suggestion[]
  low: LowRow[]
  openGrocery: number
  owl: OwlLine
}

/** A recipe counts as forgotten after this long without being cooked. */
const FORGOTTEN_DAYS = 60

export function todayOverview(input: {
  today: string
  plan: MealPlanEntry[]
  cards: RecipeCard[]
  full: Record<string, RecipeFull>
  pantry: PantryItem[]
  grocery: GroceryItem[]
  index: IngredientIndex
  maxSuggestions?: number
}): TodayOverview {
  const { today, plan, cards, full, pantry, grocery, index } = input
  const byId = new Map(cards.map((c) => [c.id, c]))
  const statusOf = (id: string) => {
    const recipe = full[id]
    return recipe ? matchRecipe(recipe, pantry, recipe.servings, index) : null
  }

  const meals: TodaysMeal[] = plan
    .filter((p) => p.date === today && p.status !== 'skipped')
    .map((entry) => {
      const match = entry.recipeId ? statusOf(entry.recipeId) : null
      return {
        entry,
        card: entry.recipeId ? byId.get(entry.recipeId) ?? null : null,
        status: match?.status ?? null,
        missingCount: match ? match.missingCount + match.partialCount : 0,
      }
    })

  const forgottenBefore = addDays(today, -FORGOTTEN_DAYS)
  const suggestions: Suggestion[] = cards
    // A bookmark has no lines, so it would always read "ready".
    .filter((c) => !c.archived && !c.bookmark)
    .map((card) => ({ card, status: statusOf(card.id)?.status }))
    .filter((s): s is Suggestion => s.status === 'ready' || s.status === 'almost')
    .sort((a, b) =>
      (a.status === b.status ? 0 : a.status === 'ready' ? -1 : 1)
      // Not cooked in a while (or never) before the usual ones.
      || (a.card.lastCooked || '').localeCompare(b.card.lastCooked || '')
      || a.card.title.localeCompare(b.card.title))
    .slice(0, input.maxSuggestions ?? 4)

  const low: LowRow[] = pantry.flatMap((row): LowRow[] => {
    if (row.bestBefore && row.bestBefore < today) return [{ row, why: 'past-best-before' }]
    if (isRunningOut(row)) return [{ row, why: 'running-out' }]
    return []
  })

  const openGrocery = grocery.filter((g) => !g.checked).length

  return { meals, suggestions, low, openGrocery, owl: owlLine({ meals, suggestions, low, forgottenBefore }) }
}

/** The first rule that has something true to say wins. Never more than one line. */
function owlLine(s: { meals: TodaysMeal[]; suggestions: Suggestion[]; low: LowRow[]; forgottenBefore: string }): OwlLine {
  const planned = s.meals.find((m) => m.card)
  if (planned?.status === 'ready') return { key: 'planReady', params: { title: planned.card!.title } }
  if (planned && planned.missingCount > 0) return { key: 'planMissing', params: { title: planned.card!.title, count: planned.missingCount } }
  if (!s.meals.length) {
    const forgotten = s.suggestions.find((x) => x.status === 'ready' && (!x.card.lastCooked || x.card.lastCooked < s.forgottenBefore) && x.card.timesCooked > 0)
    if (forgotten) return { key: 'forgotten', params: { title: forgotten.card.title } }
    const ready = s.suggestions.find((x) => x.status === 'ready')
    if (ready) return { key: 'haveEverything', params: { title: ready.card.title } }
  }
  const past = s.low.find((l) => l.why === 'past-best-before')
  if (past) return { key: 'pastBest', params: { name: past.row.item } }
  const low = s.low.find((l) => l.why === 'running-out')
  if (low) return { key: 'runningOut', params: { name: low.row.item } }
  return { key: 'quiet', params: {} }
}
