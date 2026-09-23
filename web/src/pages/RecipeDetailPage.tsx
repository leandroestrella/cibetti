import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Link2 } from 'lucide-react'
import { addGroceryItems, getRecipe, onFreshRecipe, peekRecipe, toggleFavorite } from '@/api/client'
import type { RecipeFull } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useLarder } from '@/larder/LarderProvider'
import { useWriteAction } from '@/hooks/useWriteAction'
import { trackReadFailed } from '@/lib/analytics'
import { RetryNotice } from '@/components/RetryNotice'
import { ThisIsButton } from '@/kitchen/IngredientPicker'
import { Button } from '@/components/ui/button'
import { GlyphButton } from '@/components/GlyphButton'
import { FavoriteGlyph } from '@/components/FavoriteGlyph'
import { cn } from '@/lib/utils'
import { LinePip, RecipePip } from '@/quantity/StatusPip'
import { QuantityText } from '@/quantity/QuantityText'
import { formatMinutes } from '@/lib/format'
import { siteOf } from '@/lib/bookmark'
import { groceryFromRecipe, type RecipeMatch, type RecipeMatchLine } from '@/lib/matching'
import { reasonCopyKey } from '@/lib/status'
import { RecipeImage } from '@/components/RecipeImage'
import { LoadingAvatar } from '@/components/LoadingAvatar'

export function RecipeDetailPage() {
  const { id = '' } = useParams()
  const { t } = useTranslation()
  const { authorized } = useAuth()
  const { lists, termOf } = useKitchen()
  const { matchFor, reload, ready } = useLarder()
  const { run: favorite } = useWriteAction()

  const [recipe, setRecipe] = useState<RecipeFull | null>(null)
  const [loading, setLoading] = useState(true)
  const [servings, setServings] = useState<number | null>(null)
  // Which read failed, so a new recipe or a retry starts without the notice.
  const [reloadKey, setReloadKey] = useState(0)
  const [failedRead, setFailedRead] = useState<string | null>(null)
  const read = `${id}#${reloadKey}`
  const failed = failedRead === read

  useEffect(() => {
    let cancelled = false
    // The copy kept on the device opens the page at once; the fresh read replaces it.
    const copy = peekRecipe(id)
    setRecipe(copy)
    setServings(copy?.servings ?? null)
    setLoading(!copy)
    const unsubscribe = onFreshRecipe(id, (result) => { if (!cancelled) setRecipe(result) })
    void getRecipe(id)
      .then((result) => {
        if (cancelled) return
        setRecipe(result)
        if (!copy) setServings(result?.servings ?? null)
      })
      // A cold backend can time out even after the client's retries. With a
      // copy on screen, keep it; without one, offer another try rather than
      // the misleading "no such recipe".
      .catch((err) => {
        if (cancelled) return
        trackReadFailed('detail', id, err)
        if (!copy) setFailedRead(read)
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true; unsubscribe() }
  }, [id, read])

  const wanted = servings ?? recipe?.servings ?? 2
  const match = useMemo(
    // No verdict before the pantry has arrived: an empty shelf would read "missing".
    // Nor for a bookmark: with no lines it would always read "ready".
    () => (recipe && !recipe.bookmark && authorized && ready ? matchFor(recipe, wanted) : null),
    [recipe, authorized, ready, wanted, matchFor],
  )

  if (loading) return <LoadingAvatar />
  if (failed && !recipe) return <RetryNotice onRetry={() => setReloadKey((k) => k + 1)} />
  if (!recipe) {
    return (
      <div className="py-12 text-center">
        <p className="text-sm text-muted-foreground">{t('recipe.notFound')}</p>
        <Link to="/" className="mt-2 inline-block text-sm underline">{t('common.back')}</Link>
      </div>
    )
  }

  const scale = wanted / (recipe.servings > 0 ? recipe.servings : 2)

  return (
    <article className="space-y-6">
      {/* On wider screens the photo sits beside the details instead of above
          them. A flex row rather than a grid, so a recipe without a photo (or
          whose photo fails to load) gives the details the full width. The photo
          is at least 16:9 and stretches (cropped) when the details run taller,
          so its bottom edge meets the servings and cook row. */}
      <div className="@container space-y-4 md:flex md:items-start md:gap-6 md:space-y-0">
        <RecipeImage src={recipe.imageUrl} className="aspect-video w-full rounded-lg object-cover sm:max-w-sm md:aspect-auto md:min-h-[calc(40cqw*9/16)] md:w-2/5 md:max-w-none md:shrink-0 md:self-stretch md:[contain:size]" />
        <div className="min-w-0 flex-1 space-y-6 md:flex md:flex-col md:gap-6 md:space-y-0 md:self-stretch">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-medium">{recipe.title}</h1>
          {match && <RecipePip status={match.status} />}
          {/* Said even when the recipe already reads "missing": both are true. */}
          {match && match.unknownCount > 0 && match.status !== 'unsure' && (
            <span className="text-xs text-muted-foreground">{t('recipe.unknownCount', { count: match.unknownCount })}</span>
          )}
          {authorized && (
            <Button
              size="sm" variant="ghost" className="group text-xs" aria-pressed={recipe.favorite}
              aria-label={recipe.favorite ? t('recipes.unfavorite') : t('recipes.favorite')}
              onClick={() => void favorite(() => toggleFavorite(recipe.id), setRecipe)}
            >
              <FavoriteGlyph on={recipe.favorite} />
            </Button>
          )}
          {authorized && (
            <span className="ml-auto">
              <GlyphButton asChild size="sm" variant="ghost" label={t('editor.edit')}>
                <Link to={`/recipe/${recipe.id}/edit`}>✏️</Link>
              </GlyphButton>
            </span>
          )}
        </div>
        {recipe.summary && <p className="text-muted-foreground">{recipe.summary}</p>}
        <Timings recipe={recipe} />
        {recipe.source && (
          <p className="text-xs text-muted-foreground">{t('recipe.source')} {recipe.source}</p>
        )}
        {recipe.course && (
          <p className="text-xs text-muted-foreground">{termOf(lists.courses, recipe.course)}</p>
        )}
        {!recipe.bookmark && (
          <p className="text-xs text-muted-foreground">
            {recipe.timesCooked > 0
              ? t('recipe.cooked', { count: recipe.timesCooked, date: recipe.lastCooked })
              : t('recipe.neverCooked')}
          </p>
        )}
      </header>

      {recipe.bookmark ? <BookmarkBody recipe={recipe} canWrite={authorized} /> : (<>
      <div className={actionRow}>
        <ServingsScaler
          base={recipe.servings}
          value={wanted}
          onChange={setServings}
        />
        {authorized && recipe.steps.length > 0 && (
          <Button asChild size="lg" className="sm:h-auto">
            <Link to={`/cook/${recipe.id}?servings=${wanted}`}>🧑‍🍳 {t('cook.cook')}</Link>
          </Button>
        )}
      </div>
      </>)}
        </div>
      </div>

      {!recipe.bookmark && (<>
      {/* The ingredients and what's missing from them, side by side when
          there's room; without a verdict the list keeps the full width. */}
      <div className={match ? 'space-y-6 md:grid md:grid-cols-2 md:items-start md:gap-6 md:space-y-0' : undefined}>
      <section>
        <h2 className="mb-2 text-sm font-medium tracking-wide text-muted-foreground">
          {t('recipe.ingredients')}
        </h2>
        <ul className="divide-y rounded-lg border">
          {recipe.ingredients.map((line, i) => {
            const matched = match?.lines[i]
            return (
              <li key={line.lineId} className="flex items-baseline gap-2 px-3 py-2 text-sm">
                {matched && <LinePip status={matched.status} reason={matched.reason} />}
                <span className="tabular-nums text-muted-foreground">
                  <QuantityText qty={matched ? matched.need : scaleFallback(line.qty.amount, scale, line.qty.unit)} />
                </span>
                <span className="flex-1">
                  {line.item}
                  {line.prepNote && <span className="text-muted-foreground">, {line.prepNote}</span>}
                  {line.optional && (
                    <span className="ml-1 text-xs text-muted-foreground">({t('recipe.optional')})</span>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      </section>

      {match && <MissingPanel match={match} recipe={recipe} onAdded={reload} />}
      </div>

      <section>
        <h2 className="mb-2 text-sm font-medium tracking-wide text-muted-foreground">
          {t('recipe.steps')}
        </h2>
        <ol className="space-y-3">
          {recipe.steps.map((step) => (
            <li key={step.step} className="flex gap-3 text-sm">
              <span className="shrink-0 tabular-nums text-muted-foreground">{step.step}.</span>
              <span className="flex-1">
                {step.text}
                {step.minutes ? (
                  <span className="ml-2 whitespace-nowrap text-xs text-muted-foreground">
                    {step.timer ? '⏱' : '~'} {formatMinutes(step.minutes)}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      </section>
      </>)}
    </article>
  )
}

/**
 * The row under a recipe's details (servings and cook, or a bookmark's two
 * links): equal cells on wider screens, so a button stretches to the height of
 * the card beside it and both take the wider width. Beside a photo, the row
 * sits at the bottom, level with the photo's edge.
 */
const actionRow = 'grid gap-3 sm:w-fit sm:auto-cols-fr sm:grid-flow-col md:mt-auto'

/**
 * A bookmark has nothing to cook from here: it says where the recipe lives,
 * opens it there, and offers to bring it into cibetti. A fragment, so its
 * action row joins the details column and can sink to the bottom like
 * servings and cook do.
 */
function BookmarkBody({ recipe, canWrite }: { recipe: RecipeFull; canWrite: boolean }) {
  const { t } = useTranslation()
  const site = siteOf(recipe.sourceUrl)
  return (
    <>
      <p className="flex items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">
        <Link2 aria-hidden className="size-4 shrink-0" />
        {t('bookmark.elsewhere', { site })}
      </p>
      {recipe.notes && <p className="whitespace-pre-line text-sm">{recipe.notes}</p>}
      {/* Laid out like servings and cook: the outlined one first, the main
          one on the right, both as tall as the servings card. Importing is a
          glyph between them, so the two worded buttons keep their width. */}
      <div className={cn(actionRow, canWrite && 'sm:grid-cols-[1fr_auto_1fr]')}>
        {canWrite && (
          <Button asChild size="lg" variant="outline" className="sm:h-11.5">
            <Link to={`/recipe/${recipe.id}/edit?convert=1`}>{t('bookmark.convert')}</Link>
          </Button>
        )}
        {canWrite && (
          <GlyphButton asChild size="lg" variant="outline" className="sm:h-11.5" label={t('bookmark.import')}>
            <Link to={`/recipe/import?bookmark=${encodeURIComponent(recipe.id)}`}>🪄</Link>
          </GlyphButton>
        )}
        <Button asChild size="lg" className="sm:h-11.5">
          <a href={recipe.sourceUrl} target="_blank" rel="noopener noreferrer">
            {t('bookmark.open', { site })}<ExternalLink aria-hidden />
          </a>
        </Button>
      </div>
    </>
  )
}

/** Scale for display when there is no match to read the scaled need from. */
function scaleFallback(amount: number | null, scale: number, unit: RecipeFull['ingredients'][number]['qty']['unit']) {
  if (amount === null) return { amount: null, unit }
  return { amount: amount * scale, unit }
}

function Timings({ recipe }: { recipe: RecipeFull }) {
  const { t } = useTranslation()
  const parts = [
    [t('recipe.prep'), recipe.prepMin],
    [t('recipe.cook'), recipe.cookMin],
    [t('recipe.rest'), recipe.restMin],
  ] as const

  const shown = parts.filter(([, min]) => min)
  if (!shown.length) return null

  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
      {shown.map(([label, min]) => (
        <span key={label}>{label} {formatMinutes(min)}</span>
      ))}
      {recipe.totalMin ? (
        <span className="font-medium text-foreground">{t('recipe.total')} {formatMinutes(recipe.totalMin)}</span>
      ) : null}
    </div>
  )
}

function ServingsScaler({
  base, value, onChange,
}: { base: number; value: number; onChange: (n: number) => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-3 rounded-lg border px-3 py-2">
      <span className="text-sm text-muted-foreground">{t('recipe.servings')}</span>
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="sm" onClick={() => onChange(Math.max(1, value - 1))} aria-label="-">−</Button>
        <span className="w-8 text-center tabular-nums font-medium">{value}</span>
        <Button variant="ghost" size="sm" onClick={() => onChange(value + 1)} aria-label="+">+</Button>
      </div>
      {value !== base && (
        <Button variant="ghost" size="sm" className="text-xs" onClick={() => onChange(base)}>
          ↺ {base}
        </Button>
      )}
    </div>
  )
}

/**
 * The panel the whole app exists for: what you're missing, and one button that
 * puts exactly that on the shopping list.
 */
function MissingPanel({
  match, recipe, onAdded,
}: { match: RecipeMatch; recipe: RecipeFull; onAdded: () => Promise<void> }) {
  const { t } = useTranslation()
  const { run, busy, error } = useWriteAction()
  const [added, setAdded] = useState(false)

  const drafts = useMemo(() => groceryFromRecipe(match, recipe.title), [match, recipe.title])
  const shortfalls = match.lines.filter((l) => !l.optional && (l.status === 'missing' || l.status === 'partial'))
  const unsure = match.lines.filter((l) => !l.optional && l.status === 'unknown')

  // Headed like the ingredients beside it, so the two columns line up.
  const heading = (
    <h2 className="mb-2 text-sm font-medium tracking-wide text-muted-foreground">
      {t('recipe.missingPanel')}
    </h2>
  )

  if (shortfalls.length === 0 && unsure.length === 0) {
    return (
      <section>
        {heading}
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
          {t('recipe.nothingMissing')}
        </p>
      </section>
    )
  }

  const addMissing = () =>
    run(
      () => addGroceryItems(drafts
        .filter((d) => d.qty !== null)
        .map((d) => ({
          ingredientId: d.ingredientId,
          item: d.item,
          qty: d.qty!,
          source: 'recipe' as const,
          sourceId: recipe.id,
        }))),
      () => { setAdded(true); void onAdded() },
    )

  return (
    <section>
      {heading}
      <div className="rounded-lg border p-3">

        <ul className="mb-3 space-y-1 text-sm">
          {shortfalls.map((line) => <ShortfallLine key={line.lineId} line={line} />)}
        </ul>

        {/* Reported separately from the count above: a recipe can be missing two
            things AND have a line nobody can judge, and it should say both. */}
        {unsure.length > 0 && (
          <ul className="mb-3 space-y-1 text-sm text-muted-foreground">
            {unsure.map((line) => (
              <li key={line.lineId} className="flex items-baseline gap-2">
                <LinePip status={line.status} reason={line.reason} />
                <span>{line.name}</span>
                <span className="text-xs">— {t(reasonCopyKey(line.reason) || 'status.unknown')}</span>
                {!line.ingredientId && <ThisIsButton word={line.name} />}
              </li>
            ))}
          </ul>
        )}

        {drafts.some((d) => d.qty !== null) && (
          <Button size="sm" onClick={() => void addMissing()} disabled={busy || added}>
            {added ? t('recipe.added') : t('recipe.addMissing')}
          </Button>
        )}

        {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      </div>
    </section>
  )
}

function ShortfallLine({ line }: { line: RecipeMatchLine }) {
  return (
    <li className="flex items-baseline gap-2">
      <LinePip status={line.status} reason={line.reason} />
      <span className="flex-1">
        {line.name}
        {!line.ingredientId && <span className="ml-2"><ThisIsButton word={line.name} /></span>}
      </span>
      <span className="tabular-nums text-muted-foreground">
        <QuantityText qty={line.short ?? line.need} />
      </span>
    </li>
  )
}
