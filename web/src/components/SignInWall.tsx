import { useTranslation } from 'react-i18next'
import { useAuth } from '@/auth/AuthProvider'

/**
 * Gated pages self-gate with this rather than redirecting, so a shared recipe
 * link always resolves and the reader can see where they landed.
 */
export function SignInWall() {
  const { t } = useTranslation()
  const { status } = useAuth()

  if (status === 'loading') {
    return <p className="py-12 text-center text-sm text-muted-foreground">{t('common.loading')}</p>
  }

  return (
    <div className="py-16 text-center">
      <p className="text-3xl" aria-hidden>🦉</p>
      <p className="mt-3 text-sm text-muted-foreground">{t('app.tagline')}</p>
    </div>
  )
}
