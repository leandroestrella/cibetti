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

  return (
    <div className="space-y-6">
      <p className="rounded-lg border px-3 py-2 text-sm">
        <span aria-hidden className="mr-2">🦉</span>
        {t(`owl.${o.owl.key}`, o.owl.params)}
      </p>

      <section>
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('today.planned')}</h2>
        {o.meals.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t('today.nothingPlanned')} <Link to="/plan" className="underline">{t('today.toPlan')}</Link>
          </p>
        ) : (
          <ul className="space-y-2">
            {o.meals.map(({ entry, card, status }) => (
              <li key={entry.slot} className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
                <span className="text-xs text-muted-foreground">{termOf(lists.slots, entry.slot)}</span>
                <span className="flex-1 font-medium">{card?.title ?? entry.title}</span>
                {status && <RecipePip status={status} />}
                {card && entry.status !== 'cooked' && (
                  <Button asChild size="sm"><Link to={`/cook/${card.id}?servings=${entry.servings ?? card.servings}`}>🧑‍🍳 {t('cook.cook')}</Link></Button>
                )}
                {entry.status === 'cooked' && <span className="text-xs text-muted-foreground">✓ {t('plan.status_cooked')}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('today.couldCook')}</h2>
        {o.suggestions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('today.nothingCookable')}</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {o.suggestions.map(({ card, status }) => (
              <li key={card.id}>
                <Link to={`/recipe/${card.id}`} className="flex items-center gap-2 rounded-lg border p-3 text-sm hover:bg-accent">
                  <span className="flex-1">{card.title}</span>
                  <RecipePip status={status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('today.low')}</h2>
        {o.low.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('today.nothingLow')}</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {o.low.map(({ row, why }) => (
              <li key={`${row.ingredientId ?? ''}-${row.item}`} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="flex-1">
                  {nameOf(row.ingredientId, row.item)}
                  <span className="ml-2 text-xs text-muted-foreground">{t(`today.${why}`)}</span>
                </span>
                <QuantityText qty={row.qty} className="tabular-nums text-muted-foreground" />
                <Button
                  size="sm" variant="ghost" disabled={busy}
                  onClick={() => void run(() => addGroceryItems([{
                    ingredientId: row.ingredientId, item: row.item,
                    qty: row.lowThreshold !== null ? { amount: row.lowThreshold, unit: row.qty.unit } : row.qty,
                    source: 'restock', sourceId: '',
                  }]), () => void reload())}
                >
                  {t('grocery.add')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="text-sm">
        <Link to="/grocery" className="underline">{t('today.openList', { count: o.openGrocery })}</Link>
      </p>
    </div>
  )
}
