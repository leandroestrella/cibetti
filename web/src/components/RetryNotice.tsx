import { useTranslation } from 'react-i18next'
import { GlyphButton } from '@/components/GlyphButton'

/**
 * Shown when a read can't reach the backend — a cold Apps Script can time out
 * even after the client's retries. Distinct from an empty or not-found state:
 * the data may well be there, so it offers another try rather than implying
 * nothing exists.
 */
export function RetryNotice({ onRetry, message }: { onRetry: () => void; message?: string }) {
  const { t } = useTranslation()
  return (
    <div className="py-12 text-center">
      <p className="text-sm text-muted-foreground">{message ?? t('common.loadFailed')}</p>
      <div className="mt-3">
        <GlyphButton variant="outline" size="sm" onClick={onRetry} glyph="🔄" label={t('common.retry')} />
      </div>
    </div>
  )
}
