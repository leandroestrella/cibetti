/**
 * Tests for the sheet's columns (run with `npm test`): every mapping goes by
 * header name, whatever the order and whatever columns were added by hand.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const s = require('./sheets.js')

const CATEGORY_TO_AISLE = { vegetables: 'produce', dairy: 'dairy', meat: 'butcher' }
test('cellsToRow aligns to the headers and preserves columns it does not own', () => {
  const headers = ['Hand-added', 'ID', 'Title']
  const row = s.cellsToRow({ ID: 'X', Title: 'new' }, headers, ['keep me', 'X', 'old'])
  assert.deepEqual(row, ['keep me', 'X', 'new'])
  assert.deepEqual(s.cellsToRow({ ID: 'X' }, headers), ['', 'X', ''])
})

test('deriveAisle comes from the category, never from a stored cell', () => {
  assert.equal(s.deriveAisle('vegetables', CATEGORY_TO_AISLE), 'produce')
  assert.equal(s.deriveAisle('unknown', CATEGORY_TO_AISLE), '')
  assert.equal(s.deriveAisle('toString', CATEGORY_TO_AISLE), '')
  assert.equal(s.deriveAisle('', CATEGORY_TO_AISLE), '')
})

test('every tab has a column contract and COLUMNS has no duplicate headers per tab', () => {
  for (const tab of s.TABS) {
    const cols = Object.values(s.COLUMNS[tab])
    assert.ok(cols.length > 0, tab)
    assert.equal(new Set(cols).size, cols.length, tab)
  }
})
