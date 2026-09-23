/**
 * Turning typed and pasted recipe text into lines and steps, for the editor.
 *
 * Pure. The parser (`parse.ts`) does the quantity work; this adds what an
 * editor needs around it: splitting a pasted list or method, keeping headings as
 * groups, writing a line back out for its input, and noticing when a step's
 * text names a duration worth a timer.
 */
import type { RecipeIngredient } from '@/api/types'
import { resolveIngredient, type IngredientIndex } from './ingredients'
import { splitPantryText } from './pantry'
import { formatQuantityText, parseQuantityText, type LangCode, type ParsedItem } from './parse'

/** One line of a pasted ingredient list, with the heading it sat under. */
export interface PastedLine {
  text: string
  group: string
}

const BULLET_RE = /^\s*(?:[-*•·–—▪◦]|\d+[.)]\s)\s*/u

/**
 * Split a pasted ingredient list into lines. Bullets and list numbering are
 * dropped; blank lines are skipped; a line ending in ":" ("for the sauce:") is
 * a heading, and becomes the group of the lines under it.
 *
 * A single line is split at its commas instead, like adding to the pantry
 * ("farina, uova, sale"). With several lines a comma stays inside its line,
 * where it starts the prep note ("2 onions, finely chopped").
 */
export function splitIngredientList(text: string): PastedLine[] {
  const source = String(text ?? '').trim()
  return ingredientLines(/\n/.test(source) ? source.split(/\r?\n/) : splitPantryText(source))
}

/**
 * Lines already apart, one ingredient each (an import's list): bullets and
 * numbering dropped, blanks skipped, headings kept as groups. A comma stays
 * inside its line.
 */
export function ingredientLines(rawLines: string[]): PastedLine[] {
  const out: PastedLine[] = []
  let group = ''
  for (const rawLine of rawLines) {
    const line = rawLine.replace(BULLET_RE, '').trim()
    if (!line) continue
    if (/:\s*$/.test(line) && !/\d/.test(line)) {
      group = line.replace(/:\s*$/, '').trim()
      continue
    }
    out.push({ text: line, group })
  }
  return out
}

/** One step of a pasted method, with the heading it sat under. */
export interface PastedStep {
  text: string
  group: string
  minutes: number | null
}

// "1." "2)" "Step 3:" "Passo 3 -" "Paso 3." and bullets. A number must not run
// into another digit, so "1.5 kg…" at the start of a step is left alone.
const STEP_MARK_RE = /^\s*(?:[-*•·–—▪◦]\s*|\d+[.)](?!\d)\s*|(?:step|passo|passaggio|paso)\s*\d+\s*[:.)–—-]?\s*)/iu

/**
 * Split a pasted method into steps: one per line, blank lines skipped, list
 * numbering and bullets dropped. A line ending in ":" ("for the sauce:") is a
 * heading, and becomes the group of the steps under it. Each step's minutes
 * come from a duration in its text, as when typed.
 *
 * A single paragraph stays one step: sentences often don't match steps.
 */
export function splitStepList(text: string): PastedStep[] {
  const out: PastedStep[] = []
  let group = ''
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.replace(STEP_MARK_RE, '').trim()
    if (!line) continue
    if (/:\s*$/.test(line) && !/\d/.test(line)) {
      group = line.replace(/:\s*$/, '').trim()
      continue
    }
    out.push({ text: line, group, minutes: durationMinutes(line) })
  }
  return out
}

/** A recipe line from its typed text, with what the parser assumed. */
export interface LineDraft {
  line: RecipeIngredient
  parsed: ParsedItem
}

/**
 * Parse one typed line in the recipe's language. The catalog id is stored only
 * for an exact name or alias: an inflection guess or an unknown word stays an
 * ad-hoc line (matching still resolves it later), and an ambiguous word is
 * never linked.
 */
export function lineFromText(
  text: string,
  lang: LangCode,
  index: IngredientIndex,
  extra: { recipeId?: string; sort?: number; optional?: boolean; group?: string } = {},
): LineDraft {
  const parsed = parseQuantityText(text, lang)
  const resolution = resolveIngredient(parsed.name, index)
  const recipeId = extra.recipeId ?? ''
  const sort = extra.sort ?? 0
  return {
    parsed,
    line: {
      lineId: `${recipeId}#${sort}`,
      recipeId,
      sort,
      ingredientId: resolution.confidence === 'exact' ? resolution.id : null,
      item: parsed.name,
      qty: { amount: parsed.amount, unit: parsed.unit ?? 'pcs' },
      prepNote: parsed.prepNote,
      optional: extra.optional ?? false,
      group: extra.group ?? '',
    },
  }
}

/** A stored line written back as the text of its input. */
export function lineToText(line: RecipeIngredient, lang: LangCode): string {
  return formatQuantityText({
    amount: line.qty.amount, unit: line.qty.unit, name: line.item, prepNote: line.prepNote,
    raw: '', lang: null, confidence: 'exact',
  }, lang)
}

const MINUTE_WORDS = 'min|mins|minute|minutes|minuto|minuti|minutos|′'
const HOUR_WORDS = 'h|hr|hrs|hour|hours|ora|ore|hora|horas'
const DURATION_RE = new RegExp(
  `(\\d+(?:[.,]\\d+)?)(?:\\s*(?:-|–|to|a)\\s*(\\d+(?:[.,]\\d+)?))?\\s*(${HOUR_WORDS}|${MINUTE_WORDS})\\b`,
  'iu',
)
const ESTIMATE_RE = /(~|≈|\babout\b|\baround\b|\bcirca\b|\bunos\b|\bunas\b|\baprox|\bmore or less\b|\bo così\b)/iu

/**
 * The duration a step's text names, in minutes ("simmer 20 min" → 20,
 * "rest 1-2 h" → 120). A range takes its upper bound. null when there is none.
 */
export function durationMinutes(text: string): number | null {
  const m = DURATION_RE.exec(String(text ?? ''))
  if (!m) return null
  const upper = Number((m[2] ?? m[1]).replace(',', '.'))
  if (!Number.isFinite(upper) || upper <= 0) return null
  const hours = new RegExp(`^(${HOUR_WORDS})$`, 'i').test(m[3])
  return Math.round(hours ? upper * 60 : upper)
}

/**
 * Whether a step deserves a countdown: it names a duration, and not as an
 * estimate ("chop the onions ~5 min" is how long it tends to take, not a timer).
 */
export function suggestTimer(text: string): boolean {
  return durationMinutes(text) !== null && !ESTIMATE_RE.test(text)
}
