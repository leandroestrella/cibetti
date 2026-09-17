/**
 * The meal plan's calendar arithmetic and the "one list for the week" step.
 *
 * Dates are ISO `YYYY-MM-DD` strings end to end, never Date cells: arithmetic
 * happens at UTC noon so no timezone can shift a day.
 */
import type { MealPlanEntry, PantryItem, RecipeFull } from '@/api/types'
import type { NewGroceryLine } from '@/api/client'
import type { IngredientIndex } from './ingredients'
import { groceryFromPlan, type GroceryDraft } from './matching'

const DAY_MS = 86_400_000

function toUtcNoon(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d, 12)
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** `iso` plus `days` (negative to go back). */
export function addDays(iso: string, days: number): string {
  return fromUtc(toUtcNoon(iso) + days * DAY_MS)
}

/** The seven dates, Monday first, of the week containing `iso`. */
export function weekDays(iso: string): string[] {
  const dow = (new Date(toUtcNoon(iso)).getUTCDay() + 6) % 7 // Monday = 0
  const monday = addDays(iso, -dow)
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i))
}

/** The ISO-8601 week key, `2026-W38`, used as the grocery source id for a week's list. */
export function weekKey(iso: string): string {
  const t = new Date(toUtcNoon(iso))
  const dow = (t.getUTCDay() + 6) % 7
  // The Thursday of this week decides which year the week belongs to.
  const thursday = new Date(t.getTime() + (3 - dow) * DAY_MS)
  const year = thursday.getUTCFullYear()
  const firstThursday = new Date(Date.UTC(year, 0, 4, 12))
  const firstDow = (firstThursday.getUTCDay() + 6) % 7
  const week1Monday = firstThursday.getTime() - firstDow * DAY_MS
  const week = Math.floor((thursday.getTime() - week1Monday) / (7 * DAY_MS)) + 1
  return `${year}-W${String(week).padStart(2, '0')}`
}

/** What generating the list will do, shown before anything is written. */
export interface PlanListPreview {
  drafts: GroceryDraft[]
  /** The lines to post: a mixed line goes on as its separate parts. */
  lines: NewGroceryLine[]
  mixedCount: number
  unknownCount: number
}

/**
 * The week's shopping list: every planned meal in `days` expanded, aggregated
 * across the whole week, and only then compared against the pantry, so two
 * meals wanting onions ask for the total once. A line whose units can't be
 * summed is posted as its parts, each saying where it came from.
 */
export function previewPlanList(
  entries: MealPlanEntry[],
  days: string[],
  recipes: RecipeFull[],
  pantry: PantryItem[],
  index: IngredientIndex,
): PlanListPreview {
  const inRange = entries.filter((e) => days.includes(e.date))
  const key = weekKey(days[0])
  const drafts = groceryFromPlan(inRange, recipes, pantry, index, key)
  const lines: NewGroceryLine[] = []
  for (const d of drafts) {
    if (d.qty) {
      lines.push({ ingredientId: d.ingredientId, item: d.item, qty: d.qty, source: 'plan', sourceId: key })
      continue
    }
    for (const part of [...d.parts, ...d.vague]) {
      lines.push({ ingredientId: d.ingredientId, item: d.item, qty: part.qty, source: 'plan', sourceId: key, notes: part.label })
    }
  }
  return {
    drafts,
    lines,
    mixedCount: drafts.filter((d) => d.mixed).length,
    unknownCount: drafts.filter((d) => d.status === 'unknown').length,
  }
}
