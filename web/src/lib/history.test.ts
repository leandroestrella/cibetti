import { describe, expect, it } from 'vitest'
import { historyEntry, historyText, OVERWRITE_NOTE, parseChanges, quantityFromHistory } from './history'

const base = { timestamp: '2026-09-16T10:00:00.000Z', actor: 'you', entity: 'pantry' as const, entityId: 'guanciale', label: 'guanciale' }
const row = (extra: object = {}) => ({
  ingredientId: 'guanciale', item: 'guanciale', qty: { amount: 2, unit: 'pcs' }, location: 'fridge',
  opened: '', bestBefore: '', lastBought: '', lowThreshold: null, needsReview: false, notes: '', ...extra,
})

describe('the History format, shared with the backend', () => {
  // These strings are exactly what apps-script/history.test.js expects for the same inputs.
  it('writes create, update, delete and overwrite like the backend does', () => {
    expect(historyEntry({ ...base, before: null, after: row() })?.changes)
      .toBe('item: guanciale; ingredientId: guanciale; qty: 2 pcs; location: fridge; needsReview: false')
    expect(historyEntry({ ...base, before: row(), after: row({ qty: { amount: 1, unit: 'pcs' }, notes: 'one left' }) })?.changes)
      .toBe('qty: 2 pcs → 1 pcs; notes:  → one left')
    expect(historyEntry({ ...base, before: row(), after: null })?.action).toBe('delete')
    expect(historyEntry({ ...base, action: 'overwrite', before: row(), after: row({ qty: { amount: 150, unit: 'g' } }) })?.changes)
      .toBe(`${OVERWRITE_NOTE}; qty: 2 pcs → 150 g`)
    expect(historyEntry({ ...base, before: row(), after: row() })).toBeNull()
    expect(historyText({ amount: null, unit: 'qb' })).toBe('qb')
  })

  it('reads a diff back into fields', () => {
    expect(parseChanges('qty: 2 pcs → 1 pcs; notes:  → one left', 'update')).toEqual({
      overwrite: false,
      parts: [{ field: 'qty', before: '2 pcs', after: '1 pcs' }, { field: 'notes', before: '', after: 'one left' }],
    })
    expect(parseChanges(`${OVERWRITE_NOTE}; qty: 2 pcs → 150 g`, 'overwrite')).toEqual({
      overwrite: true, parts: [{ field: 'qty', before: '2 pcs', after: '150 g' }],
    })
    expect(parseChanges('item: pane; qty: 200 g', 'delete').parts).toEqual([
      { field: 'item', before: 'pane', after: null }, { field: 'qty', before: '200 g', after: null },
    ])
    expect(parseChanges('item: sale; qty: 1 kg', 'create').parts[1]).toEqual({ field: 'qty', before: null, after: '1 kg' })
    // A value containing "; " followed by lowercase prose stays whole.
    expect(parseChanges('notes: salt; then pepper', 'create').parts).toEqual([{ field: 'notes', before: null, after: 'salt; then pepper' }])
  })

  it('recognises quantities in a diff, and only real unit codes', () => {
    expect(quantityFromHistory('300 g')).toEqual({ amount: 300, unit: 'g' })
    expect(quantityFromHistory('qb')).toEqual({ amount: null, unit: 'qb' })
    expect(quantityFromHistory('0.8 kg')).toEqual({ amount: 0.8, unit: 'kg' })
    expect(quantityFromHistory('fridge')).toBeNull()
    expect(quantityFromHistory('2 carrots')).toBeNull()
    expect(quantityFromHistory(null)).toBeNull()
  })
})
