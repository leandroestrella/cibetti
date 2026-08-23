import { lazy, Suspense, useState } from 'react'
import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AdminSlotContext, SubHeaderContext } from '@/components/subheader'
import { LanguageSwitcher } from '@/i18n/LanguageSwitcher'
import { useAuth } from '@/auth/AuthProvider'
import { cn } from '@/lib/utils'

// Route-level splitting from the start: the collection view should not carry
// the weight of pages the visitor may never open.
const RecipesPage = lazy(() => import('@/pages/RecipesPage').then((m) => ({ default: m.RecipesPage })))
const RecipeDetailPage = lazy(() => import('@/pages/RecipeDetailPage').then((m) => ({ default: m.RecipeDetailPage })))
const PantryPage = lazy(() => import('@/pages/PantryPage').then((m) => ({ default: m.PantryPage })))
const GroceryPage = lazy(() => import('@/pages/GroceryPage').then((m) => ({ default: m.GroceryPage })))

const NAV = [
  { to: '/', glyph: '📖', key: 'nav.recipes', end: true },
  { to: '/pantry', glyph: '🧺', key: 'nav.pantry', end: false },
  { to: '/grocery', glyph: '🛒', key: 'nav.grocery', end: false },
] as const

export default function App() {
  const { t } = useTranslation()
  const { demo } = useAuth()
  // The header owns two portal slots so pages can put their toolbar and their
  // primary action into the sticky header without reinventing placement.
  const [subHeader, setSubHeader] = useState<HTMLElement | null>(null)
  const [adminSlot, setAdminSlot] = useState<HTMLElement | null>(null)

  return (
    <SubHeaderContext value={subHeader}>
      <AdminSlotContext value={adminSlot}>
        <div className="mx-auto flex min-h-dvh max-w-2xl flex-col px-4">
          <header className="sticky top-0 z-30 -mx-4 border-b bg-background/95 px-4 backdrop-blur">
            <div className="flex items-center gap-3 py-3">
              <NavLink to="/" className="flex items-baseline gap-2">
                <span aria-hidden className="text-lg">🦉</span>
                <span className="font-medium lowercase">{t('app.name')}</span>
              </NavLink>
              <div className="flex-1" />
              <div ref={setAdminSlot} className="flex items-center gap-2" />
              <LanguageSwitcher />
            </div>
            <div ref={setSubHeader} />
          </header>

          {demo && (
            <p className="mt-3 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
              {t('demo.banner')}
            </p>
          )}

          <main className="flex-1 py-6">
            <Suspense fallback={<p className="py-12 text-center text-sm text-muted-foreground">{t('common.loading')}</p>}>
              <Routes>
                <Route path="/" element={<RecipesPage />} />
                <Route path="/recipe/:id" element={<RecipeDetailPage />} />
                <Route path="/pantry" element={<PantryPage />} />
                <Route path="/grocery" element={<GroceryPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </main>

          <nav className="sticky bottom-0 -mx-4 border-t bg-background/95 px-4 py-2 backdrop-blur">
            <ul className="flex items-center justify-around">
              {NAV.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => cn(
                      'flex flex-col items-center gap-0.5 px-4 py-1 text-xs',
                      isActive ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    <span aria-hidden className="text-base">{item.glyph}</span>
                    {t(item.key)}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </AdminSlotContext>
    </SubHeaderContext>
  )
}
