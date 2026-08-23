import { useTranslation } from 'react-i18next'
import { useBusy } from './BusyProvider'

/** One app-wide veil while a write is in flight. */
export function LoadingOverlay() {
  const { busy } = useBusy()
  const { t } = useTranslation()
  if (!busy) return null
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/60 backdrop-blur-[1px]"
      role="status"
      aria-live="polite"
    >
      <span className="rounded-full border bg-card px-4 py-2 text-sm text-muted-foreground shadow-sm">
        {t('common.loading')}
      </span>
    </div>
  )
}
