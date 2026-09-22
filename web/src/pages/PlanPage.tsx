import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { addGroceryItems, deletePlanEntry, getRecipe, recordCooked, savePlanEntry } from '@/api/client'
import type { MealPlanEntry, MealStatus, RecipeFull } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useLarder } from '@/larder/LarderProvider'
import { LarderPending } from '@/larder/LarderPending'
import { useWriteAction } from '@/hooks/useWriteAction'
import { useAdminSlotContainer, useSubHeaderContainer } from '@/components/subheader'
import { SignInWall } from '@/components/SignInWall'
import { FieldLabel } from '@/components/FieldHint'
import { Button } from '@/components/ui/button'
import { GlyphButton } from '@/components/GlyphButton'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { QuantityText } from '@/quantity/QuantityText'
import { todayIso } from '@/lib/format'
import { normalizeName } from '@/lib/ingredients'
import { addDays, previewPlanList, weekDays, weekKey } from '@/lib/plan'
import { LoadingAvatar } from '@/components/LoadingAvatar'

const selectClass = 'border-input bg-background h-9 w-full rounded-md border px-3 text-sm'
const STATUSES: MealStatus[] = ['planned', 'cooked', 'skipped']

/**
 * The week: one row per day and slot, previous / next week, today marked. A
 * vertical list at every width, because seven columns of recipe titles don't
 * fit the page. "list for the week" builds one shopping list for all of it.
 */
export function PlanPage() {
  const { t, i18n } = useTranslation()
  const { authorized } = useAuth()
  const { lists, termOf, recipes } = useKitchen()
  const { plan, ready } = useLarder()
  const slot = useSubHeaderContainer()
  const adminSlot = useAdminSlotContainer()
  const today = todayIso()
  const [anchor, setAnchor] = useState(today)
  const [editing, setEditing] = useState<MealPlanEntry | null>(null)
  const [generating, setGenerating] = useState(false)

  const days = useMemo(() => weekDays(anchor), [anchor])
  const slots = lists.slots.length ? lists.slots.map((s) => s.name) : ['lunch', 'dinner']
  const inWeek = plan.filter((p) => days.includes(p.date))
  const lastPlanned = [...plan].sort((a, b) => b.date.localeCompare(a.date))[0]

  if (!authorized) return <SignInWall />
  if (!ready) return <LarderPending />

  const dayLabel = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(i18n.resolvedLanguage, { weekday: 'long', day: 'numeric', month: 'short' })
  const titleOf = (e: MealPlanEntry) => (e.recipeId ? recipes.find((r) => r.id === e.recipeId)?.title ?? e.title : e.title)
  const blank = (date: string, slotName: string): MealPlanEntry => ({
    date, slot: slotName, recipeId: null, title: '', servings: null, note: '', status: 'planned', addedBy: '',
  })

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2 py-2 text-sm">
      <Button variant="ghost" size="sm" onClick={() => setAnchor(addDays(anchor, -7))} aria-label={t('plan.previous')}>←</Button>
      <span className="tabular-nums">{weekKey(anchor)}</span>
      <Button variant="ghost" size="sm" onClick={() => setAnchor(addDays(anchor, 7))} aria-label={t('plan.next')}>→</Button>
      {!days.includes(today) && <Button variant="ghost" size="sm" onClick={() => setAnchor(today)}>{t('plan.thisWeek')}</Button>}
    </div>
  )

  return (
    <>
      {slot && createPortal(toolbar, slot)}
      {adminSlot && createPortal(
        <Button size="sm" disabled={inWeek.every((e) => !e.recipeId || e.status === 'skipped')} onClick={() => setGenerating(true)}>
          {t('plan.generate')}
        </Button>,
        adminSlot,
      )}
      {editing && <MealDialog entry={editing} onClose={() => setEditing(null)} />}
      {generating && <GenerateDialog days={days} onClose={() => setGenerating(false)} />}

      {inWeek.length === 0 && lastPlanned && !days.includes(lastPlanned.date) && (
        <p className="mb-4 text-sm text-muted-foreground">
          {t('plan.emptyWeek')}{' '}
          <button type="button" className="underline underline-offset-2" onClick={() => setAnchor(lastPlanned.date)}>{t('plan.jumpToLast')}</button>
        </p>
      )}

      <ol className="space-y-3">
        {days.map((day) => (
          <li key={day} className={day === today ? 'rounded-lg border border-primary/40 p-3' : 'rounded-lg border p-3'}>
            <h2 className="mb-1 text-sm font-medium">
              {dayLabel(day)} {day === today && <span className="ml-1 text-xs text-muted-foreground">{t('plan.today')}</span>}
            </h2>
            <ul className="divide-y">
              {slots.map((slotName) => {
                const entry = plan.find((p) => p.date === day && p.slot === slotName)
                return (
                  <li key={slotName} className="flex items-center gap-2 py-1.5 text-sm">
                    <span className="w-20 shrink-0 text-xs text-muted-foreground">{termOf(lists.slots, slotName)}</span>
                    {entry ? (
                      <>
                        <button type="button" onClick={() => setEditing(entry)} className={`flex-1 text-left hover:underline ${entry.status === 'skipped' ? 'text-muted-foreground line-through' : ''}`}>
                          {titleOf(entry)}
                          {entry.servings && <span className="ml-2 text-xs text-muted-foreground">×{entry.servings}</span>}
                          {entry.note && <span className="ml-2 text-xs text-muted-foreground">{entry.note}</span>}
                        </button>
                        {entry.status === 'cooked' && <span className="text-xs" title={t('plan.status_cooked')}>✓</span>}
                        {entry.recipeId && <Link to={`/recipe/${entry.recipeId}`} className="text-xs text-muted-foreground underline">{t('plan.open')}</Link>}
                      </>
                    ) : (
                      <button type="button" onClick={() => setEditing(blank(day, slotName))} className="flex-1 text-left text-muted-foreground hover:text-foreground">
                        + {t('plan.add')}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          </li>
        ))}
      </ol>
    </>
  )
}

/** Plan, change, move or remove one meal. */
function MealDialog({ entry, onClose }: { entry: MealPlanEntry; onClose: () => void }) {
  const { t } = useTranslation()
  const { recipes, lists, termOf, reload } = useKitchen()
  const { apply, plan } = useLarder()
  const { run, busy, error } = useWriteAction()
  const isNew = !plan.some((p) => p.date === entry.date && p.slot === entry.slot)
  const [query, setQuery] = useState('')
  const [recipeId, setRecipeId] = useState(entry.recipeId)
  const [title, setTitle] = useState(entry.recipeId ? '' : entry.title)
  const [servings, setServings] = useState(entry.servings === null ? '' : String(entry.servings))
  const [note, setNote] = useState(entry.note)
  const [status, setStatus] = useState<MealStatus>(entry.status)
  const [date, setDate] = useState(entry.date)
  const [slotName, setSlotName] = useState(entry.slot)

  const matches = useMemo(() => {
    const q = normalizeName(query)
    return recipes.filter((r) => !r.archived && !r.bookmark && (!q || normalizeName(r.title).includes(q))).slice(0, 8)
  }, [recipes, query])
  const chosen = recipes.find((r) => r.id === recipeId)
  const servingsNumber = servings.trim() === '' ? null : Number(servings)
  const valid = (recipeId || title.trim()) && (servingsNumber === null || (Number.isFinite(servingsNumber) && servingsNumber > 0)) && /^\d{4}-\d{2}-\d{2}$/.test(date)

  const save = () => void run(async () => {
    const next: MealPlanEntry = { ...entry, date, slot: slotName, recipeId, title: recipeId ? '' : title.trim(), servings: servingsNumber, note, status }
    const moved = !isNew && (date !== entry.date || slotName !== entry.slot)
    // Marking cooked through here counts the cook too, as cook mode does.
    if (recipeId && status === 'cooked' && entry.status !== 'cooked' && !moved) {
      await savePlanEntry({ ...next, status: 'planned' })
      const { kitchen } = await recordCooked(recipeId, { date, slot: slotName })
      void reload()
      return kitchen
    }
    if (!moved) return savePlanEntry(next)
    // Moving onto a planned slot swaps the two meals rather than losing one.
    const occupant = plan.find((p) => p.date === date && p.slot === slotName)
    await savePlanEntry(next)
    return occupant
      ? savePlanEntry({ ...occupant, date: entry.date, slot: entry.slot })
      : deletePlanEntry(entry.date, entry.slot)
  }, apply).then((ok) => { if (ok) onClose() })

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{termOf(lists.slots, entry.slot)}, {entry.date}</DialogTitle>
          <DialogDescription>{t('plan.dialogHint')}</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid) save() }}>
          {chosen ? (
            <div className="flex items-center justify-between rounded-md border p-2 text-sm">
              <span>{chosen.title}</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => setRecipeId(null)}>{t('plan.change')}</Button>
            </div>
          ) : (
            <>
              <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('plan.searchRecipe')} />
              <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
                {matches.map((r) => (
                  <li key={r.id}>
                    <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-muted/50" onClick={() => setRecipeId(r.id)}>{r.title}</button>
                  </li>
                ))}
              </ul>
              <div className="space-y-1">
                <FieldLabel htmlFor="meal-title" hint={t('plan.hint_freeText')}>{t('plan.freeText')}</FieldLabel>
                <Input id="meal-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('plan.freeTextHint')} />
              </div>
            </>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <FieldLabel htmlFor="meal-servings" hint={t('plan.hint_servings')}>{t('recipe.servings')}</FieldLabel>
              <Input id="meal-servings" inputMode="numeric" value={servings} onChange={(e) => setServings(e.target.value)} placeholder={chosen ? String(chosen.servings) : ''} />
            </div>
            <div className="space-y-1">
              <FieldLabel htmlFor="meal-status" hint={t('plan.hint_status')}>{t('plan.status')}</FieldLabel>
              <select id="meal-status" className={selectClass} value={status} onChange={(e) => setStatus(e.target.value as MealStatus)}>
                {STATUSES.map((s) => <option key={s} value={s}>{t(`plan.status_${s}`)}</option>)}
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor="meal-note" hint={t('plan.hint_note')}>{t('pantry.notes')}</FieldLabel>
            <Input id="meal-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          {!isNew && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <FieldLabel htmlFor="meal-date" hint={t('plan.hint_moveTo')}>{t('plan.moveTo')}</FieldLabel>
                <Input id="meal-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <FieldLabel htmlFor="meal-slot" hint={t('plan.hint_slot')}>{t('plan.slot')}</FieldLabel>
                <select id="meal-slot" className={selectClass} value={slotName} onChange={(e) => setSlotName(e.target.value)}>
                  {lists.slots.map((s) => <option key={s.name} value={s.name}>{termOf(lists.slots, s.name)}</option>)}
                </select>
              </div>
            </div>
          )}
          {error && <p className="text-destructive text-sm">{error}</p>}
          <DialogFooter className="sm:justify-between">
            {!isNew ? (
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(() => deletePlanEntry(entry.date, entry.slot), apply).then((ok) => { if (ok) onClose() })}>
                {t('pantry.remove')}
              </Button>
            ) : <span />}
            <div className="flex gap-2">
              <GlyphButton type="button" variant="ghost" onClick={onClose} glyph="❌" label={t('common.cancel')} />
              <GlyphButton type="submit" disabled={busy || !valid} glyph="💾" label={t('common.save')} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** The week's list, previewed before a single row is written. */
function GenerateDialog({ days, onClose }: { days: string[]; onClose: () => void }) {
  const { t } = useTranslation()
  const { index, nameOf } = useKitchen()
  const { plan, pantry, reload } = useLarder()
  const { run, busy, error } = useWriteAction()
  const [full, setFull] = useState<RecipeFull[] | null>(null)

  const ids = useMemo(() => [...new Set(plan.filter((p) => days.includes(p.date) && p.recipeId).map((p) => p.recipeId!))], [plan, days])
  useEffect(() => {
    let cancelled = false
    // A read that fails leaves that one recipe out instead of sinking the batch.
    void Promise.all(ids.map((id) => getRecipe(id).catch(() => null))).then((loaded) => {
      if (!cancelled) setFull(loaded.filter((r): r is RecipeFull => Boolean(r)))
    })
    return () => { cancelled = true }
  }, [ids])

  const preview = useMemo(() => (full ? previewPlanList(plan, days, full, pantry, index) : null), [full, plan, days, pantry, index])

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('plan.generateTitle', { week: weekKey(days[0]) })}</DialogTitle>
          <DialogDescription>{t('plan.generateHint')}</DialogDescription>
        </DialogHeader>
        {!preview ? (
          <LoadingAvatar />
        ) : preview.drafts.length === 0 ? (
          <p className="text-sm">{t('plan.nothingToBuy')}</p>
        ) : (
          <ul className="divide-y rounded-md border text-sm">
            {preview.drafts.map((d) => (
              <li key={d.key} className="flex items-baseline gap-2 px-3 py-2">
                <span className="flex-1">
                  {nameOf(d.ingredientId, d.item)}
                  {d.mixed && <span className="ml-2 text-xs text-amber-700 dark:text-amber-400">{t('plan.mixed')}</span>}
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {d.qty ? <QuantityText qty={d.qty} /> : [...d.parts, ...d.vague].map((p, i) => <span key={i}>{i > 0 && ' + '}<QuantityText qty={p.qty} /></span>)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {preview && preview.unknownCount > 0 && <p className="text-xs text-muted-foreground">{t('plan.unknowns', { count: preview.unknownCount })}</p>}
        {error && <p className="text-destructive text-sm">{error}</p>}
        <DialogFooter>
          <GlyphButton type="button" variant="ghost" onClick={onClose} glyph="❌" label={t('common.cancel')} />
          <Button
            type="button"
            disabled={busy || !preview || preview.lines.length === 0}
            onClick={() => preview && void run(() => addGroceryItems(preview.lines), () => { void reload(); onClose() })}
          >
            {t('plan.addToList', { count: preview?.lines.length ?? 0 })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
