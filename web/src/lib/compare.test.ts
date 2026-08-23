import { describe, expect, it } from 'vitest'
import { compareQuantity } from './compare'
import { NO_CONVERSION, qty, type IngredientConversion } from './units'

const CARROT: IngredientConversion = { gramsPerPiece: 80, gramsPerMl: null }

describe('compareQuantity', () => {
  it('says enough when there is enough', () => {
    expect(compareQuantity(qty(300, 'g'), qty(500, 'g'), NO_CONVERSION)).toMatchObject({
      status: 'enough', short: null,
    })
  })

  it('says partial and reports exactly the shortfall', () => {
    expect(compareQuantity(qty(500, 'g'), qty(300, 'g'), NO_CONVERSION)).toMatchObject({
      status: 'partial',
      short: { amount: 200, unit: 'g' },
    })
  })

  it('says missing with the whole need when there is no pantry row', () => {
    expect(compareQuantity(qty(300, 'g'), null, NO_CONVERSION)).toMatchObject({
      status: 'missing',
      reason: 'not-in-pantry',
      short: { amount: 300, unit: 'g' },
    })
  })

  it('says missing when the row exists but is empty', () => {
    expect(compareQuantity(qty(300, 'g'), qty(0, 'g'), NO_CONVERSION)).toMatchObject({
      status: 'missing', short: { amount: 300, unit: 'g' },
    })
  })

  it('converts across units within a family', () => {
    expect(compareQuantity(qty(300, 'g'), qty(0.5, 'kg'), NO_CONVERSION).status).toBe('enough')
    expect(compareQuantity(qty(300, 'g'), qty(0.2, 'kg'), NO_CONVERSION)).toMatchObject({
      status: 'partial', short: { amount: 100, unit: 'g' },
    })
  })
})

describe('crossing families', () => {
  it('answers when the ingredient carries the data', () => {
    // 4 carrots at 80 g is 320 g — enough for a 300 g need.
    expect(compareQuantity(qty(300, 'g'), qty(4, 'pcs'), CARROT).status).toBe('enough')
    expect(compareQuantity(qty(300, 'g'), qty(2, 'pcs'), CARROT)).toMatchObject({
      status: 'partial', short: { amount: 140, unit: 'g' },
    })
  })

  it('says unknown rather than guessing when it does not', () => {
    expect(compareQuantity(qty(300, 'g'), qty(2, 'pcs'), NO_CONVERSION)).toMatchObject({
      status: 'unknown', reason: 'no-conversion', short: null,
    })
  })
})

describe('vague amounts', () => {
  it('treats a vague need with any stock as enough', () => {
    // "salt q.b." and there is salt: you have salt.
    expect(compareQuantity(qty(null, 'qb'), qty(200, 'g'), NO_CONVERSION).status).toBe('enough')
    expect(compareQuantity(qty(null, 'qb'), qty(null, 'qb'), NO_CONVERSION).status).toBe('enough')
  })

  it('treats a vague need with no stock as missing', () => {
    expect(compareQuantity(qty(null, 'qb'), null, NO_CONVERSION)).toMatchObject({
      status: 'missing', reason: 'not-in-pantry', short: null,
    })
    expect(compareQuantity(qty(null, 'qb'), qty(0, 'g'), NO_CONVERSION).status).toBe('missing')
  })

  it('declines to judge a concrete need against vague stock', () => {
    // The row literally says "some pasta". It does not cover 300 g.
    expect(compareQuantity(qty(300, 'g'), qty(null, 'qb'), NO_CONVERSION)).toMatchObject({
      status: 'unknown', reason: 'vague-have',
    })
  })
})

describe('staples', () => {
  it('counts a declared staple as present with no pantry row', () => {
    expect(compareQuantity(qty(1, 'tsp'), null, NO_CONVERSION, { staple: true })).toMatchObject({
      status: 'enough', reason: 'staple',
    })
  })

  it('still measures a staple that does have a row', () => {
    expect(compareQuantity(qty(300, 'g'), qty(100, 'g'), NO_CONVERSION, { staple: true }).status).toBe('partial')
  })
})

describe('bad data', () => {
  it('reports an unrecognised unit rather than throwing', () => {
    expect(compareQuantity({ amount: 2, unit: 'cucchiaio' as never }, qty(300, 'g'), NO_CONVERSION)).toMatchObject({
      status: 'unknown', reason: 'unknown-unit',
    })
    expect(compareQuantity(qty(300, 'g'), { amount: 2, unit: 'handful' as never }, NO_CONVERSION)).toMatchObject({
      status: 'unknown', reason: 'unknown-unit',
    })
  })
})

describe('float drift', () => {
  it('does not report a shortfall of three micrograms', () => {
    expect(compareQuantity(qty(0.3, 'kg'), qty(0.1 + 0.2, 'kg'), NO_CONVERSION).status).toBe('enough')
  })
})
