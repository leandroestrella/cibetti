/**
 * The unit table, and every conversion cibetti is willing to make.
 *
 * Four families. Mass and volume each reduce to a base unit (grams,
 * millilitres) and convert freely *within* the family. Count (`pcs`) and the
 * two vague codes do not, because "2 pieces" and "300 g" are only comparable if
 * you know what one piece weighs — which is knowledge about the *ingredient*,
 * not about the units. That knowledge lives on the Ingredients tab as
 * `Grams per piece` / `Grams per ml`, and arrives here as `IngredientConversion`.
 *
 * The rule the whole app rests on: **when the conversion data is absent, we
 * return null rather than estimate.** There is no "a medium carrot is probably
 * 80 g" fallback table anywhere in this codebase. `null` becomes `unknown`
 * upstream, and the user is told plainly that cibetti can't tell.
 */

import { UNITS, UNIT_CODES, VAGUE_UNITS, type Quantity, type UnitCode, type UnitFamily } from '../../../server/src/units'

// The table itself is the backend's, which checks every quantity against it.
export { UNITS, UNIT_CODES, VAGUE_UNITS, type Quantity, type UnitCode, type UnitFamily }

/** A concrete family: one whose amounts can actually be added and compared. */
export type ConcreteFamily = Exclude<UnitFamily, 'vague'>

/** The base unit each concrete family reduces to. */
export const BASE_UNIT: Record<ConcreteFamily, UnitCode> = {
  mass: 'g',
  volume: 'ml',
  count: 'pcs',
}

/** A quantity reduced to its family's base unit (g / ml / pcs). */
export interface BaseQuantity {
  family: ConcreteFamily
  amount: number
}

/** The per-ingredient knowledge that unlocks cross-family conversion. */
export interface IngredientConversion {
  /** Grams in one piece — carrot → 80. null when the sheet column is blank. */
  gramsPerPiece: number | null
  /** Grams in one millilitre — olive oil → 0.91. null when blank. */
  gramsPerMl: number | null
}

/** No conversion knowledge at all: every cross-family question answers null. */
export const NO_CONVERSION: IngredientConversion = { gramsPerPiece: null, gramsPerMl: null }

/**
 * Family of a unit code. Returns null for anything unrecognised rather than
 * throwing — these strings come out of a hand-edited spreadsheet, and a typo in
 * one cell must not take down the page.
 */
export function unitFamily(unit: string | null | undefined): UnitFamily | null {
  if (!unit) return null
  const def = UNITS[unit as UnitCode]
  return def ? def.family : null
}

/** True when the code is one we know. */
export function isUnitCode(unit: string | null | undefined): unit is UnitCode {
  return unitFamily(unit) !== null
}

/** True for `pinch` / `qb` — the amounts that never enter arithmetic. */
export function isVague(unit: string | null | undefined): boolean {
  return unitFamily(unit) === 'vague'
}

/** Convenience constructor. */
export function qty(amount: number | null, unit: UnitCode): Quantity {
  return { amount, unit }
}

/**
 * Reduce to the family base. Null for vague units, a null amount, an
 * unrecognised code, or a non-finite number (a `Qty` cell can contain anything).
 */
export function toBase(q: Quantity | null | undefined): BaseQuantity | null {
  if (!q) return null
  const def = UNITS[q.unit]
  if (!def || def.base === null) return null
  if (q.amount === null || !Number.isFinite(q.amount)) return null
  return { family: def.family as ConcreteFamily, amount: q.amount * def.base }
}

/**
 * Render a base amount back as a friendly unit. Without `prefer`, promotes
 * g→kg and ml→l past 1000 so the UI says "1.5 kg" rather than "1500 g".
 */
export function fromBase(b: BaseQuantity, prefer?: UnitCode): Quantity {
  if (prefer && UNITS[prefer] && UNITS[prefer].family === b.family) {
    const factor = UNITS[prefer].base as number
    return { amount: b.amount / factor, unit: prefer }
  }
  if (b.family === 'mass' && Math.abs(b.amount) >= 1000) {
    return { amount: b.amount / 1000, unit: 'kg' }
  }
  if (b.family === 'volume' && Math.abs(b.amount) >= 1000) {
    return { amount: b.amount / 1000, unit: 'l' }
  }
  return { amount: b.amount, unit: BASE_UNIT[b.family] }
}

/** Grams pivot: every cross-family conversion goes through mass. */
function toGrams(b: BaseQuantity, conv: IngredientConversion): number | null {
  switch (b.family) {
    case 'mass':
      return b.amount
    case 'volume':
      return conv.gramsPerMl ? b.amount * conv.gramsPerMl : null
    case 'count':
      return conv.gramsPerPiece ? b.amount * conv.gramsPerPiece : null
  }
}

/** The inverse pivot. */
function fromGrams(grams: number, family: ConcreteFamily, conv: IngredientConversion): number | null {
  switch (family) {
    case 'mass':
      return grams
    case 'volume':
      return conv.gramsPerMl ? grams / conv.gramsPerMl : null
    case 'count':
      return conv.gramsPerPiece ? grams / conv.gramsPerPiece : null
  }
}

/**
 * Convert a quantity into another unit.
 *
 * Within a family this is pure arithmetic and needs no ingredient knowledge —
 * `ml` → `l` always works. Across families it needs the relevant column on the
 * Ingredients tab, and returns **null** when that column is blank. Never a
 * guess, never a default.
 */
export function convert(
  q: Quantity,
  to: UnitCode,
  conv: IngredientConversion = NO_CONVERSION,
): Quantity | null {
  const target = UNITS[to]
  if (!target || target.base === null) return null // no converting *into* vague
  const base = toBase(q)
  if (!base) return null

  if (base.family === target.family) {
    return { amount: base.amount / target.base, unit: to }
  }

  const grams = toGrams(base, conv)
  if (grams === null) return null
  const inTargetBase = fromGrams(grams, target.family as ConcreteFamily, conv)
  if (inTargetBase === null) return null
  return { amount: inTargetBase / target.base, unit: to }
}

/**
 * Add two quantities, expressed in the FIRST one's unit. Null when they can't
 * be reconciled — which the caller renders as "200 g + 2 pcs" rather than a
 * wrong sum.
 */
export function addQuantities(
  a: Quantity,
  b: Quantity,
  conv: IngredientConversion = NO_CONVERSION,
): Quantity | null {
  if (isVague(a.unit) || isVague(b.unit)) return null
  if (a.amount === null || b.amount === null) return null
  const converted = convert(b, a.unit, conv)
  if (!converted || converted.amount === null) return null
  return { amount: a.amount + converted.amount, unit: a.unit }
}

/**
 * Subtract, floored at zero. `clamped` reports that the result *wanted* to go
 * negative — the pantry says so out loud rather than showing −40 g.
 */
export function subtractQuantities(
  a: Quantity,
  b: Quantity,
  conv: IngredientConversion = NO_CONVERSION,
): { result: Quantity; clamped: boolean } | null {
  if (isVague(a.unit) || isVague(b.unit)) return null
  if (a.amount === null || b.amount === null) return null
  const converted = convert(b, a.unit, conv)
  if (!converted || converted.amount === null) return null
  const raw = a.amount - converted.amount
  return { result: { amount: Math.max(0, raw), unit: a.unit }, clamped: raw < 0 }
}

/**
 * Scale for a different number of servings. Vague amounts never scale: a pinch
 * for two is a pinch for six.
 */
export function scaleQuantity(q: Quantity, factor: number): Quantity {
  if (isVague(q.unit) || q.amount === null || !Number.isFinite(factor)) return q
  return { amount: q.amount * factor, unit: q.unit }
}

/**
 * Round for display only. Never feeds back into the arithmetic — otherwise
 * scaling a recipe to 6 and back to 2 wouldn't round-trip.
 *
 * `approximated` is true whenever the value actually changed, so the UI can
 * show "≈ 1.5 pcs" and stay honest about having rounded.
 */
export function roundForDisplay(q: Quantity, prefer?: UnitCode): { q: Quantity; approximated: boolean } {
  if (q.amount === null || isVague(q.unit)) return { q, approximated: false }

  const base = toBase(q)
  const promoted = base && !prefer ? fromBase(base) : q
  const value = promoted.amount as number

  let rounded: number
  if (UNITS[promoted.unit].family === 'count') {
    rounded = Math.round(value * 2) / 2 // nearest half — half an onion is a real thing
  } else if (Math.abs(value) >= 100) {
    rounded = Math.round(value)
  } else if (Math.abs(value) >= 10) {
    rounded = Math.round(value * 10) / 10
  } else {
    rounded = Math.round(value * 100) / 100
  }

  return {
    q: { amount: rounded, unit: promoted.unit },
    approximated: Math.abs(rounded - value) > 1e-9,
  }
}

/**
 * Round immediately before a sheet write, so repeated check-offs and
 * deductions never accumulate float drift into `299.99999999999994 g`.
 */
export function roundForStorage(amount: number): number {
  return Math.round(amount * 1e4) / 1e4
}

/** Relative epsilon for "is this enough" — keeps 0.1+0.2 from reporting a 3 µg shortfall. */
export const EPSILON = 1e-6

/** True when `have` covers `need`, both already in the same base. */
export function coversWithinEpsilon(have: number, need: number): boolean {
  return have >= need - Math.max(Math.abs(need), 1) * EPSILON
}
