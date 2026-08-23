import { useTranslation } from 'react-i18next'
import { useAuth } from './AuthProvider'

/**
 * Sign-in control for the header.
 *
 * Phase 1 has no Google Identity Services wiring yet, so this reports the state
 * the app is actually in rather than showing a button that cannot work. Phase 3
 * replaces the body with the real GIS button and the signed-in identity block,
 * exactly as in linkulino and georgie — the slot it occupies in the header is
 * already the right one.
 */
export function AuthBar() {
  const { t } = useTranslation()
  const { status, demo } = useAuth()

  if (demo) {
    return (
      <span className="text-muted-foreground text-xs">{t('auth.demo')}</span>
    )
  }

  if (status === 'loading') {
    return <span className="text-muted-foreground text-xs">{t('common.loading')}</span>
  }

  return <span className="text-muted-foreground hidden text-xs sm:inline">{t('auth.notConfigured')}</span>
}
