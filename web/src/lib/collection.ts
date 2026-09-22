/**
 * The recipe collection's filters, sort and status, kept pure and in the URL
 * query so a filtered view is a link you can share.
 */
import type { PantryItem, RecipeCard, RecipeFull } from '@/api/types'
import { siteOf } from './bookmark'
import { isStaple, normalizeName, type IngredientIndex } from './ingredients'
import { matchRecipe, type RecipeMatch, type RecipeStatus } from './matching'

export type SortKey = 'az' | 'quickest' | 'recent' | 'forgotten'

export interface CollectionFilters {
  q: string
  course: string
  tag: string
  cuisine: string
  /** Minutes; null for no limit. */
  maxTime: number | null
  cookNow: boolean
  favorites: boolean
  archived: boolean
  sort: SortKey
}

export const DEFAULT_FILTERS: CollectionFilters = {
  q: '', course: '', tag: '', cuisine: '', maxTime: null, cookNow: false, favorites: false, archived: false, sort: 'az',
}

const SORTS: SortKey[] = ['az', 'quickest', 'recent', 'forgotten']

/** Read filters from a query string, ignoring anything malformed. */
export function filtersFromParams(params: URLSearchParams): CollectionFilters {
  const max = Number(params.get('max'))
  const sort = params.get('sort') as SortKey
  return {
    q: params.get('q') ?? '',
    course: params.get('course') ?? '',
    tag: params.get('tag') ?? '',
    cuisine: params.get('cuisine') ?? '',
    maxTime: Number.isFinite(max) && max > 0 ? max : null,
    cookNow: params.get('now') === '1',
    favorites: params.get('fav') === '1',
    archived: params.get('archived') === '1',
    sort: SORTS.includes(sort) ? sort : 'az',
  }
}

/** Write filters back, leaving defaults out so a plain view keeps a plain URL. */
export function filtersToParams(f: CollectionFilters, keep?: URLSearchParams): URLSearchParams {
  const params = new URLSearchParams()
  // Unrelated parameters (like ?diag=) survive a filter change.
  for (const [k, v] of keep ?? []) {
    if (!['q', 'course', 'tag', 'cuisine', 'max', 'now', 'fav', 'archived', 'sort'].includes(k)) params.set(k, v)
  }
  if (f.q) params.set('q', f.q)
  if (f.course) params.set('course', f.course)
  if (f.tag) params.set('tag', f.tag)
  if (f.cuisine) params.set('cuisine', f.cuisine)
  if (f.maxTime) params.set('max', String(f.maxTime))
  if (f.cookNow) params.set('now', '1')
  if (f.favorites) params.set('fav', '1')
  if (f.archived) params.set('archived', '1')
  if (f.sort !== 'az') params.set('sort', f.sort)
  return params
}

/** A card's verdict, and how much it knows. */
export interface CardStatus {
  status: RecipeStatus
  /** Lines nobody can judge: shown even when the recipe already reads missing. */
  unknownCount: number
  /** True when only presence was checked (no full recipe loaded): quantities unknown. */
  presenceOnly: boolean
}

/**
 * Presence-only verdict from the lean `ingredientIds` index, for a recipe whose
 * lines aren't loaded. It can say something is absent, but never that there is
 * enough: with everything present it answers `unsure`. It never reads a
 * quantity, because the index doesn't carry one.
 */
export function presenceStatus(card: RecipeCard, pantry: PantryItem[], index: IngredientIndex): CardStatus {
  const onShelf = new Set(pantry.map((p) => p.ingredientId).filter(Boolean))
  const absent = card.ingredientIds.filter((id) => !isStaple(id, index) && !onShelf.has(id))
  return { status: absent.length ? 'missing' : 'unsure', unknownCount: 0, presenceOnly: true }
}

/** The full verdict when the recipe's lines are loaded, otherwise presence. */
export function cardStatus(
  card: RecipeCard,
  full: RecipeFull | undefined,
  pantry: PantryItem[],
  index: IngredientIndex,
): CardStatus {
  if (!full) return presenceStatus(card, pantry, index)
  const match: RecipeMatch = matchRecipe(full, pantry, full.servings, index)
  return { status: match.status, unknownCount: match.unknownCount, presenceOnly: false }
}

/**
 * "Cook now": ready or almost. A presence-only card with nothing absent counts
 * too, since it can't be ruled out without loading it; its pip still says
 * "not sure".
 */
export function cookableNow(s: CardStatus): boolean {
  return s.status === 'ready' || s.status === 'almost' || (s.presenceOnly && s.status === 'unsure')
}

/** Apply every filter, then sort. `statusOf` is only consulted for "cook now". */
export function filterAndSort(
  cards: RecipeCard[],
  f: CollectionFilters,
  statusOf: (card: RecipeCard) => CardStatus | null,
): RecipeCard[] {
  const q = normalizeName(f.q)
  const out = cards.filter((r) => {
    if (r.archived !== f.archived) return false
    if (f.course && r.course !== f.course) return false
    if (f.tag && !r.tags.includes(f.tag)) return false
    if (f.cuisine && r.cuisine !== f.cuisine) return false
    if (f.maxTime && (r.totalMin === null || r.totalMin > f.maxTime)) return false
    if (f.favorites && !r.favorite) return false
    if (f.cookNow) {
      // A bookmark has no lines to match: it's never "ready to cook".
      if (r.bookmark) return false
      const s = statusOf(r)
      if (!s || !cookableNow(s)) return false
    }
    if (q && !normalizeName([r.title, r.summary, r.cuisine, r.tags.join(' '), r.bookmark ? siteOf(r.sourceUrl) : ''].join(' ')).includes(q)) return false
    return true
  })

  const byTitle = (a: RecipeCard, b: RecipeCard) => a.title.localeCompare(b.title)
  const sorters: Record<SortKey, (a: RecipeCard, b: RecipeCard) => number> = {
    az: byTitle,
    quickest: (a, b) => (a.totalMin ?? Infinity) - (b.totalMin ?? Infinity) || byTitle(a, b),
    // Never-cooked recipes sort as the oldest: they are the ones most forgotten.
    recent: (a, b) => (b.lastCooked || '').localeCompare(a.lastCooked || '') || byTitle(a, b),
    forgotten: (a, b) => (a.lastCooked || '').localeCompare(b.lastCooked || '') || byTitle(a, b),
  }
  return out.sort(sorters[f.sort])
}
