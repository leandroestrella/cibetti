/**
 * Tests for the History diffs in history.js (run with `npm test`).
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadGas } = require('./gas-context.js')

const gas = loadGas()
const plain = (v) => JSON.parse(JSON.stringify(v))

const base = { timestamp: '2026-09-16T10:00:00.000Z', actor: 'Leandro', entity: 'pantry', entityId: 'guanciale', label: 'guanciale' }
const pantry = (extra = {}) => ({
  ingredientId: 'guanciale', item: 'guanciale', qty: { amount: 2, unit: 'pcs' }, location: 'fridge',
  opened: '', bestBefore: '', lastBought: '', lowThreshold: null, needsReview: false, notes: '', ...extra,
})

test('historyText renders quantities, lists and blanks the way a human retypes them', () => {
  assert.equal(gas.historyText({ amount: 300, unit: 'g' }), '300 g')
  assert.equal(gas.historyText({ amount: null, unit: 'qb' }), 'qb')
  assert.equal(gas.historyText(['a', 'b']), 'a, b')
  assert.equal(gas.historyText(null), '')
  assert.equal(gas.historyText(false), 'false')
  assert.equal(gas.historyText({ en: 'onion', it: 'cipolla' }), '{"en":"onion","it":"cipolla"}')
})

test('create lists every non-empty field of the new row', () => {
  const e = plain(gas.historyEntry({ ...base, before: null, after: pantry() }))
  assert.equal(e.action, 'create')
  assert.equal(e.changes, 'item: guanciale; ingredientId: guanciale; qty: 2 pcs; location: fridge; needsReview: false')
  assert.equal(e.actor, 'Leandro')
  assert.equal(e.entity, 'pantry')
})

test('update lists only what changed, before → after', () => {
  const e = plain(gas.historyEntry({ ...base, before: pantry(), after: pantry({ qty: { amount: 1, unit: 'pcs' }, notes: 'one left' }) }))
  assert.equal(e.action, 'update')
  assert.equal(e.changes, 'qty: 2 pcs → 1 pcs; notes:  → one left')
})

test('delete lists the removed row, so it can be retyped', () => {
  const e = plain(gas.historyEntry({ ...base, before: pantry(), after: null }))
  assert.equal(e.action, 'delete')
  assert.equal(e.changes, 'item: guanciale; ingredientId: guanciale; qty: 2 pcs; location: fridge; needsReview: false')
})

test('overwrite says the old row could not be reconciled and keeps the old amount', () => {
  const e = plain(gas.historyEntry({
    ...base, action: 'overwrite', before: pantry(), after: pantry({ qty: { amount: 150, unit: 'g' } }),
  }))
  assert.equal(e.action, 'overwrite')
  assert.equal(e.changes, 'units could not be reconciled, old row replaced; qty: 2 pcs → 150 g')
})

test('a write that changes nothing logs nothing', () => {
  assert.equal(gas.historyEntry({ ...base, before: pantry(), after: pantry() }), null)
})

test('an entity without logged fields is a programming error', () => {
  assert.throws(() => gas.historyEntry({ ...base, entity: 'fridge', before: null, after: {} }), /no history fields/)
})
