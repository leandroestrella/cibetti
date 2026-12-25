/**
 * Cibetti's data model on pomuku: one table per tab of the kitchen
 * spreadsheet, and the `Users` tab as the allowlist.
 *
 * The database's tables, the REST routes, the history log's fields and how
 * each sheet column is read and written are derived from this file. Columns
 * are matched by HEADER NAME, never by position — the header text here is the
 * contract with the spreadsheet (see docs/sheet-setup.md).
 *
 * Nothing here touches a database or a server, so the SPA can import it.
 */
import { boolean, date, defineSchema, integer, list, number, slugOf, table, text, type RowOf } from '@lndrstrll/pomuku-server/schema'
import { MISC_COURSE_CODE, threeOf } from './ids.ts'
import { UNIT_CODES, type UnitCode } from './units.ts'

export const LANG_CODES = ['en', 'it', 'es'] as const
export type LangCode = (typeof LANG_CODES)[number]
export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const
export const GROCERY_SOURCES = ['manual', 'recipe', 'plan', 'restock'] as const
export const MEAL_STATUSES = ['planned', 'cooked', 'skipped'] as const
export const PRODUCT_VERDICTS = ['liked', 'disliked'] as const
export const LIST_KEYS = ['categories', 'courses', 'cuisines', 'tags', 'slots', 'locations'] as const
export type ListKey = (typeof LIST_KEYS)[number]

const unitCheck = (value: string) =>
  UNIT_CODES.includes(value.toLowerCase() as UnitCode) ? null : `"${value}" is not a known unit: ${UNIT_CODES.join(', ')}`
const unit = (header: string) => text(header, { check: unitCheck })
const notNegative = (value: number) => (value < 0 ? "can't be negative" : null)
const positive = (value: number) => (value <= 0 ? 'must be more than 0, or empty when unknown' : null)

/** The first free `<base>-001`, `-002`…, for a row that arrives without passing through the app. */
async function firstFree(base: string, digits: number, taken: (id: string) => Promise<boolean>): Promise<string> {
  for (let n = 1; ; n++) {
    const id = `${base}-${String(n).padStart(digits, '0')}`
    if (!(await taken(id))) return id
  }
}

const recipes = table({
  tab: 'Recipes',
  columns: {
    title: text('Title', { required: true }),
    course: text('Course'),
    cuisine: text('Cuisine'),
    // The servings every quantity on this recipe is written for.
    servings: number('Servings', { check: notNegative }),
    prepMin: number('Prep min', { check: notNegative }),
    cookMin: number('Cook min', { check: notNegative }),
    restMin: number('Rest min', { check: notNegative }),
    // Prep + cook + rest, for whoever reads the sheet; the app adds it up itself.
    totalMin: number('Total min'),
    difficulty: text('Difficulty', { oneOf: DIFFICULTIES }),
    tags: list('Tags'),
    language: text('Language', { oneOf: LANG_CODES }),
    source: text('Source'),
    sourceUrl: text('Source URL'),
    imageUrl: text('Image URL'),
    summary: text('Summary'),
    notes: text('Notes'),
    // Which ingredients its lines name, for whoever reads the sheet; the app reads the lines.
    ingredientIds: list('Ingredient IDs'),
    timesCooked: integer('Times cooked', { check: notNegative }),
    lastCooked: date('Last cooked'),
    favorite: boolean('Favorite'),
    archived: boolean('Archived'),
    // A recipe that lives on another site: `Source URL` is the page, with no lines or steps.
    bookmark: boolean('Bookmark'),
  },
  // A recipe saved in the app gets its course's code and the next serial after
  // every one used (see cookbook.ts). Here only the row is known, which is all
  // a recipe typed into the sheet needs to get an id nothing else has.
  id: ({ row, taken }) => firstFree(`${MISC_COURSE_CODE}-${threeOf(row.title)}`, 3, taken),
  label: (row) => row.title,
  // Recipes are meant to be shared by link.
  read: 'public',
})

const recipeIngredients = table({
  tab: 'RecipeIngredients',
  columns: {
    recipeId: text('Recipe ID', { required: true }),
    sort: number('Sort'),
    // A catalog entry; empty for a line that isn't in the catalog.
    ingredientId: text('Ingredient ID'),
    // The name as written, always kept.
    item: text('Item', { required: true }),
    qty: number('Qty', { check: notNegative }),
    unit: unit('Unit'),
    prepNote: text('Prep note'),
    optional: boolean('Optional'),
    // A sub-heading: "for the sauce". (`group` is a word of SQL's own.)
    section: text('Group'),
  },
  id: ({ row, taken }) => firstFree(row.recipeId, 2, taken),
  label: (row) => `${row.recipeId}: ${row.item}`,
  read: 'public',
})

const recipeSteps = table({
  tab: 'RecipeSteps',
  columns: {
    recipeId: text('Recipe ID', { required: true }),
    step: number('Step'),
    text: text('Text', { required: true }),
    minutes: number('Minutes', { check: notNegative }),
    // The step deserves a real countdown ("simmer 20 min").
    timer: boolean('Timer'),
    section: text('Group'),
  },
  id: ({ row, taken }) => firstFree(row.recipeId, 2, taken),
  label: (row) => `${row.recipeId}: ${row.text}`,
  read: 'public',
})

const ingredients = table({
  tab: 'Ingredients',
  columns: {
    name: text('Name', { required: true }),
    nameIt: text('Name (it)'),
    nameEs: text('Name (es)'),
    // Every other way it gets written, in any language.
    aliases: list('Aliases'),
    category: text('Category'),
    // The aisle its category is shelved in, for whoever reads the sheet; the app derives it.
    aisle: text('Aisle'),
    defaultUnit: unit('Default unit'),
    // Empty means unknown, and then the app says "can't tell" rather than guess.
    gramsPerPiece: number('Grams per piece', { check: positive }),
    gramsPerMl: number('Grams per ml', { check: positive }),
    // "I always have this": salt, water, oil.
    staple: boolean('Staple'),
    notes: text('Notes'),
    archived: boolean('Archived'),
  },
  id: ({ row }) => slugOf(row.name) || 'ingredient',
  label: (row) => row.name,
  read: 'public',
})

const pantry = table({
  tab: 'Pantry',
  columns: {
    ingredientId: text('Ingredient ID'),
    item: text('Item'),
    qty: number('Qty', { check: notNegative }),
    unit: unit('Unit'),
    location: text('Location'),
    opened: date('Opened'),
    bestBefore: date('Best before'),
    lastBought: date('Last bought'),
    // In the row's own unit; drives "running out".
    lowThreshold: number('Low threshold', { check: notNegative }),
    needsReview: boolean('Needs review'),
    notes: text('Notes'),
  },
  // One row per thing, so the id says what the thing is: two saves of the same
  // new ingredient at the same moment can't both get in.
  id: ({ row }) => row.ingredientId || slugOf(row.item ?? '') || 'item',
  label: (row) => row.item || row.ingredientId || '',
})

const grocery = table({
  tab: 'Grocery',
  columns: {
    ingredientId: text('Ingredient ID'),
    item: text('Item', { required: true }),
    qty: number('Qty', { check: notNegative }),
    unit: unit('Unit'),
    category: text('Category'),
    aisle: text('Aisle'),
    source: text('Source', { oneOf: GROCERY_SOURCES }),
    // A recipe id, or a plan week like `2026-W35`.
    sourceId: text('Source ID'),
    // Moments, not days: ISO text.
    added: text('Added'),
    addedBy: text('Added by'),
    checked: boolean('Checked'),
    checkedAt: text('Checked at'),
    // What was actually bought, often not what was asked.
    boughtQty: number('Bought qty', { check: notNegative }),
    boughtUnit: unit('Bought unit'),
    notes: text('Notes'),
  },
  id: ({ row, taken }) => {
    const day = /^\d{4}-\d{2}-\d{2}/.exec(row.added ?? '')?.[0] ?? new Date().toISOString().slice(0, 10)
    return firstFree(`G-${day.replace(/-/g, '')}`, 4, taken)
  },
  label: (row) => row.item,
})

const plan = table({
  tab: 'MealPlan',
  columns: {
    date: date('Date', { required: true }),
    slot: text('Slot', { required: true }),
    // May be empty: "leftovers" and "pizza out" can be planned too.
    recipeId: text('Recipe ID'),
    title: text('Title'),
    servings: number('Servings', { check: notNegative }),
    note: text('Note'),
    status: text('Status', { oneOf: MEAL_STATUSES }),
    addedBy: text('Added by'),
  },
  // One meal per day and slot.
  id: ({ row }) => `${row.date}-${slugOf(row.slot)}`,
  label: (row) => row.title || `${row.date} ${row.slot}`,
})

const products = table({
  tab: 'Products',
  columns: {
    name: text('Name', { required: true }),
    brand: text('Brand'),
    // The catalog ingredient it's a kind of.
    ingredientId: text('Ingredient ID'),
    verdict: text('Verdict', { oneOf: PRODUCT_VERDICTS }),
    shop: text('Shop'),
    // As written: "€9", "about 12".
    price: text('Price'),
    notes: text('Notes'),
    imageUrl: text('Image URL'),
    link: text('Link'),
    archived: boolean('Archived'),
  },
  id: ({ taken }) => firstFree('PRD', 3, taken),
  label: (row) => row.name,
})

/**
 * The vocabularies: categories, courses, cuisines, tags, meal slots and pantry
 * locations, one term a row. The English name is what every other tab stores.
 */
const terms = table({
  tab: 'Terms',
  columns: {
    list: text('List', { required: true, oneOf: LIST_KEYS }),
    name: text('Name', { required: true }),
    nameIt: text('Name (it)'),
    nameEs: text('Name (es)'),
    // Categories only: the aisle it's shelved in, and that aisle's place in the walk round the shop.
    aisle: text('Aisle'),
    aisleOrder: number('Aisle order'),
    // Courses only: the three letters its recipes' ids open with.
    courseCode: text('Course code', { check: (code) => (/^[A-Za-z0-9]{3}$/.test(code) ? null : 'must be three letters') }),
    // Its place in its list.
    sort: number('Sort'),
  },
  id: ({ row }) => `${row.list}-${slugOf(row.name) || 'term'}`,
  label: (row) => row.name,
  read: 'public',
})

export const schema = defineSchema({
  tables: { recipes, recipeIngredients, recipeSteps, ingredients, pantry, grocery, plan, products, terms },
  // The kitchen sheet already has a `Validation` tab, where cibetti's own check
  // of the sheet used to write its report. pomuku clears the tab it lists its
  // problems on at every sync, so it gets one of its own.
  validationTab: 'Sync problems',
})

export type Tables = (typeof schema)['tables']
export type TableName = keyof Tables & string
export type Row<K extends TableName> = RowOf<Tables[K]>
