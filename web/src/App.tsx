import { lazy, Suspense, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, Navigate, Route, Routes } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AuthBar } from '@/auth/AuthBar'
import { useAuth } from '@/auth/AuthProvider'
import { useBusy } from '@/components/BusyProvider'
import { AdminSlotContext, SubHeaderContext } from '@/components/subheader'
import { LoadingAvatar } from '@/components/LoadingAvatar'
import { Mascot } from '@/components/Mascot'
import { useHideOnScroll } from '@/hooks/useHideOnScroll'
import { useLoadingAvatarShown } from '@/hooks/useLoadingAvatarShown'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { LanguageSwitcher } from '@/i18n/LanguageSwitcher'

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

/** A header nav glyph: a literal emoji link with a tooltip, as in both siblings. */
function NavGlyph({ to, glyph, label }: { to: string; glyph: string; label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to={to}
          aria-label={label}
          className="hover:bg-accent rounded-md p-1 text-lg leading-none sm:p-2"
        >
          {glyph}
        </Link>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * App shell: a sticky header (brand · language · nav · sign-in) over the routed
 * page, plus two slots pages fill via a portal — one on the sign-in row for a
 * page's write-gated primary action (e.g. "add recipe"), so it always sits next
 * to the login control, and one below that for the rest of a page's toolbar
 * (e.g. the recipe filters). Header and footer slide out of the way while
 * scrolling down and return on scroll-up.
 */
function Layout({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation()
  const privacyHref = `https://leandroestrella.com/${i18n.resolvedLanguage === 'it' ? 'privacy-it' : 'privacy'}.html#cibetti`
  const { status, authorized } = useAuth()
  const { busy } = useBusy()
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const [adminSlot, setAdminSlot] = useState<HTMLDivElement | null>(null)
  const [avatarHovered, setAvatarHovered] = useState(false)
  const hidden = useHideOnScroll()
  const loadingShown = useLoadingAvatarShown()
  // The hover lightbox is a fun extra, not something to show over more
  // important things on screen: auth still resolving, a write in flight
  // (LoadingOverlay), a page or section showing the loading avatar, or a page
  // telling a signed-in-but-not-allowlisted visitor they can't use the app.
  // The hover itself is always tracked, so the lightbox closes when one of
  // these starts and comes back when it ends if the pointer is still there.
  const avatarHoverDisabled = status === 'loading' || busy || loadingShown || (status === 'signed-in' && !authorized)

  return (
    <div className="flex min-h-svh flex-col">
      <header
        className={cn(
          'bg-background/90 sticky top-0 z-30 border-b backdrop-blur transition-transform duration-200',
          hidden && '-translate-y-full',
        )}
      >
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            {/* The wordmark is the only brand mark up here — it's the link home.
                The mascot lives in the footer (its /about link + hover lightbox
                belong with it). */}
            <Link to="/" className="min-w-0">
              <h1 className="truncate text-lg leading-none font-semibold lowercase sm:text-xl">
                {t('app.name')}
              </h1>
              {/* Charming, but it costs a line on a phone. */}
              <p className="text-muted-foreground hidden truncate text-xs lowercase sm:block">
                {t('app.tagline')}
              </p>
            </Link>
          </div>
          {/* Eight glyphs, nine once you're signed in: tight enough on a phone
              that the wordmark still reads as a word. */}
          <div className="flex shrink-0 items-center sm:gap-1">
            <LanguageSwitcher />
            <NavGlyph to="/today" glyph="🍳" label={t('nav.today')} />
            <NavGlyph to="/pantry" glyph="🧺" label={t('nav.pantry')} />
            <NavGlyph to="/grocery" glyph="🛒" label={t('nav.grocery')} />
            <NavGlyph to="/plan" glyph="📅" label={t('nav.plan')} />
            <NavGlyph to="/ingredients" glyph="🥕" label={t('nav.ingredients')} />
            <NavGlyph to="/history" glyph="🕘" label={t('nav.history')} />
            {/* Settings is the only gated page with nothing to show a visitor,
                so it is the only glyph that waits for a sign-in. */}
            {authorized && <NavGlyph to="/settings" glyph="⚙️" label={t('nav.settings')} />}
            {/* privacy notice for this site, in the visitor's language */}
            <Tooltip>
              <TooltipTrigger asChild>
                <a
                  href={privacyHref}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={t('nav.privacy')}
                  className="hover:bg-accent rounded-md p-1 text-lg leading-none sm:p-2"
                >
                  🛡️
                </a>
              </TooltipTrigger>
              <TooltipContent>{t('nav.privacy')}</TooltipContent>
            </Tooltip>
          </div>
        </div>
        {/* Always visible rather than portaled per page, so sign-in status shows
            everywhere; a page's write-gated action portals into the left side
            (see useAdminSlotContainer) so it's always on the same line. */}
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 pb-3 sm:px-6">
          <div ref={setAdminSlot} className="flex items-center gap-2" />
          <AuthBar />
        </div>
        {/* Pages portal the rest of their sticky toolbar here, inside the same
            centered column as the rows above, so it lines up with the content. */}
        <div ref={setSlot} className="mx-auto w-full max-w-6xl px-4 sm:px-6 empty:hidden" />
      </header>

      <AdminSlotContext value={adminSlot}>
        <SubHeaderContext value={slot}>
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">{children}</main>
        </SubHeaderContext>
      </AdminSlotContext>

      {/* Footer: the author's portfolio (left), the mascot (center), this
          project's source (right). A 3-column grid, not flex justify-between,
          so the mascot sits at the true horizontal center regardless of how the
          two side links' widths compare. Sticky to the viewport bottom,
          mirroring the header — same max-width and padding, so they line up —
          and driven by the same useHideOnScroll signal. */}
      <footer
        className={cn(
          'bg-background/90 sticky bottom-0 z-30 border-t backdrop-blur transition-transform duration-200',
          hidden && 'translate-y-full',
        )}
      >
        <div className="mx-auto grid w-full max-w-6xl grid-cols-3 items-center px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3 justify-self-start">
            <a
              href="https://www.leandroestrella.com/"
              target="_blank"
              rel="noreferrer"
              aria-label={t('nav.portfolio')}
              title={t('nav.portfolio')}
              className="opacity-70 transition-opacity hover:opacity-100"
            >
              <img
                src="https://www.leandroestrella.com/img/favicon.ico"
                alt=""
                className="size-6 rounded-sm"
              />
            </a>
          </div>
          {/* The mascot's own /about link + hover lightbox, suppressed via
              avatarHoverDisabled while something more important is on screen. */}
          <div className="relative justify-self-center">
            <Link
              to="/about"
              aria-label={t('nav.about')}
              title={t('nav.about')}
              onMouseEnter={() => setAvatarHovered(true)}
              onMouseLeave={() => setAvatarHovered(false)}
            >
              <Mascot footer className="w-8 sm:w-10" />
            </Link>
            {avatarHovered &&
              !avatarHoverDisabled &&
              createPortal(
                <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center">
                  <Mascot large className="w-64 max-w-[80vw] sm:w-80" />
                </div>,
                document.body,
              )}
          </div>
          <a
            href="https://github.com/leandroestrella/cibetti"
            target="_blank"
            rel="noreferrer"
            aria-label={t('nav.repo')}
            title={t('nav.repo')}
            className="text-muted-foreground hover:text-foreground justify-self-end opacity-80 transition hover:opacity-100"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" className="size-6 fill-current">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
            </svg>
          </a>
        </div>
      </footer>
    </div>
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
    <TooltipProvider delayDuration={200}>
      <Routes>
        {/* Cook mode replaces the app chrome entirely: full screen, its own timers. */}
        <Route path="/cook/:id" element={<Suspense fallback={<LoadingAvatar />}><CookPage /></Suspense>} />
        <Route path="*" element={<AppShell demo={demo} />} />
      </Routes>
    </TooltipProvider>
  )
}

function AppShell({ demo }: { demo: boolean }) {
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
