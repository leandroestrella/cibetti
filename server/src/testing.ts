/**
 * The backend as tests run it: the real app on a D1 database from wrangler's
 * local runtime, a pretend Google for sign-in, and a spreadsheet kept in
 * memory. Used by this backend's own tests and by the SPA's, which hand it
 * every request their client makes.
 */
import { d1, migrate, type Cell } from '@lndrstrll/pomuku-server'
import { memorySheets, testD1, testGoogle } from '@lndrstrll/pomuku-server/testing'
import { schema } from './schema.ts'
import { cibetti, type CibettiEnv } from './worker.ts'

export const SYNC_SECRET = 'a-long-sync-secret'

/** A tab: its headers, then one row per object of `header: cell`. */
export function tabOf(name: keyof (typeof schema)['tables'] | 'users', rows: Record<string, Cell>[]): Cell[][] {
  const table = name === 'users' ? schema.users : schema.tables[name]
  const headers = [...(name === 'users' ? ['Email'] : ['ID']), ...Object.values(table.columns).map((column) => column.header)]
  return [headers, ...rows.map((row) => {
    const unknown = Object.keys(row).find((header) => !headers.includes(header))
    if (unknown) throw new Error(`no column ${unknown} on ${name}`)
    return headers.map((header) => row[header] ?? '')
  })]
}

const list = (key: string, terms: Record<string, Cell>[]) =>
  terms.map((term, i) => ({ ID: `${key}-${String(term.Name).replace(/ /g, '-')}`, List: key, Sort: i + 1, ...term }))

/** A small kitchen as its sheet holds it: two recipes, a bookmark, a shelf, a list and a planned dinner. */
export function kitchenSheet(): Record<string, Cell[][]> {
  return {
    Users: tabOf('users', [{ Email: 'cook@example.com', Name: 'cook', Language: 'it' }, { Email: 'guest@example.com', Name: 'guest' }]),
    Terms: tabOf('terms', [
      ...list('categories', [
        { Name: 'vegetables', 'Name (it)': 'verdura', Aisle: 'produce', 'Aisle order': 1 },
        { Name: 'herbs', Aisle: 'produce', 'Aisle order': 1 },
        { Name: 'meat', Aisle: 'butcher', 'Aisle order': 3 },
        { Name: 'dairy', Aisle: 'dairy', 'Aisle order': 5 },
        { Name: 'dry goods', Aisle: 'pantry', 'Aisle order': 6 },
      ]),
      ...list('courses', [{ Name: 'primi', 'Course code': 'PRI' }, { Name: 'dolci', 'Course code': 'DOL' }]),
      ...list('cuisines', [{ Name: 'Italian' }, { Name: 'Thai' }]),
      ...list('tags', [{ Name: 'quick', 'Name (it)': 'veloce' }, { Name: 'summer' }]),
      ...list('slots', [{ Name: 'lunch' }, { Name: 'dinner' }]),
      ...list('locations', [{ Name: 'fridge' }, { Name: 'freezer' }]),
    ]),
    Ingredients: tabOf('ingredients', [
      { ID: 'guanciale', Name: 'guanciale', Category: 'meat', 'Default unit': 'g' },
      { ID: 'milk', Name: 'milk', 'Name (it)': 'latte', Category: 'dairy', 'Default unit': 'ml', 'Grams per ml': 1.03 },
      { ID: 'old-herb', Name: 'old herb', Category: 'herbs', Archived: true },
      { ID: 'onion', Name: 'onion', 'Name (it)': 'cipolla', Aliases: 'cipolle, cebolla', Category: 'vegetables', 'Default unit': 'pcs', 'Grams per piece': 150 },
      { ID: 'pasta', Name: 'pasta', Category: 'dry goods', 'Default unit': 'g' },
    ]),
    Recipes: tabOf('recipes', [
      { ID: 'PRI-CAR-001', Title: 'carbonara', Course: 'primi', Cuisine: 'Italian', Servings: 2, 'Prep min': 10, 'Cook min': 15, Tags: 'quick', Language: 'it', 'Times cooked': 3, Favorite: true },
      { ID: 'PRI-POM-002', Title: 'pasta al pomodoro', Course: 'primi', Servings: 4, Archived: true },
      { ID: 'DOL-TIR-001', Title: 'tiramisù', Course: 'dolci', 'Source URL': 'https://example.com/tiramisu', Bookmark: true },
    ]),
    RecipeIngredients: tabOf('recipeIngredients', [
      { ID: 'PRI-CAR-001-01', 'Recipe ID': 'PRI-CAR-001', Sort: 1, 'Ingredient ID': 'pasta', Item: 'spaghetti', Qty: 200, Unit: 'g' },
      { ID: 'PRI-CAR-001-02', 'Recipe ID': 'PRI-CAR-001', Sort: 2, 'Ingredient ID': 'guanciale', Item: 'guanciale', Qty: 80, Unit: 'g' },
      { ID: 'PRI-CAR-001-03', 'Recipe ID': 'PRI-CAR-001', Sort: 3, Item: 'pepe nero', Unit: 'qb' },
    ]),
    RecipeSteps: tabOf('recipeSteps', [
      { ID: 'PRI-CAR-001-01', 'Recipe ID': 'PRI-CAR-001', Step: 1, Text: 'boil the pasta', Minutes: 9, Timer: true },
      { ID: 'PRI-CAR-001-02', 'Recipe ID': 'PRI-CAR-001', Step: 2, Text: 'mix off the heat' },
    ]),
    Pantry: tabOf('pantry', [
      { ID: 'guanciale', 'Ingredient ID': 'guanciale', Item: 'guanciale', Qty: 2, Unit: 'pcs', Location: 'fridge' },
      { ID: 'pasta', 'Ingredient ID': 'pasta', Item: 'pasta', Qty: 1000, Unit: 'g' },
      { ID: 'fish-sauce', Item: 'Fish sauce', Qty: 1, Unit: 'pcs' },
    ]),
    Grocery: tabOf('grocery', [
      { ID: 'G-20260916-0001', 'Ingredient ID': 'onion', Item: 'cipolle', Qty: 2, Unit: 'pcs', Category: 'vegetables', Source: 'manual', Added: '2026-09-16T08:00:00Z', 'Added by': 'cook' },
      { ID: 'G-20260916-0002', 'Ingredient ID': 'milk', Item: 'latte', Qty: 1, Unit: 'l', Category: 'dairy', Checked: true, 'Checked at': '2026-09-16T09:00:00Z', 'Bought qty': 2, 'Bought unit': 'l' },
    ]),
    MealPlan: tabOf('plan', [
      { ID: '2026-09-17-dinner', Date: 46282, Slot: 'dinner', 'Recipe ID': 'PRI-CAR-001', Title: 'carbonara', Status: 'planned', 'Added by': 'cook' },
    ]),
    Products: tabOf('products', [{ ID: 'PRD-001', Name: 'Rummo', 'Ingredient ID': 'pasta', Verdict: 'liked', Price: '€2' }]),
    // cibetti's own report from before the move: the sync must leave it alone
    Validation: [['Tab', 'Row', 'Problem'], ['Recipes', 3, 'left as it was']],
  }
}

export async function testBackend(tabs: Record<string, Cell[][]> = kitchenSheet(), overrides: Parameters<typeof cibetti>[0] = {}) {
  const database = await testD1()
  const google = await testGoogle()
  const env: CibettiEnv = {
    DB: database.binding, GOOGLE_CLIENT_ID: google.clientId, SYNC_SECRET,
    IMAGE_UPLOAD_URL: 'https://photos.example/upload-image.php', IMAGE_UPLOAD_SECRET: 'photo-secret', GEMINI_API_KEY: 'model-key',
  }
  await migrate(d1(database.binding), schema)
  const sheet = memorySheets(tabs)
  const app = cibetti({ verifyGoogleToken: google.verify, sheets: () => sheet, ...overrides })
  const deferred: Promise<unknown>[] = []
  const context = { waitUntil: (work: Promise<unknown>) => void deferred.push(work), passThroughOnException() {} } as unknown as ExecutionContext

  /** A request to the app, as the network would deliver it. */
  const ask = (input: RequestInfo | URL, init?: RequestInit) => app.fetch(new Request(input, init), env, context)

  async function call(method: string, path: string, options: { token?: string; body?: unknown; secret?: string } = {}) {
    const headers: Record<string, string> = {}
    if (options.token) headers.authorization = `Bearer ${options.token}`
    if (options.secret) headers['x-sync-secret'] = options.secret
    if (options.body !== undefined) headers['content-type'] = 'application/json'
    const response = await ask(`https://api.example/api/v1${path}`, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) })
    return { status: response.status, json: (await response.json()) as any }
  }

  return {
    app,
    env,
    google,
    sheet,
    ask,
    call,
    /** Waits for whatever was left running after the answers so far (the push to the sheet). */
    async settle() {
      while (deferred.length) await deferred.shift()
    },
    /** The sheet's "Sync now": asks until there is nothing more. */
    async syncNow() {
      for (let round = 0; round < 20; round++) {
        const { json } = await call('POST', '/sync', { secret: SYNC_SECRET })
        if (json.done !== false) return json
      }
    },
    signIn: async (email: string) => (await call('POST', '/session', { body: { credential: await google.sign({ email }) } })).json.token as string,
    dispose: database.dispose,
  }
}
