import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { archiveProduct, saveProduct, saveProductImage } from '@/api/client'
import type { Product, ProductVerdict } from '@/api/types'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { IngredientEditor } from '@/kitchen/IngredientEditor'
import { useLarder } from '@/larder/LarderProvider'
import { useLang } from '@/hooks/useLang'
import { useWriteAction } from '@/hooks/useWriteAction'
import { FieldLabel } from '@/components/FieldHint'
import { GlyphButton } from '@/components/GlyphButton'
import { RecipeImageField } from '@/components/RecipeImageField'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { blankIngredient, ingredientName } from '@/lib/ingredients'
import { cn } from '@/lib/utils'

const selectClass = 'border-input bg-background h-9 w-full rounded-md border px-3 text-sm'

/**
 * Create or edit a product the household liked or didn't. It is always a kind
 * of one catalog ingredient ("Solemoro Salice Salentino" is a red wine): that
 * link is what shows it on the ingredient and next to the shopping list's row,
 * so the ingredient is required, and one that isn't in the catalog yet can be
 * added from here.
 *
 * The photo is stored under the product's id, so a new product gets one after
 * its first save, as a new recipe does.
 */
export function ProductEditor({ initial, onClose }: { initial: Product; onClose: () => void }) {
  const { t } = useTranslation()
  const lang = useLang()
  const { ingredients } = useKitchen()
  const { apply } = useLarder()
  const { run, busy, error } = useWriteAction()
  const isNew = !initial.id

  const [draft, setDraft] = useState<Product>(initial)
  const [addingIngredient, setAddingIngredient] = useState(false)
  const update = (patch: Partial<Product>) => setDraft({ ...draft, ...patch })

  const options = useMemo(
    () => [...ingredients].sort((a, b) => ingredientName(a, lang).localeCompare(ingredientName(b, lang))),
    [ingredients, lang],
  )
  const linkOk = !draft.link.trim() || /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(draft.link.trim())
  const valid = draft.name.trim() !== '' && !!draft.ingredientId && linkOk

  const save = () => void run(
    () => saveProduct({ ...draft, name: draft.name.trim(), link: draft.link.trim() }),
    ({ kitchen }) => { apply(kitchen); onClose() },
  )

  const verdictButton = (verdict: ProductVerdict, glyph: string) => (
    <GlyphButton
      type="button" size="sm" variant={draft.verdict === verdict ? 'secondary' : 'ghost'}
      aria-pressed={draft.verdict === verdict}
      className={cn(draft.verdict !== verdict && 'opacity-50 grayscale')}
      onClick={() => update({ verdict })}
      glyph={glyph} label={t(`products.${verdict}`)}
    />
  )

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isNew ? t('products.newTitle') : initial.name}</DialogTitle>
          <DialogDescription>{t('products.intro')}</DialogDescription>
        </DialogHeader>

        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid) save() }}>
          <div className="space-y-1">
            <FieldLabel htmlFor="prd-name" hint={t('products.hint_name')}>{t('products.name')}</FieldLabel>
            <Input id="prd-name" value={draft.name} onChange={(e) => update({ name: e.target.value })} required autoFocus={isNew} />
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor="prd-ingredient" hint={t('products.hint_ingredient')}>{t('products.ingredient')}</FieldLabel>
            <div className="flex gap-2">
              <select
                id="prd-ingredient" className={selectClass} required
                value={draft.ingredientId ?? ''} onChange={(e) => update({ ingredientId: e.target.value || null })}
              >
                <option value="">—</option>
                {options.map((i) => <option key={i.id} value={i.id}>{ingredientName(i, lang)}</option>)}
              </select>
              <GlyphButton type="button" size="sm" variant="outline" onClick={() => setAddingIngredient(true)} glyph="➕" label={t('ingredients.new')} />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm">{t('products.verdict')}</span>
            {verdictButton('liked', '👍')}
            {verdictButton('disliked', '👎')}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <FieldLabel htmlFor="prd-brand" hint={t('products.hint_brand')}>{t('products.brand')}</FieldLabel>
              <Input id="prd-brand" value={draft.brand} onChange={(e) => update({ brand: e.target.value })} />
            </div>
            <div className="space-y-1">
              <FieldLabel htmlFor="prd-shop" hint={t('products.hint_shop')}>{t('products.shop')}</FieldLabel>
              <Input id="prd-shop" value={draft.shop} onChange={(e) => update({ shop: e.target.value })} />
            </div>
            <div className="space-y-1">
              <FieldLabel htmlFor="prd-price" hint={t('products.hint_price')}>{t('products.price')}</FieldLabel>
              <Input id="prd-price" value={draft.price} onChange={(e) => update({ price: e.target.value })} />
            </div>
            <div className="space-y-1">
              <FieldLabel htmlFor="prd-link" hint={t('products.hint_link')}>{t('products.link')}</FieldLabel>
              <Input id="prd-link" type="url" inputMode="url" placeholder="https://" value={draft.link} onChange={(e) => update({ link: e.target.value })} />
              {!linkOk && <p className="text-xs text-destructive">{t('bookmark.badLink')}</p>}
            </div>
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor="prd-notes" hint={t('products.hint_notes')}>{t('pantry.notes')}</FieldLabel>
            <Input id="prd-notes" value={draft.notes} onChange={(e) => update({ notes: e.target.value })} />
          </div>
          <RecipeImageField
            recipeId={initial.id}
            value={draft.imageUrl}
            onChange={(imageUrl) => update({ imageUrl })}
            onStored={(imageUrl) => update({ imageUrl })}
            saveImage={async (id, source) => {
              const { product, kitchen } = await saveProductImage(id, source)
              apply(kitchen)
              return product.imageUrl
            }}
            needsSaved={t('products.imageNeedsProduct')}
            hint={t('products.imageHint')}
          />

          {error && <p className="text-destructive text-sm">{error}</p>}
          <DialogFooter className="sm:justify-between">
            {!isNew ? (
              <GlyphButton
                type="button" variant="ghost" disabled={busy}
                onClick={() => void run(() => archiveProduct(initial.id, !initial.archived), ({ kitchen }) => { apply(kitchen); onClose() })}
                glyph={initial.archived ? '↩️' : '🗃️'} label={initial.archived ? t('products.unarchive') : t('ingredients.archive')}
              />
            ) : <span />}
            <div className="flex gap-2">
              <GlyphButton type="button" variant="ghost" onClick={onClose} glyph="❌" label={t('common.cancel')} />
              <GlyphButton type="submit" disabled={busy || !valid} glyph="💾" label={t('common.save')} />
            </div>
          </DialogFooter>
        </form>
        {addingIngredient && (
          <IngredientEditor
            initial={blankIngredient()}
            onClose={() => setAddingIngredient(false)}
            onSaved={(ing) => update({ ingredientId: ing.id })}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
