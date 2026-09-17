import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { getKitchen } from '@/api/client'
import type { GroceryItem, MealPlanEntry, PantryItem } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { matchRecipe, type RecipeMatch } from '@/lib/matching'
import type { RecipeFull } from '@/api/types'

/**
 * The GATED half of the data: the pantry, the shopping list and the meal plan.
 *
 * Deliberately fetches NOTHING until `authorized` flips, so a signed-out
 * visitor browsing a shared recipe never triggers a request that would only be
 * refused. Signing out clears it again.
 */
interface LarderValue {
  pantry: PantryItem[]
  grocery: GroceryItem[]
  plan: MealPlanEntry[]
  loading: boolean
  /**
   * True once the kitchen has been read for the signed-in user. Until then the
   * shelf is empty only because it hasn't arrived, so nothing may be judged
   * "missing" against it.
   */
  ready: boolean
  error: string | null
  /** Compare a recipe against the shelf. */
  matchFor: (recipe: RecipeFull, servings: number) => RecipeMatch
  /** Replace the whole kitchen after a write returns the new state. */
  apply: (next: { pantry: PantryItem[]; grocery: GroceryItem[]; plan: MealPlanEntry[] }) => void
  reload: () => Promise<void>
}

const LarderContext = createContext<LarderValue | null>(null)

export function LarderProvider({ children }: { children: ReactNode }) {
  const { authorized } = useAuth()
  const { index } = useKitchen()

  const [pantry, setPantry] = useState<PantryItem[]>([])
  const [grocery, setGrocery] = useState<GroceryItem[]>([])
  const [plan, setPlan] = useState<MealPlanEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await getKitchen()
      setPantry(data.pantry)
      setGrocery(data.grocery)
      setPlan(data.plan)
      setReady(true)
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authorized) {
      setReady(false)
      setPantry([])
      setGrocery([])
      setPlan([])
      return
    }
    void load()
  }, [authorized, load])

  const apply = useCallback((next: { pantry: PantryItem[]; grocery: GroceryItem[]; plan: MealPlanEntry[] }) => {
    setPantry(next.pantry)
    setGrocery(next.grocery)
    setPlan(next.plan)
  }, [])

  const value = useMemo<LarderValue>(() => ({
    pantry,
    grocery,
    plan,
    loading,
    ready,
    error,
    matchFor: (recipe, servings) => matchRecipe(recipe, pantry, servings, index),
    apply,
    reload: load,
  }), [pantry, grocery, plan, loading, ready, error, index, apply, load])

  return <LarderContext value={value}>{children}</LarderContext>
}

export function useLarder(): LarderValue {
  const value = use(LarderContext)
  if (!value) throw new Error('useLarder must be used inside a LarderProvider')
  return value
}
