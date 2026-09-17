/**
 * Id minting — the TypeScript twin of `apps-script/ids.js`.
 *
 * The backend mints every id on a real sheet; this copy exists so mock mode
 * mints the same shapes. The two are kept line-for-line equivalent and both
 * test files run the table in `apps-script/ids.vectors.json`, so a change to one
 * that isn't made to the other fails a test instead of drifting silently.
 *
 *   - recipes `PRI-RIS-043`: course code (`MIS` when none), three letters of
 *     the title, serial per course code.
 *   - grocery rows `G-YYYYMMDD-NNNN`: serial per day.
 *   - ingredients: kebab slug of the English name, `-2`, `-3`… on collision.
 *
 * All three are minted once and never rewritten, so shared links keep working.
 */

/** Course code used when a recipe has no course, or its course has no code. */
export const MISC_COURSE_CODE = 'MIS'

/** Leading articles skipped in the title part of a recipe id (EN/IT/ES/FR). */
export const ARTICLES = [
  'the', 'a', 'an', 'il', 'lo', 'la', 'i', 'gli', 'le', 'l',
  'un', 'una', 'uno', 'el', 'los', 'las', 'les', 'une', 'des',
]

/**
 * Reduces text to a 3-char uppercase token: strips accents/punctuation and
 * leading articles, keeps digits, pads short results with X.
 */
export function threeOf(text: string): string {
  const words = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w && !ARTICLES.includes(w))
  return (words.join('').toUpperCase().slice(0, 3) || 'XXX').padEnd(3, 'X')
}

/** The code for a course, exact match first, then case-insensitive; `MIS` when none. */
export function courseCodeFor(course: string, courseCodes: Record<string, string>): string {
  const name = String(course || '').trim()
  const codes = courseCodes || {}
  if (!name) return MISC_COURSE_CODE
  let code = codes[name]
  if (!code) {
    const lower = name.toLowerCase()
    const key = Object.keys(codes).find((k) => k.toLowerCase() === lower)
    if (key !== undefined) code = codes[key]
  }
  const normalized = String(code || '').trim().toUpperCase()
  return /^[A-Z0-9]{3}$/.test(normalized) ? normalized : MISC_COURSE_CODE
}

/** The next recipe id: highest serial under the same course code, plus one. */
export function mintRecipeId(
  title: string,
  course: string,
  courseCodes: Record<string, string>,
  existingIds: string[],
): string {
  const code = courseCodeFor(course, courseCodes)
  let max = 0
  for (const id of existingIds || []) {
    const m = /^([A-Z0-9]{3})-[A-Z0-9]{3}-(\d+)$/.exec(String(id || '').trim())
    if (m && m[1] === code) max = Math.max(max, Number(m[2]))
  }
  return `${code}-${threeOf(title)}-${String(max + 1).padStart(3, '0')}`
}

/**
 * The next grocery id for an ISO `YYYY-MM-DD` day: serial per day. Pass every id
 * already used, not just the rows still on the list, or a cleared id comes back.
 */
export function mintGroceryId(day: string, existingIds: string[]): string {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || '').trim())
  if (!d) throw new Error(`grocery id needs an ISO date, got: ${day}`)
  const stamp = d[1] + d[2] + d[3]
  let max = 0
  for (const id of existingIds || []) {
    const m = /^G-(\d{8})-(\d+)$/.exec(String(id || '').trim())
    if (m && m[1] === stamp) max = Math.max(max, Number(m[2]))
  }
  return `G-${stamp}-${String(max + 1).padStart(4, '0')}`
}

/** Kebab slug: accents stripped, every run of non-alphanumerics becomes one hyphen. */
export function slugify(name: string): string {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** An ingredient id: the slug, then `-2`, `-3`… on collision; `ingredient` when empty. */
export function mintIngredientId(name: string, existingIds: string[]): string {
  const base = slugify(name) || 'ingredient'
  const used = new Set((existingIds || []).map(String))
  let id = base
  let n = 2
  while (used.has(id)) id = `${base}-${n++}`
  return id
}
