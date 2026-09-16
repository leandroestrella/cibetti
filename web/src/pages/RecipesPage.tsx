import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useAdminSlotContainer, useSubHeaderContainer } from '@/components/subheader'
import { useAuth } from '@/auth/AuthProvider'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { formatMinutes } from '@/lib/format'
import { normalizeName } from '@/lib/ingredients'
import type { RecipeCard } from '@/api/types'

/** The collection. Public: this is what a shared link lands on. */
export function RecipesPage() {
  const { t } = useTranslation()
  const { recipes, lists, loading, termOf } = useKitchen()
  const slot = useSubHeaderContainer()
  const adminSlot = useAdminSlotContainer()
  const { authorized } = useAuth()

  const [query, setQuery] = useState('')
  const [course, setCourse] = useState('')

  const filtered = useMemo(() => {
    const q = normalizeName(query)
    return recipes.filter((r) => {
      if (course && r.course !== course) return false
      if (!q) return true
      const haystack = normalizeName([r.title, r.summary, r.cuisine, r.tags.join(' ')].join(' '))
      return haystack.includes(q)
    })
  }, [recipes, query, course])

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2 py-2">
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('common.search')}
        className="h-9 max-w-52"
      />
      <div className="flex flex-wrap gap-1">
        <Button
          variant={course === '' ? 'secondary' : 'ghost'}
          size="sm"
          onClick={() => setCourse('')}
        >
          {t('common.all')}
        </Button>
        {lists.courses.map((c) => (
          <Button
            key={c.name}
            variant={course === c.name ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setCourse(course === c.name ? '' : c.name)}
          >
            {termOf(lists.courses, c.name)}
          </Button>
        ))}
      </div>
    </div>
  )

  return (
    <>
      {slot && createPortal(toolbar, slot)}
      {authorized && adminSlot && createPortal(
        <Button asChild size="sm"><Link to="/recipe/new">{t('editor.add')}</Link></Button>,
        adminSlot,
      )}
      <p className="mb-4 text-sm text-muted-foreground">
        {loading ? t('common.loading') : t('recipes.count', { count: filtered.length })}
      </p>

      {!loading && filtered.length === 0 && (
        <p className="py-12 text-center text-sm text-muted-foreground">
          {recipes.length === 0 ? t('recipes.empty') : t('recipes.noMatch')}
        </p>
      )}

      <ul className="grid gap-3 sm:grid-cols-2">
        {filtered.map((recipe) => (
          <li key={recipe.id}>
            <RecipeTile recipe={recipe} />
          </li>
        ))}
      </ul>
    </>
  )
}

function RecipeTile({ recipe }: { recipe: RecipeCard }) {
  const { t } = useTranslation()
  const { lists, termOf } = useKitchen()
  const total = formatMinutes(recipe.totalMin)

  return (
    <Link
      to={`/recipe/${recipe.id}`}
      className="flex h-full flex-col rounded-lg border bg-card p-4 transition-colors hover:bg-accent"
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="font-medium leading-tight">{recipe.title}</h2>
        {recipe.favorite && <span aria-hidden title="favourite">★</span>}
      </div>

      {recipe.summary && (
        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{recipe.summary}</p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {recipe.course && <span>{termOf(lists.courses, recipe.course)}</span>}
        {total && <span>⏱ {total}</span>}
        <span>{t('recipe.servings')} {recipe.servings}</span>
      </div>
    </Link>
  )
}
