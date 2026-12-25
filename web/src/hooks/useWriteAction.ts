import { useWriteAction as useSharedWriteAction } from '@lndrstrll/pomuku-ui'

/**
 * What a save goes through (its own busy and error, plus the app-wide
 * overlay), from pomuku. The backend's errors are written for the reader, so
 * pages get the message, ready to show, rather than the error itself.
 */
export function useWriteAction() {
  const { run, busy, error } = useSharedWriteAction()
  return { run, busy, error: error === null ? null : error instanceof Error ? error.message : String(error) }
}
