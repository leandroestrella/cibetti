import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { saveTerm, type TermDraft } from '@/api/client'
import type { ListKey } from '@/api/types'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useWriteAction } from '@/hooks/useWriteAction'
import { FieldLabel } from '@/components/FieldHint'
import { GlyphButton } from '@/components/GlyphButton'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

/** Every list but `cuisines` carries an italian and a spanish name beside the english one. */
const TRANSLATED: ListKey[] = ['categories', 'courses', 'tags', 'slots', 'locations']

/**
 * Add a term to one of the taxonomy lists, or change the one already there.
 *
 * The english name is the one the recipes, pantry rows and grocery rows store,
 * so an existing term's is shown but not editable: renaming it here would leave
 * every row that uses it pointing at a word the list no longer has. The way to
 * rename is the one the sheet notes give — add the new term, move the rows over,
 * then drop the old one. Translations and the paired fields (a category's aisle,
 * a course's code) are free to change: nothing else stores those.
 */
export function TermEditor({
  initial, isNew, onClose,
}: { initial: TermDraft; isNew: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const { lists, applyLists } = useKitchen()
  const { run, busy, error } = useWriteAction()
  const list = initial.list

  const [name, setName] = useState(initial.name)
  const [names, setNames] = useState(initial.names)
  const [aisle, setAisle] = useState(initial.aisle ?? '')
  const [aisleOrder, setAisleOrder] = useState(initial.aisleOrder === null || initial.aisleOrder === undefined ? '' : String(initial.aisleOrder))
  const [courseCode, setCourseCode] = useState(initial.courseCode ?? '')

  const trimmed = name.trim()
  const trimmedAisle = aisle.trim()
  // An aisle already in the walk round the shop lends its position; a new one
  // has to be told where it goes, or shopping mode can't sort it.
  const knownAisle = Object.prototype.hasOwnProperty.call(lists.aisleOrder, trimmedAisle)
  const order = aisleOrder.trim() === '' ? null : Number(aisleOrder.trim())
  // Blank is right whenever the aisle already has a position; it only becomes a
  // gap once a new aisle has actually been named, so an untouched form is not
  // greeted with a red box.
  const orderValid = order === null ? (trimmedAisle === '' || knownAisle) : Number.isFinite(order)
  const code = courseCode.trim().toUpperCase()

  // Typing a name the list already has is a save onto that term, not a second
  // row: say so rather than letting it look like a new one.
  const taken = list === 'cuisines' ? lists.cuisines : lists[list].map((term) => term.name)
  const collides = isNew && trimmed !== '' && taken.some((n) => n.toLowerCase() === trimmed.toLowerCase())

  const valid = trimmed !== ''
    && (list !== 'categories' || (trimmedAisle !== '' && orderValid && (knownAisle || order !== null)))
    && (list !== 'courses' || /^[A-Z]{3}$/.test(code))

  const draft: TermDraft = {
    list,
    name: trimmed,
    names: { en: trimmed, it: names.it.trim(), es: names.es.trim() },
    aisle: list === 'categories' ? trimmedAisle : undefined,
    aisleOrder: list === 'categories' ? order : undefined,
    courseCode: list === 'courses' ? code : undefined,
  }

  const save = () => void run(() => saveTerm(draft), (saved) => {
    applyLists(saved)
    onClose()
  })

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isNew ? t('settings.addTitle') : initial.name}</DialogTitle>
          <DialogDescription>{t(`settings.list_${list}`)}</DialogDescription>
        </DialogHeader>

        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid) save() }}>
          <div className="space-y-1">
            <FieldLabel htmlFor="term-name" hint={t('settings.hint_name')}>{t('settings.name')}</FieldLabel>
            <Input
              id="term-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!isNew}
              required
            />
            {!isNew && <p className="text-muted-foreground text-xs">{t('settings.nameFixed')}</p>}
            {collides && <p className="text-xs text-amber-700 dark:text-amber-400">{t('settings.nameTaken', { name: trimmed })}</p>}
          </div>

          {TRANSLATED.includes(list) && (
            <div className="grid gap-3 sm:grid-cols-2">
              {(['it', 'es'] as const).map((l) => (
                <div key={l} className="space-y-1">
                  <FieldLabel htmlFor={`term-name-${l}`} hint={t(`settings.hint_name_${l}`)}>{t(`ingredients.name_${l}`)}</FieldLabel>
                  <Input id={`term-name-${l}`} value={names[l]} onChange={(e) => setNames({ ...names, [l]: e.target.value })} />
                </div>
              ))}
            </div>
          )}

          {list === 'categories' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <FieldLabel htmlFor="term-aisle" hint={t('settings.hint_aisle')}>{t('settings.aisle')}</FieldLabel>
                <Input id="term-aisle" list="term-aisles" value={aisle} onChange={(e) => setAisle(e.target.value)} required />
                <datalist id="term-aisles">
                  {Object.keys(lists.aisleOrder).map((a) => <option key={a} value={a} />)}
                </datalist>
              </div>
              <div className="space-y-1">
                <FieldLabel htmlFor="term-aisle-order" hint={t('settings.hint_aisleOrder')}>{t('settings.aisleOrder')}</FieldLabel>
                <Input
                  id="term-aisle-order"
                  inputMode="numeric"
                  value={aisleOrder}
                  onChange={(e) => setAisleOrder(e.target.value)}
                  aria-invalid={!orderValid}
                  placeholder={knownAisle ? String(lists.aisleOrder[trimmedAisle]) : ''}
                />
                {!knownAisle && trimmedAisle !== '' && (
                  <p className="text-muted-foreground text-xs">{t('settings.newAisle', { aisle: trimmedAisle })}</p>
                )}
              </div>
            </div>
          )}

          {list === 'courses' && (
            <div className="space-y-1">
              <FieldLabel htmlFor="term-code" hint={t('settings.hint_courseCode')}>{t('settings.courseCode')}</FieldLabel>
              <Input
                id="term-code"
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value.toUpperCase().slice(0, 3))}
                maxLength={3}
                className="w-24 uppercase"
                aria-invalid={code !== '' && !/^[A-Z]{3}$/.test(code)}
                required
              />
            </div>
          )}

          {error && <p className="text-destructive text-sm">{error}</p>}
          <DialogFooter>
            <GlyphButton type="button" variant="ghost" onClick={onClose} glyph="❌" label={t('common.cancel')} />
            <GlyphButton type="submit" disabled={busy || !valid} glyph="💾" label={t('common.save')} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
