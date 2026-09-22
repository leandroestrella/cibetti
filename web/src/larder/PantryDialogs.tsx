import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { deletePantryItem, savePantryItem } from '@/api/client'
import type { PantryItem } from '@/api/types'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useLarder } from '@/larder/LarderProvider'
import { useLang } from '@/hooks/useLang'
import { useWriteAction } from '@/hooks/useWriteAction'
import { FieldLabel } from '@/components/FieldHint'
import { Button } from '@/components/ui/button'
import { GlyphButton } from '@/components/GlyphButton'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ThisIsButton } from '@/kitchen/IngredientPicker'
import { QuantityText } from '@/quantity/QuantityText'
import { draftFromText, draftsFromText, findExisting, mergeChoice, newPantryRow, quantityFromText, quantityToText } from '@/lib/pantry'
import type { Quantity } from '@/lib/units'

const fieldClass = 'border-input bg-background h-9 w-full rounded-md border px-3 text-sm'

function LocationSelect({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  const { t } = useTranslation()
  const { lists, termOf } = useKitchen()
  return (
    <select id={id} className={fieldClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('pantry.noLocation')}</option>
      {lists.locations.map((l) => (
        <option key={l.name} value={l.name}>{termOf(lists.locations, l.name)}</option>
      ))}
    </select>
  )
}

/**
 * Add something to the shelf with one typed line, or several items at once
 * separated by commas. With several, the ones already on the shelf are left as
 * they are (listed, not saved) and the rest are added one by one. An ingredient that is
 * already there offers "add to it" (when the units can be reconciled) or
 * "replace it"; a name cibetti doesn't know is added as it is.
 */
export function AddPantryDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const lang = useLang()
  const { index, conversionOf, nameOf, loading: catalogLoading } = useKitchen()
  const { pantry, apply, ready } = useLarder()
  const { run, busy, error } = useWriteAction()
  const [text, setText] = useState('')
  const [location, setLocation] = useState('')
  // Until the catalog and the shelf have arrived, a typed name can't be matched
  // to its ingredient (it would be saved as free text) and an existing row
  // can't be found (it would be saved twice), so nothing is saved yet.
  const waiting = catalogLoading || !ready

  const drafts = useMemo(() => draftsFromText(text, index, lang), [text, index, lang])
  const many = drafts.length > 1
  const draft = useMemo(() => (many ? null : draftFromText(text, index, lang)), [many, text, index, lang])
  const existing = draft ? findExisting(draft, pantry) : null
  const choice = draft && existing ? mergeChoice(existing.qty, draft.qty, conversionOf(existing.ingredientId)) : null

  const close = () => {
    setText('')
    setLocation('')
    onOpenChange(false)
  }

  const save = (qty: Quantity, row: PantryItem) =>
    void run(() => savePantryItem({ ...row, qty }), apply).then((ok) => { if (ok) close() })

  const fresh = many ? drafts.filter((d) => !findExisting(d, pantry)) : []
  const saveMany = () =>
    void run(async () => {
      let kitchen = null
      for (const d of fresh) kitchen = await savePantryItem(newPantryRow(d, location))
      return kitchen
    }, (kitchen) => { if (kitchen) apply(kitchen) }).then((ok) => { if (ok) close() })

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('pantry.addTitle')}</DialogTitle>
          <DialogDescription>{t('pantry.addHint')}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (waiting) return
            if (many) { if (fresh.length) saveMany() }
            else if (draft && !existing) save(draft.qty, newPantryRow(draft, location))
          }}
        >
          <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t('pantry.addPlaceholder')} />
          {many && (
            <ul className="max-h-48 space-y-0.5 overflow-y-auto text-sm text-muted-foreground">
              {drafts.map((d, i) => (
                <li key={i}>
                  <QuantityText qty={d.qty} /> · {nameOf(d.ingredientId, d.item)}
                  {findExisting(d, pantry)
                    ? <span className="ml-2 text-xs">{t('pantry.alreadySkipped')}</span>
                    : !d.ingredientId && <span className="ml-2 text-xs">{t('pantry.adHoc')}</span>}
                </li>
              ))}
            </ul>
          )}
          {draft && (
            <p className="text-sm text-muted-foreground">
              <QuantityText qty={draft.qty} /> · {nameOf(draft.ingredientId, draft.item)}
              {!draft.ingredientId && <span className="ml-2 text-xs">{t('pantry.adHoc')}</span>}
            </p>
          )}

          {existing && choice ? (
            <div className="space-y-2 rounded-md border p-3 text-sm">
              <p>{t('pantry.alreadyHave')} <QuantityText qty={existing.qty} /></p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={busy || !choice.added} onClick={() => choice.added && save(choice.added, existing)}>
                  {choice.added ? t('pantry.addTo') : t('pantry.cantAdd')}
                  {choice.added && <QuantityText qty={choice.added} />}
                </Button>
                <Button
                  type="button" size="sm" variant="outline" disabled={busy}
                  onClick={() => save(choice.replaced, { ...existing, needsReview: false })}
                >
                  {t('pantry.replaceWith')} <QuantityText qty={choice.replaced} />
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              <FieldLabel htmlFor="pantry-add-location" hint={t('pantry.hint_location')}>{t('pantry.location')}</FieldLabel>
              <LocationSelect id="pantry-add-location" value={location} onChange={setLocation} />
            </div>
          )}

          {error && <p className="text-destructive text-sm">{error}</p>}
          <DialogFooter>
            <GlyphButton type="button" variant="ghost" onClick={close} glyph="❌" label={t('common.cancel')} />
            {!existing && (
              // Several at once keep their count in words; one is just ➕.
              many || waiting ? (
                <Button type="submit" disabled={busy || waiting || !fresh.length}>
                  {waiting ? t('common.loading') : t('pantry.addMany', { count: fresh.length })}
                </Button>
              ) : (
                <GlyphButton type="submit" disabled={busy || !draft} glyph="➕" label={t('pantry.add')} />
              )
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Edit one row: quantity, where it lives, dates, threshold, notes; or remove it. */
export function EditPantryDialog({ row, onClose }: { row: PantryItem; onClose: () => void }) {
  const { t } = useTranslation()
  const lang = useLang()
  const { nameOf } = useKitchen()
  const { apply, pantry } = useLarder()
  const { run, busy, error } = useWriteAction()
  const [qtyText, setQtyText] = useState(() => quantityToText(row.qty, lang))
  const [location, setLocation] = useState(row.location)
  const [opened, setOpened] = useState(row.opened)
  const [bestBefore, setBestBefore] = useState(row.bestBefore)
  const [lowThreshold, setLowThreshold] = useState(row.lowThreshold === null ? '' : String(row.lowThreshold))
  const [notes, setNotes] = useState(row.notes)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const parsedQty = useMemo(() => quantityFromText(qtyText, lang), [qtyText, lang])

  const threshold = lowThreshold.trim() === '' ? null : Number(lowThreshold.replace(',', '.'))
  const valid = parsedQty !== null && (threshold === null || (Number.isFinite(threshold) && threshold >= 0))

  const done = (ok: boolean) => { if (ok) onClose() }
  const save = (patch: Partial<PantryItem> = {}) =>
    void run(() => savePantryItem({
      ...row, qty: parsedQty ?? row.qty, location, opened, bestBefore, lowThreshold: threshold, notes, ...patch,
    }), apply).then(done)

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{nameOf(row.ingredientId, row.item)}</DialogTitle>
          {!row.ingredientId && (
            <DialogDescription>
              {t('pantry.adHoc')}{' '}
              <ThisIsButton
                word={row.item}
                onLinked={(ing) => {
                  // Link the row itself too, unless that ingredient already has a row of its own.
                  if (findExisting({ ingredientId: ing.id, item: ing.names.en }, pantry)) return onClose()
                  void run(async () => {
                    await deletePantryItem(null, row.item)
                    return savePantryItem({ ...row, ingredientId: ing.id })
                  }, apply).then(done)
                }}
              />
            </DialogDescription>
          )}
        </DialogHeader>

        {row.needsReview && (
          <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950">
            <p>🦉 {t('pantry.reviewWhy')}</p>
            <GlyphButton size="sm" variant="outline" disabled={busy} onClick={() => save({ qty: row.qty, needsReview: false })} glyph="✅" label={t('pantry.looksRight')} />
          </div>
        )}

        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid) save({ needsReview: false }) }}>
          <div className="space-y-1">
            <FieldLabel htmlFor="pantry-qty" hint={t('pantry.hint_quantity')}>{t('pantry.quantity')}</FieldLabel>
            <Input id="pantry-qty" value={qtyText} onChange={(e) => setQtyText(e.target.value)} aria-invalid={parsedQty === null} />
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor="pantry-location" hint={t('pantry.hint_location')}>{t('pantry.location')}</FieldLabel>
            <LocationSelect id="pantry-location" value={location} onChange={setLocation} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <FieldLabel htmlFor="pantry-opened" hint={t('pantry.hint_opened')}>{t('pantry.opened')}</FieldLabel>
              <Input id="pantry-opened" type="date" value={opened} onChange={(e) => setOpened(e.target.value)} />
            </div>
            <div className="space-y-1">
              <FieldLabel htmlFor="pantry-best-before" hint={t('pantry.hint_bestBefore')}>{t('pantry.bestBefore')}</FieldLabel>
              <Input id="pantry-best-before" type="date" value={bestBefore} onChange={(e) => setBestBefore(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor="pantry-low" hint={t('pantry.hint_lowThreshold')}>{t('pantry.lowThreshold', { unit: row.qty.unit })}</FieldLabel>
            <Input id="pantry-low" inputMode="decimal" value={lowThreshold} onChange={(e) => setLowThreshold(e.target.value)} aria-invalid={!valid && parsedQty !== null} />
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor="pantry-notes" hint={t('pantry.hint_notes')}>{t('pantry.notes')}</FieldLabel>
            <Input id="pantry-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          {error && <p className="text-destructive text-sm">{error}</p>}

          {confirmDelete ? (
            <div className="flex flex-wrap items-center justify-end gap-2 rounded-md border p-3 text-sm">
              <span className="mr-auto">{t('pantry.removeConfirm')}</span>
              <GlyphButton type="button" size="sm" variant="ghost" onClick={() => setConfirmDelete(false)} glyph="❌" label={t('common.cancel')} />
              <GlyphButton
                type="button" size="sm" variant="destructive" disabled={busy}
                onClick={() => void run(() => deletePantryItem(row.ingredientId, row.item), apply).then(done)}
                glyph="🗑️" label={t('pantry.remove')}
              />
            </div>
          ) : (
            <DialogFooter className="sm:justify-between">
              <GlyphButton type="button" variant="ghost" onClick={() => setConfirmDelete(true)} glyph="🗑️" label={t('pantry.remove')} />
              <div className="flex gap-2">
                <GlyphButton type="button" variant="ghost" onClick={onClose} glyph="❌" label={t('common.cancel')} />
                <GlyphButton type="submit" disabled={busy || !valid} glyph="💾" label={t('common.save')} />
              </div>
            </DialogFooter>
          )}
        </form>
      </DialogContent>
    </Dialog>
  )
}
