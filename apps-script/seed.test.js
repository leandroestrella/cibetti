/**
 * Shape tests for the seed data (run with `npm test` → node --test). The seed
 * is what a brand-new sheet starts from, so a typo here becomes a typo in
 * everyone's kitchen.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const seed = require('./seed.js')

const UNIT_CODES = seed.UNIT_TABLE.map((u) => u.code)
const CATEGORY_NAMES = seed.SEED_LISTS.categories.map((c) => c.en)

const normalize = (s) => String(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim()

test('the unit table matches UNITS in web/src/lib/units.ts', () => {
  const source = fs.readFileSync(path.join(__dirname, '../web/src/lib/units.ts'), 'utf8')
  const block = source.slice(source.indexOf('export const UNITS'), source.indexOf('export const UNIT_CODES'))
  const web = [...block.matchAll(/^\s+(\w+): \{ family: '(\w+)', base: ([\d.]+|null) \}/gm)]
    .map((m) => ({ code: m[1], family: m[2], base: m[3] === 'null' ? null : Number(m[3]) }))
  assert.ok(web.length > 0, 'could not read the unit table out of units.ts')
  assert.deepEqual(seed.UNIT_TABLE.map(({ code, family, base }) => ({ code, family, base })), web)
})

test('seed ingredients have unique kebab ids', () => {
  const ids = seed.SEED_INGREDIENT_ROWS.map((r) => r[0])
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.match(id, /^[a-z0-9]+(-[a-z0-9]+)*$/, id)
})

test('the seed is a real starter catalog, not a sample', () => {
  assert.ok(seed.SEED_INGREDIENT_ROWS.length >= 140, `only ${seed.SEED_INGREDIENT_ROWS.length} ingredients`)
})

test('every seed ingredient is named in en, it and es', () => {
  for (const ing of seed.seedIngredients()) {
    for (const lang of ['en', 'it', 'es']) {
      assert.ok(ing.names[lang] && ing.names[lang].trim() === ing.names[lang], `${ing.id} ${lang}`)
    }
  }
})

test('every seed ingredient has a valid unit and a known category', () => {
  for (const ing of seed.seedIngredients()) {
    assert.ok(UNIT_CODES.includes(ing.defaultUnit), `${ing.id}: unit ${ing.defaultUnit}`)
    assert.ok(!['pinch', 'qb'].includes(ing.defaultUnit), `${ing.id}: a default unit cannot be vague`)
    assert.ok(CATEGORY_NAMES.includes(ing.category), `${ing.id}: category ${ing.category}`)
  }
})

test('conversions are blank or positive, never zero or a guess dressed as zero', () => {
  for (const ing of seed.seedIngredients()) {
    for (const key of ['gramsPerPiece', 'gramsPerMl']) {
      const v = ing[key]
      assert.ok(v === null || (typeof v === 'number' && isFinite(v) && v > 0), `${ing.id} ${key}: ${v}`)
    }
    if (ing.defaultUnit === 'ml') assert.equal(ing.gramsPerPiece, null, `${ing.id}: a liquid has no piece weight`)
  }
})

test('no name or alias belongs to two ingredients', () => {
  const owner = new Map()
  for (const ing of seed.seedIngredients()) {
    const spellings = new Set([...Object.values(ing.names), ...ing.aliases].map(normalize))
    for (const s of spellings) {
      assert.ok(s, `${ing.id} has an empty alias`)
      assert.ok(!owner.has(s) || owner.get(s) === ing.id, `"${s}" is used by both ${owner.get(s)} and ${ing.id}`)
      owner.set(s, ing.id)
    }
  }
})

test('the Lists seed is complete and consistent', () => {
  const L = seed.SEED_LISTS
  for (const key of ['categories', 'courses', 'tags', 'slots', 'locations']) {
    assert.ok(L[key].length > 0, key)
    const names = L[key].map((t) => t.en)
    assert.equal(new Set(names).size, names.length, `${key} has duplicates`)
    for (const t of L[key]) for (const lang of ['en', 'it', 'es']) assert.ok(t[lang], `${key} ${t.en} ${lang}`)
  }
  for (const c of L.categories) {
    assert.ok(c.aisle, c.en)
    assert.ok(Number.isInteger(c.aisleOrder) && c.aisleOrder > 0, c.en)
  }
  // An aisle has one position in the shop, whichever category row names it.
  const order = {}
  for (const c of L.categories) {
    if (c.aisle in order) assert.equal(order[c.aisle], c.aisleOrder, c.aisle)
    order[c.aisle] = c.aisleOrder
  }
  const codes = L.courses.map((c) => c.code)
  assert.equal(new Set(codes).size, codes.length)
  for (const code of codes) {
    assert.match(code, /^[A-Z]{3}$/)
    assert.notEqual(code, 'MIS', 'MIS is reserved for recipes without a course')
  }
  assert.ok(L.cuisines.length > 0)
})
