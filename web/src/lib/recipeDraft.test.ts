import { describe, expect, it } from 'vitest'
import { MOCK_INGREDIENTS } from '@/api/mock'
import { buildIngredientIndex } from './ingredients'
import { durationMinutes, lineFromText, lineToText, splitIngredientList, splitStepList, suggestTimer } from './recipeDraft'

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

describe('splitStepList: a pasted method', () => {
  it('makes one step per line, dropping numbering and bullets in all three languages', () => {
    const pasted = [
      '1. Chop the onions.',
      '',
      '2) Fry them 10 min.',
      'Step 3: Add the passata.',
      'Passo 4 - Cuoci 20 minuti.',
      'Paso 5. Servir.',
      '- Taste.',
      '• Enjoy.',
    ].join('\n')
    expect(splitStepList(pasted).map((s) => s.text)).toEqual([
      'Chop the onions.', 'Fry them 10 min.', 'Add the passata.', 'Cuoci 20 minuti.', 'Servir.', 'Taste.', 'Enjoy.',
    ])
  })

  it('keeps a heading as the group of the steps under it', () => {
    expect(splitStepList('For the sauce:\nFry the onion.\nAdd tomato.\nPer servire:\nGrate cheese.')).toEqual([
      { text: 'Fry the onion.', group: 'For the sauce', minutes: null },
      { text: 'Add tomato.', group: 'For the sauce', minutes: null },
      { text: 'Grate cheese.', group: 'Per servire', minutes: null },
    ])
  })

  it('fills minutes from a duration in the text, as when typed', () => {
    expect(splitStepList('Simmer 20 min\nRest 1-2 h\nChop ~5 min').map((s) => s.minutes)).toEqual([20, 120, 5])
  })

  it('leaves a single paragraph as one step, and a decimal at the start alone', () => {
    expect(splitStepList('Mix everything. Bake it. Serve.')).toEqual([{ text: 'Mix everything. Bake it. Serve.', group: '', minutes: null }])
    expect(splitStepList('1.5 kg of flour goes in first')[0].text).toBe('1.5 kg of flour goes in first')
  })

  it('handles Windows line endings, a bare step label and an empty paste', () => {
    expect(splitStepList('Boil water\r\nStep 2:\r\nAdd pasta\r\n').map((s) => s.text)).toEqual(['Boil water', 'Add pasta'])
    expect(splitStepList('')).toEqual([])
  })
})
