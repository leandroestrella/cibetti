/**
 * Turning engine values into strings a person reads.
 *
 * Kept separate from the engine on purpose: rounding and wording are display
 * concerns and must never feed back into the arithmetic, or scaling a recipe to
 * 6 and back to 2 would stop round-tripping.
 */
import type { LangCode } from './parse'
import { formatNumber } from './parse'
import { isVague, roundForDisplay, type Quantity, type UnitCode } from './units'

/** How each unit is written, per language. `pcs` is silent — "2 carrots". */
const UNIT_LABEL: Record<LangCode, Partial<Record<UnitCode, string>>> = {
  en: { tsp: 'tsp', tbsp: 'tbsp', cup: 'cup', pcs: '', pinch: 'pinch', qb: 'to taste' },
  it: { tsp: 'cucchiaino', tbsp: 'cucchiaio', cup: 'tazza', pcs: '', pinch: 'pizzico', qb: 'q.b.' },
  es: { tsp: 'cdta', tbsp: 'cda', cup: 'taza', pcs: '', pinch: 'pizca', qb: 'al gusto' },
}

/** Where a unit's word changes for more than one: "2 cucchiai", "2 cups". Abbreviations don't. */
const UNIT_LABEL_PLURAL: Record<LangCode, Partial<Record<UnitCode, string>>> = {
  en: { cup: 'cups', pinch: 'pinches' },
  it: { tsp: 'cucchiaini', tbsp: 'cucchiai', cup: 'tazze', pinch: 'pizzichi' },
  es: { cup: 'tazas', pinch: 'pizcas' },
}

/** The unit on its own, e.g. for a picker. Pass the amount to get the plural where the language has one. */
export function unitLabel(unit: UnitCode, lang: LangCode, amount: number | null = 1): string {
  const plural = amount !== null && amount !== 1 ? UNIT_LABEL_PLURAL[lang][unit] : undefined
  return plural ?? UNIT_LABEL[lang][unit] ?? unit
}

/** A number as the language writes it: "1.5" in english, "1,5" in italian and spanish. */
function localNumber(n: number, lang: LangCode): string {
  const text = formatNumber(n)
  return lang === 'en' ? text : text.replace('.', ',')
}

/**
 * A quantity as one string: "300 g", "1.5 kg", "≈ 1.5", "q.b.".
 *
 * The `≈` is not decoration — it marks that the number shown is not the number
 * being calculated with, which matters when a scaled recipe reads "1.5 onions".
 */
export function formatQuantity(q: Quantity | null, lang: LangCode): string {
  if (!q) return ''
  if (isVague(q.unit)) return unitLabel(q.unit, lang)

  // Only g and ml are promoted (to kg / l). Every other unit is left as the
  // recipe wrote it: "1 cucchiaio" must not be shown back as "15 ml".
  const promotable = q.unit === 'g' || q.unit === 'ml'
  const { q: shown, approximated } = roundForDisplay(q, promotable ? undefined : q.unit)
  if (shown.amount === null) return unitLabel(shown.unit, lang)

  const label = unitLabel(shown.unit, lang, shown.amount)
  const num = localNumber(shown.amount, lang)
  const body = label ? `${num} ${label}` : num
  return approximated ? `≈ ${body}` : body
}

/** A quantity with its ingredient: "300 g pasta", "2 carote", "sale q.b.". */
export function formatQuantityWithName(q: Quantity | null, name: string, lang: LangCode): string {
  if (!q) return name
  if (isVague(q.unit)) return `${name} ${unitLabel(q.unit, lang)}`.trim()
  const amount = formatQuantity(q, lang)
  return amount ? `${amount} ${name}`.trim() : name
}

/** Several unreconcilable parts, shown side by side: "2 pcs + 150 g". */
export function formatParts(parts: Quantity[], lang: LangCode): string {
  return parts.map((p) => formatQuantity(p, lang)).filter(Boolean).join(' + ')
}

/**
 * Minutes as a duration: 45 → "45 min", 90 → "1 h 30", 120 → "2 h".
 * Deliberately compact — these sit on cards where space is tight.
 */
export function formatMinutes(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min) || min <= 0) return ''
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  if (h === 0) return `${m} min`
  if (m === 0) return `${h} h`
  return `${h} h ${m}`
}

/** A clock for the cook-mode countdown: 90 → "1:30", 605 → "10:05". */
export function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/** Today, as the ISO date the sheet stores. Injected into pure code, never read inside it. */
export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
