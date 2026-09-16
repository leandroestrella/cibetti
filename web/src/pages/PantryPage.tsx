import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useLarder } from '@/larder/LarderProvider'
import { useAdminSlotContainer, useSubHeaderContainer } from '@/components/subheader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AddPantryDialog, EditPantryDialog } from '@/larder/PantryDialogs'
import { QuantityText } from '@/quantity/QuantityText'
import { normalizeName } from '@/lib/ingredients'
import { toBase } from '@/lib/units'
import type { PantryItem } from '@/api/types'
import { SignInWall } from '@/components/SignInWall'

/**
 * What's actually in the kitchen, grouped by where it lives. "add" sits in the
 * header's admin slot; tapping a row opens it for editing.
 */
export function PantryPage() {
  const { t } = useTranslation()
  const { authorized } = useAuth()
  const { pantry, loading } = useLarder()
  const { lists, termOf, nameOf } = useKitchen()
  const slot = useSubHeaderContainer()
  const adminSlot = useAdminSlotContainer()
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<PantryItem | null>(null)

  const groups = useMemo(() => {
    const q = normalizeName(query)
    const rows = pantry.filter((p) => !q || normalizeName(p.item).includes(q))
    const byLocation = new Map<string, PantryItem[]>()
    for (const row of rows) {
      const key = row.location || ''
      const list = byLocation.get(key)
      if (list) list.push(row)
      else byLocation.set(key, [row])
    }
    return [...byLocation.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [pantry, query])

  if (!authorized) return <SignInWall />

  const toolbar = (
    <div className="py-2">
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('common.search')}
        className="h-9 max-w-52"
      />
    </div>
  )

  return (
    <>
      {slot && createPortal(toolbar, slot)}
      {adminSlot && createPortal(
        <Button size="sm" onClick={() => setAdding(true)}>{t('pantry.add')}</Button>,
        adminSlot,
      )}
      <AddPantryDialog open={adding} onOpenChange={setAdding} />
      {editing && <EditPantryDialog row={editing} onClose={() => setEditing(null)} />}
      <p className="mb-4 text-sm text-muted-foreground">
        {loading ? t('common.loading') : t('pantry.count', { count: pantry.length })}
      </p>

      {!loading && pantry.length === 0 && (
        <p className="py-12 text-center text-sm text-muted-foreground">{t('pantry.empty')}</p>
      )}

      <div className="space-y-5">
        {groups.map(([location, rows]) => (
          <section key={location}>
            <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {location ? termOf(lists.locations, location) : t('pantry.noLocation')}
            </h2>
            <ul className="divide-y rounded-lg border">
              {rows.map((row) => (
                <li key={`${row.ingredientId ?? ''}-${row.item}`}>
                  <button
                    type="button"
                    onClick={() => setEditing(row)}
                    className="flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50"
                  >
                  <span className="flex-1">
                    {nameOf(row.ingredientId, row.item)}
                    {row.needsReview && (
                      <span className="ml-2 text-xs text-amber-700 dark:text-amber-400" title={t('pantry.needsReview')}>
                        🦉
                      </span>
                    )}
                    {isRunningOut(row) && (
                      <span className="ml-2 text-xs text-muted-foreground">{t('pantry.runningOut')}</span>
                    )}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    <QuantityText qty={row.qty} />
                  </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  )
}

/** Below the threshold the sheet declares, in the row's own unit. */
function isRunningOut(row: PantryItem): boolean {
  if (row.lowThreshold === null) return false
  const have = toBase(row.qty)
  const limit = toBase({ amount: row.lowThreshold, unit: row.qty.unit })
  if (!have || !limit) return false
  return have.amount <= limit.amount
}
