/**
 * Matching a written ingredient name to a catalog entry, across three
 * languages.
 *
 * The deliberate omission here is fuzzy matching. There is no Levenshtein
 * distance, no similarity score, no threshold. A wrong silent match on food is
 * worse than a question: it puts the wrong thing on your shopping list and
 * silently deducts the wrong jar from your pantry, and you find out weeks later
 * when the numbers stop making sense.
 *
 * So an unresolved line stays unresolved and renders as ad-hoc with a one-tap
 * "this is…" linker that writes an alias back to the sheet. The user teaches
 * the catalog once, in their own words, and the lesson serves all three
 * languages from then on. That linker IS the fuzziness strategy.
 */
import type { Ingredient } from '@/api/types'
import { LANG_CODES, type LangCode } from './parse'
import { NO_CONVERSION, type IngredientConversion } from './units'

/**
 * The matching key: lowercase, accent-free, punctuation-free, single-spaced.
 * "Pomodori S. Marzano" and "pomodori s marzano" are the same key.
 */
export function normalizeName(text: string | null | undefined): string {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // strip accents
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export interface IngredientIndex {
  byId: Map<string, Ingredient>
  /** normalizeName(any name or alias, any language) → ingredient id. */
  byKey: Map<string, string>
  /** Naive inflections, consulted only after every exact key has missed. */
  byInflection: Map<string, string>
}

export type ResolveConfidence = 'exact' | 'alias' | 'inflected' | 'none'

export interface Resolution {
  id: string | null
  confidence: ResolveConfidence
}

/**
 * Plural/singular guesses, generated in BOTH directions so it does not matter
 * whether the catalog holds the singular and the recipe the plural or the
 * reverse: `carota`→`carote` and `carote`→`carota` are both produced.
 *
 * These are added as SEPARATE keys, consulted only after every real name and
 * alias has missed, so a guess can never outrank something a human actually
 * wrote.
 */
function inflectionsOf(key: string): string[] {
  const out = new Set<string>()
  if (key.length < 4) return []
  const stem = key.slice(0, -1)

  // romance singular ↔ plural
  if (key.endsWith('o')) out.add(`${stem}i`) // pomodoro → pomodori
  if (key.endsWith('a')) out.add(`${stem}e`) // carota → carote
  if (key.endsWith('i')) { out.add(`${stem}o`); out.add(`${stem}e`) } // pomodori → pomodoro
  if (key.endsWith('e')) out.add(`${stem}a`) // carote → carota

  // english / spanish -s
  if (key.endsWith('es')) out.add(key.slice(0, -2))
  if (key.endsWith('s')) out.add(stem)
  else out.add(`${key}s`)

  out.delete(key)
  return [...out]
}

/** Build the lookup once per ingredient list, then memoise it in the provider. */
export function buildIngredientIndex(ingredients: Ingredient[]): IngredientIndex {
  const byId = new Map<string, Ingredient>()
  const byKey = new Map<string, string>()
  const byInflection = new Map<string, string>()

  const addKey = (map: Map<string, string>, key: string, id: string) => {
    if (!key) return
    // First writer wins, so catalog order is a stable tie-break.
    if (!map.has(key)) map.set(key, id)
  }

  for (const ing of ingredients) {
    byId.set(ing.id, ing)
    addKey(byKey, normalizeName(ing.id), ing.id)
    for (const lang of LANG_CODES) addKey(byKey, normalizeName(ing.names[lang]), ing.id)
    for (const alias of ing.aliases) addKey(byKey, normalizeName(alias), ing.id)
  }

  // Inflections in a second pass, so a real name in one language can never be
  // shadowed by a guessed plural of another.
  for (const [key, id] of byKey) {
    for (const guess of inflectionsOf(key)) {
      if (!byKey.has(guess)) addKey(byInflection, guess, id)
    }
  }

  return { byId, byKey, byInflection }
}

/** An empty index, for the loading state and for tests. */
export const EMPTY_INDEX: IngredientIndex = buildIngredientIndex([])

/**
 * Resolve a written name. `alias` and `exact` are not distinguished by the
 * index (both are real, user-supplied strings), so an exact hit reports
 * `exact`; only the inflection guesses report `inflected`.
 */
export function resolveIngredient(name: string, index: IngredientIndex): Resolution {
  const key = normalizeName(name)
  if (!key) return { id: null, confidence: 'none' }

  const exact = index.byKey.get(key)
  if (exact) return { id: exact, confidence: 'exact' }

  const inflected = index.byInflection.get(key)
  if (inflected) return { id: inflected, confidence: 'inflected' }

  // Try the other direction too: the query may be the plural of a catalog name
  // that generated no matching variant of its own.
  for (const guess of inflectionsOf(key)) {
    const hit = index.byKey.get(guess)
    if (hit) return { id: hit, confidence: 'inflected' }
  }

  return { id: null, confidence: 'none' }
}

/**
 * The grouping key for an item that may or may not be in the catalog. Two lines
 * for the same ad-hoc ingredient must land on the same key, or a week's plan
 * would ask you to buy it twice.
 */
export function itemKey(ingredientId: string | null, name: string): string {
  return ingredientId ?? `~${normalizeName(name)}`
}

/** The conversion columns for an ingredient, or none at all when unknown. */
export function conversionOf(
  ingredientId: string | null,
  index: IngredientIndex,
): IngredientConversion {
  if (!ingredientId) return NO_CONVERSION
  const ing = index.byId.get(ingredientId)
  if (!ing) return NO_CONVERSION
  return { gramsPerPiece: ing.gramsPerPiece, gramsPerMl: ing.gramsPerMl }
}

/** True when the ingredient is declared always-present. */
export function isStaple(ingredientId: string | null, index: IngredientIndex): boolean {
  if (!ingredientId) return false
  return index.byId.get(ingredientId)?.staple ?? false
}

/**
 * The ingredient's name in the reader's language, falling back through english
 * to whatever the catalog has. An ingredient with only an italian name still
 * renders, in italian, rather than as a blank.
 */
export function ingredientName(ing: Ingredient, lang: LangCode): string {
  if (ing.names[lang]) return ing.names[lang]
  if (ing.names.en) return ing.names.en
  for (const l of LANG_CODES) if (ing.names[l]) return ing.names[l]
  return ing.id
}

/** True when an ingredient is missing the data that would answer `unknown` questions. */
export function lacksConversionData(ing: Ingredient): boolean {
  return ing.gramsPerPiece === null && ing.gramsPerMl === null
}
