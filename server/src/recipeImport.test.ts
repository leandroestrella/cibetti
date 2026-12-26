import { expect, it } from 'vitest'
import { asked, post, q, web } from './testkitchen.ts'

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'
const replies = (reply: unknown) => {
  web[GEMINI] = () => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] })
}
const REPLY = {
  title: 'Pasta e cipolle', language: 'it', servings: 2, cookMin: 30, course: 'primi', cuisine: 'Martian',
  ingredients: ['200 g pasta', 'Per il soffritto:', '2 cipolle, tritate', 'sale'],
  steps: ['Soffriggi le cipolle 10 min.', 'Unisci la pasta.'],
}

it('reads a link into a recipe that can be saved as it is', async () => {
  web['https://www.cucina.example/pasta'] = () => new Response(
    '<script type="application/ld+json">{"@type":"Recipe","name":"Pasta e cipolle","image":"https://cucina.example/p.jpg"}</script>',
    { headers: { 'content-type': 'text/html' } },
  )
  replies(REPLY)
  const { json } = await post('/import/draft', { url: 'https://www.cucina.example/pasta' })
  expect(json.recipe).toMatchObject({
    title: 'Pasta e cipolle', course: 'primi', cuisine: '', servings: 2, cookMin: 30, language: 'it',
    source: 'cucina.example', sourceUrl: 'https://www.cucina.example/pasta', imageUrl: 'https://cucina.example/p.jpg',
  })
  expect(json.recipe.ingredients).toEqual([
    { ingredientId: 'pasta', item: 'pasta', qty: q(200, 'g'), prepNote: '', group: '' },
    { ingredientId: 'onion', item: 'cipolle', qty: q(2, 'pcs'), prepNote: 'tritate', group: 'Per il soffritto' },
    { ingredientId: null, item: 'sale', qty: q(null, 'qb'), prepNote: '', group: 'Per il soffritto' },
  ])
  expect(json.recipe.steps[0]).toEqual({ text: 'Soffriggi le cipolle 10 min.', minutes: 10, group: '' })
  // the prompt names the kitchen's own ingredients
  expect(String(asked.find(({ url }) => url === GEMINI)!.init!.body)).toContain('onion / cipolla')

  const saved = await post('/cookbook', { recipe: json.recipe })
  expect([saved.status, saved.json.recipe.ingredients.length, saved.json.recipe.steps.length]).toEqual([200, 3, 2])
})

it('leaves the servings to be asked for when a text does not give them, and says when there is no recipe', async () => {
  replies({ ...REPLY, servings: undefined })
  const { json } = await post('/import/draft', { text: 'pasta e cipolle: …' })
  expect([json.recipe.servings, json.recipe.sourceUrl]).toEqual([null, ''])
  replies({ title: 'Some page' })
  expect((await post('/import/draft', { text: 'hello' })).json).toEqual({ ok: true, recipe: null })
})
