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
import { LANG_CODES, type LangCode } from './parse.ts'
import type { Ingredient } from './shapes.ts'
import { NO_CONVERSION, type IngredientConversion } from './units.ts'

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
  /** Names or aliases written on more than one ingredient: never resolved, only reported. */
  ambiguous: Map<string, string[]>
  /** normalizeName(any name or alias, any language) → ingredient id. */
  byKey: Map<string, string>
  /** Naive inflections, consulted only after every exact key has missed. */
  byInflection: Map<string, string>
}

export type ResolveConfidence = 'exact' | 'alias' | 'inflected' | 'ambiguous' | 'none'

export interface Resolution {
  id: string | null
  confidence: ResolveConfidence
  /** For `ambiguous`: every ingredient the name belongs to. Surfaced, never picked. */
  candidates?: string[]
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

  const owners = new Map<string, Set<string>>()
  const addKey = (map: Map<string, string>, key: string, id: string) => {
    if (!key) return
    if (!map.has(key)) map.set(key, id)
  }
  const claim = (key: string, id: string) => {
    if (!key) return
    const set = owners.get(key) ?? new Set<string>()
    set.add(id)
    owners.set(key, set)
  }

  for (const ing of ingredients) {
    byId.set(ing.id, ing)
    claim(normalizeName(ing.id), ing.id)
    for (const lang of LANG_CODES) claim(normalizeName(ing.names[lang]), ing.id)
    for (const alias of ing.aliases) claim(normalizeName(alias), ing.id)
  }

  // A word two ingredients both claim is refused, not settled by catalog
  // order: guessing puts the wrong jar on the list. It is reported instead,
  // so someone can fix the catalog.
  const ambiguous = new Map<string, string[]>()
  for (const [key, ids] of owners) {
    if (ids.size > 1) ambiguous.set(key, [...ids])
    else addKey(byKey, key, [...ids][0]!)
  }

  // Inflections in a second pass, so a real name in one language can never be
  // shadowed by a guessed plural of another.
  for (const [key, id] of byKey) {
    for (const guess of inflectionsOf(key)) {
      if (!byKey.has(guess) && !ambiguous.has(guess)) addKey(byInflection, guess, id)
    }
  }

  return { byId, byKey, byInflection, ambiguous }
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

  const clash = index.ambiguous.get(key)
  if (clash) return { id: null, confidence: 'ambiguous', candidates: clash }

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

/**
 * The names and aliases of `ing` that already belong to a different ingredient,
 * for the editor's warning. A clash would make both unresolvable.
 */
export function nameConflicts(ing: Ingredient, index: IngredientIndex): Array<{ word: string; otherId: string }> {
  const out: Array<{ word: string; otherId: string }> = []
  const seen = new Set<string>()
  for (const word of [...LANG_CODES.map((l) => ing.names[l]), ...ing.aliases]) {
    const key = normalizeName(word)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const owner = index.byKey.get(key)
    if (owner && owner !== ing.id) out.push({ word, otherId: owner })
    for (const other of index.ambiguous.get(key) ?? []) {
      if (other !== ing.id) out.push({ word, otherId: other })
    }
  }
  return out
}

/**
 * The ingredient with `word` learned as an alias, or null when it already
 * answers to that word. The linker's one write.
 */
export function withAlias(ing: Ingredient, word: string): Ingredient | null {
  const key = normalizeName(word)
  if (!key) return null
  const known = [...LANG_CODES.map((l) => ing.names[l]), ...ing.aliases, ing.id].some((w) => normalizeName(w) === key)
  return known ? null : { ...ing, aliases: [...ing.aliases, word.trim()] }
}

/**
 * Ingredients worth one number on the catalog: used by a recipe or held in the
 * pantry, not a staple, with neither grams per piece nor grams per ml. These are the ones
 * that turn a comparison across units into "can't tell".
 */
export function needsDataIds(
  ingredients: Ingredient[],
  usedIds: Iterable<string | null>,
): Set<string> {
  const used = new Set<string>()
  for (const id of usedIds) if (id) used.add(id)
  // Staples are assumed present and measured "to taste": a weight would change nothing.
  return new Set(ingredients.filter((i) => used.has(i.id) && !i.staple && lacksConversionData(i)).map((i) => i.id))
}

/** Case- and accent-insensitive search across every name and alias. */
export function ingredientMatchesQuery(ing: Ingredient, query: string): boolean {
  const q = normalizeName(query)
  if (!q) return true
  return [ing.id, ...LANG_CODES.map((l) => ing.names[l]), ...ing.aliases].some((w) => normalizeName(w).includes(q))
}

/** An empty ingredient for the editor, optionally named after the word that prompted it. */
export function blankIngredient(name = ''): Ingredient {
  return {
    id: '', names: { en: name.trim(), it: '', es: '' }, aliases: [], category: '', aisle: '',
    defaultUnit: 'g', gramsPerPiece: null, gramsPerMl: null, staple: false, notes: '', archived: false,
  }
}
