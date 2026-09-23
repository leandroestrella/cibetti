import { useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { saveRecipeImage } from '@/api/client'
import { RecipeImage } from '@/components/RecipeImage'
import { GlyphButton } from '@/components/GlyphButton'
import { FieldLabel } from '@/components/FieldHint'
import { Input } from '@/components/ui/input'
import { useWriteAction } from '@/hooks/useWriteAction'
import { fileToUpload } from '@/lib/image'

/**
 * A camera worth offering: `capture` opens one on a phone or tablet and is
 * ignored on a desktop, where the button would only be a second file picker.
 */
const hasCamera = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches

/**
 * The recipe's photo: a link typed or pasted as before, plus three ways to put
 * the picture on the app's own host — the camera, a file from the device, and
 * copying whatever link is in the field. All three store it under the recipe's
 * id, so they need a recipe that has one: on a brand-new recipe they wait until
 * it has been saved once (its id is only minted then, and a previewed one can
 * still be taken by someone else saving first).
 *
 * A stored photo is written to the sheet by the backend, so `onStored` reports
 * it as already saved; typing in the field goes through `onChange` and is saved
 * with the rest of the recipe.
 *
 * A product's photo works the same way: `saveImage` stores it under the
 * product's id instead, and `needsSaved` says what to save first.
 */
export function RecipeImageField({
  recipeId,
  value,
  onChange,
  onStored,
  saveImage,
  needsSaved,
  hint,
}: {
  recipeId: string
  value: string
  onChange: (imageUrl: string) => void
  onStored: (imageUrl: string) => void
  /** Stores the photo and answers with its url; the recipe's by default. */
  saveImage?: (id: string, source: { url: string } | { image: string; contentType: string }) => Promise<string>
  /** Shown while there's no id yet; the recipe's wording by default. */
  needsSaved?: string
  /** What the three buttons do; the recipe's wording by default. */
  hint?: string
}) {
  const { t } = useTranslation()
  const { run, busy, error } = useWriteAction()
  const [camera] = useState(hasCamera)
  const cameraRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const save = saveImage ?? (async (id, source) => (await saveRecipeImage(id, source)).imageUrl)
  const store = (source: () => Promise<{ url: string } | { image: string; contentType: string }>) =>
    void run(async () => save(recipeId, await source()), onStored)

  const picked = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // so picking the same file again still counts as a change
    if (file) store(() => fileToUpload(file))
  }

  const saved = recipeId !== ''
  const copyable = saved && /^https?:\/\//i.test(value.trim())

  return (
    <div className="space-y-1 sm:col-span-2">
      <FieldLabel htmlFor="r-image" hint={t('editor.hint_imageUrl')}>{t('editor.imageUrl')}</FieldLabel>
      <Input id="r-image" type="url" value={value} onChange={(e) => onChange(e.target.value)} />
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {camera && (
          <GlyphButton type="button" size="sm" variant="outline" disabled={busy || !saved} onClick={() => cameraRef.current?.click()} glyph="📷" label={t('editor.imageCamera')} />
        )}
        <GlyphButton type="button" size="sm" variant="outline" disabled={busy || !saved} onClick={() => fileRef.current?.click()} glyph="📁" label={t('editor.imageUpload')} />
        <GlyphButton type="button" size="sm" variant="outline" disabled={busy || !copyable} onClick={() => store(async () => ({ url: value.trim() }))} glyph="🌐" label={t('editor.imageCopy')} />
        {busy && <span className="text-muted-foreground text-xs">{t('editor.imageSaving')}</span>}
      </div>
      <p className="text-muted-foreground text-xs">{saved ? (hint ?? t('editor.imageHint')) : (needsSaved ?? t('editor.imageNeedsRecipe'))}</p>
      {error && <p className="text-destructive text-sm">{error}</p>}
      <RecipeImage src={value} className="max-h-40 rounded-md object-cover" />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={picked} />
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={picked} />
    </div>
  )
}
