/**
 * The connective tissue: what a recipe needs, what the kitchen has, what has to
 * be bought, and what to subtract once it's cooked.
 *
 * Every function here is pure. Nothing reads the clock (today's date is passed
 * in) and nothing touches the network, so the whole of cibetti's judgement is
 * testable without a Google account.
 *
 * The one ordering that really matters is in `groceryFromPlan`: a week's plan
 * must be AGGREGATED BEFORE it is COMPARED. Comparing each recipe against the
 * pantry first and summing afterwards lets a single onion satisfy both Monday
 * and Thursday, and you come home one onion short. It is invisible in casual
 * testing and infuriating in a kitchen.
 */
import type {
  GroceryItem,
  GrocerySource,
  MealPlanEntry,
  PantryItem,
  RecipeFull,
  RecipeIngredient,
} from '@/api/types'
import { compareQuantity, type MatchReason, type MatchStatus } from './compare'
import {
  conversionOf,
  isStaple,
  itemKey,
  resolveIngredient,
  type IngredientIndex,
} from './ingredients'
import {
  addQuantities,
  isVague,
  NO_CONVERSION,
  roundForStorage,
  scaleQuantity,
  subtractQuantities,
  type IngredientConversion,
  type Quantity,
} from './units'

// ---------------------------------------------------------------------------
// Matching a recipe against the pantry
// ---------------------------------------------------------------------------

/** How a whole recipe reads at a glance. */
export type RecipeStatus =
  /** Everything needed is in the kitchen. */
  | 'ready'
  /** Some things are short, but nothing is entirely absent. */
  | 'almost'
  /** At least one required ingredient is not there at all. */
  | 'missing'
  /** Nothing is missing, but at least one line can't be judged. */
  | 'unsure'

export interface RecipeMatchLine {
  /** `${recipeId}#${sort}`. */
  lineId: string
  ingredientId: string | null
  /** As written on the recipe. */
  name: string
  /** Already scaled to the requested servings. */
  need: Quantity
  have: Quantity | null
  status: MatchStatus
  short: Quantity | null
  optional: boolean
  staple: boolean
  reason: MatchReason
  prepNote: string
  group: string
}

export interface RecipeMatch {
  recipeId: string
  baseServings: number
  servings: number
  scale: number
  lines: RecipeMatchLine[]
  status: RecipeStatus
  /** Non-optional lines that are entirely absent. */
  missingCount: number
  partialCount: number
  /**
   * Lines cibetti could not judge. Reported SEPARATELY from `status` and always
   * rendered, so a recipe that is missing two things AND has one unjudgeable
   * line says both, rather than hiding the second behind the first.
   */
  unknownCount: number
}

/** Fall back to 2 rather than dividing by zero on a blank `Servings` cell. */
const DEFAULT_SERVINGS = 2

/** Index the pantry the same way lines are keyed, so ad-hoc rows still line up. */
export function pantryByKey(pantry: PantryItem[]): Map<string, PantryItem> {
  const map = new Map<string, PantryItem>()
  for (const row of pantry) {
    const key = itemKey(row.ingredientId, row.item)
    // One row per ingredient is the rule; if the sheet has two, the first wins
    // and the backend's check reports the duplicate rather than silently merging.
    if (!map.has(key)) map.set(key, row)
  }
  return map
}

/** The catalog id for a recipe line: the stored one wins, else resolve the text. */
export function lineIngredientId(line: RecipeIngredient, index: IngredientIndex): string | null {
  if (line.ingredientId) return line.ingredientId
  return resolveIngredient(line.item, index).id
}

export function matchRecipe(
  recipe: RecipeFull,
  pantry: PantryItem[],
  servings: number,
  index: IngredientIndex,
): RecipeMatch {
  const baseServings = recipe.servings > 0 ? recipe.servings : DEFAULT_SERVINGS
  const wanted = servings > 0 ? servings : baseServings
  const scale = wanted / baseServings
  const have = pantryByKey(pantry)

  const lines: RecipeMatchLine[] = recipe.ingredients.map((line) => {
    const ingredientId = lineIngredientId(line, index)
    const need = scaleQuantity(line.qty, scale)
    const row = have.get(itemKey(ingredientId, line.item)) ?? null
    const staple = isStaple(ingredientId, index)
    const cmp = compareQuantity(need, row ? row.qty : null, conversionOf(ingredientId, index), { staple })

    return {
      lineId: line.lineId,
      ingredientId,
      name: line.item,
      need,
      have: cmp.have,
      status: cmp.status,
      short: cmp.short,
      optional: line.optional,
      staple,
      reason: cmp.reason,
      prepNote: line.prepNote,
      group: line.group,
    }
  })

  const required = lines.filter((l) => !l.optional)
  const missingCount = required.filter((l) => l.status === 'missing').length
  const partialCount = required.filter((l) => l.status === 'partial').length
  const unknownCount = required.filter((l) => l.status === 'unknown').length

  const status: RecipeStatus =
    missingCount > 0 ? 'missing'
      : partialCount > 0 ? 'almost'
        : unknownCount > 0 ? 'unsure'
          : 'ready'

  return { recipeId: recipe.id, baseServings, servings: wanted, scale, lines, status, missingCount, partialCount, unknownCount }
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------

export interface QuantityPart {
  qty: Quantity
  /** Where this part came from: a recipe id, or `manual`. */
  sourceId: string
  /** Human label for the "why is this on my list" tooltip. */
  label: string
}

export interface AggregateInput {
  ingredientId: string | null
  name: string
  qty: Quantity
  sourceId: string
  label: string
}

export interface AggregatedLine {
  ingredientId: string | null
  key: string
  name: string
  /** The single summed quantity. null when the parts could not be reconciled. */
  total: Quantity | null
  /** Every contributing part — kept even when the sum succeeded. */
  parts: QuantityPart[]
  /** True when `total` is null because units could not be reconciled. */
  mixed: boolean
  /** Vague parts, carried separately: they never sum. */
  vague: QuantityPart[]
}

/**
 * Sum parts per ingredient. Two recipes wanting 2 onions each produce one line
 * for 4; one wanting 2 pieces and one wanting 150 g produce 310 g when the
 * catalog knows what an onion weighs, and stay as "2 pcs + 150 g" when it
 * doesn't — still shoppable, still honest, and fixed by one number on the
 * Ingredients tab.
 */
export function aggregate(
  parts: AggregateInput[],
  convOf: (id: string | null) => IngredientConversion,
): AggregatedLine[] {
  const byKey = new Map<string, AggregatedLine>()

  for (const part of parts) {
    const key = itemKey(part.ingredientId, part.name)
    let line = byKey.get(key)
    if (!line) {
      line = { ingredientId: part.ingredientId, key, name: part.name, total: null, parts: [], mixed: false, vague: [] }
      byKey.set(key, line)
    }
    const entry: QuantityPart = { qty: part.qty, sourceId: part.sourceId, label: part.label }

    if (isVague(part.qty.unit)) {
      line.vague.push(entry)
      continue
    }

    line.parts.push(entry)
    if (line.mixed) continue // already unreconcilable; keep collecting parts

    if (line.total === null) {
      line.total = part.qty
      continue
    }
    const sum = addQuantities(line.total, part.qty, convOf(part.ingredientId))
    if (sum === null) {
      line.mixed = true
      line.total = null
    } else {
      line.total = sum
    }
  }

  return [...byKey.values()]
}

// ---------------------------------------------------------------------------
// Building the shopping list
// ---------------------------------------------------------------------------

export interface GroceryDraft {
  ingredientId: string | null
  key: string
  item: string
  /** null for a mixed line — the UI shows the parts and asks. */
  qty: Quantity | null
  parts: QuantityPart[]
  vague: QuantityPart[]
  mixed: boolean
  source: GrocerySource
  sourceId: string
  /** What it was before we decided to buy it. */
  status: MatchStatus
  reason: MatchReason
}

export interface GenerateOptions {
  /** Optional ingredients are left off by default. */
  includeOptional?: boolean
  /** "I can't tell, buy it to be safe" — on by default. */
  includeUnknown?: boolean
  /** Salt and oil stay off the list unless asked for. */
  includeStaples?: boolean
}

const DEFAULTS: Required<GenerateOptions> = {
  includeOptional: false,
  includeUnknown: true,
  includeStaples: false,
}

/** Which lines of a match should end up on the list. */
function wanted(line: RecipeMatchLine, opts: Required<GenerateOptions>): boolean {
  if (line.optional && !opts.includeOptional) return false
  if (line.staple && !opts.includeStaples) return false
  // A staple reads `enough` BECAUSE we assumed it was there. Asking for staples
  // is asking us to drop that assumption, so the line has to survive this check
  // or `includeStaples` would be dead code.
  if (line.reason === 'staple' && opts.includeStaples) return true
  if (line.status === 'enough') return false
  if (line.status === 'unknown') return opts.includeUnknown
  return line.status === 'missing' || line.status === 'partial'
}

/**
 * The shortfall for one line: the whole need when it's absent, only the gap
 * when it's partial. Buying the full 500 g when 300 g is already in the
 * cupboard is how a pantry fills up with duplicates.
 */
function shortfallOf(line: RecipeMatchLine): Quantity | null {
  if (line.status === 'partial') return line.short
  return line.need
}

export function groceryFromRecipe(
  match: RecipeMatch,
  recipeTitle: string,
  options: GenerateOptions = {},
): GroceryDraft[] {
  const opts = { ...DEFAULTS, ...options }
  const drafts: GroceryDraft[] = []

  for (const line of match.lines) {
    if (!wanted(line, opts)) continue
    const qty = shortfallOf(line)
    if (!qty) continue
    const part: QuantityPart = { qty, sourceId: match.recipeId, label: recipeTitle }
    const vague = isVague(qty.unit)

    drafts.push({
      ingredientId: line.ingredientId,
      key: itemKey(line.ingredientId, line.name),
      item: line.name,
      qty: vague ? null : qty,
      parts: vague ? [] : [part],
      vague: vague ? [part] : [],
      mixed: false,
      source: 'recipe',
      sourceId: match.recipeId,
      status: line.status,
      reason: line.reason,
    })
  }

  return drafts
}

/**
 * One list for a whole week.
 *
 * Order is the specification: expand every planned meal into scaled parts,
 * AGGREGATE across all of them, and only THEN compare the totals against the
 * pantry. See the note at the top of this file for why the other order is a
 * bug.
 */
export function groceryFromPlan(
  entries: MealPlanEntry[],
  recipes: RecipeFull[],
  pantry: PantryItem[],
  index: IngredientIndex,
  sourceId: string,
  options: GenerateOptions = {},
): GroceryDraft[] {
  const opts = { ...DEFAULTS, ...options }
  const byId = new Map(recipes.map((r) => [r.id, r]))
  const convOf = (id: string | null) => conversionOf(id, index)

  // 1. expand
  const parts: AggregateInput[] = []
  for (const entry of entries) {
    if (entry.status === 'skipped' || !entry.recipeId) continue
    const recipe = byId.get(entry.recipeId)
    if (!recipe) continue

    const baseServings = recipe.servings > 0 ? recipe.servings : DEFAULT_SERVINGS
    const scale = (entry.servings && entry.servings > 0 ? entry.servings : baseServings) / baseServings

    for (const line of recipe.ingredients) {
      const ingredientId = lineIngredientId(line, index)
      if (line.optional && !opts.includeOptional) continue
      if (isStaple(ingredientId, index) && !opts.includeStaples) continue
      parts.push({
        ingredientId,
        name: line.item,
        qty: scaleQuantity(line.qty, scale),
        sourceId: recipe.id,
        label: recipe.title,
      })
    }
  }

  // 2. aggregate across the whole week
  const lines = aggregate(parts, convOf)

  // 3. compare ONCE per aggregated line
  const have = pantryByKey(pantry)
  const drafts: GroceryDraft[] = []

  for (const line of lines) {
    const row = have.get(line.key) ?? null
    const staple = isStaple(line.ingredientId, index)

    // A line whose parts could not be reconciled has no single total to
    // compare, so it goes on the list as its parts and says so.
    if (line.mixed || line.total === null) {
      if (line.parts.length === 0 && line.vague.length > 0) {
        // Purely vague (salt q.b. twice): only buy it if there is none at all.
        const cmp = compareQuantity(line.vague[0].qty, row ? row.qty : null, convOf(line.ingredientId), { staple })
        if (cmp.status === 'missing') {
          drafts.push(draftOf(line, null, 'plan', sourceId, cmp.status, cmp.reason))
        }
        continue
      }
      drafts.push(draftOf(line, null, 'plan', sourceId, 'unknown', 'no-conversion'))
      continue
    }

    const cmp = compareQuantity(line.total, row ? row.qty : null, convOf(line.ingredientId), { staple })
    if (cmp.status === 'enough') continue
    if (cmp.status === 'unknown' && !opts.includeUnknown) continue

    const qty = cmp.status === 'partial' ? cmp.short : line.total
    drafts.push(draftOf(line, qty, 'plan', sourceId, cmp.status, cmp.reason))
  }

  return drafts
}

function draftOf(
  line: AggregatedLine,
  qty: Quantity | null,
  source: GrocerySource,
  sourceId: string,
  status: MatchStatus,
  reason: MatchReason,
): GroceryDraft {
  return {
    ingredientId: line.ingredientId,
    key: line.key,
    item: line.name,
    qty,
    parts: line.parts,
    vague: line.vague,
    mixed: line.mixed,
    source,
    sourceId,
    status,
    reason,
  }
}

/**
 * Merge drafts into a list that already has rows on it, rather than creating a
 * second line for the same thing.
 *
 * Checked rows are never merged into — those are already in the trolley.
 */
export function dedupeAgainstList(
  drafts: GroceryDraft[],
  existing: GroceryItem[],
  convOf: (id: string | null) => IngredientConversion,
): { add: GroceryDraft[]; merge: Array<{ id: string; qty: Quantity | null; draft: GroceryDraft }> } {
  const open = new Map<string, GroceryItem>()
  for (const row of existing) {
    if (row.checked) continue
    const key = itemKey(row.ingredientId, row.item)
    if (!open.has(key)) open.set(key, row)
  }

  const add: GroceryDraft[] = []
  const merge: Array<{ id: string; qty: Quantity | null; draft: GroceryDraft }> = []

  for (const draft of drafts) {
    const row = open.get(draft.key)
    if (!row) {
      add.push(draft)
      continue
    }
    if (!draft.qty) {
      merge.push({ id: row.id, qty: row.qty, draft })
      continue
    }
    const sum = addQuantities(row.qty, draft.qty, convOf(draft.ingredientId))
    merge.push({ id: row.id, qty: sum, draft })
  }

  return { add, merge }
}

// ---------------------------------------------------------------------------
// Shopping: check-off writes into the pantry
// ---------------------------------------------------------------------------

export interface PantryPatch {
  ingredientId: string | null
  item: string
  qty: Quantity
  lastBought?: string
  needsReview?: boolean
}

export interface CheckOffResult {
  /** What to write back to the grocery row. */
  grocery: { id: string; checked: true; checkedAt: string; boughtQty: Quantity }
  pantry: PantryPatch
  /** True when cibetti had to overwrite rather than add. */
  reviewed: boolean
  /** The pantry value before this, for the history entry. */
  previous: Quantity | null
}

/**
 * Tick something off while shopping.
 *
 * `bought` is what actually went in the basket, which is often not what was
 * asked: a 400 g request comes home as a 500 g box. That, not the request, is
 * what lands in the pantry.
 *
 * When the bought amount can't be reconciled with what's already on the shelf,
 * the pantry takes the bought quantity and the row is flagged `needsReview`.
 * The pantry is an estimate, and the freshest verified fact — what you just
 * carried through the door — is the better estimate; the flag is cibetti
 * admitting out loud that it overwrote something. Silently keeping a stale
 * "2 pcs" while a 500 g bag sits on the shelf is the worse failure.
 */
export function checkOffToPantry(
  item: GroceryItem,
  bought: Quantity | null,
  pantry: PantryItem[],
  conv: IngredientConversion,
  today: string,
): CheckOffResult {
  const actual = bought ?? item.qty
  const key = itemKey(item.ingredientId, item.item)
  const existing = pantryByKey(pantry).get(key) ?? null
  const previous = existing ? existing.qty : null

  const grocery = { id: item.id, checked: true as const, checkedAt: today, boughtQty: actual }

  // Nothing on the shelf yet: the row simply becomes what you bought.
  if (!existing) {
    return {
      grocery,
      pantry: { ingredientId: item.ingredientId, item: item.item, qty: round(actual), lastBought: today },
      reviewed: false,
      previous: null,
    }
  }

  const sum = isVague(actual.unit) || isVague(existing.qty.unit)
    ? null
    : addQuantities(existing.qty, actual, conv)

  if (sum) {
    return {
      grocery,
      pantry: { ingredientId: existing.ingredientId, item: existing.item, qty: round(sum), lastBought: today },
      reviewed: false,
      previous,
    }
  }

  return {
    grocery,
    pantry: {
      ingredientId: existing.ingredientId,
      item: existing.item,
      qty: round(actual),
      lastBought: today,
      needsReview: true,
    },
    reviewed: true,
    previous,
  }
}

/** Round immediately before anything heads for a cell. */
function round(q: Quantity): Quantity {
  return q.amount === null ? q : { amount: roundForStorage(q.amount), unit: q.unit }
}

// ---------------------------------------------------------------------------
// Cooking: deduct what was used
// ---------------------------------------------------------------------------

export type SkipReason =
  | 'unknown-unit'
  | 'no-conversion'
  | 'vague-need'
  | 'not-in-pantry'
  | 'staple'
  | 'not-used'

export interface DeductionSkip {
  lineId: string
  name: string
  reason: SkipReason
}

export interface DeductionClamp {
  lineId: string
  name: string
  had: Quantity
  wanted: Quantity
}

export interface CookFinishResult {
  patches: PantryPatch[]
  /** Rows deliberately left alone, and why. Shown BEFORE the user confirms. */
  skipped: DeductionSkip[]
  /** Rows that would have gone negative. Clamped to zero, and reported. */
  clamped: DeductionClamp[]
}

/**
 * Subtract what a cook actually used from the pantry.
 *
 * Three rules, all of them refusals:
 *  - never go negative: clamp at zero and say so, rather than showing −40 g;
 *  - never deduct what can't be measured (unknown unit, missing conversion
 *    data, a vague need) — a wrong deduction silently corrupts the number every
 *    later comparison depends on, which is worse than no deduction at all;
 *  - never deduct a staple. You don't track salt to the gram.
 *
 * `used` comes from cook mode's checkboxes. A line not mentioned defaults to
 * used when it's required and unused when it's optional.
 */
export function deductForCook(
  match: RecipeMatch,
  used: Record<string, boolean>,
  pantry: PantryItem[],
  convOf: (id: string | null) => IngredientConversion,
): CookFinishResult {
  const have = pantryByKey(pantry)
  const patches: PantryPatch[] = []
  const skipped: DeductionSkip[] = []
  const clamped: DeductionClamp[] = []

  for (const line of match.lines) {
    const wasUsed = used[line.lineId] ?? !line.optional
    const skip = (reason: SkipReason) => skipped.push({ lineId: line.lineId, name: line.name, reason })

    if (!wasUsed) { skip('not-used'); continue }
    if (line.staple) { skip('staple'); continue }
    if (isVague(line.need.unit)) { skip('vague-need'); continue }
    if (line.status === 'unknown' && line.reason === 'unknown-unit') { skip('unknown-unit'); continue }

    const row = have.get(itemKey(line.ingredientId, line.name))
    if (!row) { skip('not-in-pantry'); continue }

    const conv = convOf(line.ingredientId)
    const next = subtractQuantities(row.qty, line.need, conv)
    if (!next) { skip('no-conversion'); continue }

    if (next.clamped) {
      clamped.push({ lineId: line.lineId, name: line.name, had: row.qty, wanted: line.need })
    }
    patches.push({
      ingredientId: row.ingredientId,
      item: row.item,
      qty: round(next.result),
    })
  }

  return { patches, skipped, clamped }
}

/** Re-export so callers need only one import for the whole engine. */
export { NO_CONVERSION }
