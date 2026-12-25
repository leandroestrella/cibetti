import { describe, expect, it } from 'vitest'
import { NOW, PHOTO, web, asked, backend, get, post, onSheet } from './testkitchen.ts'

describe('photos', () => {
  it('stores one from the device, or a copy of one elsewhere', async () => {
    backend.env.IMAGE_UPLOAD_PREFIX = 'dev-'
    const { json } = await post('/cookbook/PRI-CAR-001/image', { image: `data:image/png;base64,${PHOTO}`, contentType: 'image/png' })
    expect(json.recipe.imageUrl).toBe(`https://photos.example/recipe-images/dev-PRI-CAR-001.jpg?v=${NOW.getTime()}`)
    expect((asked[0]!.init!.headers as any)['X-Upload-Secret']).toBe('photo-secret')
    web['https://site.example/a.jpg'] = () => new Response(Buffer.alloc(4096, 1), { headers: { 'content-type': 'image/jpeg' } })
    expect((await post('/kitchen/products/PRD-001/image', { url: 'https://site.example/a.jpg' })).json.product.imageUrl).toContain('dev-PRD-001')
  })

  it('stores nothing when the picture or the recipe is no good', async () => {
    web['https://site.example/tiny.jpg'] = () => new Response('x', { headers: { 'content-type': 'image/jpeg' } })
    web['https://site.example/page'] = () => new Response('x'.repeat(5000), { headers: { 'content-type': 'text/html' } })
    web['https://site.example/locked.jpg'] = () => new Response('', { status: 403 })
    web['https://site.example/huge.jpg'] = () => new Response('x'.repeat(5000), { headers: { 'content-type': 'image/jpeg', 'content-length': String(11 * 1024 * 1024) } })
    for (const [url, message] of [['tiny.jpg', 'looks empty'], ['huge.jpg', 'larger than 10 MB'], ['page', 'not an image'], ['locked.jpg', 'only shows its images to browsers'], ['none.jpg', 'HTTP 404']]) {
      expect((await post('/cookbook/PRI-CAR-001/image', { url: `https://site.example/${url}` })).json.error).toContain(message)
    }
    expect((await post('/cookbook/NOPE/image', { image: PHOTO })).status).toBe(404)
    expect(asked.some(({ url }) => url.includes('upload-image'))).toBe(false)
    web['https://photos.example/upload-image.php'] = () => Response.json({ ok: false, error: 'bad secret' }, { status: 401 })
    expect((await post('/cookbook/PRI-CAR-001/image', { image: PHOTO })).json.error).toContain('bad secret')
    expect((await get('/cookbook/PRI-CAR-001')).json.recipe.imageUrl).toBe('')
  })
})

describe('the lists', () => {
  it('adds a term at the end of its list, or changes the one there without respelling it', async () => {
    const added = await post('/lists', { list: 'tags', name: 'winter', names: { it: 'inverno' } })
    expect(added.json.lists.tags.at(-1)).toEqual({ name: 'winter', names: { en: 'winter', it: 'inverno', es: '' } })
    const changed = await post('/lists', { list: 'tags', name: 'WINTER', names: { es: 'invierno' } })
    expect(changed.json.lists.tags.at(-1)).toEqual({ name: 'winter', names: { en: 'winter', it: '', es: 'invierno' } })
    expect((await onSheet('Terms')).at(-1)).toMatchObject({ ID: 'tags-winter', List: 'tags', Sort: 3 })
  })

  it('gives an aisle one place in the shop', async () => {
    expect((await post('/lists', { list: 'categories', name: 'tea', aisle: 'drinks' })).json.error).toContain('aisleOrder is required for a new aisle')
    expect((await post('/lists', { list: 'categories', name: 'tea', aisle: 'drinks', aisleOrder: 9 })).json.lists.aisleOrder.drinks).toBe(9)
    const moved = await post('/lists', { list: 'categories', name: 'herbs', aisle: 'produce', aisleOrder: 2 })
    expect(moved.json.lists.aisleOrder.produce).toBe(2)
    expect((await onSheet('Terms')).filter((r) => r.Aisle === 'produce').map((r) => r['Aisle order'])).toEqual([2, 2])
  })

  it('refuses an unknown list, a blank name and a taken course code', async () => {
    for (const bad of [{ list: 'verbs', name: 'x' }, { list: 'tags', name: '' }, { list: 'courses', name: 'secondi', courseCode: 'pri' }, { list: 'courses', name: 'secondi', courseCode: 'S1' }]) {
      expect((await post('/lists', bad)).status).toBe(422)
    }
  })

  it('drops a term only when nothing uses it, and twice is no error', async () => {
    expect((await post('/lists/remove', { list: 'tags', name: 'quick' })).json.error).toBe('still in use: Recipes 1')
    expect((await post('/lists/remove', { list: 'categories', name: 'vegetables' })).json.error).toBe('still in use: Ingredients 1, Grocery 1')
    // only an archived ingredient holds it
    const gone = await post('/lists/remove', { list: 'categories', name: 'Herbs' })
    expect(gone.json.lists).toMatchObject({ aisleOrder: { produce: 1 } })
    expect((await post('/lists/remove', { list: 'categories', name: 'herbs' })).status).toBe(200)
    expect((await post('/lists/remove', { list: 'cuisines', name: 'Thai' })).json.lists.cuisines).toEqual(['Italian'])
  })
})

describe('imports', () => {
  const prompt = { system: 'be brief', user: 'from: {{SOURCE}}' }
  const model = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'
  const page = (html: string, type = 'text/html') => () => new Response(html, { headers: { 'content-type': type } })

  it('reads a page and answers the model\'s raw reply', async () => {
    web['https://site.example/ragu'] = page('<script type="application/ld+json">{"@graph":[{"@type":["Recipe"],"name":"Ragù $&","recipeInstructions":[{"text":"sfuma l&#8217;alcol &quot;bene&quot;"}],"image":[{"url":"https://site.example/r.jpg"}]}]}</script>')
    web[model] = () => Response.json({ candidates: [{ content: { parts: [{ text: '{"title":' }, { text: '"Ragù"}' }] } }] })
    const { json } = await post('/import/recipe', { ...prompt, url: 'https://site.example/ragu' })
    expect(json).toEqual({ ok: true, reply: '{"title":"Ragù"}', kind: 'recipe-data', imageUrl: 'https://site.example/r.jpg' })
    const sent = asked.at(-1)!
    expect(String(sent.init!.body)).toContain('Ragù $&')
    expect(String(sent.init!.body)).toContain('sfuma l’alcol')
    expect(String(sent.init!.body)).not.toContain('&quot;')
    expect(sent.url).not.toContain('model-key')
    expect((sent.init!.headers as any)['x-goog-api-key']).toBe('model-key')
  })

  it('says why a page can\'t be read, and never asks the model then', async () => {
    web['https://site.example/pdf'] = page('x', 'application/pdf')
    web['https://site.example/blank'] = page('<script>x</script>')
    for (const [url, message] of [['nope', 'not a web address'], ['https://site.example/none', 'HTTP 404'], ['https://site.example/pdf', 'not a web page'], ['https://site.example/blank', 'no text']]) {
      expect((await post('/import/recipe', { ...prompt, url })).json.error).toContain(message)
    }
    expect(asked.some(({ url }) => url === model)).toBe(false)
  })

  it('explains a model that is missing, busy or not set up', async () => {
    expect((await post('/import/recipe', { ...prompt, text: 'eggs' })).json.error).toContain('not found: set GEMINI_MODEL')
    for (const status of [429, 503]) {
      web[model] = () => new Response('', { status })
      expect((await post('/import/recipe', { ...prompt, text: 'eggs' })).json.error).toContain('busy')
    }
    backend.env.GEMINI_API_KEY = ''
    expect((await post('/import/recipe', { ...prompt, text: 'eggs' })).json.error).toContain('GEMINI_API_KEY')
    expect((await post('/import/recipe', { user: 'no marker', text: 'eggs' })).json.error).toContain('marker')
  })
})
