/**
 * Starting a recipe from a link or a pasted text.
 *
 * The app writes the prompt (it knows the catalog names, the courses and the
 * cuisines, and the same prompt is what the copy-the-prompt route shows); the
 * backend does the two things a browser can't: it reads another site's page,
 * and it asks the model, whose key it keeps. The app parses the raw reply, the
 * same way it parses one pasted back by hand. Nothing here writes anything.
 */
import { ApiError } from '@lndrstrll/pomuku-server'

/** The most source text sent to the model. A recipe's JSON-LD is a few KB; a whole page's text rarely needs more. */
const MAX_SOURCE_CHARS = 20_000
/** The most prompt the app may send, before the source goes in. */
const MAX_PROMPT_CHARS = 40_000
/** The most of a page read: past this, it's no recipe page. */
const MAX_PAGE_BYTES = 3 * 1024 * 1024
/** How long a site gets to answer with its page. */
const PAGE_MS = 20_000
/** Where the app's prompt wants the source. */
const SOURCE_MARKER = '{{SOURCE}}'

/** Google's free-tier model ids change often; `GEMINI_MODEL` overrides this one without a code change. */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite'
/** A long recipe as JSON, with room for the thinking newer Flash models spend from the same budget. */
const GEMINI_MAX_OUTPUT_TOKENS = 8192

export interface RecipeSource {
  source: string
  kind: 'recipe-data' | 'page-text' | 'pasted' | 'empty'
  imageUrl: string
}

type Node = Record<string, any>
const isWebAddress = (url: string) => /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url)

/** The first schema.org Recipe in a JSON-LD value: the value itself, an item of a list, or one of an `@graph`. */
function findRecipe(value: unknown): Node | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findRecipe(item)
      if (found) return found
    }
    return null
  }
  if (!value || typeof value !== 'object') return null
  const node = value as Node
  const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']]
  if (types.some((type: unknown) => String(type ?? '').toLowerCase() === 'recipe')) return node
  return node['@graph'] ? findRecipe(node['@graph']) : null
}

/** The photo a Recipe names: an address, an ImageObject, or a list of either. */
function recipeImage(recipe: Node): string {
  let image = Array.isArray(recipe.image) ? recipe.image[0] : recipe.image
  if (image && typeof image === 'object') image = image.url || image.contentUrl
  const url = String(image ?? '').trim()
  return /^https?:\/\//i.test(url) ? url : ''
}

/** A page's share photo (`og:image`), for when the Recipe data names none. */
function shareImage(html: string): string {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!/(property|name)\s*=\s*["']og:image(:secure_url)?["']/i.test(tag)) continue
    const url = decodeEntities(/content\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? '').trim()
    if (/^https?:\/\//i.test(url)) return url
  }
  return ''
}

/**
 * JSON-LD as sites write it. Some leave raw line breaks or tabs inside a text
 * value, which JSON forbids; outside a string they are only whitespace, so
 * turning every control character into a space rescues the block either way.
 */
function parseJsonLd(text: string): unknown {
  for (const attempt of [text, text.replace(/[\u0000-\u001f]+/g, ' ')]) {
    try {
      return JSON.parse(attempt)
    } catch {
      // the next form, or none
    }
  }
  return null
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°', frac12: '½', frac14: '¼', frac34: '¾',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', laquo: '«', raquo: '»', hellip: '…', ndash: '–', mdash: '—',
}
// Accented letters, the ones Italian and Spanish recipes are full of: &egrave; &ntilde; &Agrave;…
const ACCENTS: Record<string, string> = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327' }

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole
    }
    const named = ENTITIES[code.toLowerCase()]
    if (named !== undefined) return named
    const accented = /^([a-z])(grave|acute|circ|tilde|uml|cedil)$/i.exec(code)
    return accented ? (accented[1]! + ACCENTS[accented[2]!.toLowerCase()]!).normalize('NFC') : whole
  })
}

/** A page's readable text: scripts, styles and markup gone, block ends kept as line breaks. */
function pageText(html: string): string {
  const body = html
    .replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer|ul|ol)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ')
  return decodeEntities(body).split('\n').map((line) => line.replace(/[ \t\f\v\u00a0]+/g, ' ').trim()).filter(Boolean).join('\n')
}

/** What of a page goes to the model: its Recipe data when it has some, otherwise its text; and its photo, read on its own. */
export function extractRecipeSource(html: string): RecipeSource {
  for (const [, block] of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    const recipe = findRecipe(parseJsonLd(block!.trim()))
    // Many sites leave HTML codes (l&#8217;olio) inside the data, which would end up in the recipe.
    if (recipe) return { source: JSON.stringify(recipe, (_, value) => (typeof value === 'string' ? decodeEntities(value) : value)).slice(0, MAX_SOURCE_CHARS), kind: 'recipe-data', imageUrl: recipeImage(recipe) || shareImage(html) }
  }
  const plain = pageText(html)
  if (!plain) return { source: '', kind: 'empty', imageUrl: '' }
  return { source: plain.slice(0, MAX_SOURCE_CHARS), kind: 'page-text', imageUrl: shareImage(html) }
}

/** Reads a recipe page. One that can't be read is an error the app answers by asking for the text instead. */
export async function readRecipePage(url: string, request: typeof fetch): Promise<RecipeSource> {
  if (!isWebAddress(url)) throw new ApiError(422, 'that is not a web address')
  const page = await request(url, {
    redirect: 'follow',
    // Some recipe sites refuse a request that doesn't look like a browser's.
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; cibetti recipe import)', accept: 'text/html,application/xhtml+xml' },
    signal: AbortSignal.timeout(PAGE_MS),
  }).catch(() => null)
  if (!page) throw new ApiError(502, 'page unreadable: the site could not be reached')
  if (!page.ok) throw new ApiError(502, `page unreadable: the site answered HTTP ${page.status}`)
  const type = page.headers.get('content-type') ?? ''
  if (type && !/html|xml|text/i.test(type)) throw new ApiError(422, `page unreadable: the link is not a web page (${type})`)
  // refused on the size it declares, before any of it is read; one that declares none is measured once read
  const tooLarge = Number(page.headers.get('content-length')) > MAX_PAGE_BYTES
  const bytes = tooLarge ? null : await page.arrayBuffer().catch(() => null)
  if (!bytes && !tooLarge) throw new ApiError(502, 'page unreadable: the site stopped answering')
  if (!bytes || bytes.byteLength > MAX_PAGE_BYTES) throw new ApiError(422, 'page unreadable: the page is too large')
  // Older Italian sites still answer in latin-1, and say so in the header.
  const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? 'utf-8'
  let html: string
  try {
    html = new TextDecoder(charset).decode(bytes)
  } catch {
    html = new TextDecoder().decode(bytes)
  }
  const found = extractRecipeSource(html)
  if (found.kind === 'empty') throw new ApiError(422, 'page unreadable: the page has no text (it may need a browser to show it)')
  return found
}

export interface ModelSettings { key?: string; model?: string }

/** Asks Gemini for a JSON reply and returns its text. The key travels in a header, never in the address. */
async function askGemini(system: string, user: string, settings: ModelSettings, request: typeof fetch): Promise<string> {
  if (!settings.key) throw new ApiError(503, 'no AI model is set up (GEMINI_API_KEY); use "copy the prompt" instead, which needs no key')
  const model = settings.model || DEFAULT_GEMINI_MODEL
  const answer = await request(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': settings.key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS, responseMimeType: 'application/json' },
    }),
  }).catch(() => null)
  if (!answer) throw new ApiError(502, 'the AI model could not be reached')
  if (answer.status === 404) throw new ApiError(502, `Gemini model "${model}" not found: set GEMINI_MODEL to a current free-tier Flash model`)
  if (answer.status === 429) throw new ApiError(503, 'the AI model is busy (free-tier limit reached); try again in a minute, or copy the prompt')
  if (answer.status === 503) throw new ApiError(503, 'the AI model is busy (high demand at Google); try again in a minute, or copy the prompt')
  if (!answer.ok) throw new ApiError(502, `Gemini answered HTTP ${answer.status}: ${(await answer.text()).slice(0, 300)}`)
  const reply = (await answer.json()) as { candidates?: { finishReason?: string; content?: { parts?: { text?: string }[] } }[] }
  const candidate = reply.candidates?.[0]
  if (candidate?.finishReason === 'MAX_TOKENS') throw new ApiError(502, 'the AI reply was cut off before it finished')
  const text = (candidate?.content?.parts ?? []).map((part) => part.text ?? '').join('')
  if (!text) throw new ApiError(502, 'Gemini answered with no text')
  return text
}

/** The app's prompt with the source put in, sent to the model. Answers its raw reply. */
export async function importRecipe(
  body: { system?: unknown; user?: unknown; url?: unknown; text?: unknown },
  settings: ModelSettings,
  request: typeof fetch,
) {
  const system = String(body.system ?? '')
  const user = String(body.user ?? '')
  if (!user.includes(SOURCE_MARKER)) throw new ApiError(422, `import prompt has no ${SOURCE_MARKER} marker`)
  if (system.length + user.length > MAX_PROMPT_CHARS) throw new ApiError(422, 'import prompt is too long')
  const text = String(body.text ?? '').trim()
  const url = String(body.url ?? '').trim()
  if (!text && !url) throw new ApiError(422, 'import needs a link or some text')
  const from: RecipeSource = text ? { source: text.slice(0, MAX_SOURCE_CHARS), kind: 'pasted', imageUrl: '' } : await readRecipePage(url, request)
  // split and join rather than replace: a source may hold "$&" and friends.
  const reply = await askGemini(system, user.split(SOURCE_MARKER).join(from.source), settings, request)
  return { reply, kind: from.kind, imageUrl: from.imageUrl }
}
