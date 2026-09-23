import { describe, expect, it } from 'vitest'
import { MOCK_INGREDIENTS, MOCK_LISTS, MOCK_RECIPES } from '@/api/mock'
import { buildImportPrompt, extractJsonObject, parseImportReply, promptToCopy, SOURCE_MARKER, withImport } from './recipeImport'

const RECIPE = {
  title: 'Pasta e ceci',
  language: 'it',
  servings: '4',
  prepMin: 10,
  cookMin: '30 min',
  restMin: 0,
  course: 'Primi',
  cuisine: 'italian',
  tags: ['vegetarian', 'not a tag we have', 'Vegetariano', 'veloce'],
  summary: 'Comfort in a bowl.',
  imageUrl: 'https://example.com/ceci.jpg',
  ingredients: ['Per il soffritto:', '1 cipolla, tritata', '2 spicchi di aglio', 'Per la pasta:', '200 g ditalini'],
  steps: ['1. Soffriggi la cipolla 5 min.', 'Aggiungi i ceci\ne cuoci 20 minuti.'],
}

describe('buildImportPrompt', () => {
  it('asks for JSON, lists the kitchen, and has one place for the source', () => {
    const prompt = buildImportPrompt(MOCK_INGREDIENTS, MOCK_LISTS)
    expect(prompt.user.split(SOURCE_MARKER)).toHaveLength(2)
    expect(prompt.user).toContain(`Cuisines: ${MOCK_LISTS.cuisines.join(', ')}`)
    const onion = MOCK_INGREDIENTS.find((i) => i.id === 'onion')!
    expect(prompt.user).toContain(`${onion.names.en} / ${onion.names.it} / ${onion.names.es}`)
    expect(prompt.system).toMatch(/rather than guess/)
  })

  it('makes one text to copy, with the source in it', () => {
    const text = promptToCopy({ system: 'S', user: `U\n<<<\n${SOURCE_MARKER}\n>>>` }, '  pasta $& ceci \n')
    expect(text).toBe('S\n\nU\n<<<\npasta $& ceci\n>>>')
  })
})

describe('extractJsonObject: a forgiving reading', () => {
  it('takes bare JSON, a fenced block, or JSON wrapped in chatter', () => {
    expect(extractJsonObject('{"title":"a"}')).toEqual({ title: 'a' })
    expect(extractJsonObject('```json\n{"title":"b"}\n```')).toEqual({ title: 'b' })
    expect(extractJsonObject('Sure! Here you go:\n{"title":"c"}\nEnjoy!')).toEqual({ title: 'c' })
    expect(extractJsonObject('Here:\n```\n{"title":"d"}\n```\nanything else?')).toEqual({ title: 'd' })
  })

  it('finds nothing in prose, a list, or broken JSON', () => {
    expect(extractJsonObject('no recipe here')).toBeNull()
    expect(extractJsonObject('[1, 2]')).toBeNull()
    expect(extractJsonObject('{"title": ')).toBeNull()
  })
})

describe('parseImportReply', () => {
  it('reads every field, keeping only courses, cuisines and tags the kitchen has', () => {
    const out = parseImportReply(`Sure!\n${JSON.stringify(RECIPE)}`, MOCK_LISTS)
    expect(out.fields).toEqual({
      title: 'Pasta e ceci', language: 'it', servings: 4, prepMin: 10, cookMin: 30,
      course: 'primi',
      cuisine: 'italian', tags: ['vegetarian', 'quick'], summary: 'Comfort in a bowl.', imageUrl: 'https://example.com/ceci.jpg',
    })
  })

  it('turns headings into groups and keeps a comma inside its line', () => {
    const out = parseImportReply(JSON.stringify(RECIPE), MOCK_LISTS)
    expect(out.lines).toEqual([
      { text: '1 cipolla, tritata', group: 'Per il soffritto' },
      { text: '2 spicchi di aglio', group: 'Per il soffritto' },
      { text: '200 g ditalini', group: 'Per la pasta' },
    ])
    expect(parseImportReply('{"ingredients":["2 onions, finely chopped"]}', MOCK_LISTS).lines)
      .toEqual([{ text: '2 onions, finely chopped', group: '' }])
  })

  it('reads a line with no amount as to taste, in the recipe language', () => {
    const reply = (language: string, ingredients: string[]) => JSON.stringify({ title: 'x', language, ingredients })
    expect(parseImportReply(reply('it', ['burro', 'sale q.b.', '2 uova', 'prezzemolo, tritato']), MOCK_LISTS).lines.map((l) => l.text))
      .toEqual(['burro q.b.', 'sale q.b.', '2 uova', 'prezzemolo q.b., tritato'])
    expect(parseImportReply(reply('en', ['butter']), MOCK_LISTS).lines[0].text).toBe('butter to taste')
    expect(parseImportReply(reply('es', ['sal']), MOCK_LISTS).lines[0].text).toBe('sal al gusto')
    // A marker in another language is rewritten in the recipe's.
    expect(parseImportReply(reply('it', ['sale to taste', 'pepe al gusto']), MOCK_LISTS).lines.map((l) => l.text))
      .toEqual(['sale q.b.', 'pepe q.b.'])
    // With no language to write the marker in, the line is left as it came.
    expect(parseImportReply(JSON.stringify({ title: 'x', ingredients: ['burro'] }), MOCK_LISTS).lines[0].text).toBe('burro')
  })

  it('keeps each step whole, drops its numbering and fills its minutes', () => {
    expect(parseImportReply(JSON.stringify(RECIPE), MOCK_LISTS).steps).toEqual([
      { text: 'Soffriggi la cipolla 5 min.', group: '', minutes: 5 },
      { text: 'Aggiungi i ceci e cuoci 20 minuti.', group: '', minutes: 20 },
    ])
  })

  it('leaves out what is missing or not usable', () => {
    const out = parseImportReply('{"title":"x","language":"fr","servings":"some","imageUrl":"ceci.jpg","course":"brunch"}', MOCK_LISTS)
    expect(out).toEqual({ fields: { title: 'x' }, lines: [], steps: [] })
    expect(parseImportReply('{"title":"x","course":"Postres"}', MOCK_LISTS).fields.course).toBe('dolci')
  })

  it('refuses a reply with no JSON, or JSON with no recipe in it', () => {
    expect(() => parseImportReply('I cannot read that page.', MOCK_LISTS)).toThrow('no-json')
    expect(() => parseImportReply('{"note":"nothing"}', MOCK_LISTS)).toThrow('no-recipe')
  })
})

describe('withImport', () => {
  const imported = parseImportReply(JSON.stringify(RECIPE), MOCK_LISTS)
  const blank = { ...MOCK_RECIPES[0], title: '', servings: 2, tags: [], summary: '', imageUrl: '', source: '', sourceUrl: '', prepMin: null, cookMin: null, restMin: null, course: '', cuisine: '' }

  it('gives a new recipe every imported field, and the site and link it came from', () => {
    const card = withImport(blank, { imported, sourceUrl: 'https://www.example.it/pasta-e-ceci' }, false)
    expect(card).toMatchObject({
      title: 'Pasta e ceci', servings: 4, prepMin: 10, cookMin: 30, course: 'primi', tags: ['vegetarian', 'quick'],
      imageUrl: 'https://example.com/ceci.jpg', source: 'example.it', sourceUrl: 'https://www.example.it/pasta-e-ceci',
    })
  })

  it('lets a bookmark keep what it already has', () => {
    const bookmark = { ...blank, title: 'Ceci della nonna', imageUrl: 'https://mine.example/ceci.jpg', servings: 0, sourceUrl: 'https://example.it/c', source: 'nonna' }
    const card = withImport(bookmark, { imported, sourceUrl: 'https://example.it/c' }, true)
    expect(card).toMatchObject({ title: 'Ceci della nonna', imageUrl: 'https://mine.example/ceci.jpg', servings: 4, source: 'nonna', summary: 'Comfort in a bowl.' })
  })
})
