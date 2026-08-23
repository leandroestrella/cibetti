import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { checkGroceryItem, clearCheckedGrocery, uncheckGroceryItem } from '@/api/client'
import type { GroceryItem } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useLarder } from '@/larder/LarderProvider'
import { useWriteAction } from '@/hooks/useWriteAction'
import { useSubHeaderContainer } from '@/components/subheader'
import { SignInWall } from '@/components/SignInWall'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { QuantityText } from '@/quantity/QuantityText'
import { todayIso } from '@/lib/format'
import { checkOffToPantry } from '@/lib/matching'

/**
 * Shopping mode: grouped by aisle, in the order you actually walk the shop,
 * with tap targets big enough for one hand and a basket in the other.
 */
export function GroceryPage() {
  const { t } = useTranslation()
  const { authorized } = useAuth()
  const { grocery, pantry, loading, apply } = useLarder()
  const { conversionOf, aisleRank, nameOf } = useKitchen()
  const { run, busy } = useWriteAction()
  const slot = useSubHeaderContainer()
  const [hideChecked, setHideChecked] = useState(false)

  const groups = useMemo(() => {
    const rows = hideChecked ? grocery.filter((g) => !g.checked) : grocery
    const byAisle = new Map<string, GroceryItem[]>()
    for (const row of rows) {
      const key = row.aisle || ''
      const list = byAisle.get(key)
      if (list) list.push(row)
      else byAisle.set(key, [row])
    }
    return [...byAisle.entries()].sort((a, b) => aisleRank(a[0]) - aisleRank(b[0]))
  }, [grocery, hideChecked, aisleRank])

  const remaining = grocery.filter((g) => !g.checked).length
  const checkedCount = grocery.length - remaining

  if (!authorized) return <SignInWall />

  const toggle = (row: GroceryItem) => {
    if (row.checked) return run(() => uncheckGroceryItem(row.id), apply)
    // The engine decides what lands on the shelf; the client only posts the result.
    const result = checkOffToPantry(
      row,
      row.qty,
      pantry,
      conversionOf(row.ingredientId),
      todayIso(),
    )
    return run(() => checkGroceryItem(row.id, result.grocery.boughtQty, result.pantry), apply)
  }

  const toolbar = (
    <div className="flex items-center gap-2 py-2">
      <Button variant={hideChecked ? 'secondary' : 'ghost'} size="sm" onClick={() => setHideChecked(!hideChecked)}>
        {t('grocery.hideChecked')}
      </Button>
      {checkedCount > 0 && (
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => void run(() => clearCheckedGrocery(), apply)}
        >
          {t('grocery.clearChecked')}
        </Button>
      )}
    </div>
  )

  return (
    <>
      {slot && createPortal(toolbar, slot)}
      <p className="mb-4 text-sm text-muted-foreground">
        {loading ? t('common.loading') : t('grocery.remaining', { count: remaining })}
      </p>

      {!loading && grocery.length === 0 && (
        <p className="py-12 text-center text-sm text-muted-foreground">{t('grocery.empty')}</p>
      )}

      <div className="space-y-5">
        {groups.map(([aisle, rows]) => (
          <section key={aisle}>
            <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {aisle || t('grocery.noAisle')}
            </h2>
            <ul className="divide-y rounded-lg border">
              {rows.map((row) => (
                <li key={row.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-3 text-sm">
                    <Checkbox
                      checked={row.checked}
                      disabled={busy}
                      onCheckedChange={() => void toggle(row)}
                      className="size-5"
                    />
                    <span className={row.checked ? 'flex-1 text-muted-foreground line-through' : 'flex-1'}>
                      {nameOf(row.ingredientId, row.item)}
                      {row.notes && <span className="ml-2 text-xs text-muted-foreground">{row.notes}</span>}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      <QuantityText qty={row.checked ? row.boughtQty ?? row.qty : row.qty} />
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  )
}
