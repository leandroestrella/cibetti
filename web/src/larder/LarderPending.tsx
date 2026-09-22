import { useTranslation } from 'react-i18next'
import { GlyphButton } from '@/components/GlyphButton'
import { useLarder } from './LarderProvider'
import { LoadingAvatar } from '@/components/LoadingAvatar'

/**
 * What a kitchen page shows before the kitchen has been read: "one moment", or,
 * when the read failed, that it failed and a way to try again. Never the page's
 * own empty state, which would claim the pantry or the list is empty.
 */
export function LarderPending() {
  const { t } = useTranslation()
  const { error, loading, reload } = useLarder()
  if (!error || loading) {
    return <LoadingAvatar />
  }
  return (
    <div className="py-12 text-center">
      <p className="text-sm text-muted-foreground">{t('common.loadFailed')}</p>
      <div className="mt-3"><GlyphButton variant="outline" size="sm" onClick={() => void reload()} glyph="🔄" label={t('common.retry')} /></div>
    </div>
  )
}
