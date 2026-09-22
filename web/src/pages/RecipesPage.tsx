import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { Link2 } from 'lucide-react'
import { getRecipe, toggleFavorite } from '@/api/client'
import { RecipeImage } from '@/components/RecipeImage'
import type { RecipeCard, RecipeFull } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { hasBackend } from '@/config'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useLarder } from '@/larder/LarderProvider'
import { useWriteAction } from '@/hooks/useWriteAction'
import { useAdminSlotContainer, useSubHeaderContainer } from '@/components/subheader'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { RecipePip } from '@/quantity/StatusPip'
import { formatMinutes } from '@/lib/format'
import { siteOf } from '@/lib/bookmark'
import { LoadingAvatar } from '@/components/LoadingAvatar'
import {
  cardStatus, filterAndSort, filtersFromParams, filtersToParams, type CardStatus, type CollectionFilters, type SortKey,
} from '@/lib/collection'

const selectClass = 'border-input bg-background h-8 rounded-md border px-2 text-sm'
const TIME_LIMITS = [15, 30, 45, 60, 90]
const SORTS: SortKey[] = ['az', 'quickest', 'recent', 'forgotten']

/**
 * The collection. Public: this is what a shared link lands on. Signed in, each
 * card says whether you can cook it now, and "cook now" narrows to those.
 * Every filter lives in the URL, so a filtered view is a link too.
 */
export function RecipesPage() {
  const { t } = useTranslation()
  const { recipes, lists, loading, termOf, index } = useKitchen()
  const { pantry, ready } = useLarder()
  const { authorized } = useAuth()
  const slot = useSubHeaderContainer()
  const adminSlot = useAdminSlotContainer()
  const [params, setParams] = useSearchParams()
  const query = params.toString()
  // Keyed on the query string, so an unchanged URL doesn't refilter.
  const filters = useMemo(() => filtersFromParams(new URLSearchParams(query)), [query])
  const [full, setFull] = useState<Record<string, RecipeFull>>({})

  // Mock mode has every recipe in memory, so load them all and give each card
  // its real verdict. Against the sheet that would be one request per recipe;
  // there cards use the presence check until a recipe has been opened.
  useEffect(() => {
    if (hasBackend || !authorized) return
    let cancelled = false
    void Promise.all(recipes.map((r) => getRecipe(r.id))).then((loaded) => {
      if (cancelled) return
      setFull(Object.fromEntries(loaded.filter((r): r is RecipeFull => Boolean(r)).map((r) => [r.id, r])))
    })
    return () => { cancelled = true }
  }, [recipes, authorized])

  const statuses = useMemo(
    () => new Map(authorized && ready
      ? recipes.filter((r) => !r.bookmark).map((r) => [r.id, cardStatus(r, full[r.id], pantry, index)] as const)
      : []),
    [authorized, ready, recipes, full, pantry, index],
  )
  const statusOf = useMemo(() => (card: RecipeCard): CardStatus | null => statuses.get(card.id) ?? null, [statuses])

  const shown = useMemo(() => filterAndSort(recipes, filters, statusOf), [recipes, filters, statusOf])

  const set = (patch: Partial<CollectionFilters>) => setParams(filtersToParams({ ...filters, ...patch }, params), { replace: true })
  const toggleChip = (on: boolean, patch: Partial<CollectionFilters>, label: string) => (
    <Button variant={on ? 'secondary' : 'ghost'} size="sm" onClick={() => set(patch)}>{label}</Button>
  )

  const toolbar = (
    <div className="space-y-2 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input value={filters.q} onChange={(e) => set({ q: e.target.value })} placeholder={t('common.search')} className="h-9 max-w-52" />
        {authorized && toggleChip(filters.cookNow, { cookNow: !filters.cookNow }, t('recipes.cookableNow'))}
        {toggleChip(filters.favorites, { favorites: !filters.favorites }, t('recipes.favorites'))}
        {authorized && toggleChip(filters.archived, { archived: !filters.archived }, t('recipes.archived'))}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {toggleChip(filters.course === '', { course: '' }, t('common.all'))}
        {lists.courses.map((c) => (
          <span key={c.name}>{toggleChip(filters.course === c.name, { course: filters.course === c.name ? '' : c.name }, termOf(lists.courses, c.name))}</span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select aria-label={t('recipes.filterTag')} className={selectClass} value={filters.tag} onChange={(e) => set({ tag: e.target.value })}>
          <option value="">{t('recipes.filterTag')}</option>
          {lists.tags.map((tag) => <option key={tag.name} value={tag.name}>{termOf(lists.tags, tag.name)}</option>)}
        </select>
        <select aria-label={t('recipes.filterCuisine')} className={selectClass} value={filters.cuisine} onChange={(e) => set({ cuisine: e.target.value })}>
          <option value="">{t('recipes.filterCuisine')}</option>
          {lists.cuisines.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select aria-label={t('recipes.filterTime')} className={selectClass} value={filters.maxTime ?? ''} onChange={(e) => set({ maxTime: e.target.value ? Number(e.target.value) : null })}>
          <option value="">{t('recipes.anyTime')}</option>
          {TIME_LIMITS.map((m) => <option key={m} value={m}>{t('recipes.filterTime')} {t('recipes.minutes', { count: m })}</option>)}
        </select>
        <select aria-label={t('recipes.sort')} className={selectClass} value={filters.sort} onChange={(e) => set({ sort: e.target.value as SortKey })}>
          {SORTS.map((s) => <option key={s} value={s}>{t(`recipes.sort_${s}`)}</option>)}
        </select>
      </div>
    </div>
  )

  const filtering = params.toString().replace(/(^|&)diag=[^&]*/, '') !== ''

  return (
    <>
      {slot && createPortal(toolbar, slot)}
      {authorized && adminSlot && createPortal(
        <div className="flex gap-2">
          <Button asChild size="sm" variant="outline">
            <Link to="/recipe/new?bookmark=1"><Link2 aria-hidden />{t('bookmark.add')}</Link>
          </Button>
          <Button asChild size="sm"><Link to="/recipe/new">{t('editor.add')}</Link></Button>
        </div>,
        adminSlot,
      )}
      {loading && recipes.length === 0 && <LoadingAvatar />}
      <p className="mb-4 text-sm text-muted-foreground">
        {loading ? t('common.loading') : t('recipes.count', { count: shown.length })}
      </p>

      {!loading && shown.length === 0 && (
        <p className="py-12 text-center text-sm text-muted-foreground">
          {recipes.length === 0 ? t('recipes.empty')
            : filters.cookNow ? t('recipes.noneCookable')
              : filters.archived ? t('recipes.noneArchived')
                : filtering ? t('recipes.noMatch') : t('recipes.empty')}
        </p>
      )}

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((recipe) => (
          <li key={recipe.id}>
            <RecipeTile recipe={recipe} status={statusOf(recipe)} canWrite={authorized} />
          </li>
        ))}
      </ul>
    </>
  )
}

function RecipeTile({ recipe, status, canWrite }: { recipe: RecipeCard; status: CardStatus | null; canWrite: boolean }) {
  const { t } = useTranslation()
  const { lists, termOf, reload } = useKitchen()
  const { run, busy } = useWriteAction()
  const total = formatMinutes(recipe.totalMin)
  const site = recipe.bookmark ? siteOf(recipe.sourceUrl) : ''

  return (
    <div className="relative h-full">
      <Link
        to={`/recipe/${recipe.id}`}
        // A bookmark's dashed edge and chain say it lives on another site.
        className={`flex h-full flex-col rounded-lg border bg-card p-4 transition-colors hover:bg-accent ${recipe.bookmark ? 'border-dashed border-muted-foreground/40' : ''}`}
      >
        <RecipeImage src={recipe.imageUrl} className="-mx-4 -mt-4 mb-3 aspect-video w-[calc(100%+2rem)] max-w-none rounded-t-lg object-cover" />
        <div className="flex items-start justify-between gap-2 pr-6">
          <h2 className="font-medium leading-tight">{recipe.title}</h2>
        </div>

        {recipe.bookmark && (
          <p className="mt-1.5 flex w-fit max-w-full items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground" title={t('bookmark.elsewhere', { site })}>
            <Link2 aria-hidden className="size-3.5 shrink-0" />
            <span className="sr-only">{t('bookmark.label')}:</span>
            <span className="truncate">{site}</span>
          </p>
        )}

        {recipe.summary && (
          <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{recipe.summary}</p>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {status && <RecipePip status={status.status} />}
          {status && status.unknownCount > 0 && status.status !== 'unsure' && (
            <span>{t('recipe.unknownCount', { count: status.unknownCount })}</span>
          )}
          {recipe.course && <span>{termOf(lists.courses, recipe.course)}</span>}
          {total && <span>⏱ {total}</span>}
          {!recipe.bookmark && <span>{t('recipe.servings')} {recipe.servings}</span>}
        </div>
      </Link>
      {canWrite ? (
        <button
          type="button"
          disabled={busy}
          aria-pressed={recipe.favorite}
          aria-label={recipe.favorite ? t('recipes.unfavorite') : t('recipes.favorite')}
          onClick={() => void run(() => toggleFavorite(recipe.id), () => void reload())}
          className="absolute right-3 top-3 text-lg leading-none"
        >
          {recipe.favorite ? '★' : '☆'}
        </button>
      ) : recipe.favorite ? (
        <span aria-hidden className="absolute right-3 top-3">★</span>
      ) : null}
    </div>
  )
}
