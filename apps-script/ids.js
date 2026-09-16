/**
 * Cibetti — id minting (framework-free, no SpreadsheetApp).
 *
 * Three kinds of id, all minted exactly once and never rewritten afterwards:
 *
 *   - recipes, the "Artusi number" `PRI-RIS-043`: the course's 3-letter code
 *     (from the Lists tab; `MIS` when the recipe has no course or the course has
 *     no code), three letters of the title via `threeOf`, and a serial counted
 *     per course code. Renaming a recipe or moving it to another course does not
 *     change its id — links people have shared must keep working.
 *   - grocery rows `G-YYYYMMDD-NNNN`: the day the row was added and a serial
 *     counted per day.
 *   - ingredients: a kebab slug of the English name, `olive-oil`.
 *
 * `web/src/api/ids.ts` is a line-for-line TypeScript twin used by mock mode.
 * Both test files run the same table of cases from `ids.vectors.json`, so the
 * two can never disagree silently: change one, change both, and extend the
 * table.
 *
 * Loaded by Apps Script (every declaration becomes a global) and by Node (via
 * the guarded `module.exports` at the bottom).
 */

/** Course code used when a recipe has no course, or its course has no code. */
var MISC_COURSE_CODE = 'MIS'

/**
 * Leading articles skipped when deriving the title part of a recipe id
 * (EN/IT/ES/FR). Kept identical to georgie's list on purpose.
 */
var ARTICLES = [
  'the', 'a', 'an', 'il', 'lo', 'la', 'i', 'gli', 'le', 'l',
  'un', 'una', 'uno', 'el', 'los', 'las', 'les', 'une', 'des',
]

/**
 * Reduces text to a 3-char uppercase token: strips accents/punctuation and
 * leading articles, keeps digits, pads short results with X.
 * @param {string} text
 * @return {string}
 */
function threeOf(text) {
  var words = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip accents (combining diacritics)
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(function (w) { return w && ARTICLES.indexOf(w) === -1 })
  return (words.join('').toUpperCase().slice(0, 3) || 'XXX').padEnd(3, 'X')
}

/**
 * The course code for a course name, matched exactly first and then
 * case-insensitively (the Lists tab is hand-edited). `MIS` when there is none.
 * @param {string} course
 * @param {Object<string, string>} courseCodes course name → code
 * @return {string}
 */
function courseCodeFor(course, courseCodes) {
  var name = String(course || '').trim()
  var codes = courseCodes || {}
  if (!name) return MISC_COURSE_CODE
  var code = codes[name]
  if (!code) {
    var lower = name.toLowerCase()
    for (var key in codes) {
      if (Object.prototype.hasOwnProperty.call(codes, key) && key.toLowerCase() === lower) {
        code = codes[key]
        break
      }
    }
  }
  code = String(code || '').trim().toUpperCase()
  return /^[A-Z0-9]{3}$/.test(code) ? code : MISC_COURSE_CODE
}

/**
 * Mints the next recipe id. The serial is one more than the highest serial
 * already used under the same course code, whatever the title letters, and is
 * zero-padded to three digits; past 999 it simply grows to four.
 * @param {string} title
 * @param {string} course
 * @param {Object<string, string>} courseCodes course name → code
 * @param {string[]} existingIds every recipe id already on the sheet
 * @return {string}
 */
function mintRecipeId(title, course, courseCodes, existingIds) {
  var code = courseCodeFor(course, courseCodes)
  var max = 0
  var ids = existingIds || []
  for (var i = 0; i < ids.length; i++) {
    var m = /^([A-Z0-9]{3})-[A-Z0-9]{3}-(\d+)$/.exec(String(ids[i] || '').trim())
    if (m && m[1] === code) max = Math.max(max, Number(m[2]))
  }
  return code + '-' + threeOf(title) + '-' + String(max + 1).padStart(3, '0')
}

/**
 * Mints the next grocery id for a day. `day` is an ISO `YYYY-MM-DD` string the
 * caller computes in the sheet's timezone, which keeps this function free of
 * clocks and timezones. The serial is per day, four digits, growing past 9999.
 * Clearing checked rows deletes them, so pass the grocery ids recorded on the
 * History tab as well, or a cleared id can be handed out again the same day.
 * @param {string} day ISO date
 * @param {string[]} existingIds every grocery id already used (sheet + History)
 * @return {string}
 */
function mintGroceryId(day, existingIds) {
  var d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || '').trim())
  if (!d) throw new Error('grocery id needs an ISO date, got: ' + day)
  var stamp = d[1] + d[2] + d[3]
  var max = 0
  var ids = existingIds || []
  for (var i = 0; i < ids.length; i++) {
    var m = /^G-(\d{8})-(\d+)$/.exec(String(ids[i] || '').trim())
    if (m && m[1] === stamp) max = Math.max(max, Number(m[2]))
  }
  return 'G-' + stamp + '-' + String(max + 1).padStart(4, '0')
}

/**
 * Kebab slug of a name: accents stripped, anything that isn't a letter or digit
 * becomes a single hyphen. Articles are kept (`olio-d-oliva`), unlike recipe
 * ids, because a slug should still read as the name.
 * @param {string} name
 * @return {string} '' when nothing usable is left
 */
function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * Mints an ingredient id: the slug of `name`, then `-2`, `-3`… on collision.
 * Falls back to `ingredient` when the name has no usable characters.
 * @param {string} name usually the English name
 * @param {string[]} existingIds every ingredient id already on the sheet
 * @return {string}
 */
function mintIngredientId(name, existingIds) {
  var base = slugify(name) || 'ingredient'
  var used = {}
  var ids = existingIds || []
  for (var i = 0; i < ids.length; i++) used[String(ids[i])] = true
  var id = base
  var n = 2
  while (used[id]) id = base + '-' + n++
  return id
}

// Node-only export (skipped in Apps Script, where `module` is undefined).
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    MISC_COURSE_CODE: MISC_COURSE_CODE,
    ARTICLES: ARTICLES,
    threeOf: threeOf,
    courseCodeFor: courseCodeFor,
    mintRecipeId: mintRecipeId,
    mintGroceryId: mintGroceryId,
    slugify: slugify,
    mintIngredientId: mintIngredientId,
  }
}
