/**
 * Reading "2 carote", "300g pasta" and "olio q.b." out of a single text field,
 * in english, italian or spanish.
 *
 * One field rather than three (amount / unit / name) because that is how people
 * actually write a shopping list, and because copying a line out of a cookbook
 * should just work. The cost is this file.
 *
 * Everything here is pure and deliberately conservative: where a reading is
 * ambiguous we decline rather than pick. The one place we do assume is a line
 * with no number at all, which becomes `1 pcs` flagged `implied-count` — the UI
 * shows that as a correctable assumption, never as a fact.
 */
import { isUnitCode, type UnitCode } from './units.ts'

export type LangCode = 'en' | 'it' | 'es'

export const LANG_CODES: LangCode[] = ['en', 'it', 'es']

export interface ParsedItem {
  /** null when the line carries a vague unit, or nothing parsed at all. */
  amount: number | null
  /** null when no unit token was found AND none could be implied. */
  unit: UnitCode | null
  /** What is left after the quantity, the unit and any prep note are removed. */
  name: string
  /** A trailing parenthetical or comma-tail: "onion, finely chopped" → "finely chopped". */
  prepNote: string
  /** The untouched input. Always preserved, always what the UI echoes back. */
  raw: string
  /** Which language's alias table produced the unit, when one did. */
  lang: LangCode | null
  confidence: 'exact' | 'implied-count' | 'range' | 'unparsed'
}

// ---------------------------------------------------------------------------
// Unit aliases
// ---------------------------------------------------------------------------

/**
 * Language-neutral symbols. These win over the per-language tables, so `g` is
 * grams whatever language the rest of the line is in.
 */
export const SYMBOL_ALIASES: Record<string, UnitCode> = {
  g: 'g', gr: 'g', grs: 'g', mg: 'mg', kg: 'kg', kgs: 'kg',
  ml: 'ml', cl: 'cl', dl: 'dl', l: 'l', lt: 'l', lts: 'l',
  oz: 'oz', lb: 'lb', lbs: 'lb',
  'fl oz': 'floz', floz: 'floz', 'fl.oz': 'floz',
  pcs: 'pcs', pz: 'pcs', ud: 'pcs', uds: 'pcs',
  qb: 'qb', 'q b': 'qb',
}

/**
 * Per-language words. `cda` means *cucchiaio* in italian and *cucharada* in
 * spanish — different words, same unit, so no conflict. Where two languages
 * would give a token DIFFERENT units we refuse the match entirely rather than
 * let table order decide (see `resolveUnitToken`).
 */
export const UNIT_ALIASES: Record<LangCode, Record<string, UnitCode>> = {
  en: {
    gram: 'g', grams: 'g', gramme: 'g', grammes: 'g',
    milligram: 'mg', milligrams: 'mg',
    kilogram: 'kg', kilograms: 'kg', kilo: 'kg', kilos: 'kg',
    ounce: 'oz', ounces: 'oz', pound: 'lb', pounds: 'lb',
    'fluid ounce': 'floz', 'fluid ounces': 'floz',
    millilitre: 'ml', millilitres: 'ml', milliliter: 'ml', milliliters: 'ml',
    litre: 'l', litres: 'l', liter: 'l', liters: 'l',
    teaspoon: 'tsp', teaspoons: 'tsp', tsp: 'tsp', tsps: 'tsp',
    tablespoon: 'tbsp', tablespoons: 'tbsp', tbsp: 'tbsp', tbsps: 'tbsp', tbs: 'tbsp',
    cup: 'cup', cups: 'cup',
    piece: 'pcs', pieces: 'pcs', pc: 'pcs', unit: 'pcs', units: 'pcs',
    clove: 'pcs', cloves: 'pcs', slice: 'pcs', slices: 'pcs',
    sprig: 'pcs', sprigs: 'pcs', stalk: 'pcs', stalks: 'pcs',
    pinch: 'pinch', pinches: 'pinch', dash: 'pinch',
    'to taste': 'qb', 'as needed': 'qb',
  },
  it: {
    grammo: 'g', grammi: 'g',
    milligrammo: 'mg', milligrammi: 'mg',
    chilo: 'kg', chili: 'kg', chilogrammo: 'kg', chilogrammi: 'kg',
    millilitro: 'ml', millilitri: 'ml',
    litro: 'l', litri: 'l',
    cucchiaino: 'tsp', cucchiaini: 'tsp', cdt: 'tsp',
    cucchiaio: 'tbsp', cucchiai: 'tbsp', cda: 'tbsp', cucch: 'tbsp',
    tazza: 'cup', tazze: 'cup',
    pezzo: 'pcs', pezzi: 'pcs',
    spicchio: 'pcs', spicchi: 'pcs',
    fetta: 'pcs', fette: 'pcs',
    rametto: 'pcs', rametti: 'pcs',
    foglia: 'pcs', foglie: 'pcs',
    pizzico: 'pinch', pizzichi: 'pinch',
    'q.b.': 'qb', 'quanto basta': 'qb', 'a piacere': 'qb',
  },
  es: {
    gramo: 'g', gramos: 'g',
    miligramo: 'mg', miligramos: 'mg',
    kilogramo: 'kg', kilogramos: 'kg',
    mililitro: 'ml', mililitros: 'ml',
    litro: 'l', litros: 'l',
    cucharadita: 'tsp', cucharaditas: 'tsp', cdta: 'tsp',
    cucharada: 'tbsp', cucharadas: 'tbsp', cda: 'tbsp',
    taza: 'cup', tazas: 'cup',
    pieza: 'pcs', piezas: 'pcs',
    unidad: 'pcs', unidades: 'pcs',
    diente: 'pcs', dientes: 'pcs',
    rodaja: 'pcs', rodajas: 'pcs',
    rama: 'pcs', ramas: 'pcs',
    hoja: 'pcs', hojas: 'pcs',
    pizca: 'pinch', pizcas: 'pinch',
    'al gusto': 'qb', 'a gusto': 'qb', 'c/n': 'qb',
    'cantidad necesaria': 'qb', chorrito: 'qb', 'un chorrito': 'qb',
  },
}

/** Connector words dropped between a unit and the ingredient: "1 cucchiaio **di** olio". */
const CONNECTORS = new Set(['di', 'de', 'of', "d'", 'del', 'della', 'dello', 'dei', 'delle', 'la', 'el', 'lo'])

/** How each unit is written back out, per language. `pcs` renders as a bare number. */
const DISPLAY_UNIT: Record<LangCode, Partial<Record<UnitCode, string>>> = {
  en: { tsp: 'tsp', tbsp: 'tbsp', cup: 'cup', pcs: '', pinch: 'pinch', qb: 'to taste' },
  it: { tsp: 'cucchiaino', tbsp: 'cucchiaio', cup: 'tazza', pcs: '', pinch: 'pizzico', qb: 'q.b.' },
  es: { tsp: 'cucharadita', tbsp: 'cucharada', cup: 'taza', pcs: '', pinch: 'pizca', qb: 'al gusto' },
}

/**
 * Every alias, longest first, so "fluid ounce" is tried before "ounce" and
 * "quanto basta" before "basta" would ever be considered.
 */
const ALIAS_ENTRIES: Array<{ alias: string; unit: UnitCode; lang: LangCode | null }> = (() => {
  const out: Array<{ alias: string; unit: UnitCode; lang: LangCode | null }> = []
  for (const [alias, unit] of Object.entries(SYMBOL_ALIASES)) out.push({ alias, unit, lang: null })
  for (const lang of LANG_CODES) {
    for (const [alias, unit] of Object.entries(UNIT_ALIASES[lang])) out.push({ alias, unit, lang })
  }
  return out.sort((a, b) => b.alias.length - a.alias.length)
})()

/**
 * Resolve one alias string to a unit code.
 *
 * With no `lang`, all three tables are consulted and a token that means
 * DIFFERENT units in different languages is refused — better an unparsed line
 * the user can fix than a confidently wrong one.
 */
export function resolveUnitToken(token: string, lang?: LangCode): UnitCode | null {
  const key = normalizeToken(token)
  if (!key) return null
  if (SYMBOL_ALIASES[key]) return SYMBOL_ALIASES[key]
  if (isUnitCode(key)) return key

  if (lang) return UNIT_ALIASES[lang][key] ?? null

  const hits = new Set<UnitCode>()
  for (const l of LANG_CODES) {
    const hit = UNIT_ALIASES[l][key]
    if (hit) hits.add(hit)
  }
  return hits.size === 1 ? [...hits][0]! : null
}

/** Lowercase, strip accents, squeeze whitespace. Dots are kept: `q.b.` is an alias. */
function normalizeToken(token: string): string {
  return String(token ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip accents
    .replace(/\s+/g, ' ')
    .trim()
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const VULGAR_FRACTIONS: Record<string, string> = {
  '½': ' 1/2', '⅓': ' 1/3', '⅔': ' 2/3', '¼': ' 1/4', '¾': ' 3/4',
  '⅕': ' 1/5', '⅖': ' 2/5', '⅗': ' 3/5', '⅘': ' 4/5',
  '⅙': ' 1/6', '⅚': ' 5/6', '⅐': ' 1/7', '⅛': ' 1/8', '⅜': ' 3/8',
  '⅝': ' 5/8', '⅞': ' 7/8', '⅑': ' 1/9', '⅒': ' 1/10',
}

const MIXED_RE = /^(\d+)\s+(\d+)\s*\/\s*(\d+)/
const FRACTION_RE = /^(\d+)\s*\/\s*(\d+)/
const DECIMAL_RE = /^(\d+(?:[.,]\d+)?)/
/** A range separator, only ever honoured when a second number follows it. */
const RANGE_RE = /^\s*(?:-|–|—|a|o|to|or|\/)\s*/i

interface NumberMatch {
  value: number
  length: number
}

/** Read a number off the front of `s`: `1 1/2`, `3/4`, `1,5` or `250`. */
function matchNumber(s: string): NumberMatch | null {
  const mixed = MIXED_RE.exec(s)
  if (mixed) {
    const denom = Number(mixed[3])
    if (denom !== 0) {
      return { value: Number(mixed[1]) + Number(mixed[2]) / denom, length: mixed[0].length }
    }
  }
  const frac = FRACTION_RE.exec(s)
  if (frac) {
    const denom = Number(frac[2])
    if (denom !== 0) return { value: Number(frac[1]) / denom, length: frac[0].length }
  }
  const dec = DECIMAL_RE.exec(s)
  // The regex requires digits on both sides of the separator, so "1,5" is one
  // and a half while "salt, pepper" is never touched.
  if (dec) return { value: Number(dec[1]!.replace(',', '.')), length: dec[0].length }
  return null
}

// ---------------------------------------------------------------------------
// Units in context
// ---------------------------------------------------------------------------

interface UnitMatch {
  unit: UnitCode
  lang: LangCode | null
  length: number
}

/**
 * Match a unit alias at the very start of `s`.
 *
 * The alias must end on a real boundary — whitespace, a digit, punctuation, or
 * the end of the line — and must NOT be followed by an apostrophe, which is
 * what keeps italian's article `l'` in "l'olio" from being read as litres.
 */
function matchUnitAt(s: string, lang?: LangCode): UnitMatch | null {
  const lower = normalizeToken(s)
  for (const entry of ALIAS_ENTRIES) {
    if (lang && entry.lang !== null && entry.lang !== lang) continue
    if (!lower.startsWith(entry.alias)) continue

    const after = lower.charAt(entry.alias.length)
    if (after === "'" || after === '’') continue
    if (after && /[a-z0-9]/.test(after)) continue

    // Ambiguous across languages with no language given? Decline.
    if (!lang && entry.lang !== null) {
      const resolved = resolveUnitToken(entry.alias)
      if (resolved === null) continue
    }
    return { unit: entry.unit, lang: entry.lang, length: entry.alias.length }
  }
  return null
}

/** Drop a leading "di" / "de" / "of" so "1 cucchiaio di olio" names the olio. */
function stripConnector(s: string): string {
  const m = /^([\p{L}']+)\s+/u.exec(s)
  if (m && CONNECTORS.has(normalizeToken(m[1]!))) return s.slice(m[0].length)
  const apostrophe = /^(d['’])\s*/u.exec(s)
  if (apostrophe) return s.slice(apostrophe[0].length)
  return s
}

// ---------------------------------------------------------------------------
// The parser
// ---------------------------------------------------------------------------

const EMPTY: Omit<ParsedItem, 'raw'> = {
  amount: null, unit: null, name: '', prepNote: '', lang: null, confidence: 'unparsed',
}

/**
 * Split off a trailing prep note: a parenthetical at the end, or everything
 * after a comma that is not a decimal separator.
 */
function splitPrepNote(s: string): { body: string; prepNote: string } {
  const notes: string[] = []
  let body = s.trim()

  const paren = /\(([^)]*)\)\s*$/.exec(body)
  if (paren) {
    notes.unshift(paren[1]!.trim())
    body = body.slice(0, paren.index).trim()
  }

  for (let i = 0; i < body.length; i++) {
    if (body[i] !== ',') continue
    const between = /\d/.test(body[i - 1] ?? '') && /\d/.test(body[i + 1] ?? '')
    if (between) continue // "1,5" is a number, not a list
    notes.unshift(body.slice(i + 1).trim())
    body = body.slice(0, i).trim()
    break
  }

  return { body, prepNote: notes.filter(Boolean).join(', ') }
}

/**
 * "pepe, q.b." and "sale, a piacere": a to-taste marker set off by a comma is
 * the line's quantity, not a prep note. With no amount of its own, the line
 * gets the marker back ("pepe q.b."), and the rest of the note stays a note.
 */
function foldVagueNote(body: string, prepNote: string, lang?: LangCode): { body: string; prepNote: string } {
  if (!prepNote || matchNumber(body)) return { body, prepNote }
  const parts = prepNote.split(/\s*,\s*/)
  const at = parts.findIndex((part) => {
    const token = normalizeToken(part)
    return ALIAS_ENTRIES.some((e) => e.unit === 'qb' && e.alias === token && (!lang || e.lang === null || e.lang === lang))
  })
  if (at === -1) return { body, prepNote }
  const marker = parts.splice(at, 1)[0]
  return { body: `${body} ${marker}`, prepNote: parts.join(', ') }
}

/**
 * Parse one free-text ingredient line.
 *
 * Pass `lang` when you know it (the recipe declares one) to consult only that
 * language's aliases; without it all three are tried and genuine ambiguity is
 * declined.
 */
export function parseQuantityText(input: string, lang?: LangCode): ParsedItem {
  const raw = String(input ?? '')

  const normalized = raw
    // Expand vulgar fractions BEFORE NFKC: normalisation would otherwise turn
    // "½" into "1⁄2" and "1½" into "11⁄2", which reads as eleven halves.
    .replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒]/g, (c) => VULGAR_FRACTIONS[c] ?? c)
    .normalize('NFKC')
    .replace(/\u2044/g, '/') // a fraction slash already in the input
    .replace(/\s+/g, ' ')
    .trim()

  if (!normalized || !/[\p{L}\p{N}]/u.test(normalized)) return { ...EMPTY, raw }

  const split = splitPrepNote(normalized)
  const { body, prepNote } = foldVagueNote(split.body, split.prepNote, lang)
  if (!body) return { ...EMPTY, raw, prepNote }

  // --- leading form: "300 g pasta", "2 carote", "1 1/2 cups flour" ----------
  const lead = matchNumber(body)
  if (lead) {
    let rest = body.slice(lead.length)
    let amount = lead.value
    let confidence: ParsedItem['confidence'] = 'exact'

    // "2-3 cipolle" — take the upper bound. On a shopping list, under-buying is
    // the worse failure; the UI still shows the original range from `raw`.
    const range = RANGE_RE.exec(rest)
    if (range) {
      const second = matchNumber(rest.slice(range[0].length))
      if (second) {
        amount = Math.max(lead.value, second.value)
        rest = rest.slice(range[0].length + second.length)
        confidence = 'range'
      }
    }

    rest = rest.replace(/^\s+/, '')
    const unitMatch = matchUnitAt(rest, lang)
    if (unitMatch) {
      const name = stripConnector(rest.slice(unitMatch.length).replace(/^\s+/, '')).trim()
      const vague = unitMatch.unit === 'qb' || unitMatch.unit === 'pinch'
      return {
        amount: vague && unitMatch.unit === 'qb' ? null : amount,
        unit: unitMatch.unit,
        name,
        prepNote,
        raw,
        lang: unitMatch.lang,
        confidence,
      }
    }

    // A number with no unit is a count: "2 carote" means two of them.
    return { amount, unit: 'pcs', name: stripConnector(rest).trim(), prepNote, raw, lang: null, confidence }
  }

  // --- leading unit, no number: "a pinch of salt", "un pizzico di sale" -----
  const bare = matchBareUnit(body, lang)
  if (bare) return { ...bare, prepNote, raw }

  // --- trailing form: "pasta 300 g", "olio q.b.", "sale qb" -----------------
  const trailing = matchTrailing(body, lang)
  if (trailing) return { ...trailing, prepNote, raw }

  // --- no number anywhere: assume one of them, and say so ------------------
  return {
    amount: 1,
    unit: 'pcs',
    name: body,
    prepNote,
    raw,
    lang: null,
    confidence: 'implied-count',
  }
}

/**
 * Indefinite articles skipped when a unit leads with no number of its own.
 * Only ever consumed when a unit really does follow, so "una cipolla" keeps
 * its article and falls through to the implied count.
 */
const ARTICLES = new Set(['a', 'an', 'un', 'una', 'uno', 'unos', 'unas'])

/** "a pinch of salt", "un pizzico di sale", "tazza di farina" — unit, no number. */
function matchBareUnit(body: string, lang?: LangCode): Omit<ParsedItem, 'raw' | 'prepNote'> | null {
  let rest = body
  const article = /^([\p{L}]+)\s+/u.exec(rest)
  if (article && ARTICLES.has(normalizeToken(article[1]!))) rest = rest.slice(article[0].length)

  const unitMatch = matchUnitAt(rest, lang)
  if (!unitMatch) return null

  const name = stripConnector(rest.slice(unitMatch.length).replace(/^\s+/, '')).trim()
  if (!name) return null
  return {
    amount: unitMatch.unit === 'qb' ? null : 1,
    unit: unitMatch.unit,
    name,
    lang: unitMatch.lang,
    confidence: unitMatch.unit === 'qb' || unitMatch.unit === 'pinch' ? 'exact' : 'implied-count',
  }
}

/** "pasta 300 g" and "olio q.b." — the quantity trails the name. */
function matchTrailing(body: string, lang?: LangCode): Omit<ParsedItem, 'raw' | 'prepNote'> | null {
  // A bare vague marker at the end, with no number: "olio q.b."
  for (const entry of ALIAS_ENTRIES) {
    if (entry.unit !== 'qb' && entry.unit !== 'pinch') continue
    if (lang && entry.lang !== null && entry.lang !== lang) continue
    const lower = normalizeToken(body)
    if (!lower.endsWith(entry.alias)) continue
    const before = lower.charAt(lower.length - entry.alias.length - 1)
    if (before && /[a-z0-9]/.test(before)) continue
    const name = body.slice(0, body.length - entry.alias.length).replace(/[\s,]+$/, '').trim()
    if (!name) continue
    return {
      amount: entry.unit === 'pinch' ? 1 : null,
      unit: entry.unit,
      name,
      lang: entry.lang,
      confidence: 'exact',
    }
  }

  // "pasta 300 g" — a number, then optionally a unit, at the very end.
  const tail = /(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?)\s*([\p{L}]*)\s*$/u.exec(body)
  if (tail && tail.index > 0) {
    const num = matchNumber(tail[1]!)
    if (num) {
      const unitMatch = tail[2] ? matchUnitAt(tail[2], lang) : null
      if (unitMatch || !tail[2]) {
        const name = body.slice(0, tail.index).replace(/[\s,]+$/, '').trim()
        if (name) {
          return {
            amount: num.value,
            unit: unitMatch ? unitMatch.unit : 'pcs',
            name,
            lang: unitMatch ? unitMatch.lang : null,
            confidence: 'exact',
          }
        }
      }
    }
  }

  return null
}

/**
 * Write a parsed line back out as one string, for the edit field. The inverse
 * of `parseQuantityText` for everything except the exact original wording,
 * which stays available on `raw`.
 */
export function formatQuantityText(item: ParsedItem, lang: LangCode): string {
  const parts: string[] = []
  const unit = item.unit
  const display = unit ? (DISPLAY_UNIT[lang][unit] ?? unit) : ''

  if (unit === 'qb' || (unit === 'pinch' && item.amount === null)) {
    const vague = [item.name, display].filter(Boolean).join(' ').trim()
    return item.prepNote ? `${vague}, ${item.prepNote}` : vague
  }
  if (item.amount !== null) parts.push(formatNumber(item.amount))
  if (display) parts.push(display)
  if (item.name) parts.push(item.name)

  const head = parts.join(' ').trim()
  return item.prepNote ? `${head}, ${item.prepNote}` : head
}

/** Trim trailing zeroes so 2 renders as "2" and 1.5 as "1.5". */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return ''
  return String(Math.round(n * 1e4) / 1e4)
}

/**
 * Split what was typed into one item per comma or line. A comma between two
 * digits is a decimal comma ("1,5 kg farina") and stays inside its item.
 */
export function splitPantryText(text: string): string[] {
  return String(text ?? '').split(/\r?\n|,(?!\d)|(?<!\d),/).map((part) => part.trim()).filter(Boolean)
}
