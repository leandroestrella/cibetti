import { useTranslation } from 'react-i18next'
import { GoogleButton } from '@/auth/AuthBar'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { Mascot } from '@/components/Mascot'

/**
 * Gated pages self-gate with this rather than redirecting, so a shared link
 * always resolves and the reader can see where they landed. Three states:
 * still checking, signed out (offer sign-in), and signed in with an account
 * that is not on the Users tab.
 */
export function SignInWall() {
  const { t } = useTranslation()
  const { status, configured, googleReady, googleLoading, startSignIn, signOut } = useAuth()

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
      {configured && (
        <div className="mt-4">
          {notAllowed ? (
            <Button variant="outline" size="sm" onClick={signOut}>{t('auth.signOut')}</Button>
          ) : googleReady ? (
            <div className="flex justify-center"><GoogleButton /></div>
          ) : (
            <Button variant="outline" size="sm" onClick={startSignIn} disabled={googleLoading}>
              {googleLoading ? t('auth.signingIn') : t('auth.signIn')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
