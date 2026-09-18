import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { getBootstrap, onFreshBootstrap, peekBootstrap } from '@/api/client'
import type { Bootstrap, Ingredient, Lists, RecipeCard, Term } from '@/api/types'
import { buildIngredientIndex, conversionOf, EMPTY_INDEX, ingredientName, type IngredientIndex } from '@/lib/ingredients'
import type { LangCode } from '@/lib/parse'
import type { IngredientConversion } from '@/lib/units'

/**
 * The PUBLIC half of the data: recipe cards, the ingredient catalog and the
 * taxonomy. Loaded unconditionally, so a signed-out visitor following a shared
 * recipe link pays exactly one request and sees a working page.
 *
 * A copy kept on the device from the last visit is shown at once, and replaced
 * when the fresh read arrives (from this provider or anyone else's read).
 *
 * The gated half lives in `LarderProvider`, which nests inside this one because
 * matching a recipe against the pantry needs the conversion columns that only
 * the ingredient catalog carries.
 */
interface KitchenValue {
  recipes: RecipeCard[]
  ingredients: Ingredient[]
  lists: Lists
  index: IngredientIndex
  loading: boolean
  error: string | null
  /** Conversion columns for an ingredient, or none when it is ad-hoc/unknown. */
  conversionOf: (id: string | null) => IngredientConversion
  /** An ingredient's name in the reader's language, with a sensible fallback. */
  nameOf: (id: string | null, fallback: string) => string
  /** A `Lists` term in the reader's language. */
  termOf: (terms: Term[], name: string) => string
  /** The aisle a category belongs to, for shopping-mode grouping. */
  aisleOf: (category: string) => string
  /** Where an aisle sits in the walk round the shop. */
  aisleRank: (aisle: string) => number
  reload: () => Promise<void>
  /**
   * Put a saved ingredient straight into the catalog (and so into the index),
   * so a taught alias or a filled conversion changes every match at once
   * instead of after the next reload.
   */
  upsertIngredient: (ingredient: Ingredient) => void
  /**
   * The taxonomy as a write to the `Lists` tab left it, so a term added on the
   * settings page is in every picker at once rather than after a bootstrap that
   * can take seconds.
   */
  applyLists: (lists: Lists) => void
}

const EMPTY_LISTS: Lists = {
  categories: [], categoryToAisle: {}, aisleOrder: {}, courses: [], courseCodes: {},
  cuisines: [], tags: [], slots: [], locations: [],
}

const KitchenContext = createContext<KitchenValue | null>(null)

export function KitchenProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation()
  const lang = (i18n.resolvedLanguage ?? 'en') as LangCode

  // Read once: the copy kept on the device from the last visit, if any.
  const [initial] = useState(() => peekBootstrap())
  const [recipes, setRecipes] = useState<RecipeCard[]>(initial?.recipes ?? [])
  const [ingredients, setIngredients] = useState<Ingredient[]>(initial?.ingredients ?? [])
  const [lists, setLists] = useState<Lists>(initial?.lists ?? EMPTY_LISTS)
  const [loading, setLoading] = useState(!initial)
  const [error, setError] = useState<string | null>(null)
  // Something is on screen, so a refresh happens in the background.
  const shownRef = useRef(Boolean(initial))

  const show = useCallback((data: Bootstrap) => {
    setRecipes(data.recipes)
    setIngredients(data.ingredients)
    setLists(data.lists)
    shownRef.current = true
  }, [])

  useEffect(() => onFreshBootstrap(show), [show])

  const load = useCallback(async () => {
    if (!shownRef.current) setLoading(true)
    setError(null)
    try {
      show(await getBootstrap())
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }, [show])

  useEffect(() => { void load() }, [load])

  const upsertIngredient = useCallback((ingredient: Ingredient) => {
    setIngredients((current) => {
      const others = current.filter((i) => i.id !== ingredient.id)
      return ingredient.archived ? others : [...others, ingredient]
    })
  }, [])

  // Rebuilding the index is the expensive part of every match, so it is built
  // once per catalog rather than once per recipe card.
  const index = useMemo(
    () => (ingredients.length ? buildIngredientIndex(ingredients) : EMPTY_INDEX),
    [ingredients],
  )

  const value = useMemo<KitchenValue>(() => ({
    recipes,
    ingredients,
    lists,
    index,
    loading,
    error,
    conversionOf: (id) => conversionOf(id, index),
    nameOf: (id, fallback) => {
      const ing = id ? index.byId.get(id) : undefined
      return ing ? ingredientName(ing, lang) : fallback
    },
    termOf: (terms, name) => terms.find((tm) => tm.name === name)?.names[lang] || name,
    aisleOf: (category) => lists.categoryToAisle[category] ?? '',
    aisleRank: (aisle) => lists.aisleOrder[aisle] ?? Number.MAX_SAFE_INTEGER,
    reload: load,
    upsertIngredient,
    applyLists: setLists,
  }), [recipes, ingredients, lists, index, loading, error, lang, load, upsertIngredient])

  return <KitchenContext value={value}>{children}</KitchenContext>
}

export function useKitchen(): KitchenValue {
  const value = use(KitchenContext)
  if (!value) throw new Error('useKitchen must be used inside a KitchenProvider')
  return value
}
