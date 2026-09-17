/**
 * Editing the pantry by hand: turning a typed line into a row, and deciding
 * what "add it" means when that ingredient is already on the shelf.
 *
 * Pure, like the rest of `src/lib`. The page renders the choices; nothing here
 * writes anything.
 */
import type { GroceryItem, PantryItem } from '@/api/types'
import { itemKey, resolveIngredient, type IngredientIndex, type ResolveConfidence } from './ingredients'
import { formatQuantityText, parseQuantityText, type LangCode } from './parse'
import { addQuantities, isVague, roundForStorage, toBase, type IngredientConversion, type Quantity } from './units'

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

/**
 * Split what was typed into one item per comma or line. A comma between two
 * digits is a decimal comma ("1,5 kg farina") and stays inside its item.
 */
export function splitPantryText(text: string): string[] {
  return String(text ?? '').split(/\r?\n|,(?!\d)|(?<!\d),/).map((part) => part.trim()).filter(Boolean)
}

/** Every item typed, understood; unreadable parts are dropped. */
export function draftsFromText(text: string, index: IngredientIndex, lang?: LangCode): PantryDraft[] {
  return splitPantryText(text).map((part) => draftFromText(part, index, lang)).filter((d): d is PantryDraft => d !== null)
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

/** At or below the low threshold the row declares, compared in its own unit. */
export function isRunningOut(row: PantryItem): boolean {
  if (row.lowThreshold === null) return false
  const have = toBase(row.qty)
  const limit = toBase({ amount: row.lowThreshold, unit: row.qty.unit })
  if (!have || !limit) return false
  return have.amount <= limit.amount
}

/** A suggested `restock` line for the shopping list. */
export interface RestockSuggestion {
  ingredientId: string | null
  item: string
  /** Enough to get back to the threshold: the threshold itself, in the row's unit. */
  qty: Quantity
}

/**
 * Pantry rows that are running out and not already waiting, unchecked, on the
 * list. Checked rows don't count: they're in the trolley for this trip, not
 * the next one.
 */
export function restockSuggestions(pantry: PantryItem[], grocery: GroceryItem[]): RestockSuggestion[] {
  const onList = new Set(grocery.filter((g) => !g.checked).map((g) => itemKey(g.ingredientId, g.item)))
  return pantry
    .filter((p) => isRunningOut(p) && !onList.has(itemKey(p.ingredientId, p.item)))
    .map((p) => ({ ingredientId: p.ingredientId, item: p.item, qty: { amount: p.lowThreshold, unit: p.qty.unit } }))
}

/**
 * Other open rows for the same thing. The list keeps one row per unit when a
 * sum is impossible ("200 g" and "2 pcs" of guanciale), and the page shows the
 * other parts next to each rather than inventing a total.
 */
export function openSiblings(row: GroceryItem, grocery: GroceryItem[]): GroceryItem[] {
  if (row.checked) return []
  const key = itemKey(row.ingredientId, row.item)
  return grocery.filter((g) => g.id !== row.id && !g.checked && itemKey(g.ingredientId, g.item) === key)
}

/**
 * A quantity typed on its own ("500 g", "2", "q.b."), for edit fields. null
 * when it isn't one. A trailing placeholder name lets the line parser do the
 * work, since it expects `amount unit name`.
 */
export function quantityFromText(text: string, lang?: LangCode): Quantity | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const p = parseQuantityText(`${trimmed} x`, lang)
  if (p.name !== 'x' || p.unit === null) return null
  if (isVague(p.unit)) return /\d/.test(trimmed) && p.unit !== 'pinch' ? null : { amount: p.unit === 'pinch' ? p.amount : null, unit: p.unit }
  if (p.amount === null || !Number.isFinite(p.amount) || p.amount < 0) return null
  return { amount: p.amount, unit: p.unit }
}

/** The inverse of `quantityFromText`, to pre-fill an edit field. */
export function quantityToText(qty: Quantity, lang: LangCode): string {
  return formatQuantityText({ amount: qty.amount, unit: qty.unit, name: '', prepNote: '', raw: '', lang: null, confidence: 'exact' }, lang)
}
