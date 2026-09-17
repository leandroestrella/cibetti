import { describe, expect, it } from 'vitest'
import { MOCK_INGREDIENTS } from '@/api/mock'
import { buildIngredientIndex } from './ingredients'
import { durationMinutes, lineFromText, lineToText, splitIngredientList, suggestTimer } from './recipeDraft'

const index = buildIngredientIndex(MOCK_INGREDIENTS)

describe('splitIngredientList: a pasted list', () => {
  it('drops bullets and numbering, skips blanks, keeps headings as groups', () => {
    const pasted = [
      'Per il ragù:',
      '- 300 g di carne macinata',
      '• 1 cipolla, tritata',
      '',
      '2) 400 ml passata',
      'Per servire:',
      '* parmigiano q.b.',
      '1. 50 g burro',
    ].join('\n')
    expect(splitIngredientList(pasted)).toEqual([
      { text: '300 g di carne macinata', group: 'Per il ragù' },
      { text: '1 cipolla, tritata', group: 'Per il ragù' },
      { text: '400 ml passata', group: 'Per il ragù' },
      { text: 'parmigiano q.b.', group: 'Per servire' },
      { text: '50 g burro', group: 'Per servire' },
    ])
  })

  it('handles Windows line endings and an empty paste', () => {
    expect(splitIngredientList('2 eggs\r\n100 g flour\r\n')).toEqual([
      { text: '2 eggs', group: '' }, { text: '100 g flour', group: '' },
    ])
    expect(splitIngredientList('')).toEqual([])
  })

  it('splits a single line at its commas, keeping decimal commas', () => {
    expect(splitIngredientList('1,5 kg farina, 2 uova, sale q.b.')).toEqual([
      { text: '1,5 kg farina', group: '' }, { text: '2 uova', group: '' }, { text: 'sale q.b.', group: '' },
    ])
  })

  it('does not mistake a line with a quantity for a heading', () => {
    expect(splitIngredientList('Ratio 1:2 rice to water')).toEqual([{ text: 'Ratio 1:2 rice to water', group: '' }])
  })
})

describe('lineFromText / lineToText', () => {
  it('parses a line in the recipe language and links an exact catalog name', () => {
    const { line, parsed } = lineFromText('2 cipolle, tritate finemente', 'it', index, { recipeId: 'PRI-X-001', sort: 3 })
    expect(line).toMatchObject({
      lineId: 'PRI-X-001#3', ingredientId: null, item: 'cipolle', qty: { amount: 2, unit: 'pcs' }, prepNote: 'tritate finemente',
    })
    expect(parsed.confidence).toBe('exact')
    expect(lineFromText('1 cipolla', 'it', index).line.ingredientId).toBe('onion')
  })

  it('keeps an unknown name as an ad-hoc line and reports implied counts and ranges', () => {
    expect(lineFromText('150 g nduja', 'it', index).line.ingredientId).toBeNull()
    expect(lineFromText('uova', 'it', index).parsed.confidence).toBe('implied-count')
    const range = lineFromText('2-3 carote', 'it', index)
    expect(range.parsed.confidence).toBe('range')
    expect(range.line.qty).toEqual({ amount: 3, unit: 'pcs' })
  })

  it('round-trips through the edit field', () => {
    for (const text of ['300 g pasta', '2 cipolle, tritate', 'sale q.b.']) {
      const { line } = lineFromText(text, 'it', index)
      const again = lineFromText(lineToText(line, 'it'), 'it', index).line
      expect(again.qty, text).toEqual(line.qty)
      expect(again.item, text).toBe(line.item)
      expect(again.prepNote, text).toBe(line.prepNote)
    }
  })
})

describe('steps: durations and timers', () => {
  it('reads minutes and hours in three languages, taking the upper bound of a range', () => {
    expect(durationMinutes('simmer 20 min')).toBe(20)
    expect(durationMinutes('cuoci per 15 minuti')).toBe(15)
    expect(durationMinutes('hornear 1 hora')).toBe(60)
    expect(durationMinutes('rest 1-2 h in the fridge')).toBe(120)
    expect(durationMinutes('bake 1,5 hours')).toBe(90)
    expect(durationMinutes('season to taste')).toBeNull()
    expect(durationMinutes('add 2 eggs')).toBeNull()
  })

  it('suggests a timer for a real duration, not for an estimate', () => {
    expect(suggestTimer('simmer 20 min')).toBe(true)
    expect(suggestTimer('chop the onions ~5 min')).toBe(false)
    expect(suggestTimer('trita la cipolla, circa 5 minuti')).toBe(false)
    expect(suggestTimer('stir')).toBe(false)
  })
})
