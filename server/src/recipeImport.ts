/**
 * Starting a recipe from a link or a pasted text, with an AI model doing the
 * reading.
 *
 * Pure, and shared with the web app. This writes the prompt (the same one
 * whether the backend sends it to Gemini or it is copied into another
 * assistant by hand) and reads the reply, wherever it came from, into what the
 * editor opens with, or into a recipe whole (`toRecipe`) for a client with no
 * editor. Nothing is saved from here: the result is shown to check first.
 */
import { formatQuantityText, LANG_CODES, parseQuantityText, type LangCode } from './parse.ts'
import { buildIngredientIndex } from './ingredients.ts'
import { ingredientLines, lineFromText, splitStepList, type PastedLine, type PastedStep } from './recipeDraft.ts'
import type { Ingredient, Lists, RecipeFull, Term } from './shapes.ts'

/** Where the source goes in the prompt. The backend puts a fetched page or pasted text there. */
export const SOURCE_MARKER = '{{SOURCE}}'

export interface ImportPrompt {
  system: string
  /** Holds `SOURCE_MARKER` once. */
  user: string
}

/** The most catalog names listed in the prompt, to keep it a reasonable size. */
const MAX_CATALOG_NAMES = 400

/**
 * The prompt asking for a recipe as JSON in cibetti's shape. It lists the
 * catalog's ingredient names, so lines come back written the way the kitchen
 * already names things, and the courses, cuisines and tags a recipe can take.
 */
export function buildImportPrompt(ingredients: Ingredient[], lists: Lists): ImportPrompt {
  const names = ingredients
    .filter((i) => !i.archived)
    .slice(0, MAX_CATALOG_NAMES)
    .map((i) => LANG_CODES.map((l) => i.names[l]).filter(Boolean).join(' / '))
    .filter(Boolean)
  const system = [
    'You turn a recipe into JSON for a household recipe app.',
    'Use only what the source states. Leave out any field the source does not give (omit the key) rather than guess; ' +
      'never invent quantities, times, servings or steps.',
    'Keep the recipe in the language it is written in. Do not translate it.',
  ].join('\n')
  const user = [
    'Read the recipe in the source below and answer with ONLY a JSON object of this shape, with no commentary and no code fence:',
    '{',
    '  "title": string,',
    '  "language": "en" | "it" | "es" (the language the recipe is written in),',
    '  "servings": number,',
    '  "prepMin": number, "cookMin": number, "restMin": number (minutes),',
    '  "course": one of the courses below, only if the source names the course,',
    '  "cuisine": one of the cuisines below, only if the source names it,',
    '  "tags": [ tags from the list below, only ones the source says: its keywords, its category, a stated time that is clearly quick ],',
    '  "summary": string (one line about the dish, only if the source has one),',
    '  "imageUrl": string (the address of the recipe\'s photo, only if the source gives one),',
    '  "ingredients": [ one string per ingredient, written as a cook would: quantity, unit, name, then any preparation after a comma, e.g. "2 onions, finely chopped", "300 g spaghetti" ],',
    '  "steps": [ one string per step of the method, without numbering ]',
    '}',
    'When the ingredients or the steps are split into parts ("for the sauce"), put the part\'s name as its own string ending in ":" before its items.',
    'An ingredient the source gives no amount for is "to taste": write the name then the marker in the recipe\'s language, with no comma between them ("salt to taste", "sale q.b.", "sal a gusto").',
    'When an ingredient is one of the kitchen\'s ingredients listed below, write its name as listed, in the recipe\'s language.',
    'Do not guess a course, cuisine or tag from what the dish seems to be: a salad is not a first course unless the source says so.',
    '',
    `Courses: ${lists.courses.map((c) => c.name).join(', ') || '(none)'}`,
    `Cuisines: ${lists.cuisines.join(', ') || '(none)'}`,
    `Tags: ${lists.tags.map((t) => t.name).join(', ') || '(none)'}`,
    '',
    'The kitchen\'s ingredients (English / Italian / Spanish):',
    names.join('\n') || '(none)',
    '',
    'The source:',
    '<<<',
    SOURCE_MARKER,
    '>>>',
  ].join('\n')
  return { system, user }
}

/** The whole prompt as one text, source included, for copying into another assistant. */
export function promptToCopy(prompt: ImportPrompt, source: string): string {
  return `${prompt.system}\n\n${prompt.user.split(SOURCE_MARKER).join(source.trim())}`
}

/** A reply read into what the editor starts from. */
export interface ImportedRecipe {
  fields: Partial<Pick<RecipeFull,
    'title' | 'language' | 'servings' | 'prepMin' | 'cookMin' | 'restMin' | 'course' | 'cuisine' | 'tags' | 'summary' | 'imageUrl'>>
  lines: PastedLine[]
  steps: PastedStep[]
}

/**
 * The JSON object in a reply: bare, inside a code fence, or with chatter
 * around it ("Sure! Here you go:"). null when there is none.
 */
export function extractJsonObject(reply: string): Record<string, unknown> | null {
  const text = String(reply ?? '').trim()
  const candidates = [text]
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  if (fence) candidates.push(fence[1]!.trim())
  const first = text.indexOf('{')
  const last = text.lastIndexOf('}')
  if (first !== -1 && last > first) candidates.push(text.slice(first, last + 1))
  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate)
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
    } catch {
      // try the next reading
    }
  }
  return null
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

/** A positive number of minutes or servings, from a number or a string such as "4" or "20 min". */
function positive(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number.parseFloat(str(v).replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null
}

const strings = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\r?\n/) : []).map(str).filter(Boolean)

/** A name from a list, matched without regard to case; '' when it isn't one. */
function pick(value: unknown, allowed: string[]): string {
  const wanted = str(value).toLowerCase()
  return allowed.find((a) => a.toLowerCase() === wanted) ?? ''
}

/** A term's stored name, from its name or any of its translations; '' when it isn't one. */
function pickTerm(value: unknown, terms: Term[]): string {
  const wanted = str(value).toLowerCase()
  if (!wanted) return ''
  const hit = terms.find((t) => [t.name, ...LANG_CODES.map((l) => t.names[l])].some((n) => n && n.toLowerCase() === wanted))
  return hit?.name ?? ''
}

/**
 * Reads a model's reply into the editor's starting point. Course, cuisine and
 * tags are kept only when they are ones the kitchen has; ingredient lines and
 * steps go through the same splitters as a pasted list or method, so a
 * heading becomes a group. Throws when the reply holds no recipe.
 */
export function parseImportReply(reply: string, lists: Lists): ImportedRecipe {
  const obj = extractJsonObject(reply)
  if (!obj) throw new Error('no-json')
  // One entry is one line: a comma inside it starts the prep note, and is
  // never where two ingredients meet as in a single pasted line.
  const lines = ingredientLines(strings(obj.ingredients).flatMap((entry) => entry.split(/\r?\n/)))
  // Likewise one entry is one step, even when the model broke it over lines.
  const steps = splitStepList(strings(obj.steps).map((step) => step.replace(/\s*\n+\s*/g, ' ')).join('\n'))
  const title = str(obj.title)
  if (!title && !lines.length && !steps.length) throw new Error('no-recipe')

  const fields: ImportedRecipe['fields'] = {}
  if (title) fields.title = title
  const language = str(obj.language).toLowerCase()
  if ((LANG_CODES as readonly string[]).includes(language)) fields.language = language as LangCode
  if (fields.language) {
    const lang = fields.language
    // A line with no amount at all ("burro", "sale") is one the source gave no
    // amount for: "to taste" says so, where the editor would otherwise read
    // "1 piece". The model is asked for this, and doesn't always do it.
    // Nor does it always write the marker in the recipe's language ("sale to
    // taste" in an Italian recipe), so one in any language is rewritten in it.
    for (const line of lines) {
      const parsed = parseQuantityText(line.text, lang)
      if (parsed.confidence !== 'implied-count') continue
      const anyLang = parseQuantityText(line.text)
      const vague = anyLang.unit === 'qb' ? anyLang : parsed
      line.text = formatQuantityText({ ...vague, amount: null, unit: 'qb', confidence: 'exact' }, lang)
    }
  }
  const servings = positive(obj.servings)
  if (servings) fields.servings = servings
  for (const key of ['prepMin', 'cookMin', 'restMin'] as const) {
    const minutes = positive(obj[key])
    if (minutes) fields[key] = minutes
  }
  const course = pickTerm(obj.course, lists.courses)
  if (course) fields.course = course
  const cuisine = pick(obj.cuisine, lists.cuisines)
  if (cuisine) fields.cuisine = cuisine
  const tags = strings(obj.tags).map((t) => pickTerm(t, lists.tags)).filter(Boolean)
  if (tags.length) fields.tags = [...new Set(tags)]
  const summary = str(obj.summary)
  if (summary) fields.summary = summary
  const imageUrl = str(obj.imageUrl)
  if (/^https?:\/\//i.test(imageUrl)) fields.imageUrl = imageUrl
  return { fields, lines, steps }
}

/** What the import page hands the editor, through the router's state. */
export interface ImportHandoff {
  imported: ImportedRecipe
  /** The link it came from, '' for pasted text. */
  sourceUrl: string
}

/** A link's site, as the recipe's source: "www.giallozafferano.it/…" → "giallozafferano.it". */
export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * The recipe card with an import's fields put in, plus the source and link
 * when it came from one. A new recipe takes every field the import has; a
 * bookmark being written out (`keepFilled`) keeps what it already holds, such
 * as its own title and photo, and takes the rest.
 */
export function withImport(card: RecipeFull, handoff: ImportHandoff, keepFilled: boolean): RecipeFull {
  const next: RecipeFull = { ...card }
  const put = <K extends keyof RecipeFull>(key: K, value: RecipeFull[K] | undefined) => {
    if (value === undefined) return
    const current = next[key]
    const filled = Array.isArray(current) ? current.length > 0 : current !== '' && current !== null && current !== 0
    if (keepFilled && filled) return
    next[key] = value
  }
  const f = handoff.imported.fields
  put('title', f.title)
  put('language', f.language)
  put('servings', f.servings)
  put('prepMin', f.prepMin)
  put('cookMin', f.cookMin)
  put('restMin', f.restMin)
  put('course', f.course)
  put('cuisine', f.cuisine)
  put('tags', f.tags)
  put('summary', f.summary)
  put('imageUrl', f.imageUrl)
  if (handoff.sourceUrl) {
    put('sourceUrl', handoff.sourceUrl)
    put('source', siteOf(handoff.sourceUrl) || undefined)
  }
  return next
}

/**
 * An import as a recipe to save, each line read as the editor would read it.
 * `servings` is null when the source doesn't say: saving asks for it, and it's
 * for a person to say, not for this to guess.
 */
export function toRecipe({ imported, sourceUrl }: ImportHandoff, ingredients: Ingredient[]) {
  const { fields } = imported
  const language = fields.language ?? 'en'
  const index = buildIngredientIndex(ingredients)
  return {
    title: '', course: '', cuisine: '', servings: null, prepMin: null, cookMin: null, restMin: null, tags: [], summary: '', imageUrl: '',
    ...fields,
    language,
    source: siteOf(sourceUrl),
    sourceUrl,
    ingredients: imported.lines.map((line) => {
      const { ingredientId, item, qty, prepNote, group } = lineFromText(line.text, language, index, { group: line.group }).line
      return { ingredientId, item, qty, prepNote, group }
    }),
    steps: imported.steps.map(({ text, minutes, group }) => ({ text, minutes, group })),
  }
}
