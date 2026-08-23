/**
 * Comparing what a recipe needs against what the kitchen holds.
 *
 * Four answers, not three. `unknown` exists because the honest answer to
 * "is 2 pieces enough for a recipe wanting 300 g?" is often *I can't tell* —
 * and an app that guesses there will eventually tell you to start cooking
 * something you can't finish.
 *
 * Two judgement calls are worth stating out loud, because they look
 * inconsistent until you cook with them:
 *
 *  - a VAGUE need against any stock at all is `enough`. If the recipe says
 *    "salt q.b." and you have salt, you have salt. Refusing to answer here
 *    would put `unknown` on half of every recipe and train you to ignore the
 *    signal, which is the one outcome that breaks the whole design.
 *  - a CONCRETE need against vague stock is `unknown`. The pantry row literally
 *    says "some"; claiming that "some pasta" covers 300 g is exactly the guess
 *    this design refuses to make.
 */
import {
  convert,
  coversWithinEpsilon,
  isUnitCode,
  isVague,
  toBase,
  type IngredientConversion,
  type Quantity,
} from './units'

export type MatchStatus = 'enough' | 'partial' | 'missing' | 'unknown'

export type MatchReason =
  | ''
  /** Declared always-present on the Ingredients tab. */
  | 'staple'
  | 'not-in-pantry'
  /** Families differ and the ingredient carries no conversion data. */
  | 'no-conversion'
  /** The pantry says "some" — not measurable against a real need. */
  | 'vague-have'
  /** A unit code nobody recognises: almost always a typo in a cell. */
  | 'unknown-unit'

export interface Comparison {
  status: MatchStatus
  need: Quantity
  have: Quantity | null
  /** How much you are short, in `need`'s unit. null unless partial or missing. */
  short: Quantity | null
  reason: MatchReason
}

export interface CompareOptions {
  /** Salt, water, oil — things you don't track and always have. */
  staple?: boolean
}

/**
 * Compare one need against one pantry row (or `null` when there isn't one).
 *
 * The order of these checks is the specification; each early return is a case
 * that must not fall through to the arithmetic below it.
 */
export function compareQuantity(
  need: Quantity,
  have: Quantity | null,
  conv: IngredientConversion,
  opts: CompareOptions = {},
): Comparison {
  const base = (status: MatchStatus, reason: MatchReason, short: Quantity | null = null): Comparison =>
    ({ status, need, have, short, reason })

  // A typo in a hand-edited cell must never become a confident answer.
  if (!isUnitCode(need.unit)) return base('unknown', 'unknown-unit')
  if (have && !isUnitCode(have.unit)) return base('unknown', 'unknown-unit')

  const needVague = isVague(need.unit)

  // Staples are declared always-present; only an explicit pantry row overrides.
  if (opts.staple && !have) return base('enough', 'staple')

  if (!have) {
    return base('missing', 'not-in-pantry', needVague ? null : need)
  }

  const haveVague = isVague(have.unit)

  if (needVague) {
    // "salt q.b." against any salt at all — you have salt.
    if (haveVague) return base('enough', '')
    const haveBase = toBase(have)
    if (haveBase && haveBase.amount > 0) return base('enough', '')
    return base('missing', '')
  }

  // Concrete need, vague stock: the row says "some". We decline.
  if (haveVague) return base('unknown', 'vague-have')

  const needBase = toBase(need)
  if (!needBase) return base('unknown', 'unknown-unit')

  // ALWAYS convert — 0.5 kg against a 300 g need is not 0.5 against 300.
  // Within a family `convert` is pure arithmetic and needs no ingredient
  // knowledge; across one it needs the sheet's columns, and returns null rather
  // than estimating when they are blank.
  const haveInNeedUnit = convert(have, need.unit, conv)

  if (!haveInNeedUnit || haveInNeedUnit.amount === null) {
    return base('unknown', 'no-conversion')
  }

  const haveAmount = haveInNeedUnit.amount
  const needAmount = need.amount ?? 0

  if (haveAmount <= 0) return base('missing', '', need)
  if (coversWithinEpsilon(haveAmount, needAmount)) return base('enough', '')

  return base('partial', '', { amount: needAmount - haveAmount, unit: need.unit })
}

/** Which statuses put something on the shopping list. */
export const SHORTFALL_STATUSES: MatchStatus[] = ['missing', 'partial']
