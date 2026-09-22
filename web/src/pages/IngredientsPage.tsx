import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { getSheetCheck, type SheetCheck } from '@/api/client'
import type { Ingredient } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { IngredientEditor } from '@/kitchen/IngredientEditor'
import { useLarder } from '@/larder/LarderProvider'
import { useLang } from '@/hooks/useLang'
import { useAdminSlotContainer, useSubHeaderContainer } from '@/components/subheader'
import { SignInWall } from '@/components/SignInWall'
import { Button } from '@/components/ui/button'
import { GlyphButton } from '@/components/GlyphButton'
import { Input } from '@/components/ui/input'
import { blankIngredient, ingredientMatchesQuery, ingredientName, needsDataIds } from '@/lib/ingredients'

/**
 * The catalog: where every "can't tell" gets fixed. "needs data" narrows it to
 * the ingredients a recipe or the pantry actually uses that have no grams per
 * piece or per ml, so the fix is one number away.
 */
export function IngredientsPage() {
  const { t } = useTranslation()
  const lang = useLang()
  const { authorized } = useAuth()
  const { ingredients, recipes, lists, termOf, index } = useKitchen()
  const { pantry } = useLarder()
  const slot = useSubHeaderContainer()
  const adminSlot = useAdminSlotContainer()
  const [query, setQuery] = useState('')
  const [onlyNeedsData, setOnlyNeedsData] = useState(false)
  const [editing, setEditing] = useState<Ingredient | null>(null)

  const [check, setCheck] = useState<SheetCheck | null>(null)

  // The backend's check reads the recipe lines themselves, so it's the one to
  // trust; the local count stands in until it answers (or if it can't).
  useEffect(() => {
    if (!authorized) return
    let cancelled = false
    void getSheetCheck().then((c) => { if (!cancelled) setCheck(c) }).catch(() => {})
    return () => { cancelled = true }
  }, [authorized, ingredients, pantry])

  const needsData = useMemo(
    () => check
      ? new Set(check.needsData)
      : needsDataIds(ingredients, [...recipes.flatMap((r) => r.ingredientIds), ...pantry.map((p) => p.ingredientId)]),
    [check, ingredients, recipes, pantry],
  )
  const sheetErrors = check?.problems.filter((p) => p.kind === 'error').length ?? 0

  const rows = useMemo(
    () => ingredients
      .filter((i) => (!onlyNeedsData || needsData.has(i.id)) && ingredientMatchesQuery(i, query))
      .sort((a, b) => ingredientName(a, lang).localeCompare(ingredientName(b, lang))),
    [ingredients, onlyNeedsData, needsData, query, lang],
  )

  if (!authorized) return <SignInWall />

  const toolbar = (
    <div className="flex items-center gap-2 py-2">
      <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('common.search')} className="h-9 max-w-52" />
      <Button variant={onlyNeedsData ? 'secondary' : 'ghost'} size="sm" onClick={() => setOnlyNeedsData(!onlyNeedsData)}>
        {t('ingredients.needsData', { count: needsData.size })}
      </Button>
    </div>
  )

  return (
    <>
      {slot && createPortal(toolbar, slot)}
      {adminSlot && createPortal(
        <GlyphButton size="sm" onClick={() => setEditing(blankIngredient())} glyph="➕" label={t('ingredients.new')} />,
        adminSlot,
      )}
      {editing && <IngredientEditor initial={editing} onClose={() => setEditing(null)} />}

      <p className="mb-4 text-sm text-muted-foreground">{t('ingredients.count', { count: rows.length })}</p>
      {sheetErrors > 0 && (
        <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs dark:border-amber-800 dark:bg-amber-950 normal-case">
          🦉 {t('ingredients.sheetProblems', { count: sheetErrors })}
        </p>
      )}
      {index.ambiguous.size > 0 && (
        <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs dark:border-amber-800 dark:bg-amber-950">
          {t('ingredients.ambiguous', { words: [...index.ambiguous.keys()].join(', ') })}
        </p>
      )}

      <ul className="divide-y rounded-lg border">
        {rows.map((ing) => (
          <li key={ing.id}>
            <button
              type="button"
              onClick={() => setEditing(ing)}
              className="flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50"
            >
              <span className="flex-1">
                {ingredientName(ing, lang)}
                {needsData.has(ing.id) && <span className="ml-2 text-xs text-amber-700 dark:text-amber-400">🦉 {t('ingredients.noConversion')}</span>}
              </span>
              <span className="text-xs text-muted-foreground">{ing.category ? termOf(lists.categories, ing.category) : ''}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}
