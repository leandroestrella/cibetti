import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { LayoutGrid, Link2, List, SlidersHorizontal } from 'lucide-react'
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
import { GlyphButton } from '@/components/GlyphButton'
import { FavoriteGlyph } from '@/components/FavoriteGlyph'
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

type View = 'cards' | 'table'
const VIEW_KEY = 'cibetti.recipesView'

/**
 * The layout last picked on this device. Before any pick (or with storage
 * blocked), phones start on the table, where more recipes fit on a screen,
 * and wider screens on cards.
 */
function rememberedView(): View {
  let stored: string | null = null
  try { stored = localStorage.getItem(VIEW_KEY) } catch { /* fall back to the screen */ }
  if (stored === 'table' || stored === 'cards') return stored
  return window.matchMedia('(max-width: 639px)').matches ? 'table' : 'cards'
}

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
  // The phone's filter panel, closed until asked for.
  const [filtersOpen, setFiltersOpen] = useState(false)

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

  // Cards or a table. ?view= in the URL wins, so a shared link opens the same
  // way; without it, the layout last picked on this device.
  const viewParam = params.get('view')
  const view: View = viewParam === 'table' || viewParam === 'cards' ? viewParam : rememberedView()
  const setView = (next: View) => {
    try { localStorage.setItem(VIEW_KEY, next) } catch { /* the URL still carries it */ }
    // Kept in the URL either way: with no ?view=, a phone would read "table".
    const nextParams = new URLSearchParams(params)
    nextParams.set('view', next)
    setParams(nextParams, { replace: true })
  }
  const toggleChip = (on: boolean, patch: Partial<CollectionFilters>, label: string) => (
    <Button variant={on ? 'secondary' : 'ghost'} size="sm" onClick={() => set(patch)}>{label}</Button>
  )

  const search = (className: string) => (
    <Input value={filters.q} onChange={(e) => set({ q: e.target.value })} placeholder={t('common.search')} className={className} />
  )
  const switches = (<>
    {authorized && toggleChip(filters.cookNow, { cookNow: !filters.cookNow }, t('recipes.cookableNow'))}
    {toggleChip(filters.favorites, { favorites: !filters.favorites }, t('recipes.favorites'))}
    {authorized && toggleChip(filters.archived, { archived: !filters.archived }, t('recipes.archived'))}
  </>)
  const courses = (<>
    {toggleChip(filters.course === '', { course: '' }, t('common.all'))}
    {lists.courses.map((c) => (
      <span key={c.name}>{toggleChip(filters.course === c.name, { course: filters.course === c.name ? '' : c.name }, termOf(lists.courses, c.name))}</span>
    ))}
  </>)
  const pickers = (className = '') => (<>
    <select aria-label={t('recipes.filterTag')} className={`${selectClass} ${className}`} value={filters.tag} onChange={(e) => set({ tag: e.target.value })}>
      <option value="">{t('recipes.filterTag')}</option>
      {lists.tags.map((tag) => <option key={tag.name} value={tag.name}>{termOf(lists.tags, tag.name)}</option>)}
    </select>
    <select aria-label={t('recipes.filterCuisine')} className={`${selectClass} ${className}`} value={filters.cuisine} onChange={(e) => set({ cuisine: e.target.value })}>
      <option value="">{t('recipes.filterCuisine')}</option>
      {lists.cuisines.map((c) => <option key={c} value={c}>{c}</option>)}
    </select>
    <select aria-label={t('recipes.filterTime')} className={`${selectClass} ${className}`} value={filters.maxTime ?? ''} onChange={(e) => set({ maxTime: e.target.value ? Number(e.target.value) : null })}>
      <option value="">{t('recipes.anyTime')}</option>
      {TIME_LIMITS.map((m) => <option key={m} value={m}>{t('recipes.filterTime')} {t('recipes.minutes', { count: m })}</option>)}
    </select>
  </>)
  const sort = (className = '') => (
    <select aria-label={t('recipes.sort')} className={`${selectClass} ${className}`} value={filters.sort} onChange={(e) => set({ sort: e.target.value as SortKey })}>
      {SORTS.map((s) => <option key={s} value={s}>{t(`recipes.sort_${s}`)}</option>)}
    </select>
  )
  const viewToggle = (
    <div className="flex shrink-0 items-center rounded-md border p-0.5">
      <Button
        variant={view === 'cards' ? 'secondary' : 'ghost'} size="icon-xs" aria-pressed={view === 'cards'}
        aria-label={t('recipes.viewCards')} title={t('recipes.viewCards')} onClick={() => setView('cards')}
      >
        <LayoutGrid aria-hidden />
      </Button>
      <Button
        variant={view === 'table' ? 'secondary' : 'ghost'} size="icon-xs" aria-pressed={view === 'table'}
        aria-label={t('recipes.viewTable')} title={t('recipes.viewTable')} onClick={() => setView('table')}
      >
        <List aria-hidden />
      </Button>
    </div>
  )
  // Everything but the search and the sort order, for the count on the phone's button.
  const active = [filters.cookNow, filters.favorites, filters.archived, filters.course, filters.tag, filters.cuisine, filters.maxTime]
    .filter(Boolean).length

  // Wider screens, two lines: search and switches on the first, with sort and
  // the layout toggle at its end; the courses and the filter pickers on the
  // second. Phones, one line: search, a "filters" button that opens the rest
  // in a panel below, and the layout toggle.
  const toolbar = (
    <div className="py-2">
      <div className="hidden space-y-2 sm:block">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {search('h-8 w-44')}
          {switches}
          {/* Sort and layout stay together, so they wrap as one. */}
          <div className="ml-auto flex items-center gap-2">
            {sort()}
            {viewToggle}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {courses}
          <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">{pickers()}</div>
        </div>
      </div>

      <div className="space-y-2 sm:hidden">
        <div className="flex items-center gap-2">
          {search('h-8 min-w-0 flex-1')}
          <Button
            size="sm" variant={active ? 'default' : 'outline'} className="shrink-0"
            aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal aria-hidden />
            {t('recipes.filters')}{active > 0 && ` (${active})`}
          </Button>
          {viewToggle}
        </div>
        {filtersOpen && (
          <div className="space-y-2 pb-1">
            <div className="flex flex-wrap items-center gap-1">{switches}</div>
            <div className="flex flex-wrap items-center gap-1">{courses}</div>
            <div className="grid grid-cols-2 gap-2 text-sm">
              {pickers('w-full')}
              {sort('w-full')}
            </div>
          </div>
        )}
      </div>
    </div>
  )

  // Neither ?diag= nor the layout narrows anything.
  const filtering = [...params.keys()].some((k) => k !== 'diag' && k !== 'view')

  return (
    <>
      {slot && createPortal(toolbar, slot)}
      {authorized && adminSlot && createPortal(
        <div className="flex gap-2">
          <GlyphButton asChild size="sm" variant="outline" label={t('bookmark.add')}>
            <Link to="/recipe/new?bookmark=1">🔗</Link>
          </GlyphButton>
          <GlyphButton asChild size="sm" variant="outline" label={t('import.title')}>
            <Link to="/recipe/import">🪄</Link>
          </GlyphButton>
          <GlyphButton asChild size="sm" label={t('editor.add')}><Link to="/recipe/new">📖</Link></GlyphButton>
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

      {view === 'table' ? (
        shown.length > 0 && <RecipeTable recipes={shown} statusOf={statusOf} canWrite={authorized} />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((recipe) => (
            <li key={recipe.id}>
              <RecipeTile recipe={recipe} status={statusOf(recipe)} canWrite={authorized} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function RecipeTile({ recipe, status, canWrite }: { recipe: RecipeCard; status: CardStatus | null; canWrite: boolean }) {
  const { t } = useTranslation()
  const { lists, termOf } = useKitchen()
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

        {recipe.bookmark && <SitePill site={site} className="mt-1.5" />}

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
      <FavoriteStar recipe={recipe} canWrite={canWrite} pill className="absolute right-3 top-3" />
    </div>
  )
}

/**
 * The same recipes as rows. Title, verdict, course, time and servings, and
 * cuisine once there is room. A row opens its recipe; the star inside it only
 * toggles the favourite. On phones each recipe is a stacked row instead, its
 * details wrapping under the title, so nothing scrolls sideways.
 */
function RecipeTable({
  recipes, statusOf, canWrite,
}: { recipes: RecipeCard[]; statusOf: (card: RecipeCard) => CardStatus | null; canWrite: boolean }) {
  const { t } = useTranslation()
  const { lists, termOf } = useKitchen()
  const navigate = useNavigate()
  // Verdicts exist only signed in, once the pantry has arrived.
  const withStatus = recipes.some((r) => statusOf(r))
  const head = 'p-3 font-medium'

  return (
    <div className="overflow-hidden rounded-lg border">
      <ul className="divide-y sm:hidden">
        {recipes.map((recipe) => {
          const status = statusOf(recipe)
          const total = formatMinutes(recipe.totalMin)
          return (
            // The title's link stretches over the row; the star sits above it.
            <li key={recipe.id} className="relative flex items-start gap-3 p-3 hover:bg-accent">
              <FavoriteStar recipe={recipe} canWrite={canWrite} className="relative z-[1]" />
              <div className="min-w-0 flex-1 space-y-1">
                <Link to={`/recipe/${recipe.id}`} className="block text-sm font-medium after:absolute after:inset-0">{recipe.title}</Link>
                {recipe.bookmark && <SitePill site={siteOf(recipe.sourceUrl)} />}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {status && <RecipePip status={status.status} />}
                  {recipe.course && <span>{termOf(lists.courses, recipe.course)}</span>}
                  {total && <span>⏱ {total}</span>}
                  {!recipe.bookmark && <span>{t('recipe.servings')} {recipe.servings}</span>}
                </div>
              </div>
            </li>
          )
        })}
      </ul>

      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-xs text-muted-foreground">
            <tr>
              <th className="w-0 p-3"><span className="sr-only">{t('recipes.favorites')}</span></th>
              <th className={`${head} w-full`}>{t('recipes.colRecipe')}</th>
              {withStatus && <th className={`${head} whitespace-nowrap`}>{t('recipes.colStatus')}</th>}
              <th className={head}>{t('recipes.filterCourse')}</th>
              <th className={`${head} hidden md:table-cell`}>{t('recipes.filterCuisine')}</th>
              <th className={head}>{t('recipes.colTime')}</th>
              <th className={head}>{t('recipe.servings')}</th>
            </tr>
          </thead>
          <tbody>
            {recipes.map((recipe) => {
              const status = statusOf(recipe)
              return (
                <tr
                  key={recipe.id}
                  onClick={() => navigate(`/recipe/${recipe.id}`)}
                  className="cursor-pointer border-b last:border-0 hover:bg-accent"
                >
                  <td className="p-3 align-top" onClick={(e) => e.stopPropagation()}>
                    <FavoriteStar recipe={recipe} canWrite={canWrite} />
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Link to={`/recipe/${recipe.id}`} className="font-medium hover:underline">{recipe.title}</Link>
                      {recipe.bookmark && <SitePill site={siteOf(recipe.sourceUrl)} />}
                    </div>
                  </td>
                  {withStatus && (
                    <td className="p-3">{status && <RecipePip status={status.status} className="whitespace-nowrap" />}</td>
                  )}
                  <td className="p-3 text-muted-foreground">{recipe.course && termOf(lists.courses, recipe.course)}</td>
                  <td className="hidden p-3 text-muted-foreground md:table-cell">{recipe.cuisine}</td>
                  <td className="whitespace-nowrap p-3 tabular-nums text-muted-foreground">{formatMinutes(recipe.totalMin)}</td>
                  <td className="p-3 tabular-nums text-muted-foreground">{!recipe.bookmark && recipe.servings}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** A bookmark's chain and site: it lives elsewhere, and this says where. */
function SitePill({ site, className = '' }: { site: string; className?: string }) {
  const { t } = useTranslation()
  return (
    <p className={`flex w-fit max-w-full items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground ${className}`} title={t('bookmark.elsewhere', { site })}>
      <Link2 aria-hidden className="size-3.5 shrink-0" />
      <span className="sr-only">{t('bookmark.label')}:</span>
      <span className="truncate">{site}</span>
    </p>
  )
}

/**
 * The favourite toggle for someone who can write (a faded ⭐ to add, a full
 * one once added, see `FavoriteGlyph`), a ⭐ for anyone else. On a card it sits in a small grey pill like the
 * verdict's, so it's easy to spot, turning gold under the pointer; in the
 * table it's the bare emoji.
 */
function FavoriteStar({
  recipe, canWrite, pill = false, className = '',
}: { recipe: RecipeCard; canWrite: boolean; pill?: boolean; className?: string }) {
  const { t } = useTranslation()
  const { reload } = useKitchen()
  const { run, busy } = useWriteAction()
  const look = pill
    ? `inline-flex rounded-full bg-muted px-2 py-0.5 text-xs ${canWrite ? 'hover:bg-amber-200 dark:hover:bg-amber-900' : ''} ${className}`
    : `text-xs ${className}`
  if (canWrite) {
    return (
      <button
        type="button"
        disabled={busy}
        aria-pressed={recipe.favorite}
        aria-label={recipe.favorite ? t('recipes.unfavorite') : t('recipes.favorite')}
        title={recipe.favorite ? t('recipes.unfavorite') : t('recipes.favorite')}
        onClick={() => void run(() => toggleFavorite(recipe.id), () => void reload())}
        className={`group ${look}`}
      >
        <FavoriteGlyph on={recipe.favorite} />
      </button>
    )
  }
  return recipe.favorite ? <span aria-hidden className={look}>⭐</span> : null
}
