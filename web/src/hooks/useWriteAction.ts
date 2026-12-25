import { useCallback, useState } from 'react'
import { useBusy } from '@/components/BusyProvider'

/**
 * One place for the write lifecycle: local busy + error, plus the global
 * ref-counted overlay, so no page reimplements it and none of them forget the
 * `finally`.
 */
export function useWriteAction() {
  const global = useBusy()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(async <T,>(fn: () => Promise<T>, after?: (result: T) => void): Promise<boolean> => {
    setBusy(true)
    setError(null)
    global.begin()
    try {
      const result = await fn()
      after?.(result)
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return false
    } finally {
      setBusy(false)
      global.end()
    }
  }, [global])

  return { run, busy, error }
}
