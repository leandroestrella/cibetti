import { describe, expect, it } from 'vitest'
import {
  addQuantities,
  convert,
  coversWithinEpsilon,
  fromBase,
  isVague,
  NO_CONVERSION,
  qty,
  roundForDisplay,
  roundForStorage,
  scaleQuantity,
  subtractQuantities,
  toBase,
  unitFamily,
  type IngredientConversion,
} from './units'

/** A carrot: we know what one weighs, but not what a millilitre of it weighs. */
const CARROT: IngredientConversion = { gramsPerPiece: 80, gramsPerMl: null }
/** Olive oil: a density, but pieces are meaningless. */
const OIL: IngredientConversion = { gramsPerPiece: null, gramsPerMl: 0.91 }

describe('unitFamily', () => {
  it('classifies the four families', () => {
    expect(unitFamily('kg')).toBe('mass')
    expect(unitFamily('tbsp')).toBe('volume')
    expect(unitFamily('pcs')).toBe('count')
    expect(unitFamily('qb')).toBe('vague')
  })

  it('returns null for anything unrecognised instead of throwing', () => {
    // These strings come out of a hand-edited spreadsheet.
    expect(unitFamily('cucchiaio')).toBeNull()
    expect(unitFamily('')).toBeNull()
    expect(unitFamily(null)).toBeNull()
    expect(unitFamily(undefined)).toBeNull()
  })

  it('keeps oz as mass and floz as volume', () => {
    // The single most likely silent bug in a recipe app.
    expect(unitFamily('oz')).toBe('mass')
    expect(unitFamily('floz')).toBe('volume')
    expect(convert(qty(1, 'oz'), 'g')?.amount).toBeCloseTo(28.3495, 3)
    expect(convert(qty(1, 'floz'), 'ml')?.amount).toBeCloseTo(29.5735, 3)
    // and neither converts into the other without a density
    expect(convert(qty(1, 'oz'), 'floz')).toBeNull()
  })
})

describe('toBase / fromBase', () => {
  it('reduces to g / ml / pcs', () => {
    expect(toBase(qty(1.5, 'kg'))).toEqual({ family: 'mass', amount: 1500 })
    expect(toBase(qty(2, 'tbsp'))).toEqual({ family: 'volume', amount: 30 })
    expect(toBase(qty(3, 'pcs'))).toEqual({ family: 'count', amount: 3 })
  })

  it('refuses vague units, null amounts and junk', () => {
    expect(toBase(qty(null, 'qb'))).toBeNull()
    expect(toBase(qty(1, 'pinch'))).toBeNull()
    expect(toBase(qty(null, 'g'))).toBeNull()
    expect(toBase(qty(Number.NaN, 'g'))).toBeNull()
    expect(toBase(qty(Number.POSITIVE_INFINITY, 'g'))).toBeNull()
  })

  it('promotes past 1000 so the ui says 1.5 kg, not 1500 g', () => {
    expect(fromBase({ family: 'mass', amount: 1500 })).toEqual({ amount: 1.5, unit: 'kg' })
    expect(fromBase({ family: 'volume', amount: 2000 })).toEqual({ amount: 2, unit: 'l' })
    expect(fromBase({ family: 'mass', amount: 300 })).toEqual({ amount: 300, unit: 'g' })
  })

  it('honours a preferred unit in the same family', () => {
    expect(fromBase({ family: 'mass', amount: 1500 }, 'g')).toEqual({ amount: 1500, unit: 'g' })
  })
})

describe('convert', () => {
  it('converts freely within a family, with no ingredient knowledge at all', () => {
    expect(convert(qty(2, 'l'), 'ml')?.amount).toBe(2000)
    expect(convert(qty(500, 'g'), 'kg')?.amount).toBe(0.5)
    expect(convert(qty(1, 'cup'), 'tbsp')?.amount).toBe(16)
  })

  it('crosses families when the ingredient carries the data', () => {
    expect(convert(qty(2, 'pcs'), 'g', CARROT)?.amount).toBe(160)
    expect(convert(qty(240, 'g'), 'pcs', CARROT)?.amount).toBe(3)
    expect(convert(qty(100, 'ml'), 'g', OIL)?.amount).toBeCloseTo(91)
    expect(convert(qty(91, 'g'), 'ml', OIL)?.amount).toBeCloseTo(100)
  })

  it('returns null rather than estimating when the data is missing', () => {
    // The rule the whole app rests on.
    expect(convert(qty(2, 'pcs'), 'g', NO_CONVERSION)).toBeNull()
    expect(convert(qty(100, 'ml'), 'g', NO_CONVERSION)).toBeNull()
    expect(convert(qty(2, 'pcs'), 'ml', CARROT)).toBeNull() // needs BOTH columns
    expect(convert(qty(100, 'ml'), 'pcs', OIL)).toBeNull()
  })

  it('never converts to or from a vague unit', () => {
    expect(convert(qty(1, 'g'), 'qb')).toBeNull()
    expect(convert(qty(null, 'qb'), 'g')).toBeNull()
  })
})

describe('addQuantities', () => {
  it('sums in the first quantity’s unit', () => {
    expect(addQuantities(qty(200, 'g'), qty(0.3, 'kg'))).toEqual({ amount: 500, unit: 'g' })
  })

  it('sums across families when the ingredient allows it', () => {
    // 2 onions at 80 g + 150 g = 310 g
    expect(addQuantities(qty(150, 'g'), qty(2, 'pcs'), CARROT)).toEqual({ amount: 310, unit: 'g' })
  })

  it('refuses rather than guessing when it cannot reconcile', () => {
    expect(addQuantities(qty(150, 'g'), qty(2, 'pcs'), NO_CONVERSION)).toBeNull()
    expect(addQuantities(qty(150, 'g'), qty(null, 'qb'))).toBeNull()
  })
})

describe('subtractQuantities', () => {
  it('subtracts within and across families', () => {
    expect(subtractQuantities(qty(500, 'g'), qty(200, 'g'))?.result.amount).toBe(300)
    expect(subtractQuantities(qty(500, 'g'), qty(2, 'pcs'), CARROT)?.result.amount).toBe(340)
  })

  it('clamps at zero and says so', () => {
    const out = subtractQuantities(qty(100, 'g'), qty(140, 'g'))
    expect(out).toEqual({ result: { amount: 0, unit: 'g' }, clamped: true })
  })

  it('does not report a clamp on an exact zero', () => {
    expect(subtractQuantities(qty(100, 'g'), qty(100, 'g'))?.clamped).toBe(false)
  })
})

describe('scaleQuantity', () => {
  it('scales concrete amounts', () => {
    expect(scaleQuantity(qty(300, 'g'), 1.5)).toEqual({ amount: 450, unit: 'g' })
  })

  it('never scales a pinch — a pinch for two is a pinch for six', () => {
    expect(scaleQuantity(qty(null, 'qb'), 3)).toEqual({ amount: null, unit: 'qb' })
    expect(scaleQuantity(qty(1, 'pinch'), 3)).toEqual({ amount: 1, unit: 'pinch' })
  })

  it('round-trips 4 → 6 → 4 exactly', () => {
    const base = qty(350, 'g')
    const up = scaleQuantity(base, 6 / 4)
    const down = scaleQuantity(up, 4 / 6)
    expect(down.amount).toBeCloseTo(350, 10)
  })
})

describe('roundForDisplay', () => {
  it('rounds pieces to the nearest half', () => {
    expect(roundForDisplay(qty(1.6, 'pcs'))).toEqual({
      q: { amount: 1.5, unit: 'pcs' },
      approximated: true,
    })
  })

  it('promotes and rounds mass', () => {
    expect(roundForDisplay(qty(1500, 'g')).q).toEqual({ amount: 1.5, unit: 'kg' })
    expect(roundForDisplay(qty(333.333, 'g')).q).toEqual({ amount: 333, unit: 'g' })
  })

  it('reports when it did not change anything', () => {
    expect(roundForDisplay(qty(300, 'g')).approximated).toBe(false)
  })

  it('leaves vague amounts alone', () => {
    expect(roundForDisplay(qty(null, 'qb'))).toEqual({ q: { amount: null, unit: 'qb' }, approximated: false })
  })
})

describe('roundForStorage', () => {
  it('kills the float drift before it reaches a cell', () => {
    expect(roundForStorage(0.1 + 0.2)).toBe(0.3)
    expect(roundForStorage(299.99999999999994)).toBe(300)
  })
})

describe('coversWithinEpsilon', () => {
  it('treats float drift as covered', () => {
    expect(coversWithinEpsilon(0.1 + 0.2, 0.3)).toBe(true)
    expect(coversWithinEpsilon(299.9999999, 300)).toBe(true)
  })

  it('still reports a real shortfall', () => {
    expect(coversWithinEpsilon(299, 300)).toBe(false)
  })
})

describe('isVague', () => {
  it('knows the two vague codes', () => {
    expect(isVague('qb')).toBe(true)
    expect(isVague('pinch')).toBe(true)
    expect(isVague('g')).toBe(false)
  })
})
