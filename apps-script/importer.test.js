/**
 * Tests for importer.js (run with `npm test`): a recipe page's source, and the
 * two gated import actions, with a fake web and a fake model.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadGas } = require('./gas-context.js')
const { buildExampleTabs } = require('./record-fixtures.js')

const gas = loadGas()
const plain = (v) => JSON.parse(JSON.stringify(v))

const CLIENT = 'client-123.apps.googleusercontent.com'
const NOW = new Date('2026-09-23T10:00:00.000Z')

const RECIPE_LD = { '@context': 'https://schema.org', '@type': 'Recipe', name: 'Pasta e ceci', recipeIngredient: ['200 g ceci'], recipeInstructions: [{ '@type': 'HowToStep', text: 'Cuoci.' }] }
const pageWith = (head, body) => `<html><head>${head}</head><body>${body}</body></html>`

/** A signed-in world with a fake web (`pages`) and a model that echoes what it was asked. */
function world(pages = {}) {
  const { tabs } = buildExampleTabs(gas)
  const header = plain(gas.headersFor('Users'))
  tabs.Users = [header, plain(gas.cellsToRow({ Email: 'leandro@example.com', Name: 'Leandro' }, gas.headersFor('Users')))]
  const asked = []
  const fetched = []
  const deps = {
    readTab: (name) => tabs[name] || [],
    writeTab: () => { throw new Error('an import must not write') },
    verifyToken: (t) => (t === 'good' ? { aud: CLIENT, email: 'leandro@example.com', email_verified: 'true', exp: String(NOW.getTime() / 1000 + 600) } : null),
    clientId: CLIENT,
    now: NOW,
    today: '2026-09-23',
    withLock: () => { throw new Error('an import must not take the lock') },
    fetchPage: (url) => { fetched.push(url); return pages[url] || { status: 404, contentType: 'text/html', html: 'not found' } },
    askModel: (system, user) => { asked.push({ system, user }); return '{"title":"ok"}' },
  }
  const post = (body) => plain(gas.handlePost({ idToken: 'good', ...body }, deps))
  return { post, asked, fetched, deps }
}

test('a page with schema.org Recipe data gives that data, found in a list or a @graph', () => {
  const direct = gas.extractRecipeSource(pageWith(`<script type="application/ld+json">${JSON.stringify(RECIPE_LD)}</script>`, '<p>noise</p>'))
  assert.equal(direct.kind, 'recipe-data')
  assert.equal(JSON.parse(direct.source).name, 'Pasta e ceci')

  const graph = { '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage' }, { ...RECIPE_LD, '@type': ['Recipe', 'NewsArticle'] }] }
  const html = pageWith(
    '<script type="application/ld+json">{broken</script>' +
      `<script type='application/ld+json'>${JSON.stringify([{ '@type': 'Organization' }])}</script>` +
      `<script type="application/ld+json">${JSON.stringify(graph)}</script>`,
    '',
  )
  assert.equal(JSON.parse(gas.extractRecipeSource(html).source).name, 'Pasta e ceci')
})

test('a page without it gives its text, lists kept as lines, scripts and entities handled', () => {
  const html = pageWith(
    '<title>t</title><style>p{}</style>',
    '<script>var x = 1</script><h1>Pasta &amp; ceci</h1><ul><li>200&nbsp;g ceci</li><li>1 rametto di rosmarino</li></ul><p>Cuoci&#8230;<br>Servi.</p>',
  )
  const out = gas.extractRecipeSource(html)
  assert.equal(out.kind, 'page-text')
  assert.equal(out.source, 'Pasta & ceci\n- 200 g ceci\n- 1 rametto di rosmarino\nCuoci…\nServi.')
  assert.equal(gas.extractRecipeSource('<html><body><script>app()</script></body></html>').kind, 'empty')
})

test('the Recipe data\'s photo comes back on its own, in any of its shapes', () => {
  const photo = (image) => gas.extractRecipeSource(`<script type="application/ld+json">${JSON.stringify({ ...RECIPE_LD, image })}</script>`).imageUrl
  assert.equal(photo('https://example.com/a.jpg'), 'https://example.com/a.jpg')
  assert.equal(photo(['https://example.com/b.jpg', 'https://example.com/c.jpg']), 'https://example.com/b.jpg')
  assert.equal(photo({ '@type': 'ImageObject', url: 'https://example.com/d.jpg' }), 'https://example.com/d.jpg')
  assert.equal(photo([{ '@type': 'ImageObject', contentUrl: 'https://example.com/e.jpg' }]), 'https://example.com/e.jpg')
  assert.equal(photo('/relative.jpg'), '')
  assert.equal(photo(undefined), '')
  assert.equal(gas.extractRecipeSource('<p>no data</p>').imageUrl, '')
})

test('Recipe data with a raw line break inside a value is still read, as sites write it', () => {
  const broken = JSON.stringify(RECIPE_LD).replace('"Pasta e ceci"', '"Pasta\r\n\te ceci"')
  const out = gas.extractRecipeSource(`<script type="application/ld+json">\n${broken}\n</script>`)
  assert.equal(out.kind, 'recipe-data')
  assert.equal(JSON.parse(out.source).name, 'Pasta e ceci')
})

test('the share photo stands in when the Recipe data has none, or there is no data', () => {
  const og = '<meta property="og:image" content="https://example.com/share.jpg?a=1&amp;b=2">'
  assert.equal(gas.extractRecipeSource(`${og}<script type="application/ld+json">${JSON.stringify(RECIPE_LD)}</script>`).imageUrl, 'https://example.com/share.jpg?a=1&b=2')
  assert.equal(gas.extractRecipeSource(`${og}<p>Pasta e ceci</p>`).imageUrl, 'https://example.com/share.jpg?a=1&b=2')
  assert.equal(gas.extractRecipeSource(`<meta content="https://example.com/x.jpg" name="og:image"><p>x</p>`).imageUrl, 'https://example.com/x.jpg')
  const own = { ...RECIPE_LD, image: 'https://example.com/own.jpg' }
  assert.equal(gas.extractRecipeSource(`${og}<script type="application/ld+json">${JSON.stringify(own)}</script>`).imageUrl, 'https://example.com/own.jpg')
})

test('accented-letter entities read as letters', () => {
  assert.equal(gas.pageText_('<p>Quanto ti &egrave; piaciuta? &Agrave; la carte, a&ntilde;o, citt&agrave; &ndash; l&rsquo;olio</p>'), 'Quanto ti è piaciuta? À la carte, año, città – l’olio')
})

test('the source is cut to its limit', () => {
  const out = gas.extractRecipeSource(`<p>${'a'.repeat(gas.MAX_SOURCE_CHARS + 500)}</p>`)
  assert.equal(out.source.length, gas.MAX_SOURCE_CHARS)
})

test('readRecipePage fetches the link and answers with its source', () => {
  const w = world({ 'https://example.com/ceci': { status: 200, contentType: 'text/html; charset=utf-8', html: pageWith('', '<p>Pasta e ceci</p>') } })
  assert.deepEqual(w.post({ action: 'readRecipePage', url: ' https://example.com/ceci ' }), { ok: true, source: 'Pasta e ceci', kind: 'page-text', imageUrl: '' })
  assert.deepEqual(w.fetched, ['https://example.com/ceci'])
})

test('a page that cannot be read says why, and asks for nothing else', () => {
  const w = world({
    'https://blocked.example.com/r': { status: 403, contentType: 'text/html', html: 'no' },
    'https://down.example.com/r': { status: 0, contentType: '', html: '' },
    'https://example.com/photo.jpg': { status: 200, contentType: 'image/jpeg', html: '' },
    'https://spa.example.com/r': { status: 200, contentType: 'text/html', html: '<div id="root"></div><script>boot()</script>' },
  })
  const error = (url) => w.post({ action: 'readRecipePage', url }).error
  assert.match(error('https://blocked.example.com/r'), /^page unreadable: .*HTTP 403/)
  assert.match(error('https://down.example.com/r'), /^page unreadable: .*could not be reached/)
  assert.match(error('https://example.com/photo.jpg'), /^page unreadable: .*not a web page/)
  assert.match(error('https://spa.example.com/r'), /^page unreadable: .*no text/)
  assert.equal(error('ftp://example.com/r'), 'that is not a web address')
  assert.equal(error(''), 'that is not a web address')
})

test('importRecipe puts pasted text in at the marker and answers with the raw reply', () => {
  const w = world()
  const res = w.post({ action: 'importRecipe', system: 'be careful', user: 'before\n{{SOURCE}}\nafter', text: '  pasta $& ceci  ' })
  assert.deepEqual(res, { ok: true, reply: '{"title":"ok"}', kind: 'pasted', imageUrl: '' })
  assert.deepEqual(w.asked, [{ system: 'be careful', user: 'before\npasta $& ceci\nafter' }])
})

test('importRecipe with a link fetches it first; pasted text wins over a link', () => {
  const w = world({ 'https://example.com/ceci': { status: 200, contentType: 'text/html', html: `<script type="application/ld+json">${JSON.stringify(RECIPE_LD)}</script>` } })
  const res = w.post({ action: 'importRecipe', user: '{{SOURCE}}', url: 'https://example.com/ceci' })
  assert.equal(res.kind, 'recipe-data')
  assert.equal(res.imageUrl, '')
  assert.equal(JSON.parse(w.asked[0].user).name, 'Pasta e ceci')
  assert.equal(w.post({ action: 'importRecipe', user: '{{SOURCE}}', url: 'https://example.com/ceci', text: 'typed' }).kind, 'pasted')
  assert.equal(w.fetched.length, 1)
})

test('importRecipe refuses a prompt without the marker, one too long, or nothing to import', () => {
  const w = world()
  assert.match(w.post({ action: 'importRecipe', user: 'no marker', text: 'x' }).error, /marker/)
  assert.equal(w.post({ action: 'importRecipe', user: '{{SOURCE}}' + 'x'.repeat(gas.MAX_PROMPT_CHARS), text: 'x' }).error, 'import prompt is too long')
  assert.equal(w.post({ action: 'importRecipe', user: '{{SOURCE}}' }).error, 'import needs a link or some text')
  assert.deepEqual(w.asked, [])
})

test('a model failure comes back as the error', () => {
  const w = world()
  w.deps.askModel = () => { throw new Error('the AI model is busy') }
  assert.deepEqual(w.post({ action: 'importRecipe', user: '{{SOURCE}}', text: 'x' }), { ok: false, error: 'the AI model is busy' })
})
