import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { saveIngredient } from '@/api/client'
import type { Ingredient } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { IngredientEditor } from '@/kitchen/IngredientEditor'
import { useLang } from '@/hooks/useLang'
import { useWriteAction } from '@/hooks/useWriteAction'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { blankIngredient, ingredientMatchesQuery, ingredientName, withAlias } from '@/lib/ingredients'

/**
 * "This is…": cibetti's whole answer to fuzzy names. Rather than guessing that
 * "zanahoria" is probably a carrot, it asks once, writes the word onto the
 * chosen ingredient as an alias, and knows it everywhere from then on.
 */
export function IngredientPicker({
  word, onClose, onLinked,
}: { word: string; onClose: () => void; onLinked?: (ingredient: Ingredient) => void }) {
  const { t } = useTranslation()
  const lang = useLang()
  const { ingredients, upsertIngredient } = useKitchen()
  const { run, busy, error } = useWriteAction()
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)

  const results = useMemo(
    () => ingredients
      .filter((i) => ingredientMatchesQuery(i, query))
      .sort((a, b) => ingredientName(a, lang).localeCompare(ingredientName(b, lang)))
      .slice(0, 30),
    [ingredients, query, lang],
  )

  const link = (ing: Ingredient) => {
    const taught = withAlias(ing, word)
    if (!taught) {
      onLinked?.(ing)
      onClose()
      return
    }
    void run(() => saveIngredient(taught), (saved) => {
      upsertIngredient(saved)
      onLinked?.(saved)
      onClose()
    })
  }

  if (creating) {
    return <IngredientEditor initial={blankIngredient(word)} onClose={onClose} onSaved={(saved) => onLinked?.(saved)} />
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('ingredients.thisIsTitle', { word })}</DialogTitle>
          <DialogDescription>{t('ingredients.thisIsHint')}</DialogDescription>
        </DialogHeader>
        <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('common.search')} />
        <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
          {results.map((ing) => (
            <li key={ing.id}>
              <button
                type="button"
                disabled={busy}
                onClick={() => link(ing)}
                className="flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50"
              >
                <span className="flex-1">{ingredientName(ing, lang)}</span>
                <span className="text-xs text-muted-foreground">{ing.id}</span>
              </button>
            </li>
          ))}
        </ul>
        {error && <p className="text-destructive text-sm">{error}</p>}
        <Button variant="outline" onClick={() => setCreating(true)}>{t('ingredients.newFrom', { word })}</Button>
      </DialogContent>
    </Dialog>
  )
}

/** The quiet affordance next to an ad-hoc name. Only offered to someone who can write. */
export function ThisIsButton({ word, onLinked }: { word: string; onLinked?: (ingredient: Ingredient) => void }) {
  const { t } = useTranslation()
  const { authorized } = useAuth()
  const [open, setOpen] = useState(false)
  if (!authorized) return null
  return (
    <>
      <button
        type="button"
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true) }}
        className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
      >
        {t('ingredients.thisIs')}
      </button>
      {open && <IngredientPicker word={word} onClose={() => setOpen(false)} onLinked={onLinked} />}
    </>
  )
}
