import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getKitchen, onFreshKitchen, peekKitchen } from '@/api/client'
import type { GroceryItem, Kitchen, MealPlanEntry, PantryItem, Product } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { matchRecipe, type RecipeMatch } from '@/lib/matching'
import type { RecipeFull } from '@/api/types'

/**
 * The GATED half of the data: the pantry, the shopping list, the meal plan and
 * the products the household liked or didn't.
 *
 * Deliberately fetches NOTHING until `authorized` flips, so a signed-out
 * visitor browsing a shared recipe never triggers a request that would only be
 * refused. Signing out clears it again.
 *
 * Once signed in, the account's kitchen kept on the device is shown at once and
 * replaced when the fresh read arrives. A write computed from that copy is only
 * sent after the copy has been confirmed against the sheet (see the client).
 */
interface LarderValue {
  pantry: PantryItem[]
  grocery: GroceryItem[]
  plan: MealPlanEntry[]
  products: Product[]
  loading: boolean
  /**
   * True once the kitchen has been read for the signed-in user, or its copy on
   * the device shown. Until then the shelf is empty only because it hasn't
   * arrived, so nothing may be judged "missing" against it.
   */
  ready: boolean
  error: string | null
  /** Compare a recipe against the shelf. */
  matchFor: (recipe: RecipeFull, servings: number) => RecipeMatch
  /** Replace the whole kitchen after a write returns the new state. */
  apply: (next: Kitchen) => void
  reload: () => Promise<void>
}

const LarderContext = createContext<LarderValue | null>(null)

export function LarderProvider({ children }: { children: ReactNode }) {
  const { authorized } = useAuth()
  const { index } = useKitchen()

  const [pantry, setPantry] = useState<PantryItem[]>([])
  const [grocery, setGrocery] = useState<GroceryItem[]>([])
  const [plan, setPlan] = useState<MealPlanEntry[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Something is on screen, so a refresh happens in the background.
  const shownRef = useRef(false)

  const show = useCallback((data: Kitchen) => {
    setPantry(data.pantry)
    setGrocery(data.grocery)
    setPlan(data.plan)
    setProducts(data.products ?? [])
    setReady(true)
    shownRef.current = true
  }, [])

  const load = useCallback(async () => {
    if (!shownRef.current) setLoading(true)
    setError(null)
    try {
      show(await getKitchen())
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }, [show])

  useEffect(() => {
    if (!authorized) {
      shownRef.current = false
      setReady(false)
      setPantry([])
      setGrocery([])
      setPlan([])
      setProducts([])
      return
    }
    const copy = peekKitchen()
    if (copy) show(copy)
    const unsubscribe = onFreshKitchen(show)
    void load()
    return unsubscribe
  }, [authorized, load, show])

  const apply = useCallback((next: Kitchen) => {
    setPantry(next.pantry)
    setGrocery(next.grocery)
    setPlan(next.plan)
    // A write answered by a backend from before products leaves them as they were.
    if (next.products) setProducts(next.products)
  }, [])

  const value = useMemo<LarderValue>(() => ({
    pantry,
    grocery,
    plan,
    products,
    loading,
    ready,
    error,
    matchFor: (recipe, servings) => matchRecipe(recipe, pantry, servings, index),
    apply,
    reload: load,
  }), [pantry, grocery, plan, products, loading, ready, error, index, apply, load])

  return <LarderContext value={value}>{children}</LarderContext>
}

export function useLarder(): LarderValue {
  const value = use(LarderContext)
  if (!value) throw new Error('useLarder must be used inside a LarderProvider')
  return value
}
