import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useLarder } from './LarderProvider'

/**
 * What a kitchen page shows before the kitchen has been read: "one moment", or,
 * when the read failed, that it failed and a way to try again. Never the page's
 * own empty state, which would claim the pantry or the list is empty.
 */
export function LarderPending() {
  const { t } = useTranslation()
  const { error, loading, reload } = useLarder()
  if (!error || loading) {
    return <p className="py-12 text-center text-sm text-muted-foreground">{t('common.loading')}</p>
  }
  return (
    <div className="py-12 text-center">
      <p className="text-sm text-muted-foreground">{t('common.loadFailed')}</p>
      <Button className="mt-3" variant="outline" size="sm" onClick={() => void reload()}>{t('common.retry')}</Button>
    </div>
  )
}
