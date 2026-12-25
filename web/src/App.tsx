import { lazy, Suspense, type ReactNode } from 'react'
import { Link, Navigate, Route, Routes } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AuthBar } from '@lndrstrll/pomuku-auth'
import {
  AppShell, FooterMascot, LanguageSwitcher, LoadingAvatar, Mascot, NavGlyph, TooltipProvider,
} from '@lndrstrll/pomuku-ui'
import { useAuth } from '@/auth/AuthProvider'

// Each page is its own chunk, fetched on first visit rather than bundled into
// the main entry — the collection view should not carry the weight of pages a
// visitor following a shared recipe link may never open.
const RecipesPage = lazy(() => import('@/pages/RecipesPage').then((m) => ({ default: m.RecipesPage })))
const RecipeDetailPage = lazy(() =>
  import('@/pages/RecipeDetailPage').then((m) => ({ default: m.RecipeDetailPage })),
)
const PantryPage = lazy(() => import('@/pages/PantryPage').then((m) => ({ default: m.PantryPage })))
const GroceryPage = lazy(() => import('@/pages/GroceryPage').then((m) => ({ default: m.GroceryPage })))
const RecipeEditorPage = lazy(() => import('@/pages/RecipeEditorPage').then((m) => ({ default: m.RecipeEditorPage })))
const ImportRecipePage = lazy(() => import('@/pages/ImportRecipePage').then((m) => ({ default: m.ImportRecipePage })))
const CookPage = lazy(() => import('@/pages/CookPage').then((m) => ({ default: m.CookPage })))
const TodayPage = lazy(() => import('@/pages/TodayPage').then((m) => ({ default: m.TodayPage })))
const HistoryPage = lazy(() => import('@/pages/HistoryPage').then((m) => ({ default: m.HistoryPage })))
const PlanPage = lazy(() => import('@/pages/PlanPage').then((m) => ({ default: m.PlanPage })))
const IngredientsPage = lazy(() => import('@/pages/IngredientsPage').then((m) => ({ default: m.IngredientsPage })))
const AboutPage = lazy(() => import('@/pages/AboutPage').then((m) => ({ default: m.AboutPage })))
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))

/**
 * The page every route is laid out on: pomuku's shell, a sticky header (the
 * wordmark and the nav glyphs, then a row with the page's main action, e.g.
 * "add recipe", and the sign-in control, then the page's own toolbar, e.g. the
 * recipe filters) over the page, and a sticky footer. Both slide away while
 * scrolling down. This only says what goes in each place.
 */
function Layout({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation()
  const privacyHref = `https://leandroestrella.com/${i18n.resolvedLanguage === 'it' ? 'privacy-it' : 'privacy'}.html#cibetti`
  const { status, authorized } = useAuth()
  // The mascot's hover is a fun extra, not something to show while sign-in is
  // being worked out, or over a page telling a visitor who isn't on the list
  // that they can't use the app. (A loading state or a save keep it shut by
  // themselves.)
  const quiet = status === 'loading' || (status === 'signed-in' && !authorized)

  return (
    <AppShell
      brand={
        // The wordmark is the only brand mark up here, and the link home. The
        // mascot lives in the footer.
        <Link to="/" className="min-w-0">
          <h1 className="truncate text-lg leading-none font-semibold sm:text-xl">{t('app.name')}</h1>
          {/* Charming, but it costs a line on a phone. */}
          <p className="text-muted-foreground hidden truncate text-xs sm:block">{t('app.tagline')}</p>
        </Link>
      }
      nav={
        <>
          <LanguageSwitcher />
          <NavGlyph label={t('nav.today')}><Link to="/today">🍳</Link></NavGlyph>
          <NavGlyph label={t('nav.pantry')}><Link to="/pantry">🧺</Link></NavGlyph>
          <NavGlyph label={t('nav.grocery')}><Link to="/grocery">🛒</Link></NavGlyph>
          <NavGlyph label={t('nav.plan')}><Link to="/plan">📅</Link></NavGlyph>
          <NavGlyph label={t('nav.ingredients')}><Link to="/ingredients">🥕</Link></NavGlyph>
          <NavGlyph label={t('nav.history')}><Link to="/history">🕘</Link></NavGlyph>
          {/* Settings is the only gated page with nothing to show a visitor,
              so it is the only glyph that waits for a sign-in. */}
          {authorized && <NavGlyph label={t('nav.settings')}><Link to="/settings">⚙️</Link></NavGlyph>}
          {/* privacy notice for this site, in the visitor's language */}
          <NavGlyph label={t('nav.privacy')}><a href={privacyHref} target="_blank" rel="noreferrer">🛡️</a></NavGlyph>
        </>
      }
      account={<AuthBar />}
      footer={{
        left: (
          <a
            href="https://www.leandroestrella.com/"
            target="_blank"
            rel="noreferrer"
            aria-label={t('nav.portfolio')}
            title={t('nav.portfolio')}
            className="opacity-70 transition-opacity hover:opacity-100"
          >
            <img src="https://www.leandroestrella.com/img/favicon.ico" alt="" className="size-6 rounded-sm" />
          </a>
        ),
        center: (
          <FooterMascot label={t('nav.about')} quiet={quiet}>
            <Link to="/about"><Mascot footer className="w-8 sm:w-10" /></Link>
          </FooterMascot>
        ),
        right: (
          <a
            href="https://github.com/leandroestrella/cibetti"
            target="_blank"
            rel="noreferrer"
            aria-label={t('nav.repo')}
            title={t('nav.repo')}
            className="text-muted-foreground hover:text-foreground opacity-80 transition hover:opacity-100"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" className="size-6 fill-current">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
            </svg>
          </a>
        ),
      }}
    >
      {children}
    </AppShell>
  )
}

/** Standing notice that what's on screen is sample data, not anyone's kitchen. */
function DemoBanner() {
  const { t } = useTranslation()
  return (
    <div className="border-primary/30 bg-primary/5 mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-3 py-2 text-sm">
      <span aria-hidden>👋</span>
      <span className="text-muted-foreground">{t('demo.banner')}</span>
    </div>
  )
}

export default function App() {
  const { demo } = useAuth()

  return (
    // Cook mode is outside the shell, which brings a tooltip provider of its own.
    <TooltipProvider>
      <Routes>
        {/* Cook mode replaces the app chrome entirely: full screen, its own timers. */}
        <Route path="/cook/:id" element={<Suspense fallback={<LoadingAvatar />}><CookPage /></Suspense>} />
        <Route path="*" element={<Pages demo={demo} />} />
      </Routes>
    </TooltipProvider>
  )
}

/** Every page but cook mode, inside the shell. */
function Pages({ demo }: { demo: boolean }) {
  return (
      <Layout>
        {demo && <DemoBanner />}
        <Suspense fallback={<LoadingAvatar />}>
          <Routes>
            <Route path="/" element={<RecipesPage />} />
            {/* /recipe/new must come before /recipe/:id, or "new" reads as an id. */}
            <Route path="/recipe/new" element={<RecipeEditorPage />} />
            <Route path="/recipe/import" element={<ImportRecipePage />} />
            <Route path="/recipe/:id" element={<RecipeDetailPage />} />
            <Route path="/recipe/:id/edit" element={<RecipeEditorPage key="edit" />} />
            <Route path="/pantry" element={<PantryPage />} />
            <Route path="/grocery" element={<GroceryPage />} />
            <Route path="/ingredients" element={<IngredientsPage />} />
            <Route path="/plan" element={<PlanPage />} />
            <Route path="/today" element={<TodayPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </Layout>
  )
}
