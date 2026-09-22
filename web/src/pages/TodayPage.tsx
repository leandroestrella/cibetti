import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { addGroceryItems, getRecipe } from '@/api/client'
import type { RecipeFull } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { hasBackend } from '@/config'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useLarder } from '@/larder/LarderProvider'
import { LarderPending } from '@/larder/LarderPending'
import { useWriteAction } from '@/hooks/useWriteAction'
import { SignInWall } from '@/components/SignInWall'
import { Button } from '@/components/ui/button'
import { GlyphButton } from '@/components/GlyphButton'
import { RecipePip } from '@/quantity/StatusPip'
import { QuantityText } from '@/quantity/QuantityText'
import { presenceStatus } from '@/lib/collection'
import { todayIso } from '@/lib/format'
import { todayOverview } from '@/lib/today'

/** How many recipes to load for suggestions when each one costs a request. */
const BACKEND_CANDIDATES = 8

/**
 * Today, for someone signed in: what's planned and whether it can be cooked,
 * what else could be, what's running low, and one line from the owl.
 */
export function TodayPage() {
  const { t } = useTranslation()
  const { authorized } = useAuth()
  const { recipes, index, nameOf, termOf, lists } = useKitchen()
  const { plan, pantry, grocery, reload, ready } = useLarder()
  const { run, busy } = useWriteAction()
  const today = todayIso()
  const [full, setFull] = useState<Record<string, RecipeFull>>({})

  // Mock mode loads everything; against the sheet, today's meals plus a few
  // recipes the presence check can't already rule out.
  const wanted = useMemo(() => {
    if (!authorized || !ready) return []
    const planned = plan.filter((p) => p.date === today && p.recipeId).map((p) => p.recipeId!)
    if (!hasBackend) return recipes.map((r) => r.id)
    const candidates = recipes
      .filter((r) => !r.archived && !r.bookmark && presenceStatus(r, pantry, index).status !== 'missing')
      .slice(0, BACKEND_CANDIDATES)
      .map((r) => r.id)
    return [...new Set([...planned, ...candidates])]
  }, [authorized, ready, plan, today, recipes, pantry, index])

  useEffect(() => {
    let cancelled = false
    // A read that fails leaves that one recipe out instead of sinking the batch.
    void Promise.all(wanted.map((id) => getRecipe(id).catch(() => null))).then((loaded) => {
      if (!cancelled) setFull(Object.fromEntries(loaded.filter((r): r is RecipeFull => Boolean(r)).map((r) => [r.id, r])))
    })
    return () => { cancelled = true }
  }, [wanted])

  const o = useMemo(
    () => todayOverview({ today, plan, cards: recipes, full, pantry, grocery, index }),
    [today, plan, recipes, full, pantry, grocery, index],
  )

  if (!authorized) return <SignInWall />
  // Nothing about tonight can be said before the kitchen has been read.
  if (!ready) return <LarderPending />

  // Cards like the week's days and the pantry's places: today across the top
  // (outlined like today on the week), the rest side by side when there's room.
  const card = 'rounded-lg border p-3'
  const heading = 'mb-1 text-sm font-medium'
  const empty = 'py-1.5 text-sm text-muted-foreground'

  return (
    <div className="space-y-3">
      <p className="rounded-lg border px-3 py-2 text-sm">
        <span aria-hidden className="mr-2">🦉</span>
        {t(`owl.${o.owl.key}`, o.owl.params)}
      </p>

      <div className="grid gap-3 md:grid-cols-2">
        <section className={`${card} border-primary/40 md:col-span-2`}>
          <h2 className={heading}>{t('today.planned')}</h2>
          {o.meals.length === 0 ? (
            <p className={empty}>
              {t('today.nothingPlanned')} <Link to="/plan" className="underline hover:text-foreground">{t('today.toPlan')}</Link>
            </p>
          ) : (
            <ul className="divide-y">
              {o.meals.map(({ entry, card: recipe, status }) => (
                <li key={entry.slot} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
                  <span className="w-20 shrink-0 text-xs text-muted-foreground">{termOf(lists.slots, entry.slot)}</span>
                  <span className="flex-1 font-medium">
                    {recipe ? <Link to={`/recipe/${recipe.id}`} className="hover:underline">{recipe.title}</Link> : entry.title}
                  </span>
                  {status && <RecipePip status={status} />}
                  {recipe && entry.status !== 'cooked' && (
                    <Button asChild size="sm"><Link to={`/cook/${recipe.id}?servings=${entry.servings ?? recipe.servings}`}>🧑‍🍳 {t('cook.cook')}</Link></Button>
                  )}
                  {entry.status === 'cooked' && <span className="text-xs text-muted-foreground">✓ {t('plan.status_cooked')}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={card}>
          <h2 className={heading}>{t('today.couldCook')}</h2>
          {o.suggestions.length === 0 ? (
            <p className={empty}>{t('today.nothingCookable')}</p>
          ) : (
            <ul className="divide-y">
              {o.suggestions.map(({ card: recipe, status }) => (
                <li key={recipe.id}>
                  <Link to={`/recipe/${recipe.id}`} className="-mx-3 flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-accent">
                    <span className="flex-1">{recipe.title}</span>
                    <RecipePip status={status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={card}>
          <h2 className={heading}>{t('today.low')}</h2>
          {o.low.length === 0 ? (
            <p className={empty}>{t('today.nothingLow')}</p>
          ) : (
            <ul className="divide-y">
              {o.low.map(({ row, why }) => (
                <li key={`${row.ingredientId ?? ''}-${row.item}`} className="flex items-center gap-2 py-1.5 text-sm">
                  <span className="flex-1">
                    {nameOf(row.ingredientId, row.item)}
                    <span className="ml-2 text-xs text-muted-foreground">{t(`today.${why}`)}</span>
                  </span>
                  <QuantityText qty={row.qty} className="tabular-nums text-muted-foreground" />
                  <GlyphButton
                    size="sm" variant="ghost" disabled={busy}
                    onClick={() => void run(() => addGroceryItems([{
                      ingredientId: row.ingredientId, item: row.item,
                      qty: row.lowThreshold !== null ? { amount: row.lowThreshold, unit: row.qty.unit } : row.qty,
                      source: 'restock', sourceId: '',
                    }]), () => void reload())}
                    glyph="➕" label={t('grocery.add')}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>

        <Link to="/grocery" className={`${card} flex items-center gap-2 text-sm hover:bg-accent md:col-span-2`}>
          <span aria-hidden>🛒</span>
          <span className="flex-1">{t('today.openList', { count: o.openGrocery })}</span>
          <span aria-hidden className="text-muted-foreground">→</span>
        </Link>
      </div>
    </div>
  )
}
