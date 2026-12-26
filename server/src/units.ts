/**
 * The unit table: the one copy the backend checks quantities against and the
 * web app converts with (web/src/lib/units.ts holds the conversions).
 */
export type UnitFamily = 'mass' | 'volume' | 'count' | 'vague'

export type UnitCode =
  // mass, base g
  | 'mg' | 'g' | 'kg' | 'oz' | 'lb'
  // volume, base ml
  | 'ml' | 'cl' | 'dl' | 'l' | 'tsp' | 'tbsp' | 'cup' | 'floz'
  // count, base pcs
  | 'pcs'
  // vague — never converted, never scaled, never summed
  | 'pinch' | 'qb'

export interface UnitDef {
  family: UnitFamily
  /** How many base units one of these is. null for vague codes. */
  base: number | null
}

/**
 * `cup` is 240 ml (metric / US-legal), not 236.588 — this is a European
 * kitchen and the round number is the one people mean.
 *
 * `oz` is MASS and `floz` is VOLUME. Conflating them is the single most likely
 * silent bug in any recipe app, so they are separate codes with separate
 * aliases and nothing ever guesses between them.
 */
export const UNITS: Record<UnitCode, UnitDef> = {
  mg: { family: 'mass', base: 0.001 },
  g: { family: 'mass', base: 1 },
  kg: { family: 'mass', base: 1000 },
  oz: { family: 'mass', base: 28.349523125 },
  lb: { family: 'mass', base: 453.59237 },

  ml: { family: 'volume', base: 1 },
  cl: { family: 'volume', base: 10 },
  dl: { family: 'volume', base: 100 },
  l: { family: 'volume', base: 1000 },
  tsp: { family: 'volume', base: 5 },
  tbsp: { family: 'volume', base: 15 },
  cup: { family: 'volume', base: 240 },
  floz: { family: 'volume', base: 29.5735295625 },

  pcs: { family: 'count', base: 1 },

  pinch: { family: 'vague', base: null },
  qb: { family: 'vague', base: null },
}

export const UNIT_CODES = Object.keys(UNITS) as UnitCode[]

/**
 * Two vague codes rather than one, because they mean different things:
 * `pinch` is a real (tiny) amount you can actually be out of, while `qb`
 * (*quanto basta* / to taste / al gusto) is an instruction, not an amount.
 */
export const VAGUE_UNITS: UnitCode[] = ['pinch', 'qb']

export interface Quantity {
  /** null for a vague unit, or when nobody wrote an amount. */
  amount: number | null
  unit: UnitCode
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

/** True when the code is one we know. */
export function isUnitCode(unit: string | null | undefined): unit is UnitCode {
  return UNIT_CODES.includes(unit as UnitCode)
}
