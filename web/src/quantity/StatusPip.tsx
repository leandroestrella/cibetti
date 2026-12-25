import { useTranslation } from 'react-i18next'
import { cn } from '@lndrstrll/pomuku-ui'
import type { MatchStatus } from '@/lib/compare'
import type { RecipeStatus } from '@/lib/matching'
import { LINE_STATUS, RECIPE_STATUS, reasonCopyKey } from '@/lib/status'

/**
 * A single ingredient line's verdict. Everything about how a status looks comes
 * from the tested map in `lib/status.ts`, never from a conditional here.
 */
export function LinePip({ status, reason }: { status: MatchStatus; reason?: string }) {
  const { t } = useTranslation()
  const tone = LINE_STATUS[status]
  const why = reason ? reasonCopyKey(reason) : ''
  return (
    <span
      className={cn('inline-flex items-center gap-1 text-xs whitespace-nowrap', tone.className)}
      title={why ? t(why) : t(tone.copyKey)}
    >
      <span aria-hidden>{tone.icon}</span>
      <span className="sr-only">{t(tone.copyKey)}</span>
    </span>
  )
}

/** The whole recipe's verdict, as a badge on a card or a header. */
export function RecipePip({ status, className }: { status: RecipeStatus; className?: string }) {
  const { t } = useTranslation()
  const tone = RECIPE_STATUS[status]
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium',
        tone.className,
        className,
      )}
    >
      <span aria-hidden>{tone.icon}</span>
      {t(tone.copyKey)}
    </span>
  )
}
