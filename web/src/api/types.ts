/**
 * The shapes the backend speaks, mirroring the spreadsheet tabs one for one.
 *
 * Every one of these is a row (or a group of rows) on a Google Sheet a human
 * also edits by hand, so nothing here assumes a field is well-formed: units may
 * be typos, numbers may be blank, and a `RecipeIngredient` may point at no
 * catalog entry at all. The engine in `src/lib` is built to say so rather than
 * to crash.
 */
import type { Quantity, UnitCode } from '@/lib/units'
import type { LangCode } from '@/lib/parse'

/** A row on the `Ingredients` tab: the trilingual canonical catalog. */
export interface Ingredient {
  /** Kebab slug, minted once, immutable: `olive-oil`. */
  id: string
  /** The name in each language; `en` is required, the others may be ''. */
  names: Record<LangCode, string>
  /** Every other way it gets written, in any language. The fuzziness lever. */
  aliases: string[]
  category: string
  /** Derived server-side from `category`. Never trusted on read. */
  aisle: string
  defaultUnit: UnitCode
  /** Grams in one piece. null when the column is blank — see `IngredientConversion`. */
  gramsPerPiece: number | null
  /** Grams in one millilitre. null when blank. */
  gramsPerMl: number | null
  /** "I always have this": salt, water, oil. Changes how matching answers. */
  staple: boolean
  notes: string
  archived: boolean
}

/** A row on `RecipeIngredients`. */
export interface RecipeIngredient {
  /** `${recipeId}#${sort}` — synthetic, stable, not stored. */
  lineId: string
  recipeId: string
  sort: number
  /** null for an ad-hoc line with no catalog entry. First-class, never blocked. */
  ingredientId: string | null
  /** The name as written. Always kept, always displayed. */
  item: string
  qty: Quantity
  /** "finely chopped" — kept out of `item` so matching still works. */
  prepNote: string
  optional: boolean
  /** A sub-heading: "for the sauce". */
  group: string
}

/** A row on `RecipeSteps`. */
export interface RecipeStep {
  recipeId: string
  step: number
  text: string
  minutes: number | null
  /** True when the step deserves a real countdown ("simmer 20 min"). */
  timer: boolean
  group: string
}

export type Difficulty = 'easy' | 'medium' | 'hard' | ''

/**
 * The lean recipe shape returned by `bootstrap` — everything the collection
 * view needs, without the ingredient and step rows.
 */
export interface RecipeCard {
  /** `PRI-RIS-043`, minted once, immutable. */
  id: string
  title: string
  course: string
  cuisine: string
  /** The base servings every `qty` on this recipe is expressed for. */
  servings: number
  prepMin: number | null
  cookMin: number | null
  restMin: number | null
  /** Derived: prep + cook + rest. Never a live sheet formula. */
  totalMin: number | null
  difficulty: Difficulty
  tags: string[]
  /** The language the title and steps are written in. Content is never translated. */
  language: LangCode
  source: string
  sourceUrl: string
  imageUrl: string
  summary: string
  notes: string
  /**
   * Denormalized presence-only index, so "what can I cook right now" is a
   * client-side filter over the lean payload. NEVER a source of quantities.
   */
  ingredientIds: string[]
  timesCooked: number
  lastCooked: string
  favorite: boolean
  archived: boolean
  /**
   * A recipe that lives on another site: `sourceUrl` is the page, and there are
   * no lines or steps. Never matched, suggested or planned.
   */
  bookmark: boolean
}

/** A recipe with its lines and steps, from `recipe&id=`. */
export interface RecipeFull extends RecipeCard {
  ingredients: RecipeIngredient[]
  steps: RecipeStep[]
}

/** A row on `Pantry`. One per ingredient, enforced. */
export interface PantryItem {
  /** null for an ad-hoc row, keyed by the normalized `item` instead. */
  ingredientId: string | null
  item: string
  qty: Quantity
  location: string
  opened: string
  bestBefore: string
  lastBought: string
  /** In `qty.unit`. Drives "running out". */
  lowThreshold: number | null
  /** Set whenever cibetti had to make a call it isn't sure about. */
  needsReview: boolean
  notes: string
}

export type GrocerySource = 'manual' | 'recipe' | 'plan' | 'restock'

/** A row on `Grocery`. */
export interface GroceryItem {
  /** `G-20260823-0007`. */
  id: string
  ingredientId: string | null
  item: string
  qty: Quantity
  category: string
  aisle: string
  source: GrocerySource
  /** A recipe id, or a plan week key like `2026-W35`. */
  sourceId: string
  added: string
  addedBy: string
  checked: boolean
  checkedAt: string
  /** What you actually bought, which is often not what was asked. */
  boughtQty: Quantity | null
  notes: string
}

export type MealStatus = 'planned' | 'cooked' | 'skipped'

/** A row on `MealPlan`, keyed by (date, slot). */
export interface MealPlanEntry {
  /** ISO `YYYY-MM-DD`, always a string — never a date cell. */
  date: string
  slot: string
  /** May be blank: "leftovers" and "pizza out" are plannable. */
  recipeId: string | null
  title: string
  /** Overrides the recipe's base servings for this meal. */
  servings: number | null
  note: string
  status: MealStatus
  addedBy: string
}

/** A localized vocabulary entry from the `Lists` tab. */
export interface Term {
  name: string
  names: Record<LangCode, string>
}

/** The vocabularies on the `Lists` tab, by the name `Lists` gives each one. */
export type ListKey = 'categories' | 'courses' | 'cuisines' | 'tags' | 'slots' | 'locations'

/** The taxonomy, from the `Lists` tab. */
export interface Lists {
  categories: Term[]
  /** Category name → aisle name. The Theme→Zone relationship, reused. */
  categoryToAisle: Record<string, string>
  /** Aisle name → sort position, so shopping mode walks the shop in order. */
  aisleOrder: Record<string, number>
  courses: Term[]
  /** Course name → 3-letter code, driving recipe id minting. */
  courseCodes: Record<string, string>
  cuisines: string[]
  tags: Term[]
  slots: Term[]
  locations: Term[]
}

/** Everything the public collection view needs, in one request. */
export interface Bootstrap {
  recipes: RecipeCard[]
  ingredients: Ingredient[]
  lists: Lists
}

/** Whether a product is worth buying again. */
export type ProductVerdict = 'liked' | 'disliked'

/**
 * A row on `Products`: a specific product the household liked or didn't (a
 * wine by producer and vintage, a brand of olive oil), always a kind of one
 * catalog ingredient, so "red wine" can say which bottle to buy.
 */
export interface Product {
  /** `PRD-004`, minted once, immutable. */
  id: string
  name: string
  /** Producer or brand. */
  brand: string
  /** The catalog ingredient it's a kind of. Required when saving; null only on a hand-edited row. */
  ingredientId: string | null
  verdict: ProductVerdict
  /** Where it was bought. */
  shop: string
  /** Roughly what it cost, as written: "€9", "about 12". */
  price: string
  notes: string
  imageUrl: string
  link: string
  archived: boolean
}

/** Everything behind the sign-in gate, in one request. */
export interface Kitchen {
  pantry: PantryItem[]
  grocery: GroceryItem[]
  plan: MealPlanEntry[]
  /** Missing on a kitchen kept on the device from before products existed. */
  products?: Product[]
}

/** A write to the `History` tab. */
export interface HistoryEntry {
  timestamp: string
  actor: string
  action: string
  entity: 'recipe' | 'ingredient' | 'pantry' | 'grocery' | 'plan' | 'list' | 'user' | 'product'
  entityId: string
  label: string
  changes: string
}

/** Who the backend thinks you are. Never carries the email: that stays on the server. */
export interface Me {
  authorized: boolean
  name: string
  language: LangCode | ''
  reason: string
}
