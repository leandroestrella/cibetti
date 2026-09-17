import { describe, expect, it } from 'vitest'
import { formatClock, formatMinutes, formatParts, formatQuantity, formatQuantityWithName, todayIso } from './format'
import { qty } from './units'

describe('formatQuantity', () => {
  it('writes a mass with its unit', () => {
    expect(formatQuantity(qty(300, 'g'), 'en')).toBe('300 g')
    expect(formatQuantity(qty(1500, 'g'), 'en')).toBe('1.5 kg')
  })

  it('writes a count as a bare number', () => {
    expect(formatQuantity(qty(2, 'pcs'), 'en')).toBe('2')
  })

  it('marks a rounded value as approximate', () => {
    // A recipe for 4 scaled to 6 gives 1.5 onions; 1.6 must not read as exact.
    expect(formatQuantity(qty(1.6, 'pcs'), 'en')).toBe('≈ 1.5')
  })

  it('writes vague amounts in the reader’s language', () => {
    expect(formatQuantity(qty(null, 'qb'), 'it')).toBe('q.b.')
    expect(formatQuantity(qty(null, 'qb'), 'en')).toBe('to taste')
    expect(formatQuantity(qty(null, 'qb'), 'es')).toBe('al gusto')
  })

  it('localises spoons', () => {
    expect(formatQuantity(qty(1, 'tbsp'), 'it')).toBe('1 cucchiaio')
    expect(formatQuantity(qty(1, 'tbsp'), 'es')).toBe('1 cda')
  })
})

describe('formatQuantityWithName', () => {
  it('puts the amount before the name', () => {
    expect(formatQuantityWithName(qty(300, 'g'), 'pasta', 'en')).toBe('300 g pasta')
    expect(formatQuantityWithName(qty(2, 'pcs'), 'carote', 'it')).toBe('2 carote')
  })

  it('puts a vague marker after the name', () => {
    expect(formatQuantityWithName(qty(null, 'qb'), 'sale', 'it')).toBe('sale q.b.')
  })
})

describe('formatParts', () => {
  it('shows unreconcilable parts side by side', () => {
    expect(formatParts([qty(2, 'pcs'), qty(150, 'g')], 'en')).toBe('2 + 150 g')
  })
})

describe('formatMinutes', () => {
  it('reads as a kitchen would say it', () => {
    expect(formatMinutes(45)).toBe('45 min')
    expect(formatMinutes(90)).toBe('1 h 30')
    expect(formatMinutes(120)).toBe('2 h')
  })

  it('says nothing when there is nothing to say', () => {
    expect(formatMinutes(null)).toBe('')
    expect(formatMinutes(0)).toBe('')
  })
})

describe('formatClock', () => {
  it('counts down', () => {
    expect(formatClock(90)).toBe('1:30')
    expect(formatClock(605)).toBe('10:05')
    expect(formatClock(-5)).toBe('0:00')
  })
})

describe('todayIso', () => {
  it('formats the local date, not a UTC shift', () => {
    expect(todayIso(new Date(2026, 7, 23, 23, 30))).toBe('2026-08-23')
  })
})

describe('units and numbers as each language writes them', () => {
  it('uses the plural where the language has one, and leaves abbreviations alone', () => {
    expect(formatQuantity(qty(9, 'tbsp'), 'it')).toBe('9 cucchiai')
    expect(formatQuantity(qty(1, 'tbsp'), 'it')).toBe('1 cucchiaio')
    expect(formatQuantity(qty(2, 'tsp'), 'it')).toBe('2 cucchiaini')
    expect(formatQuantity(qty(2, 'cup'), 'en')).toBe('2 cups')
    expect(formatQuantity(qty(2, 'tbsp'), 'en')).toBe('2 tbsp')
    expect(formatQuantity(qty(3, 'tbsp'), 'es')).toBe('3 cda')
  })

  it('writes decimals with a comma in italian and spanish', () => {
    expect(formatQuantity(qty(1500, 'ml'), 'it')).toBe('1,5 l')
    expect(formatQuantity(qty(1500, 'ml'), 'es')).toBe('1,5 l')
    expect(formatQuantity(qty(1500, 'ml'), 'en')).toBe('1.5 l')
  })
})
