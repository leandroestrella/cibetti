import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { archiveIngredient, saveIngredient } from '@/api/client'
import { mintIngredientId } from '@/api/ids'
import type { Ingredient } from '@/api/types'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useWriteAction } from '@/hooks/useWriteAction'
import { FieldHint, FieldLabel } from '@/components/FieldHint'
import { GlyphButton } from '@/components/GlyphButton'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ingredientName, nameConflicts } from '@/lib/ingredients'
import { UNIT_CODES, VAGUE_UNITS, type UnitCode } from '@/lib/units'
import { useLang } from '@/hooks/useLang'

const selectClass = 'border-input bg-background h-9 w-full rounded-md border px-3 text-sm'

/** A conversion number as typed: blank means "unknown", which is a real answer. */
function parseConversion(text: string): number | null | 'invalid' {
  const s = text.trim().replace(',', '.')
  if (!s) return null
  const n = Number(s)
  return Number.isFinite(n) && n > 0 ? n : 'invalid'
}

/**
 * Create or edit one catalog ingredient. The slug is previewed for a new one
 * and fixed once saved; a name or alias another ingredient already answers to
 * is flagged, because it would make that word ambiguous for both.
 */
export function IngredientEditor({
  initial, onClose, onSaved,
}: { initial: Ingredient; onClose: () => void; onSaved?: (ingredient: Ingredient) => void }) {
  const { t } = useTranslation()
  const lang = useLang()
  const { ingredients, index, lists, termOf, aisleOf, upsertIngredient } = useKitchen()
  const { run, busy, error } = useWriteAction()
  const isNew = !initial.id

  const [names, setNames] = useState(initial.names)
  const [aliases, setAliases] = useState(initial.aliases.join(', '))
  const [category, setCategory] = useState(initial.category)
  const [defaultUnit, setDefaultUnit] = useState<UnitCode>(initial.defaultUnit)
  const [gpp, setGpp] = useState(initial.gramsPerPiece === null ? '' : String(initial.gramsPerPiece))
  const [gpml, setGpml] = useState(initial.gramsPerMl === null ? '' : String(initial.gramsPerMl))
  const [staple, setStaple] = useState(initial.staple)
  const [notes, setNotes] = useState(initial.notes)

  const gramsPerPiece = parseConversion(gpp)
  const gramsPerMl = parseConversion(gpml)
  const draft: Ingredient = {
    ...initial,
    names: { en: names.en.trim(), it: names.it.trim(), es: names.es.trim() },
    aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean),
    category,
    aisle: aisleOf(category),
    defaultUnit,
    gramsPerPiece: gramsPerPiece === 'invalid' ? null : gramsPerPiece,
    gramsPerMl: gramsPerMl === 'invalid' ? null : gramsPerMl,
    staple,
    notes,
  }
  const slug = isNew ? mintIngredientId(draft.names.en, ingredients.map((i) => i.id)) : initial.id
  const conflicts = nameConflicts({ ...draft, id: slug }, index)
  const valid = draft.names.en !== '' && gramsPerPiece !== 'invalid' && gramsPerMl !== 'invalid'

  const save = () => void run(() => saveIngredient(draft), (saved) => {
    upsertIngredient(saved)
    onSaved?.(saved)
    onClose()
  })

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isNew ? t('ingredients.newTitle') : ingredientName(initial, lang)}</DialogTitle>
          <DialogDescription>{t('ingredients.slug', { slug: slug || '…' })}</DialogDescription>
        </DialogHeader>

        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid) save() }}>
          <div className="grid gap-3 sm:grid-cols-3">
            {(['en', 'it', 'es'] as const).map((l) => (
              <div key={l} className="space-y-1">
                <FieldLabel htmlFor={`ing-name-${l}`} hint={t(`ingredients.hint_name_${l}`)}>{t(`ingredients.name_${l}`)}</FieldLabel>
                <Input
                  id={`ing-name-${l}`}
                  value={names[l]}
                  onChange={(e) => setNames({ ...names, [l]: e.target.value })}
                  required={l === 'en'}
                />
              </div>
            ))}
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor="ing-aliases" hint={t('ingredients.hint_aliases')}>{t('ingredients.aliases')}</FieldLabel>
            <Input id="ing-aliases" value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder={t('ingredients.aliasesHint')} />
          </div>
          {conflicts.length > 0 && (
            <ul className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs dark:border-amber-800 dark:bg-amber-950">
              {conflicts.map((c) => (
                <li key={`${c.word}-${c.otherId}`}>
                  {t('ingredients.conflict', {
                    word: c.word,
                    other: index.byId.get(c.otherId) ? ingredientName(index.byId.get(c.otherId)!, lang) : c.otherId,
                  })}
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <FieldLabel htmlFor="ing-category" hint={t('ingredients.hint_category')}>{t('ingredients.category')}</FieldLabel>
              <select id="ing-category" className={selectClass} value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">—</option>
                {lists.categories.map((c) => <option key={c.name} value={c.name}>{termOf(lists.categories, c.name)}</option>)}
              </select>
              <p className="text-xs text-muted-foreground">{t('ingredients.aisle', { aisle: aisleOf(category) || '—' })}</p>
            </div>
            <div className="space-y-1">
              <FieldLabel htmlFor="ing-unit" hint={t('ingredients.hint_defaultUnit')}>{t('ingredients.defaultUnit')}</FieldLabel>
              <select id="ing-unit" className={selectClass} value={defaultUnit} onChange={(e) => setDefaultUnit(e.target.value as UnitCode)}>
                {UNIT_CODES.filter((u) => !VAGUE_UNITS.includes(u)).map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <FieldLabel htmlFor="ing-gpp" hint={t('ingredients.hint_gramsPerPiece')}>{t('ingredients.gramsPerPiece')}</FieldLabel>
              <Input id="ing-gpp" inputMode="decimal" value={gpp} onChange={(e) => setGpp(e.target.value)} aria-invalid={gramsPerPiece === 'invalid'} />
            </div>
            <div className="space-y-1">
              <FieldLabel htmlFor="ing-gpml" hint={t('ingredients.hint_gramsPerMl')}>{t('ingredients.gramsPerMl')}</FieldLabel>
              <Input id="ing-gpml" inputMode="decimal" value={gpml} onChange={(e) => setGpml(e.target.value)} aria-invalid={gramsPerMl === 'invalid'} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t('ingredients.conversionHint')}</p>
          <div className="flex items-center gap-1.5">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={staple} onChange={(e) => setStaple(e.target.checked)} />
              {t('ingredients.staple')}
            </label>
            <FieldHint text={t('ingredients.hint_staple')} />
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor="ing-notes" hint={t('ingredients.hint_notes')}>{t('pantry.notes')}</FieldLabel>
            <Input id="ing-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          {error && <p className="text-destructive text-sm">{error}</p>}
          <DialogFooter className="sm:justify-between">
            {!isNew ? (
              <GlyphButton
                type="button" variant="ghost" disabled={busy}
                onClick={() => void run(() => archiveIngredient(initial.id), (archived) => { upsertIngredient(archived); onClose() })}
                glyph="🗃️" label={t('ingredients.archive')}
              />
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
