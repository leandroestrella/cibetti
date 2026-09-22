import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { GlyphButton } from '@/components/GlyphButton'
import { useAuth } from './AuthProvider'

/**
 * Renders Google's own button and clears it on unmount. Keeping it in its own
 * component (with a `key` per AuthBar branch) makes sure the button Google
 * injects is discarded after sign-in instead of lingering in a reused node.
 */
export function GoogleButton() {
  const { renderButton } = useAuth()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    renderButton(el)
    return () => {
      if (el) el.innerHTML = ''
    }
  }, [renderButton])
  return <div ref={ref} />
}

/**
 * Sign-in control for the header. A plain "sign in" button until the visitor
 * clicks it (Google's script loads only then), Google's button once it is
 * ready, and the identity block once signed in. Cosmetic only: the backend
 * checks every gated request itself.
 */
export function AuthBar() {
  const { t } = useTranslation()
  const { status, name, picture, authorized, demo, configured, googleReady, googleLoading, error, startSignIn, signOut } = useAuth()

  if (demo) return <span className="text-muted-foreground text-xs">{t('auth.demo')}</span>
  if (!configured) return <span className="text-muted-foreground hidden text-xs sm:inline">{t('auth.notConfigured')}</span>
  if (status === 'loading') return <span className="text-muted-foreground text-xs">{t('common.loading')}</span>

  if (status === 'signed-in') {
    return (
      <div key="signed-in" className="flex min-w-0 items-center gap-2">
        <div className="min-w-0 text-right leading-tight">
          {/* On phones the picture stands for the name, which stays for screen readers. */}
          <div className={`truncate text-sm ${picture ? 'sr-only sm:not-sr-only' : ''}`}>{name}</div>
          {!authorized && <div className="text-muted-foreground text-xs">{t('auth.notAuthorized')}</div>}
        </div>
        {picture && (
          <img src={picture} alt="" title={name} className="size-7 shrink-0 rounded-full" referrerPolicy="no-referrer" />
        )}
        <GlyphButton variant="outline" size="sm" className="shrink-0" onClick={signOut} glyph="🚪" label={t('auth.signOut')} />
      </div>
    )
  }

  return (
    <div key="anonymous" className="flex min-w-0 flex-col items-end gap-1">
      {googleReady ? (
        <GoogleButton />
      ) : (
        <Button variant="outline" size="sm" className="shrink-0" onClick={startSignIn} disabled={googleLoading}>
          {googleLoading ? t('auth.signingIn') : t('auth.signIn')}
        </Button>
      )}
      {error && <span className="text-destructive text-xs">{t('auth.restoreFailed')}</span>}
    </div>
  )
}
