/**
 * Fixtures for mock mode — the whole app, working, with no Google account and
 * no backend. `npm run dev` on a fresh clone lands here.
 *
 * These are not filler. The set is chosen so that every interesting branch of
 * the engine is reachable by clicking around:
 *
 *  - `ribollita` and `tortilla-de-papas` BOTH want onions, so generating a
 *    week's list exercises aggregate-before-compare;
 *  - `guanciale` deliberately carries NO conversion data, so carbonara shows a
 *    real "can't tell" against a pantry that holds it in pieces;
 *  - recipes are written in all three languages, and are never translated;
 *  - the pantry holds one row flagged `needsReview` and one running low;
 *  - the grocery list is half-checked, as it would be mid-shop.
 */
import type {
  Bootstrap, GroceryItem, HistoryEntry, Ingredient, Kitchen, Lists, MealPlanEntry,
  PantryItem, Product, RecipeCard, RecipeFull, RecipeIngredient, RecipeStep,
} from './types'
import type { LangCode } from '@/lib/parse'
import type { Quantity, UnitCode } from '@/lib/units'

const q = (amount: number | null, unit: UnitCode): Quantity => ({ amount, unit })

// ---------------------------------------------------------------------------
// Ingredients — the trilingual catalog
// ---------------------------------------------------------------------------

interface Seed {
  id: string
  en: string
  it: string
  es: string
  category: string
  aisle: string
  unit?: UnitCode
  gpp?: number
  gpml?: number
  staple?: boolean
  aliases?: string[]
}

const SEEDS: Seed[] = [
  // produce
  { id: 'onion', en: 'onion', it: 'cipolla', es: 'cebolla', category: 'vegetables', aisle: 'produce', gpp: 110 },
  { id: 'carrot', en: 'carrot', it: 'carota', es: 'zanahoria', category: 'vegetables', aisle: 'produce', gpp: 80 },
  { id: 'celery', en: 'celery', it: 'sedano', es: 'apio', category: 'vegetables', aisle: 'produce', gpp: 60 },
  { id: 'potato', en: 'potato', it: 'patata', es: 'papa', category: 'vegetables', aisle: 'produce', gpp: 170, aliases: ['patatas', 'papas'] },
  { id: 'garlic', en: 'garlic', it: 'aglio', es: 'ajo', category: 'vegetables', aisle: 'produce', gpp: 5, aliases: ['spicchio d’aglio', 'diente de ajo'] },
  { id: 'tomato', en: 'tomato', it: 'pomodoro', es: 'tomate', category: 'vegetables', aisle: 'produce', gpp: 120 },
  { id: 'cherry-tomato', en: 'cherry tomatoes', it: 'pomodorini', es: 'tomates cherry', category: 'vegetables', aisle: 'produce', aliases: ['datterini', 'pomodori ciliegino'] },
  { id: 'cavolo-nero', en: 'black kale', it: 'cavolo nero', es: 'col negra', category: 'vegetables', aisle: 'produce' },
  { id: 'mushroom', en: 'mushrooms', it: 'funghi', es: 'setas', category: 'vegetables', aisle: 'produce', aliases: ['porcini', 'champiñones'] },
  { id: 'parsley', en: 'parsley', it: 'prezzemolo', es: 'perejil', category: 'herbs', aisle: 'produce' },
  { id: 'basil', en: 'basil', it: 'basilico', es: 'albahaca', category: 'herbs', aisle: 'produce' },
  { id: 'lemon', en: 'lemon', it: 'limone', es: 'limón', category: 'fruit', aisle: 'produce', gpp: 100 },

  // dairy & eggs
  { id: 'egg', en: 'egg', it: 'uovo', es: 'huevo', category: 'dairy', aisle: 'dairy', gpp: 58, aliases: ['uova', 'huevos', 'eggs'] },
  { id: 'parmesan', en: 'parmesan', it: 'parmigiano', es: 'parmesano', category: 'dairy', aisle: 'dairy', aliases: ['parmigiano reggiano', 'grana'] },
  { id: 'pecorino', en: 'pecorino', it: 'pecorino', es: 'pecorino', category: 'dairy', aisle: 'dairy' },
  { id: 'mozzarella', en: 'mozzarella', it: 'mozzarella', es: 'mozzarella', category: 'dairy', aisle: 'dairy' },
  { id: 'butter', en: 'butter', it: 'burro', es: 'manteca', category: 'dairy', aisle: 'dairy', aliases: ['mantequilla'] },
  { id: 'milk', en: 'milk', it: 'latte', es: 'leche', category: 'dairy', aisle: 'dairy', gpml: 1.03 },
  { id: 'mascarpone', en: 'mascarpone', it: 'mascarpone', es: 'mascarpone', category: 'dairy', aisle: 'dairy' },

  // meat
  // No `gpp` and no `gpml` on purpose: this is the ingredient that teaches the
  // "can't tell" answer, and the one the /ingredients page exists to fix.
  { id: 'guanciale', en: 'guanciale', it: 'guanciale', es: 'guanciale', category: 'meat', aisle: 'butcher' },
  { id: 'beef-milanesa', en: 'thin beef steaks', it: 'fettine di manzo', es: 'milanesas de ternera', category: 'meat', aisle: 'butcher', gpp: 120 },
  { id: 'chicken', en: 'chicken', it: 'pollo', es: 'pollo', category: 'meat', aisle: 'butcher' },
  { id: 'pancetta', en: 'pancetta', it: 'pancetta', es: 'panceta', category: 'meat', aisle: 'butcher' },

  // pantry
  { id: 'pasta', en: 'pasta', it: 'pasta', es: 'pasta', category: 'dry goods', aisle: 'pantry', aliases: ['spaghetti', 'rigatoni', 'penne'] },
  { id: 'rice-carnaroli', en: 'carnaroli rice', it: 'riso carnaroli', es: 'arroz carnaroli', category: 'dry goods', aisle: 'pantry', aliases: ['riso', 'arroz', 'rice'] },
  { id: 'bread', en: 'stale bread', it: 'pane raffermo', es: 'pan duro', category: 'bakery', aisle: 'bakery' },
  { id: 'breadcrumbs', en: 'breadcrumbs', it: 'pangrattato', es: 'pan rallado', category: 'dry goods', aisle: 'pantry' },
  { id: 'flour', en: 'flour', it: 'farina', es: 'harina', category: 'dry goods', aisle: 'pantry' },
  { id: 'sugar', en: 'sugar', it: 'zucchero', es: 'azúcar', category: 'dry goods', aisle: 'pantry' },
  { id: 'cannellini', en: 'cannellini beans', it: 'fagioli cannellini', es: 'alubias', category: 'tinned', aisle: 'pantry' },
  { id: 'passata', en: 'passata', it: 'passata di pomodoro', es: 'tomate triturado', category: 'tinned', aisle: 'pantry', gpml: 1.04 },
  { id: 'stock', en: 'stock', it: 'brodo', es: 'caldo', category: 'tinned', aisle: 'pantry', gpml: 1 },
  { id: 'savoiardi', en: 'ladyfingers', it: 'savoiardi', es: 'vainillas', category: 'bakery', aisle: 'bakery', gpp: 10 },
  { id: 'coffee', en: 'coffee', it: 'caffè', es: 'café', category: 'dry goods', aisle: 'pantry', gpml: 1 },
  { id: 'white-wine', en: 'white wine', it: 'vino bianco', es: 'vino blanco', category: 'drinks', aisle: 'drinks', gpml: 0.99 },
  { id: 'red-wine', en: 'red wine', it: 'vino rosso', es: 'vino tinto', category: 'drinks', aisle: 'drinks', gpml: 0.99 },

  // staples
  { id: 'olive-oil', en: 'olive oil', it: 'olio d’oliva', es: 'aceite de oliva', category: 'oils', aisle: 'pantry', gpml: 0.91, staple: true, aliases: ['olio', 'aceite', 'olio extravergine'] },
  { id: 'salt', en: 'salt', it: 'sale', es: 'sal', category: 'seasoning', aisle: 'pantry', staple: true },
  { id: 'pepper', en: 'black pepper', it: 'pepe nero', es: 'pimienta negra', category: 'seasoning', aisle: 'pantry', staple: true, aliases: ['pepe', 'pimienta'] },
]

export const MOCK_INGREDIENTS: Ingredient[] = SEEDS.map((s) => ({
  id: s.id,
  names: { en: s.en, it: s.it, es: s.es },
  aliases: s.aliases ?? [],
  category: s.category,
  aisle: s.aisle,
  defaultUnit: s.unit ?? (s.gpp ? 'pcs' : 'g'),
  gramsPerPiece: s.gpp ?? null,
  gramsPerMl: s.gpml ?? null,
  staple: s.staple ?? false,
  notes: '',
  archived: false,
}))

// ---------------------------------------------------------------------------
// Lists — the taxonomy
// ---------------------------------------------------------------------------

const term = (en: string, it: string, es: string) => ({ name: en, names: { en, it, es } })

export const MOCK_LISTS: Lists = {
  categories: [
    term('vegetables', 'verdura', 'verdura'),
    term('fruit', 'frutta', 'fruta'),
    term('herbs', 'erbe', 'hierbas'),
    term('dairy', 'latticini', 'lácteos'),
    term('meat', 'carne', 'carne'),
    term('dry goods', 'dispensa', 'secos'),
    term('tinned', 'conserve', 'conservas'),
    term('bakery', 'panetteria', 'panadería'),
    term('oils', 'oli', 'aceites'),
    term('seasoning', 'condimenti', 'condimentos'),
    term('drinks', 'bevande', 'bebidas'),
  ],
  categoryToAisle: {
    vegetables: 'produce', fruit: 'produce', herbs: 'produce',
    dairy: 'dairy', meat: 'butcher', 'dry goods': 'pantry', tinned: 'pantry',
    bakery: 'bakery', oils: 'pantry', seasoning: 'pantry', drinks: 'drinks',
  },
  // The order you actually walk the shop in.
  aisleOrder: { produce: 1, bakery: 2, butcher: 3, dairy: 4, pantry: 5, drinks: 6 },
  courses: [
    term('antipasti', 'antipasti', 'entrantes'),
    term('primi', 'primi', 'primeros'),
    term('secondi', 'secondi', 'segundos'),
    term('contorni', 'contorni', 'guarniciones'),
    term('dolci', 'dolci', 'postres'),
  ],
  courseCodes: { antipasti: 'ANT', primi: 'PRI', secondi: 'SEC', contorni: 'CON', dolci: 'DOL' },
  cuisines: ['italian', 'argentine', 'spanish', 'french'],
  tags: [
    term('quick', 'veloce', 'rápido'),
    term('comfort', 'conforto', 'reconfortante'),
    term('vegetarian', 'vegetariano', 'vegetariano'),
    term('sunday', 'domenica', 'domingo'),
    term('leftovers', 'avanzi', 'sobras'),
  ],
  slots: [
    term('breakfast', 'colazione', 'desayuno'),
    term('lunch', 'pranzo', 'almuerzo'),
    term('dinner', 'cena', 'cena'),
  ],
  locations: [
    term('fridge', 'frigo', 'nevera'),
    term('freezer', 'congelatore', 'congelador'),
    term('pantry', 'dispensa', 'despensa'),
  ],
}

// ---------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------

interface RecipeSeed {
  id: string
  title: string
  language: LangCode
  course: string
  cuisine: string
  servings: number
  prep: number
  cook: number
  rest?: number
  difficulty: RecipeCard['difficulty']
  tags: string[]
  summary: string
  source?: string
  lines: Array<[id: string | null, item: string, qty: Quantity, note?: string, optional?: boolean]>
  steps: Array<[text: string, minutes?: number, timer?: boolean]>
}

const RECIPE_SEEDS: RecipeSeed[] = [
  {
    id: 'PRI-CAR-001',
    title: 'spaghetti alla carbonara',
    language: 'it', course: 'primi', cuisine: 'italian', servings: 4,
    prep: 10, cook: 15, difficulty: 'medium', tags: ['quick', 'comfort'],
    summary: 'quattro ingredienti e nessuna panna, per favore.',
    source: 'nonna',
    lines: [
      ['pasta', 'spaghetti', q(400, 'g')],
      // The pantry holds guanciale in pieces and this asks for grams, with no
      // grams-per-piece on the catalog: a genuine "can't tell".
      ['guanciale', 'guanciale', q(150, 'g'), 'a listarelle'],
      ['egg', 'tuorli', q(4, 'pcs')],
      ['pecorino', 'pecorino romano', q(80, 'g'), 'grattugiato'],
      ['pepper', 'pepe nero', q(null, 'qb')],
      ['salt', 'sale', q(null, 'qb')],
    ],
    steps: [
      ['metti l’acqua a bollire e sala quando bolle.', 10, true],
      ['rosola il guanciale a fuoco medio finché non è croccante.', 8, true],
      ['sbatti i tuorli con il pecorino e molto pepe.', 3],
      ['scola la pasta al dente, tenendo da parte un mestolo d’acqua.'],
      ['manteca fuori dal fuoco, aggiungendo acqua finché non diventa crema.', 2],
    ],
  },
  {
    id: 'SEC-MIL-001',
    title: 'milanesas a la napolitana',
    language: 'es', course: 'secondi', cuisine: 'argentine', servings: 4,
    prep: 25, cook: 20, difficulty: 'easy', tags: ['comfort', 'sunday'],
    summary: 'napolitana de nápoles no tiene nada: es del bar nápoli, en buenos aires.',
    lines: [
      ['beef-milanesa', 'milanesas de ternera', q(4, 'pcs')],
      ['egg', 'huevos', q(2, 'pcs')],
      ['breadcrumbs', 'pan rallado', q(200, 'g')],
      ['passata', 'salsa de tomate', q(200, 'ml')],
      ['mozzarella', 'mozzarella', q(200, 'g'), 'en fetas'],
      ['garlic', 'ajo', q(1, 'pcs'), 'picado', true],
      ['olive-oil', 'aceite', q(null, 'qb')],
      ['salt', 'sal', q(null, 'qb')],
    ],
    steps: [
      ['salá las milanesas y pasálas por huevo batido.', 5],
      ['empanálas apretando bien el pan rallado.', 10],
      ['freílas o horneálas hasta que estén doradas.', 12, true],
      ['cubrí con salsa y mozzarella, y gratiná.', 8, true],
    ],
  },
  {
    id: 'PRI-RIS-002',
    title: 'risotto ai funghi',
    language: 'it', course: 'primi', cuisine: 'italian', servings: 4,
    prep: 15, cook: 25, difficulty: 'medium', tags: ['comfort'],
    summary: 'il riso si tosta, il brodo si aggiunge un mestolo alla volta.',
    source: 'artusi, più o meno',
    lines: [
      ['rice-carnaroli', 'riso carnaroli', q(320, 'g')],
      ['mushroom', 'funghi porcini', q(300, 'g')],
      ['onion', 'cipolla', q(1, 'pcs'), 'tritata finemente'],
      ['white-wine', 'vino bianco', q(100, 'ml')],
      ['stock', 'brodo vegetale', q(1, 'l')],
      ['butter', 'burro', q(50, 'g')],
      ['parmesan', 'parmigiano', q(60, 'g'), 'grattugiato'],
      ['parsley', 'prezzemolo', q(null, 'qb'), '', true],
      ['salt', 'sale', q(null, 'qb')],
    ],
    steps: [
      ['soffriggi la cipolla nel burro finché non è trasparente.', 6],
      ['tosta il riso finché i chicchi non diventano lucidi.', 3, true],
      ['sfuma con il vino e lascia evaporare.', 2, true],
      ['aggiungi il brodo un mestolo alla volta, mescolando.', 18, true],
      ['manteca con burro e parmigiano, fuori dal fuoco.', 2],
    ],
  },
  {
    id: 'PRI-RIB-003',
    title: 'ribollita',
    language: 'it', course: 'primi', cuisine: 'italian', servings: 6,
    prep: 20, cook: 90, difficulty: 'easy', tags: ['comfort', 'vegetarian', 'leftovers'],
    summary: 'si chiama ribollita perché il giorno dopo è più buona.',
    lines: [
      // ribollita and the tortilla BOTH want onions — this is the pair that
      // makes a week's shopping list interesting.
      ['onion', 'cipolla', q(1, 'pcs')],
      ['carrot', 'carote', q(2, 'pcs')],
      ['celery', 'sedano', q(2, 'pcs')],
      ['cavolo-nero', 'cavolo nero', q(400, 'g')],
      ['cannellini', 'fagioli cannellini', q(400, 'g')],
      ['bread', 'pane raffermo', q(200, 'g')],
      ['passata', 'passata di pomodoro', q(300, 'ml')],
      ['olive-oil', 'olio extravergine', q(null, 'qb')],
      ['salt', 'sale', q(null, 'qb')],
    ],
    steps: [
      ['fai un soffritto di cipolla, carota e sedano.', 10],
      ['aggiungi il cavolo e la passata, copri e cuoci piano.', 45, true],
      ['unisci i fagioli e il pane a pezzi.', 5],
      ['lascia riposare, poi ribolli il giorno dopo.', 30],
    ],
  },
  {
    id: 'SEC-TOR-002',
    title: 'tortilla de papas',
    language: 'es', course: 'secondi', cuisine: 'spanish', servings: 4,
    prep: 15, cook: 25, difficulty: 'medium', tags: ['comfort', 'vegetarian'],
    summary: 'con cebolla. no se discute.',
    lines: [
      ['potato', 'papas', q(600, 'g'), 'en rodajas finas'],
      ['onion', 'cebolla', q(1, 'pcs'), 'en juliana'],
      ['egg', 'huevos', q(6, 'pcs')],
      ['olive-oil', 'aceite de oliva', q(null, 'qb')],
      ['salt', 'sal', q(null, 'qb')],
    ],
    steps: [
      ['confitá las papas y la cebolla a fuego bajo.', 20, true],
      ['batí los huevos y mezclá con las papas escurridas.', 3],
      ['cuajá la tortilla y dala vuelta con un plato.', 6, true],
    ],
  },
  {
    id: 'PRI-POM-004',
    title: 'pasta al pomodoro',
    language: 'it', course: 'primi', cuisine: 'italian', servings: 2,
    prep: 5, cook: 20, difficulty: 'easy', tags: ['quick', 'vegetarian'],
    summary: 'la prova del nove di qualsiasi cucina.',
    lines: [
      ['pasta', 'pasta', q(200, 'g')],
      ['cherry-tomato', 'pomodorini', q(400, 'g')],
      ['garlic', 'aglio', q(2, 'pcs')],
      ['basil', 'basilico', q(null, 'qb')],
      ['olive-oil', 'olio', q(3, 'tbsp')],
      ['salt', 'sale', q(null, 'qb')],
    ],
    steps: [
      ['scalda l’olio con l’aglio in camicia.', 3],
      ['aggiungi i pomodorini e schiacciali mentre cuociono.', 15, true],
      ['salta la pasta nel sugo con il basilico.', 2],
    ],
  },
  {
    id: 'SEC-ROA-003',
    title: 'sunday roast chicken',
    language: 'en', course: 'secondi', cuisine: 'french', servings: 4,
    prep: 15, cook: 75, rest: 15, difficulty: 'easy', tags: ['sunday'],
    summary: 'the resting is not optional, whatever the hunger says.',
    lines: [
      ['chicken', 'whole chicken', q(1.6, 'kg')],
      ['lemon', 'lemon', q(1, 'pcs')],
      ['garlic', 'garlic', q(4, 'pcs')],
      ['potato', 'potatoes', q(800, 'g')],
      ['butter', 'butter', q(40, 'g')],
      ['salt', 'salt', q(null, 'qb')],
      ['pepper', 'black pepper', q(null, 'qb')],
    ],
    steps: [
      ['heat the oven to 200°C and season the bird all over.', 10],
      ['roast, basting once, until the juices run clear.', 75, true],
      ['rest it, uncovered, before carving.', 15, true],
    ],
  },
  {
    id: 'DOL-TIR-001',
    title: 'tiramisù',
    language: 'it', course: 'dolci', cuisine: 'italian', servings: 6,
    prep: 25, cook: 0, rest: 240, difficulty: 'easy', tags: ['comfort', 'sunday'],
    summary: 'il riposo in frigo è parte della ricetta, non un dettaglio.',
    lines: [
      ['mascarpone', 'mascarpone', q(500, 'g')],
      ['egg', 'uova', q(4, 'pcs')],
      ['sugar', 'zucchero', q(100, 'g')],
      ['savoiardi', 'savoiardi', q(24, 'pcs')],
      ['coffee', 'caffè', q(300, 'ml'), 'freddo'],
    ],
    steps: [
      ['monta i tuorli con lo zucchero finché non sbiancano.', 6],
      ['incorpora il mascarpone, poi gli albumi montati.', 8],
      ['inzuppa i savoiardi nel caffè e alterna gli strati.', 10],
      ['in frigo, almeno quattro ore. meglio tutta la notte.', 240],
    ],
  },
]

function buildRecipe(seed: RecipeSeed): RecipeFull {
  const ingredients: RecipeIngredient[] = seed.lines.map(([id, item, qty, note, optional], i) => ({
    lineId: `${seed.id}#${i + 1}`,
    recipeId: seed.id,
    sort: i + 1,
    ingredientId: id,
    item,
    qty,
    prepNote: note ?? '',
    optional: optional ?? false,
    group: '',
  }))

  const steps: RecipeStep[] = seed.steps.map(([text, minutes, timer], i) => ({
    recipeId: seed.id,
    step: i + 1,
    text,
    minutes: minutes ?? null,
    timer: timer ?? false,
    group: '',
  }))

  const rest = seed.rest ?? 0
  return {
    id: seed.id,
    title: seed.title,
    course: seed.course,
    cuisine: seed.cuisine,
    servings: seed.servings,
    prepMin: seed.prep,
    cookMin: seed.cook,
    restMin: rest || null,
    totalMin: seed.prep + seed.cook + rest,
    difficulty: seed.difficulty,
    tags: seed.tags,
    language: seed.language,
    source: seed.source ?? '',
    sourceUrl: '',
    imageUrl: '',
    summary: seed.summary,
    notes: '',
    ingredientIds: ingredients.map((l) => l.ingredientId).filter((x): x is string => Boolean(x)),
    timesCooked: 0,
    lastCooked: '',
    favorite: seed.id === 'PRI-CAR-001',
    archived: false,
    bookmark: false,
    ingredients,
    steps,
  }
}

/** A recipe kept only as a link to the site that hosts it. */
function buildBookmark(b: Pick<RecipeFull, 'id' | 'title' | 'course' | 'cuisine' | 'language' | 'sourceUrl' | 'summary'> & Partial<RecipeFull>): RecipeFull {
  return {
    servings: 1, prepMin: null, cookMin: null, restMin: null, totalMin: null, difficulty: '', tags: [],
    source: '', imageUrl: '', notes: '', ingredientIds: [], timesCooked: 0, lastCooked: '',
    favorite: false, archived: false, bookmark: true, ingredients: [], steps: [], ...b,
  }
}

const MOCK_BOOKMARKS: RecipeFull[] = [
  buildBookmark({
    id: 'PRI-PAS-001', title: 'pasta alla norma', course: 'primi', cuisine: 'italian', language: 'it',
    sourceUrl: 'https://it.wikipedia.org/wiki/Pasta_alla_Norma',
    summary: 'melanzane fritte e ricotta salata: da provare in agosto.',
  }),
  buildBookmark({
    id: 'DOL-PAS-001', title: 'pastiera napoletana', course: 'dolci', cuisine: 'italian', language: 'it',
    sourceUrl: 'https://it.wikipedia.org/wiki/Pastiera_napoletana', notes: 'il grano cotto si compra già pronto.',
    summary: 'for easter. start it two days ahead.',
  }),
]

export const MOCK_RECIPES: RecipeFull[] = [...RECIPE_SEEDS.map(buildRecipe), ...MOCK_BOOKMARKS]

/** The lean shape `bootstrap` returns — no ingredient or step rows. */
export function toCard(recipe: RecipeFull): RecipeCard {
  const { ingredients: _i, steps: _s, ...card } = recipe
  return card
}

// ---------------------------------------------------------------------------
// The kitchen
// ---------------------------------------------------------------------------

const pantryRow = (
  ingredientId: string, item: string, qty: Quantity, location: string,
  extra: Partial<PantryItem> = {},
): PantryItem => ({
  ingredientId, item, qty, location, opened: '', bestBefore: '', lastBought: '',
  lowThreshold: null, needsReview: false, notes: '', ...extra,
})

export const MOCK_PANTRY: PantryItem[] = [
  pantryRow('pasta', 'pasta', q(1.2, 'kg'), 'pantry'),
  pantryRow('rice-carnaroli', 'riso carnaroli', q(500, 'g'), 'pantry'),
  // Held in pieces while carbonara asks for grams, and guanciale carries no
  // grams-per-piece: this row is why the app has an "unknown" state at all.
  pantryRow('guanciale', 'guanciale', q(2, 'pcs'), 'fridge', { needsReview: true, notes: 'bought as two pieces' }),
  pantryRow('egg', 'uova', q(6, 'pcs'), 'fridge'),
  pantryRow('parmesan', 'parmigiano', q(180, 'g'), 'fridge'),
  pantryRow('pecorino', 'pecorino', q(40, 'g'), 'fridge', { lowThreshold: 50 }),
  pantryRow('butter', 'burro', q(200, 'g'), 'fridge'),
  pantryRow('milk', 'latte', q(1, 'l'), 'fridge'),
  pantryRow('onion', 'cipolle', q(3, 'pcs'), 'pantry'),
  pantryRow('carrot', 'carote', q(5, 'pcs'), 'fridge'),
  pantryRow('celery', 'sedano', q(1, 'pcs'), 'fridge'),
  pantryRow('potato', 'papas', q(1.5, 'kg'), 'pantry'),
  pantryRow('garlic', 'aglio', q(8, 'pcs'), 'pantry'),
  pantryRow('passata', 'passata', q(700, 'ml'), 'pantry'),
  pantryRow('cannellini', 'fagioli', q(400, 'g'), 'pantry'),
  pantryRow('flour', 'farina', q(1, 'kg'), 'pantry'),
  pantryRow('sugar', 'zucchero', q(800, 'g'), 'pantry'),
  pantryRow('olive-oil', 'olio', q(750, 'ml'), 'pantry'),
  pantryRow('salt', 'sale', q(null, 'qb'), 'pantry'),
  pantryRow('pepper', 'pepe', q(null, 'qb'), 'pantry'),
  pantryRow('white-wine', 'vino bianco', q(750, 'ml'), 'pantry'),
  pantryRow('stock', 'brodo', q(500, 'ml'), 'freezer'),
]

const groceryRow = (
  id: string, ingredientId: string | null, item: string, qty: Quantity,
  extra: Partial<GroceryItem> = {},
): GroceryItem => {
  const ing = MOCK_INGREDIENTS.find((i) => i.id === ingredientId)
  return {
    id, ingredientId, item, qty,
    category: ing?.category ?? '',
    aisle: ing?.aisle ?? '',
    source: 'manual', sourceId: '', added: '2026-08-22T09:00:00Z', addedBy: 'you',
    checked: false, checkedAt: '', boughtQty: null, notes: '', ...extra,
  }
}

/** Half-checked, as a list looks halfway round the shop. */
export const MOCK_GROCERY: GroceryItem[] = [
  groceryRow('G-20260822-0001', 'mushroom', 'funghi porcini', q(300, 'g'), { source: 'recipe', sourceId: 'PRI-RIS-002' }),
  groceryRow('G-20260822-0002', 'cavolo-nero', 'cavolo nero', q(400, 'g'), { source: 'recipe', sourceId: 'PRI-RIB-003' }),
  groceryRow('G-20260822-0003', 'bread', 'pane raffermo', q(200, 'g'), { source: 'recipe', sourceId: 'PRI-RIB-003' }),
  groceryRow('G-20260822-0004', 'cherry-tomato', 'pomodorini', q(400, 'g'), {
    checked: true, checkedAt: '2026-08-22T17:12:00Z', boughtQty: q(500, 'g'),
  }),
  groceryRow('G-20260822-0005', 'milk', 'latte', q(1, 'l'), {
    checked: true, checkedAt: '2026-08-22T17:14:00Z', boughtQty: q(2, 'l'),
  }),
  groceryRow('G-20260822-0006', null, 'nduja', q(150, 'g'), { notes: 'if they have it' }),
]

export const MOCK_PLAN: MealPlanEntry[] = [
  { date: '2026-08-24', slot: 'dinner', recipeId: 'PRI-POM-004', title: 'pasta al pomodoro', servings: 2, note: '', status: 'planned', addedBy: 'you' },
  { date: '2026-08-25', slot: 'dinner', recipeId: 'SEC-TOR-002', title: 'tortilla de papas', servings: null, note: '', status: 'planned', addedBy: 'you' },
  { date: '2026-08-26', slot: 'dinner', recipeId: null, title: 'leftovers', servings: null, note: '', status: 'planned', addedBy: 'you' },
  { date: '2026-08-27', slot: 'dinner', recipeId: 'PRI-RIB-003', title: 'ribollita', servings: 6, note: '', status: 'planned', addedBy: 'you' },
  { date: '2026-08-28', slot: 'dinner', recipeId: 'PRI-CAR-001', title: 'spaghetti alla carbonara', servings: 4, note: '', status: 'planned', addedBy: 'you' },
]

/** A bottle worth buying again and one not to, so both hints show in the demo. */
export const MOCK_PRODUCTS: Product[] = [
  {
    id: 'PRD-001', name: 'Solemoro Salice Salentino', brand: 'Cantine Due Palme', ingredientId: 'red-wine', verdict: 'liked',
    shop: 'Esselunga', price: '€9', notes: 'great with the ragù', imageUrl: '', link: '', archived: false,
  },
  {
    id: 'PRD-002', name: 'Tavernello rosso', brand: 'Caviro', ingredientId: 'red-wine', verdict: 'disliked',
    shop: '', price: '€2', notes: 'thin, even for cooking', imageUrl: '', link: '', archived: false,
  },
  {
    id: 'PRD-003', name: 'Pomì passata', brand: 'Pomì', ingredientId: 'passata', verdict: 'liked',
    shop: 'Coop', price: '', notes: '', imageUrl: '', link: '', archived: false,
  },
]

// ---------------------------------------------------------------------------
// The in-memory store
// ---------------------------------------------------------------------------

export interface MockStore {
  recipes: RecipeFull[]
  ingredients: Ingredient[]
  lists: Lists
  pantry: PantryItem[]
  grocery: GroceryItem[]
  plan: MealPlanEntry[]
  products: Product[]
  /** The demo user's row on the `Users` tab: their saved interface language. */
  language: LangCode | ''
  /** What this session's writes changed, oldest first, as the History tab records it. */
  history: HistoryEntry[]
}

/** A fresh deep copy, so a session's writes never leak into the next one. */
export function freshMockStore(): MockStore {
  return structuredClone({
    recipes: MOCK_RECIPES,
    ingredients: MOCK_INGREDIENTS,
    lists: MOCK_LISTS,
    pantry: MOCK_PANTRY,
    grocery: MOCK_GROCERY,
    plan: MOCK_PLAN,
    products: MOCK_PRODUCTS,
    language: '',
    history: [],
  })
}

export function mockBootstrap(store: MockStore): Bootstrap {
  return {
    // Archived recipes come along, flagged: the collection hides them by default.
    recipes: store.recipes.map(toCard),
    ingredients: store.ingredients.filter((i) => !i.archived),
    lists: store.lists,
  }
}

export function mockKitchen(store: MockStore): Kitchen {
  return { pantry: store.pantry, grocery: store.grocery, plan: store.plan, products: store.products }
}

/**
 * Demo mode's recipe import: the page text a link "reads as", and the reply
 * the AI model "gives", fenced and wrapped in chatter the way real replies
 * often are, so the demo goes through the same forgiving parser.
 */
export const MOCK_IMPORT_SOURCE = [
  'Lentil soup',
  'Serves 4 · prep 10 min · cook 40 min',
  '- 1 onion, chopped',
  '- 2 carrots, diced',
  '- 250 g lentils',
  '- 1 l water',
  '- salt to taste',
  'Fry the onion and carrots in a little oil for 5 min.',
  'Add the lentils and water and simmer 35 min.',
  'Season and serve.',
].join('\n')

export const MOCK_IMPORT_REPLY = `Sure! Here is the recipe:
\`\`\`json
${JSON.stringify({
  title: 'Lentil soup',
  language: 'en',
  servings: 4,
  prepMin: 10,
  cookMin: 40,
  course: 'primi',
  tags: ['comfort', 'vegetarian'],
  summary: 'A thick, plain soup for a cold evening.',
  ingredients: ['1 onion, chopped', '2 carrots, diced', '250 g lentils', '1 l water', 'salt to taste'],
  steps: ['Fry the onion and carrots in a little oil for 5 min.', 'Add the lentils and water and simmer 35 min.', 'Season and serve.'],
}, null, 2)}
\`\`\``
