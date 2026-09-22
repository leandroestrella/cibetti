import { useTranslation } from 'react-i18next'
import { LoadingDots } from '@/components/LoadingDots'
import { Mascot } from '@/components/Mascot'
import { useCountAsLoadingAvatar } from '@/hooks/useLoadingAvatarShown'

/**
 * The shared "loading" visual: the mascot with a speech bubble above it (a
 * bordered box plus a CSS two-triangle tail, which — unlike a rotated bordered
 * square — leaves a clean rim at the tip). Used wherever a page is waiting on
 * data or a save instead of a plain skeleton or a line of text. The mascot is
 * the animated gif at lightbox size, as georgie and linkulino show it.
 * While one is on screen the footer mascot's hover lightbox stays shut, so
 * there's never a second large mascot on top of it.
 */
export function LoadingAvatar() {
  const { t } = useTranslation()
  useCountAsLoadingAvatar()

  return (
    <div className="flex flex-col items-center gap-6 py-8 text-center">
      <div className="relative inline-block rounded-2xl border-2 border-black bg-white px-4 py-2 text-sm font-bold text-black shadow-md">
        {t('common.loading')}
        <LoadingDots />
        <div className="absolute top-full left-1/2 -mt-px -translate-x-1/2">
          <div className="h-0 w-0 border-x-[11px] border-t-[13px] border-x-transparent border-t-black" />
          <div className="absolute top-0 left-1/2 h-0 w-0 -translate-x-1/2 border-x-[9px] border-t-[11px] border-x-transparent border-t-white" />
        </div>
      </div>
      <Mascot large className="w-64 max-w-[80vw] sm:w-80" />
    </div>
  )
}
