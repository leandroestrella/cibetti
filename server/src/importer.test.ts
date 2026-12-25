import { expect, it } from 'vitest'
import { extractRecipeSource, readRecipePage } from './importer.ts'

const ld = (json: string) => `<html><head><script type="application/ld+json">${json}</script></head><body><p>hi</p></body></html>`

it('finds Recipe data alone, in a list or in a graph', () => {
  for (const json of ['{"@type":"Recipe","name":"a"}', '[{"@type":"Person"},{"@type":"Recipe","name":"a"}]', '{"@graph":[{"@type":["Thing","Recipe"],"name":"a"}]}']) {
    const { kind, source } = extractRecipeSource(ld(json))
    expect([kind, JSON.parse(source).name]).toEqual(['recipe-data', 'a'])
  }
})

it('reads Recipe data with a raw line break in a value, as sites write it', () => {
  expect(extractRecipeSource(ld('{"@type":"Recipe","name":"a\nb"}')).source).toContain('a b')
})

it('falls back to the text, lists kept as lines, entities as letters', () => {
  const page = '<head><title>no</title></head><h1>Caff&egrave; &amp; latte</h1><ul><li>1&frac12; dl</li><li>&#241;am</li></ul><script>no()</script>'
  expect(extractRecipeSource(page)).toEqual({ source: 'Caffè & latte\n- 1½ dl\n- ñam', kind: 'page-text', imageUrl: '' })
})

it('takes the photo from the data in any shape, or the share photo', () => {
  const share = '<meta property="og:image" content="https://x.example/s.jpg?a=1&amp;b=2">'
  for (const image of ['"https://x.example/r.jpg"', '["https://x.example/r.jpg"]', '{"url":"https://x.example/r.jpg"}']) {
    expect(extractRecipeSource(share + ld(`{"@type":"Recipe","image":${image}}`)).imageUrl).toBe('https://x.example/r.jpg')
  }
  expect(extractRecipeSource(share + ld('{"@type":"Recipe"}')).imageUrl).toBe('https://x.example/s.jpg?a=1&b=2')
})

it('cuts a long source', () => expect(extractRecipeSource('a'.repeat(30_000)).source).toHaveLength(20_000))

it('reads a page in the alphabet it says it is in', async () => {
  const latin = (async () => new Response(Buffer.from('<p>rag\xf9</p>', 'latin1'), { headers: { 'content-type': 'text/html; charset=iso-8859-1' } })) as unknown as typeof fetch
  expect((await readRecipePage('https://x.example/a', latin)).source).toBe('ragù')
})
