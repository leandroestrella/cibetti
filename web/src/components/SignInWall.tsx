import { useTranslation } from 'react-i18next'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { Mascot } from '@/components/Mascot'

/**
 * Gated pages self-gate with this rather than redirecting, so a shared link
 * always resolves and the reader can see where they landed. Three states:
 * still checking, signed out, and signed in with an account that is not on the
 * Users tab. Signing in only happens from the header, top right, so there is
 * one sign-in button in the app, always in the same place.
 */
export function SignInWall() {
  const { t } = useTranslation()
  const { status, configured, signOut } = useAuth()

  if (status === 'loading') {
    return <p className="py-12 text-center text-sm text-muted-foreground">{t('common.loading')}</p>
  }

  const notAllowed = status === 'signed-in'

  return (
    <div className="mx-auto max-w-sm py-16 text-center">
      <Mascot className="mx-auto w-24" />
      <h2 className="mt-4 text-base font-medium">{t('auth.wallTitle')}</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {notAllowed ? t('auth.wallNotAllowed') : t('auth.wallBody')}
      </p>
      {configured && notAllowed && (
        <div className="mt-4">
          <Button variant="outline" size="sm" onClick={signOut}>{t('auth.signOut')}</Button>
        </div>
      )}
    </div>
  )
}
