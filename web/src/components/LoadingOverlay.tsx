import { useBusy } from './BusyProvider'
import { LoadingAvatar } from './LoadingAvatar'

/**
 * One app-wide veil while a write is in flight: the loading mascot over the
 * whole viewport. It sits above dialogs (`z-[100]` against their `z-50`), so a
 * save started from inside an open dialog shows the same feedback.
 */
export function LoadingOverlay() {
  const { busy } = useBusy()
  if (!busy) return null
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-background/70 backdrop-blur-xs"
      role="status"
      aria-live="polite"
    >
      <LoadingAvatar />
    </div>
  )
}
