import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { addGroceryItems, checkGroceryItem, clearCheckedGrocery, uncheckGroceryItem } from '@/api/client'
import type { GroceryItem } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useLarder } from '@/larder/LarderProvider'
import { LarderPending } from '@/larder/LarderPending'
import { useLang } from '@/hooks/useLang'
import { useWriteAction } from '@/hooks/useWriteAction'
import { useAdminSlotContainer } from '@/components/subheader'
import { SignInWall } from '@/components/SignInWall'
import { ThisIsButton } from '@/kitchen/IngredientPicker'
import { FieldLabel } from '@/components/FieldHint'
import { Button } from '@/components/ui/button'
import { GlyphButton } from '@/components/GlyphButton'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { QuantityText } from '@/quantity/QuantityText'
import { todayIso } from '@/lib/format'
import { isVague, type Quantity } from '@/lib/units'
import { checkOffToPantry } from '@/lib/matching'
import { productLabel, productsByIngredient } from '@/lib/products'
import { draftFromText, openSiblings, quantityFromText, quantityToText, restockSuggestions } from '@/lib/pantry'

/**
 * Shopping mode: grouped by aisle in the order you walk the shop, unchecked
 * things first, tap targets big enough for one hand and a basket in the other.
 *
 * Checking something asks what actually went in the basket (pre-filled with
 * what was asked), because a 400 g request usually comes home as a 500 g box
 * and that, not the request, is what lands in the pantry.
 */
export function GroceryPage() {
  const { t } = useTranslation()
  const { authorized } = useAuth()
  const { grocery, pantry, loading, ready, apply, reload, products } = useLarder()
  const productHints = useMemo(() => productsByIngredient(products), [products])
  const { aisleRank, nameOf, recipes, conversionOf } = useKitchen()
  const { run, busy, error } = useWriteAction()
  const adminSlot = useAdminSlotContainer()
  const [hideChecked, setHideChecked] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [adding, setAdding] = useState(false)
  const [checking, setChecking] = useState<GroceryItem | null>(null)

  const groups = useMemo(() => {
    const rows = hideChecked ? grocery.filter((g) => !g.checked) : grocery
    const byAisle = new Map<string, GroceryItem[]>()
    for (const row of rows) {
      const key = row.aisle || ''
      const list = byAisle.get(key)
      if (list) list.push(row)
      else byAisle.set(key, [row])
    }
    for (const list of byAisle.values()) list.sort((a, b) => Number(a.checked) - Number(b.checked))
    return [...byAisle.entries()].sort((a, b) => aisleRank(a[0]) - aisleRank(b[0]))
  }, [grocery, hideChecked, aisleRank])

  const restock = useMemo(() => restockSuggestions(pantry, grocery), [pantry, grocery])
  const remaining = grocery.filter((g) => !g.checked).length
  const checkedCount = grocery.length - remaining

  if (!authorized) return <SignInWall />
  if (!ready) return <LarderPending />

  const toggle = (row: GroceryItem) => {
    if (row.checked) return void run(() => uncheckGroceryItem(row.id), apply)
    // Nothing to weigh for "to taste": tick it straight off.
    if (row.qty.amount === null || isVague(row.qty.unit)) return void checkOff(row, row.qty)
    setChecking(row)
  }

  const checkOff = (row: GroceryItem, bought: Quantity) => {
    const result = checkOffToPantry(row, bought, pantry, conversionOf(row.ingredientId), todayIso())
    return run(() => checkGroceryItem(row.id, result.grocery.boughtQty, result.pantry), apply)
  }

  const addRestock = (items: typeof restock) =>
    void run(() => addGroceryItems(items.map((r) => ({
      ingredientId: r.ingredientId, item: r.item, qty: r.qty, source: 'restock' as const, sourceId: '',
    }))), () => void reload())

  const sourceLabel = (row: GroceryItem): string => {
    if (row.source === 'recipe') return recipes.find((r) => r.id === row.sourceId)?.title ?? row.sourceId
    if (row.source === 'plan') return t('grocery.fromPlan', { week: row.sourceId })
    if (row.source === 'restock') return t('grocery.fromRestock')
    return ''
  }

  // On one line with ➕ in the header's action row, rather than a toolbar row of their own.
  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      <GlyphButton size="sm" onClick={() => setAdding(true)} glyph="➕" label={t('grocery.add')} />
      <GlyphButton variant={hideChecked ? 'secondary' : 'ghost'} size="sm" aria-pressed={hideChecked} onClick={() => setHideChecked(!hideChecked)} glyph="🙈" label={t('grocery.hideChecked')} />
      {checkedCount > 0 && !confirmClear && (
        <GlyphButton variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmClear(true)} glyph="🧹" label={t('grocery.clearChecked')} />
      )}
      {confirmClear && (
        <>
          <span className="text-sm">{t('grocery.clearConfirm', { count: checkedCount })}</span>
          <Button
            variant="destructive" size="sm" disabled={busy}
            onClick={() => void run(() => clearCheckedGrocery(), apply).then(() => setConfirmClear(false))}
          >
            {t('grocery.clear')}
          </Button>
          <GlyphButton variant="ghost" size="sm" onClick={() => setConfirmClear(false)} glyph="❌" label={t('common.cancel')} />
        </>
      )}
    </div>
  )

  return (
    <>
      {adminSlot && createPortal(toolbar, adminSlot)}
      <AddGroceryDialog open={adding} onOpenChange={setAdding} />
      {checking && (
        <BoughtDialog
          row={checking}
          name={nameOf(checking.ingredientId, checking.item)}
          busy={busy}
          onCancel={() => setChecking(null)}
          onConfirm={(bought) => void checkOff(checking, bought).then((ok) => { if (ok) setChecking(null) })}
        />
      )}

      <p className="mb-4 text-sm text-muted-foreground">
        {loading ? t('common.loading') : t('grocery.remaining', { count: remaining })}
      </p>
      {error && <p className="text-destructive mb-4 text-sm">{error}</p>}

      {restock.length > 0 && (
        <section className="mb-5 rounded-lg border border-dashed p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium">{t('grocery.restockTitle')}</h2>
            {restock.length > 1 && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => addRestock(restock)}>
                {t('grocery.addAll')}
              </Button>
            )}
          </div>
          <ul className="space-y-1">
            {restock.map((r) => (
              <li key={`${r.ingredientId ?? ''}-${r.item}`} className="flex items-center gap-2 text-sm">
                <span className="flex-1">{nameOf(r.ingredientId, r.item)}</span>
                <QuantityText qty={r.qty} className="tabular-nums text-muted-foreground" />
                <GlyphButton size="sm" variant="ghost" disabled={busy} onClick={() => addRestock([r])} glyph="➕" label={t('grocery.add')} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {!loading && grocery.length === 0 && (
        <p className="py-12 text-center text-sm text-muted-foreground">{t('grocery.empty')}</p>
      )}

      <div className="space-y-5">
        {groups.map(([aisle, rows]) => (
          <section key={aisle}>
            <h2 className="mb-1 text-xs font-medium tracking-wide text-muted-foreground">
              {aisle || t('grocery.noAisle')}
            </h2>
            <ul className="divide-y rounded-lg border">
              {rows.map((row) => {
                const siblings = openSiblings(row, grocery)
                const source = sourceLabel(row)
                // Which bottle to pick up, and which not to: only while it's still to buy.
                const hint = !row.checked && row.ingredientId ? productHints.get(row.ingredientId) : undefined
                return (
                  <li key={row.id}>
                    <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-3 text-base sm:text-sm">
                      <Checkbox
                        checked={row.checked}
                        disabled={busy}
                        onCheckedChange={() => toggle(row)}
                        className="size-6 sm:size-5"
                      />
                      <span className={row.checked ? 'flex-1 text-muted-foreground line-through' : 'flex-1'}>
                        {nameOf(row.ingredientId, row.item)}
                        {(source || row.notes || siblings.length > 0 || !row.ingredientId || hint) && (
                          <span className="block text-xs text-muted-foreground no-underline">
                            {source && <span>{t('grocery.from', { name: source })}</span>}
                            {row.notes && <span className="ml-2">{row.notes}</span>}
                            {hint?.liked.length ? <span className="ml-2">👍 {hint.liked.map(productLabel).join(', ')}</span> : null}
                            {hint?.disliked.length ? (
                              <span className="ml-2 text-amber-700 dark:text-amber-400">👎 {t('grocery.notThese')} {hint.disliked.map(productLabel).join(', ')}</span>
                            ) : null}
                            {!row.ingredientId && !row.checked && <span className="ml-2"><ThisIsButton word={row.item} /></span>}
                            {siblings.length > 0 && (
                              <span className="ml-2 text-amber-700 dark:text-amber-400">
                                {t('grocery.alsoListed')}{' '}
                                {siblings.map((s, i) => (
                                  <span key={s.id}>{i > 0 && ' + '}<QuantityText qty={s.qty} /></span>
                                ))}
                              </span>
                            )}
                          </span>
                        )}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        <QuantityText qty={row.checked ? row.boughtQty ?? row.qty : row.qty} />
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
      </div>
    </>
  )
}

/** "Asked 400 g, bought a 500 g box." Pre-filled with what was asked. */
function BoughtDialog({
  row, name, busy, onCancel, onConfirm,
}: { row: GroceryItem; name: string; busy: boolean; onCancel: () => void; onConfirm: (bought: Quantity) => void }) {
  const { t } = useTranslation()
  const lang = useLang()
  const [text, setText] = useState(() => quantityToText(row.qty, lang))
  const bought = quantityFromText(text, lang)

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onCancel() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>
            {t('grocery.asked')} <QuantityText qty={row.qty} />
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (bought) onConfirm(bought) }}>
          <div className="space-y-1">
            <FieldLabel htmlFor="grocery-bought" hint={t('grocery.hint_bought')}>{t('grocery.bought')}</FieldLabel>
            <Input id="grocery-bought" autoFocus inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!bought} />
          </div>
          <DialogFooter>
            <GlyphButton type="button" variant="ghost" onClick={onCancel} glyph="❌" label={t('common.cancel')} />
            <GlyphButton type="submit" size="lg" disabled={busy || !bought} glyph="✅" label={t('grocery.gotIt')} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Add by hand, one typed line; lines for something already open merge into it. */
function AddGroceryDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const lang = useLang()
  const { index, nameOf } = useKitchen()
  const { reload } = useLarder()
  const { run, busy, error } = useWriteAction()
  const [text, setText] = useState('')
  const draft = useMemo(() => draftFromText(text, index, lang), [text, index, lang])

  const close = () => {
    setText('')
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('grocery.addTitle')}</DialogTitle>
          <DialogDescription>{t('pantry.addHint')}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (!draft) return
            void run(
              () => addGroceryItems([{ ingredientId: draft.ingredientId, item: draft.item, qty: draft.qty, source: 'manual', sourceId: '' }]),
              () => void reload(),
            ).then((ok) => { if (ok) close() })
          }}
        >
          <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t('pantry.addPlaceholder')} />
          {draft && (
            <p className="text-sm text-muted-foreground">
              <QuantityText qty={draft.qty} /> · {nameOf(draft.ingredientId, draft.item)}
              {!draft.ingredientId && <span className="ml-2 text-xs">{t('pantry.adHoc')}</span>}
            </p>
          )}
          {error && <p className="text-destructive text-sm">{error}</p>}
          <DialogFooter>
            <GlyphButton type="button" variant="ghost" onClick={close} glyph="❌" label={t('common.cancel')} />
            <GlyphButton type="submit" disabled={busy || !draft} glyph="➕" label={t('grocery.add')} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
