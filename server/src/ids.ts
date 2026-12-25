/**
 * Id minting, the one copy the backend and the web app's demo mode both use.
 *
 *   - recipes, the "Artusi number" `PRI-RIS-043`: the course's 3-letter code
 *     (`MIS` when it has none), three letters of the title, and a serial counted
 *     per course code.
 *   - grocery rows `G-YYYYMMDD-NNNN`: the day the row was added and a serial.
 *   - ingredients: a kebab slug of the English name, `olive-oil`.
 *   - products: `PRD-004`.
 *
 * Every id is minted once and never rewritten, so shared links keep working.
 */
import { slugOf, threeOf } from '@lndrstrll/pomuku-server/schema'

export { threeOf }
export const slugify = slugOf

/** Course code used when a recipe has no course, or its course has no code. */
export const MISC_COURSE_CODE = 'MIS'

/** The code for a course name, matched exactly first and then case-insensitively. */
export function courseCodeFor(course: string | null | undefined, courseCodes: Record<string, string>): string {
  const name = String(course ?? '').trim()
  if (!name) return MISC_COURSE_CODE
  const lower = name.toLowerCase()
  const found = courseCodes[name] ?? Object.entries(courseCodes).find(([key]) => key.toLowerCase() === lower)?.[1]
  const code = String(found ?? '').trim().toUpperCase()
  return /^[A-Z0-9]{3}$/.test(code) ? code : MISC_COURSE_CODE
}

/** One more than the highest serial the pattern finds among the ids. */
function nextSerial(ids: readonly string[], pattern: RegExp): number {
  let max = 0
  for (const id of ids) {
    const match = pattern.exec(String(id ?? '').trim())
    if (match) max = Math.max(max, Number(match[1]))
  }
  return max + 1
}

/** The next recipe id: the serial goes past every id its course code has had, whatever the title letters. */
export function mintRecipeId(title: string, course: string | null | undefined, courseCodes: Record<string, string>, existingIds: readonly string[]): string {
  const code = courseCodeFor(course, courseCodes)
  const serial = nextSerial(existingIds, new RegExp(`^${code}-[A-Z0-9]{3}-(\\d+)$`))
  return `${code}-${threeOf(title)}-${String(serial).padStart(3, '0')}`
}

/** The next grocery id of a day, given as `YYYY-MM-DD`. */
export function mintGroceryId(day: string, existingIds: readonly string[]): string {
  const text = String(day ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(`grocery id needs an ISO date, got: ${day}`)
  const stamp = text.replace(/-/g, '')
  return `G-${stamp}-${String(nextSerial(existingIds, new RegExp(`^G-${stamp}-(\\d+)$`))).padStart(4, '0')}`
}

/** The slug of the name, then `-2`, `-3`… when it's taken. */
export function mintIngredientId(name: string, existingIds: readonly string[]): string {
  const base = slugOf(name) || 'ingredient'
  const used = new Set(existingIds)
  let id = base
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`
  return id
}

export function mintProductId(existingIds: readonly string[]): string {
  return `PRD-${String(nextSerial(existingIds, /^PRD-(\d+)$/)).padStart(3, '0')}`
}

/** Case-, accent- and punctuation-insensitive form of a name. */
export function normalizeName(text: string | null | undefined): string {
  return String(text ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim()
}

/** What makes two rows the same thing: the catalog id, or the name as written when there is none. */
export function itemKey(ingredientId: string | null | undefined, name: string | null | undefined): string {
  return ingredientId ? String(ingredientId) : `~${normalizeName(name)}`
}
