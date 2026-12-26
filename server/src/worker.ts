/**
 * Cibetti's backend: a Cloudflare Worker serving a JSON API under `/api/v1`,
 * with a D1 database in the middle and the kitchen spreadsheet kept in sync
 * both ways. Sign-in, the allowlist, the history log, every table's REST routes
 * and the sheet sync come from pomuku; this file adds what is Cibetti's own:
 *
 *   GET    /bootstrap               public — recipe cards, the catalog and the lists
 *   GET    /cookbook/:id            public — a recipe with its lines and steps
 *   POST   /cookbook                saves a recipe, its lines and its steps together
 *   DELETE /cookbook/:id            removes all three; refused while it's planned
 *   POST   /cookbook/:id/archive | favorite | cooked | image
 *   POST   /catalog, /catalog/:id/archive
 *   GET    /kitchen                 pantry, shopping list, plan and products
 *   POST   /kitchen/pantry, …/deduct, …/remove
 *   POST   /kitchen/grocery, …/clear, …/:id/check, …/:id/uncheck
 *   POST   /kitchen/plan, …/remove
 *   POST   /kitchen/products, …/:id/archive, …/:id/image
 *   POST   /lists, /lists/remove
 *   GET    /activity                the history log, filtered and paged
 *   GET    /check                   what's inconsistent in the data
 *   POST   /import/page, /import/recipe, /import/draft
 *
 * Recipes are meant to be shared by link, so the first two are open to anyone;
 * everything else needs a person on the `Users` tab. The browser computes
 * quantities (matching, shortfalls, deductions); this only checks and stores
 * them.
 */
import { ApiError, createApp, reader, type AppContext, type AppOptions, type Env, type SqlValue, type Table } from '@lndrstrll/pomuku-server'
import { check, needsData } from './checks.ts'
import { itemKey, mintGroceryId, mintIngredientId, mintProductId, mintRecipeId } from './ids.ts'
import { storeImage, type ImageHost } from './images.ts'
import { importRecipe, readRecipePage } from './importer.ts'
import { amount, atLeastZero, isObject, items, object, requiredQuantity, requiredText, rounded, webUrl, words, type Body } from './request.ts'
import { buildImportPrompt, parseImportReply, toRecipe, type ImportedRecipe } from './recipeImport.ts'
import { DIFFICULTIES, GROCERY_SOURCES, LANG_CODES, LIST_KEYS, MEAL_STATUSES, PRODUCT_VERDICTS, schema, type ListKey, type Row, type TableName } from './schema.ts'
import {
  inOrder, toCard, toGroceryItem, toIngredient, toLine, toLists, toPantryItem, toPlanEntry, toProduct, toStep, totalMin, type RecipeFull,
} from './shapes.ts'
import { transaction, type Transaction } from './transaction.ts'

export interface CibettiEnv extends Env {
  /** The household's time zone, which decides what day "today" is; UTC when empty. */
  TIME_ZONE?: string
  IMAGE_UPLOAD_URL?: string
  IMAGE_UPLOAD_SECRET?: string
  IMAGE_UPLOAD_PREFIX?: string
  GEMINI_API_KEY?: string
  GEMINI_MODEL?: string
}

type Ctx = AppContext<CibettiEnv>

/** The fields the history log shows for each thing, in the order a person reads them. */
const LOGGED = {
  recipes: ['title', 'course', 'cuisine', 'servings', 'prepMin', 'cookMin', 'restMin', 'difficulty', 'tags', 'language', 'source', 'sourceUrl',
    'imageUrl', 'summary', 'notes', 'favorite', 'archived', 'bookmark', 'timesCooked', 'lastCooked', 'ingredients', 'steps'],
  ingredients: ['names', 'aliases', 'category', 'defaultUnit', 'gramsPerPiece', 'gramsPerMl', 'staple', 'notes', 'archived'],
  pantry: ['item', 'ingredientId', 'qty', 'location', 'opened', 'bestBefore', 'lastBought', 'lowThreshold', 'needsReview', 'notes'],
  grocery: ['item', 'ingredientId', 'qty', 'category', 'source', 'sourceId', 'checked', 'checkedAt', 'boughtQty', 'notes'],
  plan: ['date', 'slot', 'recipeId', 'title', 'servings', 'note', 'status'],
  products: ['name', 'brand', 'ingredientId', 'verdict', 'shop', 'price', 'notes', 'imageUrl', 'link', 'archived'],
  terms: ['list', 'names', 'aisle', 'aisleOrder', 'courseCode'],
} as const

/** A row as the log shows it: `300 g` as one value, a name in every language as one list. */
function logged(row: Body | null): Body | null {
  if (!row) return null
  const together = (qty: unknown, unit: unknown) => [qty, unit].filter((part) => part !== null && part !== undefined && part !== '').join(' ')
  return {
    ...row,
    ...('unit' in row ? { qty: together(row.qty, row.unit) } : {}),
    ...('boughtUnit' in row ? { boughtQty: together(row.boughtQty, row.boughtUnit) } : {}),
    ...('nameIt' in row ? { names: [row.name, row.nameIt, row.nameEs].filter(Boolean) } : {}),
  }
}

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => {
  const word = words(value).toLowerCase() as T
  return allowed.includes(word) ? word : fallback
}

/** The app, with the parts a test replaces (the clock, Google, the sheet, the network) left open. */
export function cibetti(overrides: Partial<AppOptions<typeof schema, CibettiEnv>> & { fetch?: typeof fetch } = {}) {
  const { fetch: request = (input, init) => fetch(input, init), ...options } = overrides
  const now = options.now ?? (() => new Date())

  // --- reading ----------------------------------------------------------------

  async function rows<K extends TableName>(c: Ctx, name: K, where = '', params: SqlValue[] = []): Promise<Row<K>[]> {
    const found = await c.var.db.query(`SELECT * FROM ${name} ${where}`, params)
    return found.rows.map(reader(schema.tables[name] as unknown as Table)) as unknown as Row<K>[]
  }
  const one = async <K extends TableName>(c: Ctx, name: K, id: string) => (await rows(c, name, 'WHERE id = ?', [id]))[0] ?? null

  async function known<K extends TableName>(c: Ctx, name: K, id: string, what: string): Promise<Row<K>> {
    const row = await one(c, name, id)
    if (!row) throw new ApiError(404, `no ${what} ${id}`)
    return row
  }

  /** Every id a table has used under a prefix, deleted rows' included, so none is ever given to something else. */
  async function usedIds(c: Ctx, name: TableName, prefix: string): Promise<string[]> {
    const found = await c.var.db.query<{ id: string }>(
      `SELECT id FROM ${name} WHERE id >= ? AND id < ? UNION SELECT entity_id FROM history WHERE entity = ? AND entity_id >= ? AND entity_id < ?`,
      [prefix, `${prefix}\uffff`, name, prefix, `${prefix}\uffff`],
    )
    return found.rows.map((row) => row.id)
  }

  const lists = async (c: Ctx) => toLists(await rows(c, 'terms'))

  async function kitchen(c: Ctx) {
    const { categoryToAisle } = await lists(c)
    const plan = (await rows(c, 'plan')).map(toPlanEntry)
    return {
      pantry: (await rows(c, 'pantry')).map(toPantryItem),
      grocery: (await rows(c, 'grocery', 'ORDER BY added, id')).map((row) => toGroceryItem(row, categoryToAisle)),
      plan: plan.sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot)),
      products: (await rows(c, 'products', 'ORDER BY id')).map(toProduct),
    }
  }

  const linesOf = (c: Ctx, id: string) => rows(c, 'recipeIngredients', 'WHERE recipe_id = ? ORDER BY sort, id', [id])
  const stepsOf = (c: Ctx, id: string) => rows(c, 'recipeSteps', 'WHERE recipe_id = ? ORDER BY step, id', [id])
  const idsIn = (lines: { ingredientId: string | null }[]) => [...new Set(lines.map((line) => line.ingredientId).filter((id): id is string => Boolean(id)))]

  async function recipeFull(c: Ctx, id: string): Promise<RecipeFull | null> {
    const card = await one(c, 'recipes', id)
    if (!card) return null
    const lines = (await linesOf(c, id)).map(toLine)
    return { ...toCard(card, idsIn(lines)), ingredients: lines, steps: (await stepsOf(c, id)).map(toStep) }
  }

  /** A recipe as the log shows it, its lines and steps as text. */
  const recipeLogged = (recipe: RecipeFull) => ({
    ...recipe,
    ingredients: recipe.ingredients.map((line) => [line.qty.amount, line.qty.unit, line.item].filter((part) => part !== null && part !== '').join(' ')),
    steps: recipe.steps.map((step) => step.text),
  })

  // --- writing ----------------------------------------------------------------

  const today = (c: Ctx) => new Intl.DateTimeFormat('en-CA', { timeZone: c.env.TIME_ZONE || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now())
  const imageHost = (c: Ctx): ImageHost => ({ endpoint: c.env.IMAGE_UPLOAD_URL, secret: c.env.IMAGE_UPLOAD_SECRET, prefix: c.env.IMAGE_UPLOAD_PREFIX })

  async function sent(c: Ctx): Promise<Body> {
    const body = await c.req.json().catch(() => null)
    if (!isObject(body)) throw new ApiError(400, 'the request body must be a json object')
    return body
  }

  async function catalogId(c: Ctx, value: unknown, field: string, ids?: Set<string>): Promise<string | null> {
    const id = words(value)
    if (!id) return null
    if (!(ids ? ids.has(id) : await one(c, 'ingredients', id))) throw new ApiError(422, `${field} is not in the catalog: ${id}`)
    return id
  }

  const catalogIds = async (c: Ctx) => new Set((await c.var.db.query<{ id: string }>('SELECT id FROM ingredients')).rows.map((row) => row.id))

  async function onShelf(c: Ctx, ingredientId: string | null, item: unknown): Promise<Row<'pantry'> | null> {
    const key = itemKey(ingredientId, words(item))
    return (await rows(c, 'pantry')).find((row) => itemKey(row.ingredientId, row.item) === key) ?? null
  }

  /**
   * Saves the one pantry row for a thing. A row kept in another unit is
   * replaced and logged as an `overwrite`: its amount couldn't be carried over.
   */
  async function putOnShelf(c: Ctx, tx: Transaction, item: Body, existing: Row<'pantry'> | null, action?: string) {
    const qty = requiredQuantity(item.qty, 'qty')
    const values = {
      ingredientId: await catalogId(c, item.ingredientId, 'ingredientId'),
      item: requiredText(item.item, 'item'),
      qty: qty.amount,
      unit: qty.unit,
      location: words(item.location),
      opened: words(item.opened),
      bestBefore: words(item.bestBefore),
      lastBought: words(item.lastBought),
      lowThreshold: atLeastZero(item.lowThreshold, 'lowThreshold'),
      needsReview: item.needsReview === true,
      notes: words(item.notes),
    }
    const after = existing
      ? tx.update('pantry', existing, values)
      : tx.insert('pantry', await freeId(c, 'pantry', await schema.tables.pantry.id!({ row: { ...values } as never, taken: async () => false })), values)
    const replaced = existing?.unit && existing.unit.toLowerCase() !== qty.unit
    tx.log({ entity: 'pantry', id: after.id, label: after.item ?? '', action: replaced ? 'overwrite' : action, before: logged(existing), after: logged(after), fields: LOGGED.pantry })
  }

  /** The id itself, or with `-2`, `-3`… when a row already has it. */
  async function freeId(c: Ctx, name: TableName, base: string): Promise<string> {
    let id = base
    for (let n = 2; await one(c, name, id); n++) id = `${base}-${n}`
    return id
  }

  /** Changes one recipe's own fields, and logs it as what was done. */
  async function changeRecipe(c: Ctx, tx: Transaction, id: string, action: string, change: (row: Row<'recipes'>) => Partial<Row<'recipes'>>) {
    const before = await known(c, 'recipes', id, 'recipe')
    const after = tx.update('recipes', before, change(before))
    tx.log({ entity: 'recipes', id, label: after.title, action, before, after, fields: LOGGED.recipes.slice(0, -2) })
  }

  async function changeProduct(c: Ctx, tx: Transaction, id: string, action: string, change: Partial<Row<'products'>>) {
    const before = await known(c, 'products', id, 'product')
    const after = tx.update('products', before, change)
    tx.log({ entity: 'products', id, label: after.name, action, before: logged(before), after: logged(after), fields: LOGGED.products })
  }

  return createApp<typeof schema, CibettiEnv>({
    name: 'cibetti',
    version: '1.0.0',
    schema,
    routes: (api, { allow }) => {
      /** Runs a write for someone on the allowlist: all of it, or none. */
      async function write(c: Ctx, work: (tx: Transaction, body: Body) => Promise<void>, options: { body?: boolean } = {}) {
        allow(c, 'member', 'write')
        const body = options.body === false ? {} : await sent(c)
        const { name, kind } = c.var.actor!
        const tx = transaction(c.var.db, { name, kind }, now())
        await work(tx, body)
        await tx.commit(c.var.changes)
      }

      // --- the cookbook ---------------------------------------------------------

      /**
       * What the collection page needs, in one request. Archived recipes are
       * included and flagged, so a cook can bring one back; the page hides them.
       */
      api.get('/bootstrap', async (c) => {
        const taxonomy = await lists(c)
        const named = await c.var.db.query<{ recipe_id: string; ingredient_id: string }>(
          "SELECT recipe_id, ingredient_id FROM recipeIngredients WHERE ingredient_id IS NOT NULL ORDER BY recipe_id, sort, id",
        )
        const byRecipe = new Map<string, Set<string>>()
        for (const line of named.rows) byRecipe.set(line.recipe_id, (byRecipe.get(line.recipe_id) ?? new Set()).add(line.ingredient_id))
        return c.json({
          ok: true,
          recipes: (await rows(c, 'recipes', 'ORDER BY id')).map((row) => toCard(row, [...(byRecipe.get(row.id) ?? [])])),
          ingredients: (await rows(c, 'ingredients', 'WHERE archived IS NOT 1 ORDER BY id')).map((row) => toIngredient(row, taxonomy.categoryToAisle)),
          lists: taxonomy,
        })
      })

      /** One recipe; null when there's none. An archived one still opens: its link may have been shared. */
      api.get('/cookbook/:id', async (c) => c.json({ ok: true, recipe: await recipeFull(c, c.req.param('id')) }))

      /**
       * Saves a recipe with its lines and steps. An empty id mints one. Cook
       * counts, favorite and archived stay as they are: they have their own calls.
       *
       * A bookmark is a recipe that lives on another site: it needs a link, has
       * no lines or steps, and may have no servings. Saving it again with
       * `bookmark: false` and its lines turns it into a recipe, id kept.
       */
      api.post('/cookbook', async (c) => {
        let id = ''
        await write(c, async (tx, body) => {
          const recipe = object(body.recipe, 'recipe')
          const title = requiredText(recipe.title, 'title')
          const lines = Array.isArray(recipe.ingredients) ? recipe.ingredients : []
          const steps = Array.isArray(recipe.steps) ? recipe.steps : []
          const bookmark = recipe.bookmark === true
          if (bookmark) {
            webUrl(recipe.sourceUrl, 'sourceUrl')
            if (lines.length || steps.length) throw new ApiError(422, 'a bookmark has no ingredients or steps: save it as a recipe instead')
          }
          let servings = amount(recipe.servings, 'servings')
          if (servings !== null && servings <= 0) servings = null
          if (!bookmark && servings === null) throw new ApiError(422, 'servings must be a positive number')

          id = words(recipe.id)
          const before = id ? await recipeFull(c, id) : null
          if (id && !before) throw new ApiError(404, `no recipe ${id} (leave id empty to create one)`)
          if (!id) id = mintRecipeId(title, words(recipe.course), (await lists(c)).courseCodes, await usedIds(c, 'recipes', ''))

          const catalog = await catalogIds(c)
          const newLines = []
          for (const [i, raw] of lines.entries()) {
            const line = object(raw, `ingredients[${i}]`)
            const qty = requiredQuantity(line.qty, `ingredients[${i}].qty`)
            newLines.push({
              recipeId: id,
              sort: i + 1,
              ingredientId: await catalogId(c, line.ingredientId, `ingredients[${i}].ingredientId`, catalog),
              item: requiredText(line.item, `ingredients[${i}].item`),
              qty: qty.amount,
              unit: qty.unit,
              prepNote: words(line.prepNote),
              optional: line.optional === true,
              section: words(line.group),
            })
          }
          const newSteps = steps.map((raw, i) => {
            const step = object(raw, `steps[${i}]`)
            return {
              recipeId: id,
              step: i + 1,
              text: requiredText(step.text, `steps[${i}].text`),
              minutes: atLeastZero(step.minutes, `steps[${i}].minutes`),
              timer: step.timer === true,
              section: words(step.group),
            }
          })

          const prepMin = amount(recipe.prepMin, 'prepMin')
          const cookMin = amount(recipe.cookMin, 'cookMin')
          const restMin = amount(recipe.restMin, 'restMin')
          const values = {
            title, servings, prepMin, cookMin, restMin, bookmark,
            course: words(recipe.course),
            cuisine: words(recipe.cuisine),
            totalMin: totalMin(prepMin, cookMin, restMin),
            difficulty: oneOf(recipe.difficulty, ['', ...DIFFICULTIES], ''),
            tags: (Array.isArray(recipe.tags) ? recipe.tags : []).map(words),
            language: oneOf(recipe.language, LANG_CODES, 'en'),
            source: words(recipe.source),
            sourceUrl: words(recipe.sourceUrl),
            imageUrl: words(recipe.imageUrl),
            summary: words(recipe.summary),
            notes: words(recipe.notes),
            ingredientIds: idsIn(newLines),
          }
          const card = await one(c, 'recipes', id)
          const saved = card
            ? tx.update('recipes', card, values)
            : tx.insert('recipes', id, { ...values, timesCooked: 0, favorite: false, archived: false })
          const savedLines = saveChildren(tx, 'recipeIngredients', id, await linesOf(c, id), newLines)
          const savedSteps = saveChildren(tx, 'recipeSteps', id, await stepsOf(c, id), newSteps)

          const after = { ...toCard(saved, idsIn(newLines)), ingredients: savedLines.map(toLine), steps: savedSteps.map(toStep) }
          tx.log({ entity: 'recipes', id, label: title, before: before && recipeLogged(before), after: recipeLogged(after), fields: LOGGED.recipes })
        })
        return c.json({ ok: true, recipe: await recipeFull(c, id) })
      })

      /**
       * Lines and steps are saved over the ones already there, in order, so
       * only the rows that really changed are written to the sheet.
       */
      function saveChildren<K extends 'recipeIngredients' | 'recipeSteps'>(tx: Transaction, name: K, recipeId: string, old: Row<K>[], next: Body[]): Row<K>[] {
        const taken = new Set(old.map((row) => row.id))
        let n = 0
        const mint = () => {
          let id: string
          do id = `${recipeId}-${String(++n).padStart(2, '0')}`
          while (taken.has(id))
          return id
        }
        const saved = next.map((values, i) => (old[i] ? tx.update(name, old[i], values) : tx.insert(name, mint(), values)))
        for (const row of old.slice(next.length)) tx.remove(name, row)
        return saved
      }

      /**
       * Removes a recipe for good. One still on a planned meal is refused, so
       * the plan never points at nothing; a meal already cooked keeps its own
       * title and doesn't count. The log keeps the whole recipe.
       */
      api.delete('/cookbook/:id', async (c) => {
        const id = c.req.param('id')
        await write(c, async (tx) => {
          const card = await known(c, 'recipes', id, 'recipe')
          const planned = (await rows(c, 'plan', 'WHERE recipe_id = ?', [id])).filter((row) => row.status !== 'cooked')
          if (planned.length) throw new ApiError(422, `recipe in use: ${planned.length} planned meal(s); take it off the plan first`)
          const before = (await recipeFull(c, id))!
          for (const line of await linesOf(c, id)) tx.remove('recipeIngredients', line)
          for (const step of await stepsOf(c, id)) tx.remove('recipeSteps', step)
          tx.remove('recipes', card)
          tx.log({ entity: 'recipes', id, label: before.title, before: recipeLogged(before), after: null, fields: LOGGED.recipes })
        }, { body: false })
        return c.json({ ok: true, id })
      })

      api.post('/cookbook/:id/archive', async (c) => {
        const id = c.req.param('id')
        await write(c, async (tx, body) => {
          const archived = body.archived !== false
          await changeRecipe(c, tx, id, archived ? 'archive' : 'unarchive', () => ({ archived }))
        })
        return c.json({ ok: true, recipe: await recipeFull(c, id) })
      })

      /** Stars a recipe or not; without `favorite`, flips it. */
      api.post('/cookbook/:id/favorite', async (c) => {
        const id = c.req.param('id')
        await write(c, (tx, body) =>
          changeRecipe(c, tx, id, 'favorite', (row) => ({ favorite: typeof body.favorite === 'boolean' ? body.favorite : !row.favorite })))
        return c.json({ ok: true, recipe: await recipeFull(c, id) })
      })

      /**
       * Counts a cook and dates it today; with a date and slot, marks that meal
       * cooked too. Taking things out of the pantry is separate, and opt-in.
       */
      api.post('/cookbook/:id/cooked', async (c) => {
        const id = c.req.param('id')
        await write(c, async (tx, body) => {
          await changeRecipe(c, tx, id, 'cooked', (row) => ({ timesCooked: (row.timesCooked ?? 0) + 1, lastCooked: today(c) }))
          const meal = (await rows(c, 'plan', 'WHERE date = ? AND slot = ?', [words(body.date), words(body.slot)]))[0]
          if (meal && meal.status !== 'cooked') {
            const after = tx.update('plan', meal, { status: 'cooked' })
            tx.log({ entity: 'plan', id: meal.id, label: meal.title ?? '', action: 'cooked', before: logged(meal), after: logged(after), fields: LOGGED.plan })
          }
        })
        return c.json({ ok: true, recipe: await recipeFull(c, id), kitchen: await kitchen(c) })
      })

      api.post('/cookbook/:id/image', async (c) => {
        const id = c.req.param('id')
        await write(c, async (tx, body) => {
          await known(c, 'recipes', id, 'recipe')
          const imageUrl = await storeImage(id, body, imageHost(c), request, now())
          await changeRecipe(c, tx, id, 'image', () => ({ imageUrl }))
        })
        return c.json({ ok: true, recipe: await recipeFull(c, id) })
      })

      // --- the ingredient catalog -------------------------------------------------

      /** Saves a catalog ingredient; an empty id mints one from the English name. */
      api.post('/catalog', async (c) => {
        let id = ''
        await write(c, async (tx, body) => {
          const input = object(body.ingredient, 'ingredient')
          const names = isObject(input.names) ? input.names : {}
          const name = requiredText(names.en, 'names.en')
          const weight = (value: unknown, field: string) => {
            const grams = amount(value, field)
            if (grams !== null && grams <= 0) throw new ApiError(422, `${field} must be positive, or blank when unknown`)
            return grams
          }
          const category = words(input.category)
          const values = {
            name,
            nameIt: words(names.it),
            nameEs: words(names.es),
            aliases: [...new Set((Array.isArray(input.aliases) ? input.aliases : []).map(words).filter(Boolean))],
            category,
            aisle: (await lists(c)).categoryToAisle[category] ?? '',
            defaultUnit: words(input.defaultUnit).toLowerCase() || 'g',
            gramsPerPiece: weight(input.gramsPerPiece, 'gramsPerPiece'),
            gramsPerMl: weight(input.gramsPerMl, 'gramsPerMl'),
            staple: input.staple === true,
            notes: words(input.notes),
          }
          id = words(input.id)
          const before = id ? await known(c, 'ingredients', id, 'ingredient') : null
          if (!id) id = mintIngredientId(name, [...(await catalogIds(c))])
          const after = before ? tx.update('ingredients', before, values) : tx.insert('ingredients', id, { ...values, archived: false })
          tx.log({ entity: 'ingredients', id, label: name, before: logged(before), after: logged(after), fields: LOGGED.ingredients })
        })
        return c.json({ ok: true, ingredient: toIngredient((await one(c, 'ingredients', id))!, (await lists(c)).categoryToAisle) })
      })

      api.post('/catalog/:id/archive', async (c) => {
        const id = c.req.param('id')
        await write(c, async (tx, body) => {
          const archived = body.archived !== false
          const before = await known(c, 'ingredients', id, 'ingredient')
          const after = tx.update('ingredients', before, { archived })
          tx.log({ entity: 'ingredients', id, label: before.name, action: archived ? 'archive' : 'unarchive', before: logged(before), after: logged(after), fields: LOGGED.ingredients })
        })
        return c.json({ ok: true, ingredient: toIngredient((await one(c, 'ingredients', id))!, (await lists(c)).categoryToAisle) })
      })

      // --- the kitchen ------------------------------------------------------------

      const answerKitchen = async (c: Ctx) => c.json({ ok: true, kitchen: await kitchen(c) })

      api.get('/kitchen', async (c) => {
        allow(c, 'member', 'read')
        return answerKitchen(c)
      })

      api.post('/kitchen/pantry', async (c) => {
        await write(c, async (tx, body) => {
          const item = object(body.item, 'item')
          await putOnShelf(c, tx, item, await onShelf(c, words(item.ingredientId) || null, item.item))
        })
        return answerKitchen(c)
      })

      api.post('/kitchen/pantry/remove', async (c) => {
        await write(c, async (tx, body) => {
          const row = await onShelf(c, words(body.ingredientId) || null, body.item)
          if (!row) throw new ApiError(404, `no pantry row for ${words(body.ingredientId) || words(body.item)}`)
          tx.remove('pantry', row)
          tx.log({ entity: 'pantry', id: row.id, label: row.item ?? '', before: logged(row), after: null, fields: LOGGED.pantry })
        })
        return answerKitchen(c)
      })

      /** Cook mode's deduction: every patch names a row on the shelf, and only its quantity changes. */
      api.post('/kitchen/pantry/deduct', async (c) => {
        await write(c, async (tx, body) => {
          const shelf = new Map((await rows(c, 'pantry')).map((row) => [itemKey(row.ingredientId, row.item), row]))
          for (const [i, patch] of items(body.patches, 'patches').entries()) {
            const key = itemKey(words(patch.ingredientId), words(patch.item))
            const before = shelf.get(key)
            if (!before) throw new ApiError(404, `no pantry row for ${words(patch.ingredientId) || words(patch.item)}`)
            const qty = requiredQuantity(patch.qty, `patches[${i}].qty`)
            const after = tx.update('pantry', before, { qty: qty.amount, unit: qty.unit })
            shelf.set(key, after)
            tx.log({ entity: 'pantry', id: before.id, label: before.item ?? '', action: 'cooked', before: logged(before), after: logged(after), fields: LOGGED.pantry })
          }
        })
        return answerKitchen(c)
      })

      /** Adds lines to the shopping list, adding up with an open row for the same thing in the same unit. */
      api.post('/kitchen/grocery', async (c) => {
        const ids: string[] = []
        await write(c, async (tx, body) => {
          const day = today(c)
          const { categoryToAisle } = await lists(c)
          const catalog = new Map((await rows(c, 'ingredients')).map((row) => [row.id, row]))
          const used = await usedIds(c, 'grocery', `G-${day.replace(/-/g, '')}-`)
          const open = (await rows(c, 'grocery')).filter((row) => !row.checked)
          for (const [i, line] of items(body.lines, 'lines').entries()) {
            const ingredientId = await catalogId(c, line.ingredientId, `lines[${i}].ingredientId`, new Set(catalog.keys()))
            const item = requiredText(line.item, `lines[${i}].item`)
            const qty = requiredQuantity(line.qty, `lines[${i}].qty`)
            const at = open.findIndex((row) => itemKey(row.ingredientId, row.item) === itemKey(ingredientId, item))
            const before = open[at]
            if (before && before.unit?.toLowerCase() === qty.unit && before.qty !== null && qty.amount !== null) {
              const after = tx.update('grocery', before, { qty: rounded(before.qty + qty.amount) })
              open[at] = after
              tx.log({ entity: 'grocery', id: before.id, label: before.item, before: logged(before), after: logged(after), fields: LOGGED.grocery })
              ids.push(before.id)
              continue
            }
            const id = mintGroceryId(day, used)
            used.push(id)
            const category = (ingredientId && catalog.get(ingredientId)?.category) || ''
            const after = tx.insert('grocery', id, {
              ingredientId, item, category,
              qty: qty.amount,
              unit: qty.unit,
              aisle: categoryToAisle[category] ?? '',
              source: oneOf(line.source, GROCERY_SOURCES, 'manual'),
              sourceId: words(line.sourceId),
              added: tx.at,
              addedBy: c.var.actor!.name,
              checked: false,
              notes: words(line.notes),
            })
            open.push(after)
            tx.log({ entity: 'grocery', id, label: item, before: null, after: logged(after), fields: LOGGED.grocery })
            ids.push(id)
          }
        })
        const { categoryToAisle } = await lists(c)
        const saved = new Map((await rows(c, 'grocery')).map((row) => [row.id, row]))
        return c.json({ ok: true, items: ids.flatMap((id) => (saved.has(id) ? [toGroceryItem(saved.get(id)!, categoryToAisle)] : [])) })
      })

      /** Drops every row ticked off. */
      api.post('/kitchen/grocery/clear', async (c) => {
        await write(c, async (tx) => {
          for (const row of await rows(c, 'grocery', 'WHERE checked = 1')) {
            tx.remove('grocery', row)
            tx.log({ entity: 'grocery', id: row.id, label: row.item, before: logged(row), after: null, fields: LOGGED.grocery })
          }
        }, { body: false })
        return answerKitchen(c)
      })

      /** Ticks a row off with what was bought, and puts it on the shelf when `pantry` says how much there is now. */
      api.post('/kitchen/grocery/:id/check', async (c) => {
        await write(c, async (tx, body) => {
          const before = await known(c, 'grocery', c.req.param('id'), 'grocery row')
          const bought = requiredQuantity(body.bought, 'bought')
          const after = tx.update('grocery', before, { checked: true, checkedAt: tx.at, boughtQty: bought.amount, boughtUnit: bought.unit })
          tx.log({ entity: 'grocery', id: before.id, label: before.item, action: 'check', before: logged(before), after: logged(after), fields: LOGGED.grocery })
          if (!isObject(body.pantry)) return
          const patch = body.pantry
          const ingredientId = words(patch.ingredientId) || null
          const existing = await onShelf(c, ingredientId, patch.item)
          await putOnShelf(c, tx, {
            ...(existing ? toPantryItem(existing) : {}),
            ingredientId,
            item: existing?.item || patch.item,
            qty: patch.qty,
            ...(patch.lastBought ? { lastBought: patch.lastBought } : {}),
            ...(patch.needsReview !== undefined ? { needsReview: patch.needsReview } : {}),
          }, existing)
        })
        return answerKitchen(c)
      })

      /** Puts a row back on the list. What went on the shelf stays there, on purpose. */
      api.post('/kitchen/grocery/:id/uncheck', async (c) => {
        await write(c, async (tx) => {
          const before = await known(c, 'grocery', c.req.param('id'), 'grocery row')
          const after = tx.update('grocery', before, { checked: false, checkedAt: null, boughtQty: null, boughtUnit: null })
          tx.log({ entity: 'grocery', id: before.id, label: before.item, action: 'uncheck', before: logged(before), after: logged(after), fields: LOGGED.grocery })
        }, { body: false })
        return answerKitchen(c)
      })

      /** Plans a meal; the same day and slot again replaces it. */
      api.post('/kitchen/plan', async (c) => {
        await write(c, async (tx, body) => {
          const entry = object(body.entry, 'entry')
          const date = requiredText(entry.date, 'date')
          const slot = requiredText(entry.slot, 'slot')
          const recipeId = words(entry.recipeId) || null
          const recipe = recipeId ? await known(c, 'recipes', recipeId, 'recipe') : null
          const title = words(entry.title) || recipe?.title || ''
          if (!title) throw new ApiError(422, 'a plan entry needs a recipe or a title')
          const before = (await rows(c, 'plan', 'WHERE date = ? AND slot = ?', [date, slot]))[0] ?? null
          const values = {
            date, slot, recipeId, title,
            servings: atLeastZero(entry.servings, 'servings'),
            note: words(entry.note),
            status: oneOf(entry.status, MEAL_STATUSES, 'planned'),
          }
          const base = await schema.tables.plan.id!({ row: values as never, taken: async () => false })
          const after = before ? tx.update('plan', before, values) : tx.insert('plan', await freeId(c, 'plan', base), { ...values, addedBy: c.var.actor!.name })
          tx.log({ entity: 'plan', id: after.id, label: title, before: logged(before), after: logged(after), fields: LOGGED.plan })
        })
        return answerKitchen(c)
      })

      api.post('/kitchen/plan/remove', async (c) => {
        await write(c, async (tx, body) => {
          const row = (await rows(c, 'plan', 'WHERE date = ? AND slot = ?', [words(body.date), words(body.slot)]))[0]
          if (!row) throw new ApiError(404, `no plan entry for ${words(body.date)} ${words(body.slot)}`)
          tx.remove('plan', row)
          tx.log({ entity: 'plan', id: row.id, label: row.title ?? '', before: logged(row), after: null, fields: LOGGED.plan })
        })
        return answerKitchen(c)
      })

      const answerProduct = async (c: Ctx, id: string) =>
        c.json({ ok: true, product: toProduct((await one(c, 'products', id))!), kitchen: await kitchen(c) })

      /** Saves a product. It's always a kind of some catalog ingredient: that puts it next to the shopping list's row. */
      api.post('/kitchen/products', async (c) => {
        let id = ''
        await write(c, async (tx, body) => {
          const product = object(body.product, 'product')
          const name = requiredText(product.name, 'name')
          const ingredientId = await catalogId(c, product.ingredientId, 'ingredientId')
          if (!ingredientId) throw new ApiError(422, 'ingredientId is required: pick the ingredient this product is a kind of')
          id = words(product.id)
          const before = id ? await known(c, 'products', id, 'product') : null
          if (!id) id = mintProductId(await usedIds(c, 'products', 'PRD-'))
          const values = {
            name, ingredientId,
            brand: words(product.brand),
            verdict: oneOf(product.verdict, PRODUCT_VERDICTS, 'liked'),
            shop: words(product.shop),
            price: words(product.price),
            notes: words(product.notes),
            imageUrl: words(product.imageUrl),
            link: words(product.link) && webUrl(product.link, 'link'),
          }
          const after = before ? tx.update('products', before, values) : tx.insert('products', id, { ...values, archived: false })
          tx.log({ entity: 'products', id, label: name, before: logged(before), after: logged(after), fields: LOGGED.products })
        })
        return answerProduct(c, id)
      })

      api.post('/kitchen/products/:id/archive', async (c) => {
        const id = c.req.param('id')
        await write(c, async (tx, body) => {
          const archived = body.archived !== false
          await changeProduct(c, tx, id, archived ? 'archive' : 'unarchive', { archived })
        })
        return answerProduct(c, id)
      })

      api.post('/kitchen/products/:id/image', async (c) => {
        const id = c.req.param('id')
        await write(c, async (tx, body) => {
          await known(c, 'products', id, 'product')
          await changeProduct(c, tx, id, 'image', { imageUrl: await storeImage(id, body, imageHost(c), request, now()) })
        })
        return answerProduct(c, id)
      })

      // --- the lists ----------------------------------------------------------------

      const listKey = (value: unknown): ListKey => {
        const key = words(value) as ListKey
        if (!LIST_KEYS.includes(key)) throw new ApiError(422, `unknown list: ${words(value)}`)
        return key
      }

      /**
       * Adds a term, or changes the one already there. The English name is what
       * every other table stores, so a save never rewrites it: to rename, add the
       * new term, move the rows, then remove the old one.
       */
      api.post('/lists', async (c) => {
        await write(c, async (tx, body) => {
          const list = listKey(body.list)
          const name = requiredText(body.name, 'name')
          const terms = inOrder(await rows(c, 'terms'))
          const taxonomy = toLists(terms)
          const siblings = terms.filter((row) => row.list === list)
          const before = siblings.find((row) => row.name.toLowerCase() === name.toLowerCase()) ?? null
          const names = isObject(body.names) && list !== 'cuisines' ? body.names : {}
          const values: Body = { nameIt: words(names.it), nameEs: words(names.es) }
          if (list === 'categories') {
            const aisle = requiredText(body.aisle, 'aisle')
            // Every aisle needs a place, or shopping mode can't sort the walk round the shop.
            const order = amount(body.aisleOrder, 'aisleOrder') ?? taxonomy.aisleOrder[aisle]
            if (order === undefined) throw new ApiError(422, `aisleOrder is required for a new aisle: ${aisle}`)
            Object.assign(values, { aisle, aisleOrder: order })
          }
          if (list === 'courses') {
            const code = requiredText(body.courseCode, 'courseCode').toUpperCase()
            if (!/^[A-Z]{3}$/.test(code)) throw new ApiError(422, `courseCode must be three letters, got: ${words(body.courseCode)}`)
            // Recipe ids open with this code and are minted once, so two courses sharing one would file their recipes together for good.
            const owner = siblings.find((row) => row.courseCode?.toUpperCase() === code && row.id !== before?.id)
            if (owner) throw new ApiError(422, `courseCode ${code} already belongs to ${owner.name}`)
            values.courseCode = code
          }
          const base = await schema.tables.terms.id!({ row: { list, name } as never, taken: async () => false })
          const after = before
            ? tx.update('terms', before, values)
            : tx.insert('terms', await freeId(c, 'terms', base), { ...values, list, name, sort: Math.max(0, ...siblings.map((row) => row.sort ?? 0)) + 1 })
          tx.log({ entity: 'terms', id: after.id, label: after.name, before: logged(before), after: logged(after), fields: LOGGED.terms })
          // An aisle has one place, whichever category moved it.
          if (list === 'categories') {
            for (const row of siblings) {
              if (row.id !== after.id && row.aisle === values.aisle && row.aisleOrder !== values.aisleOrder) tx.update('terms', row, { aisleOrder: values.aisleOrder })
            }
          }
        })
        return c.json({ ok: true, lists: await lists(c) })
      })

      /** Where each list's terms are used. An archived ingredient is gone from the app, so it doesn't hold its category. */
      const USES: Record<ListKey, { table: TableName; column: string; many?: boolean; unless?: string }[]> = {
        categories: [{ table: 'ingredients', column: 'category', unless: 'archived = 1' }, { table: 'grocery', column: 'category' }],
        courses: [{ table: 'recipes', column: 'course' }],
        cuisines: [{ table: 'recipes', column: 'cuisine' }],
        tags: [{ table: 'recipes', column: 'tags', many: true }],
        slots: [{ table: 'plan', column: 'slot' }],
        locations: [{ table: 'pantry', column: 'location' }],
      }

      /** Drops a term nothing uses any more. One already gone is no error, so a repeated request lands once. */
      api.post('/lists/remove', async (c) => {
        await write(c, async (tx, body) => {
          const list = listKey(body.list)
          const name = requiredText(body.name, 'name').toLowerCase()
          const inUse: string[] = []
          for (const use of USES[list]) {
            const cells = await c.var.db.query<{ value: string | null }>(
              `SELECT ${use.column} AS value FROM ${use.table} WHERE ${use.column} IS NOT NULL ${use.unless ? `AND (${use.unless}) IS NOT 1` : ''}`,
            )
            const count = cells.rows.filter(({ value }) =>
              (use.many ? (JSON.parse(value!) as string[]) : [value!]).some((word) => word.toLowerCase() === name)).length
            if (count) inUse.push(`${schema.tables[use.table].tab} ${count}`)
          }
          if (inUse.length) throw new ApiError(422, `still in use: ${inUse.join(', ')}`)
          for (const row of await rows(c, 'terms', 'WHERE list = ?', [list])) {
            if (row.name.toLowerCase() !== name) continue
            tx.remove('terms', row)
            tx.log({ entity: 'terms', id: row.id, label: row.name, before: logged(row), after: null, fields: LOGGED.terms })
          }
        })
        return c.json({ ok: true, lists: await lists(c) })
      })

      // --- the log, the check and imports ---------------------------------------------

      /**
       * The history log, newest first, narrowed by what changed or who changed
       * it, with how many entries there are and everyone who appears. Changes to
       * the users table are left out: they name people by email.
       */
      api.get('/activity', async (c) => {
        allow(c, 'member', 'read')
        const conditions = ["entity != 'users'"]
        const params: SqlValue[] = []
        const entities = (c.req.query('entity') ?? '').split(',').filter(Boolean)
        if (entities.length) {
          conditions.push(`entity IN (${entities.map(() => '?').join(', ')})`)
          params.push(...entities)
        }
        const actor = c.req.query('actor')
        if (actor) {
          conditions.push('actor = ?')
          params.push(actor)
        }
        const where = conditions.join(' AND ')
        const offset = Math.max(0, Math.floor(Number(c.req.query('offset')) || 0))
        const limit = Math.min(200, Math.max(1, Math.floor(Number(c.req.query('limit')) || 50)))
        const { db } = c.var
        const entries = await db.query(
          `SELECT at AS timestamp, actor, action, entity, entity_id AS entityId, label, changes FROM history WHERE ${where} ORDER BY seq DESC LIMIT ? OFFSET ?`,
          [...params, limit, offset],
        )
        const total = await db.query<{ n: number }>(`SELECT COUNT(*) AS n FROM history WHERE ${where}`, params)
        const actors = await db.query<{ actor: string }>("SELECT DISTINCT actor FROM history WHERE entity != 'users' ORDER BY actor")
        return c.json({ ok: true, entries: entries.rows, total: total.rows[0]!.n, actors: actors.rows.map((row) => row.actor) })
      })

      api.get('/check', async (c) => {
        allow(c, 'member', 'read')
        const data = {
          recipes: await rows(c, 'recipes'),
          lines: await rows(c, 'recipeIngredients', 'ORDER BY recipe_id, sort, id'),
          steps: await rows(c, 'recipeSteps', 'ORDER BY recipe_id, step, id'),
          ingredients: await rows(c, 'ingredients', 'ORDER BY id'),
          pantry: await rows(c, 'pantry', 'ORDER BY id'),
          grocery: await rows(c, 'grocery', 'ORDER BY id'),
          products: await rows(c, 'products', 'ORDER BY id'),
        }
        return c.json({ ok: true, problems: check(data), needsData: needsData(data) })
      })

      // These ask other sites for something, so they're for people on the allowlist,
      // though none writes anything here.
      api.post('/import/page', async (c) => {
        allow(c, 'member', 'write')
        return c.json({ ok: true, ...(await readRecipePage(words((await sent(c)).url), request)) })
      })

      api.post('/import/recipe', async (c) => {
        allow(c, 'member', 'write')
        return c.json({ ok: true, ...(await importRecipe(await sent(c), { key: c.env.GEMINI_API_KEY, model: c.env.GEMINI_MODEL }, request)) })
      })

      /**
       * Reads a link or a text all the way to a recipe that `/cookbook` takes,
       * for a client with no editor of its own to finish it in. Null when
       * there's no recipe to be found there.
       */
      api.post('/import/draft', async (c) => {
        allow(c, 'member', 'write')
        const body = await sent(c)
        const taxonomy = await lists(c)
        const ingredients = (await rows(c, 'ingredients', 'WHERE archived IS NOT 1 ORDER BY id')).map((row) => toIngredient(row, taxonomy.categoryToAisle))
        const { reply, imageUrl } = await importRecipe(
          { ...buildImportPrompt(ingredients, taxonomy), url: body.url, text: body.text },
          { key: c.env.GEMINI_API_KEY, model: c.env.GEMINI_MODEL },
          request,
        )
        let imported: ImportedRecipe
        try {
          imported = parseImportReply(reply, taxonomy)
        } catch {
          return c.json({ ok: true, recipe: null })
        }
        if (!imported.lines.length && !imported.steps.length) return c.json({ ok: true, recipe: null })
        if (imageUrl) imported.fields.imageUrl ??= imageUrl
        return c.json({ ok: true, recipe: toRecipe({ imported, sourceUrl: words(body.text) ? '' : words(body.url) }, ingredients) })
      })
    },
    ...options,
  })
}

export default cibetti()
