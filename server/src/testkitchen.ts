/** The kitchen every API test starts from: loaded from its sheet, with the cook signed in and no real network. */
import { afterEach, beforeEach } from 'vitest'
import { kitchenSheet, testBackend } from './testing.ts'

export const NOW = new Date('2026-09-16T22:30:00.000Z')
export const q = (amount: number | null, unit: string) => ({ amount, unit })
/** A believable photo: bigger than the size below which one is refused. */
export const PHOTO = Buffer.alloc(4096, 7).toString('base64')

export let web: Record<string, (init?: RequestInit) => Response>
export let asked: { url: string; init?: RequestInit }[]
export let backend: Awaited<ReturnType<typeof testBackend>>
let token: string

/** The internet as a test sees it: only the addresses it names answer. */
const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  asked.push({ url, init })
  return web[url]?.(init) ?? new Response('gone', { status: 404 })
}) as typeof fetch

beforeEach(async () => {
  asked = []
  web = {
    'https://photos.example/upload-image.php': (init) => Response.json({ ok: true, url: `https://photos.example/recipe-images/${(init!.body as FormData).get('id')}.jpg` }),
  }
  backend = await testBackend(kitchenSheet(), { now: () => NOW, fetch: fakeFetch })
  await backend.syncNow()
  token = await backend.signIn('cook@example.com')
})
afterEach(() => backend.dispose())

export const get = (path: string) => backend.call('GET', path, { token })
export const post = (path: string, body: unknown = {}) => backend.call('POST', path, { token, body })
export const tab = (name: string) => backend.sheet.tabs[name]!
/** A tab's rows as objects, once everything has been sent to the sheet. */
export async function onSheet(name: string) {
  await backend.settle()
  const [headers, ...rows] = tab(name)
  return rows.filter((row) => row.some((cell) => cell !== '')).map((row) => Object.fromEntries(headers!.map((header, i) => [String(header), row[i] ?? ''])))
}
/** What the cook has done, as the log tells it: loading the sheet has entries of its own. */
export const done = async () => (await get('/activity?actor=cook')).json
export const remove = (path: string) => backend.call('DELETE', path, { token })
export const latest = async () => (await get('/activity?limit=5')).json.entries[0]
export const recipe = (over: object = {}) => ({
  id: '', title: 'Risotto ai funghi', course: 'primi', cuisine: 'Italian', servings: 4, prepMin: 10, cookMin: 20, restMin: null, difficulty: 'medium',
  tags: ['quick'], language: 'it', source: '', sourceUrl: '', imageUrl: '', summary: '', notes: '', bookmark: false,
  ingredients: [{ ingredientId: 'onion', item: 'cipolla', qty: q(1, 'pcs'), prepNote: 'chopped' }, { ingredientId: null, item: 'riso', qty: q(320, 'g') }],
  steps: [{ text: 'fry the onion', minutes: 5, timer: true }, { text: 'add the rice' }],
  ...over,
})
