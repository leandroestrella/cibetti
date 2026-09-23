import { describe, expect, it } from 'vitest'
import { formatQuantityText, parseQuantityText, resolveUnitToken } from './parse'

/** Terser assertions: the four fields that matter for matching. */
const p = (s: string, lang?: 'en' | 'it' | 'es') => {
  const r = parseQuantityText(s, lang)
  return { amount: r.amount, unit: r.unit, name: r.name, note: r.prepNote, conf: r.confidence }
}

describe('leading quantities', () => {
  it('reads a number, a unit and a name', () => {
    expect(p('300 g pasta')).toMatchObject({ amount: 300, unit: 'g', name: 'pasta', conf: 'exact' })
    expect(p('300g pasta')).toMatchObject({ amount: 300, unit: 'g', name: 'pasta' })
    expect(p('1.5 kg potatoes')).toMatchObject({ amount: 1.5, unit: 'kg', name: 'potatoes' })
  })

  it('treats a bare number as a count', () => {
    expect(p('2 carrots')).toMatchObject({ amount: 2, unit: 'pcs', name: 'carrots', conf: 'exact' })
    expect(p('2 carote')).toMatchObject({ amount: 2, unit: 'pcs', name: 'carote' })
  })

  it('drops the connector so the name is just the ingredient', () => {
    expect(p('1 cucchiaio di olio')).toMatchObject({ amount: 1, unit: 'tbsp', name: 'olio' })
    expect(p('2 cucharadas de aceite')).toMatchObject({ amount: 2, unit: 'tbsp', name: 'aceite' })
    expect(p('200 g of flour')).toMatchObject({ amount: 200, unit: 'g', name: 'flour' })
  })
})

describe('numbers', () => {
  it('reads unicode fractions', () => {
    expect(p('½ tazza di zucchero')).toMatchObject({ amount: 0.5, unit: 'cup', name: 'zucchero' })
    expect(p('¾ cup milk')).toMatchObject({ amount: 0.75, unit: 'cup', name: 'milk' })
  })

  it('does not read 1½ as eleven halves', () => {
    // NFKC turns "1½" into "11⁄2" if the fraction is not expanded first.
    expect(p('1½ cups flour')).toMatchObject({ amount: 1.5, unit: 'cup', name: 'flour' })
  })

  it('reads mixed and plain fractions', () => {
    expect(p('1 1/2 cups flour')).toMatchObject({ amount: 1.5, unit: 'cup', name: 'flour' })
    expect(p('3/4 cup milk')).toMatchObject({ amount: 0.75, unit: 'cup' })
  })

  it('reads a comma as a decimal separator between digits', () => {
    expect(p('1,5 l latte')).toMatchObject({ amount: 1.5, unit: 'l', name: 'latte' })
  })

  it('does not mistake a list comma for a decimal', () => {
    expect(p('sale, pepe')).toMatchObject({ name: 'sale', note: 'pepe' })
  })
})

describe('ranges', () => {
  it('takes the upper bound — under-buying is the worse failure', () => {
    expect(p('2-3 cipolle')).toMatchObject({ amount: 3, unit: 'pcs', name: 'cipolle', conf: 'range' })
    expect(p('2 a 3 dientes de ajo')).toMatchObject({ amount: 3, unit: 'pcs', conf: 'range' })
    expect(p('1 to 2 tbsp oil')).toMatchObject({ amount: 2, unit: 'tbsp', conf: 'range' })
  })

  it('keeps the original wording available', () => {
    expect(parseQuantityText('2-3 cipolle').raw).toBe('2-3 cipolle')
  })

  it('does not treat a hyphenated name as a range', () => {
    expect(p('1 kg pomodori san-marzano')).toMatchObject({ amount: 1, unit: 'kg', conf: 'exact' })
  })
})

describe('vague amounts', () => {
  it('reads the trailing markers in all three languages', () => {
    expect(p('olio q.b.')).toMatchObject({ amount: null, unit: 'qb', name: 'olio' })
    expect(p('sale qb')).toMatchObject({ amount: null, unit: 'qb', name: 'sale' })
    expect(p('salt to taste')).toMatchObject({ amount: null, unit: 'qb', name: 'salt' })
    expect(p('sal al gusto')).toMatchObject({ amount: null, unit: 'qb', name: 'sal' })
  })

  it('reads a to-taste marker set off by a comma as the quantity, not a note', () => {
    expect(p('pepe, q.b.')).toMatchObject({ amount: null, unit: 'qb', name: 'pepe', note: '' })
    expect(p('sale fino, a piacere')).toMatchObject({ amount: null, unit: 'qb', name: 'sale fino', note: '' })
    expect(p('salt, to taste')).toMatchObject({ amount: null, unit: 'qb', name: 'salt' })
    expect(p('sal, a gusto')).toMatchObject({ amount: null, unit: 'qb', name: 'sal' })
    expect(p('prezzemolo, tritato, q.b.')).toMatchObject({ amount: null, unit: 'qb', name: 'prezzemolo', note: 'tritato' })
    // With an amount of its own, the marker stays what it was: a note.
    expect(p('2 cipolle, q.b.')).toMatchObject({ amount: 2, unit: 'pcs', name: 'cipolle', note: 'q.b.' })
  })

  it('reads a pinch as a real, tiny amount', () => {
    expect(p('1 pizzico di sale')).toMatchObject({ amount: 1, unit: 'pinch', name: 'sale' })
    expect(p('a pinch of salt')).toMatchObject({ unit: 'pinch', name: 'salt' })
  })
})

describe('prep notes', () => {
  it('splits a comma tail off the name so matching still works', () => {
    expect(p('2 cipolle, tritate finemente')).toMatchObject({
      amount: 2, unit: 'pcs', name: 'cipolle', note: 'tritate finemente',
    })
  })

  it('splits a trailing parenthetical', () => {
    expect(p('400 g pomodori (pelati)')).toMatchObject({
      amount: 400, unit: 'g', name: 'pomodori', note: 'pelati',
    })
  })
})

describe('trailing quantities', () => {
  it('reads "pasta 300 g"', () => {
    expect(p('pasta 300 g')).toMatchObject({ amount: 300, unit: 'g', name: 'pasta' })
  })
})

describe('the implied count', () => {
  it('assumes one, and flags the assumption', () => {
    expect(p('parmigiano')).toMatchObject({ amount: 1, unit: 'pcs', name: 'parmigiano', conf: 'implied-count' })
  })

  it('keeps an article that is not introducing a unit', () => {
    // "una cipolla" is one onion, not a unit named "cipolla".
    expect(p('una cipolla')).toMatchObject({ amount: 1, unit: 'pcs', name: 'una cipolla', conf: 'implied-count' })
  })

  it('reports nothing at all as unparsed', () => {
    expect(p('')).toMatchObject({ amount: null, unit: null, conf: 'unparsed' })
    expect(p('   ---  ')).toMatchObject({ conf: 'unparsed' })
  })
})

describe('the l’ trap', () => {
  it('does not read italian’s article as litres', () => {
    // "1 l'oliva" must not become one litre of "oliva".
    expect(p("1 l'oliva")).toMatchObject({ amount: 1, unit: 'pcs' })
    // ...while a real litre still parses.
    expect(p('1 l latte')).toMatchObject({ amount: 1, unit: 'l', name: 'latte' })
  })
})

describe('oz vs fl oz', () => {
  it('keeps them apart', () => {
    expect(p('1 oz butter')).toMatchObject({ amount: 1, unit: 'oz' })
    expect(p('1 fl oz milk')).toMatchObject({ amount: 1, unit: 'floz' })
    expect(p('8 fluid ounces water')).toMatchObject({ amount: 8, unit: 'floz' })
    expect(p('8 ounces water')).toMatchObject({ amount: 8, unit: 'oz' })
  })
})

describe('resolveUnitToken', () => {
  it('shares cda across italian and spanish because they agree', () => {
    expect(resolveUnitToken('cda')).toBe('tbsp')
    expect(resolveUnitToken('cda', 'it')).toBe('tbsp')
    expect(resolveUnitToken('cda', 'es')).toBe('tbsp')
  })

  it('prefers symbols over words', () => {
    expect(resolveUnitToken('g')).toBe('g')
    expect(resolveUnitToken('kg')).toBe('kg')
  })

  it('resolves per-language words', () => {
    expect(resolveUnitToken('cucchiaio')).toBe('tbsp')
    expect(resolveUnitToken('cucharadita')).toBe('tsp')
    expect(resolveUnitToken('tablespoon')).toBe('tbsp')
    expect(resolveUnitToken('spicchio')).toBe('pcs')
    expect(resolveUnitToken('diente')).toBe('pcs')
  })

  it('returns null for a non-unit', () => {
    expect(resolveUnitToken('carote')).toBeNull()
  })
})

describe('formatQuantityText', () => {
  it('writes a line back out per language', () => {
    const parsed = parseQuantityText('1 tbsp olive oil')
    expect(formatQuantityText(parsed, 'en')).toBe('1 tbsp olive oil')
    expect(formatQuantityText(parsed, 'it')).toBe('1 cucchiaio olive oil')
    expect(formatQuantityText(parsed, 'es')).toBe('1 cucharada olive oil')
  })

  it('renders a count as a bare number', () => {
    expect(formatQuantityText(parseQuantityText('2 carote'), 'it')).toBe('2 carote')
  })

  it('renders a vague amount as its marker', () => {
    expect(formatQuantityText(parseQuantityText('olio q.b.'), 'it')).toBe('olio q.b.')
    expect(formatQuantityText(parseQuantityText('olio q.b.'), 'en')).toBe('olio to taste')
  })

  it('keeps the prep note', () => {
    expect(formatQuantityText(parseQuantityText('2 cipolle, tritate'), 'it')).toBe('2 cipolle, tritate')
    // A to-taste line keeps its note too, so reopening it in the editor loses nothing.
    expect(formatQuantityText(parseQuantityText('prezzemolo q.b., tritato', 'it'), 'it')).toBe('prezzemolo q.b., tritato')
  })
})
