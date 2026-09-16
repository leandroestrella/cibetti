/**
 * Editing the pantry by hand: turning a typed line into a row, and deciding
 * what "add it" means when that ingredient is already on the shelf.
 *
 * Pure, like the rest of `src/lib`. The page renders the choices; nothing here
 * writes anything.
 */
import type { PantryItem } from '@/api/types'
import { itemKey, resolveIngredient, type IngredientIndex, type ResolveConfidence } from './ingredients'
import { parseQuantityText, type LangCode } from './parse'
import { addQuantities, isVague, roundForStorage, type IngredientConversion, type Quantity } from './units'

/** A typed line, understood. */
export interface PantryDraft {
  /** null when the name matched nothing in the catalog: an ad-hoc row, never blocked. */
  ingredientId: string | null
  /** The name as typed. */
  item: string
  qty: Quantity
  confidence: ResolveConfidence
}

/**
 * Parse `300 g pasta`, `2 cipolle`, `1 cda olio`, `sale`. A name with no amount
 * means "there is some", recorded as `qb`; an amount with no unit is a count.
 * null when there is no name at all.
 */
export function draftFromText(text: string, index: IngredientIndex, lang?: LangCode): PantryDraft | null {
  const parsed = parseQuantityText(text, lang)
  const item = parsed.name.trim()
  if (!item) return null
  const resolution = resolveIngredient(item, index)
  let qty: Quantity
  // The parser reads a bare name as one piece; on a shelf, "sale" means "some".
  if (parsed.confidence === 'implied-count' && !/\d/.test(text)) {
    qty = { amount: null, unit: 'qb' }
  } else if (parsed.unit === null) {
    qty = parsed.amount === null ? { amount: null, unit: 'qb' } : { amount: parsed.amount, unit: 'pcs' }
  } else {
    qty = { amount: parsed.unit && isVague(parsed.unit) ? null : parsed.amount, unit: parsed.unit }
  }
  return { ingredientId: resolution.id, item, qty, confidence: resolution.confidence }
}

/** The row already on the shelf for the same ingredient (or the same ad-hoc name). */
export function findExisting(draft: { ingredientId: string | null; item: string }, pantry: PantryItem[]): PantryItem | null {
  const key = itemKey(draft.ingredientId, draft.item)
  return pantry.find((p) => itemKey(p.ingredientId, p.item) === key) ?? null
}

/** What adding to an existing row would do. */
export interface MergeChoice {
  /** The sum in the existing row's unit; null when the units can't be reconciled ("can't tell"). */
  added: Quantity | null
  /** Replacing simply takes the new quantity. */
  replaced: Quantity
}

/**
 * The two ways to put a new quantity on a row that exists. Adding converts the
 * new amount into the existing unit using the ingredient's own conversion
 * data, and gives up (null) rather than guessing when that data is missing.
 */
export function mergeChoice(existing: Quantity, incoming: Quantity, conv: IngredientConversion): MergeChoice {
  const sum = isVague(existing.unit) || isVague(incoming.unit) ? null : addQuantities(existing, incoming, conv)
  return {
    added: sum && sum.amount !== null ? { amount: roundForStorage(sum.amount), unit: sum.unit } : null,
    replaced: incoming.amount === null ? incoming : { amount: roundForStorage(incoming.amount), unit: incoming.unit },
  }
}

/** A fresh row for a draft. */
export function newPantryRow(draft: PantryDraft, location: string): PantryItem {
  return {
    ingredientId: draft.ingredientId,
    item: draft.item,
    qty: draft.qty,
    location,
    opened: '',
    bestBefore: '',
    lastBought: '',
    lowThreshold: null,
    needsReview: false,
    notes: '',
  }
}
