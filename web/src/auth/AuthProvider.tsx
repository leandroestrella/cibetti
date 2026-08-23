import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react'
import { fetchMe } from '@/api/client'
import { hasBackend } from '@/config'
import type { Me } from '@/api/types'

/**
 * Who is using the app.
 *
 * Phase 1 only resolves `fetchMe()`, which in mock mode grants access so the
 * whole write half of the UI is reachable on a fresh clone with no Google
 * account. The Google Identity Services sign-in itself lands in Phase 3; this
 * shape is what it will fill in.
 */
export type AuthStatus = 'loading' | 'anonymous' | 'signed-in'

interface AuthValue {
  status: AuthStatus
  me: Me | null
  /** True when this user may read the kitchen and write anything at all. */
  authorized: boolean
  /** True when the app is running on fixtures rather than a real sheet. */
  demo: boolean
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading')
  const [me, setMe] = useState<Me | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetchMe()
      .then((result) => {
        if (cancelled) return
        setMe(result)
        setStatus(result.authorized ? 'signed-in' : 'anonymous')
      })
      .catch(() => {
        if (!cancelled) setStatus('anonymous')
      })
    return () => { cancelled = true }
  }, [])

  const value = useMemo<AuthValue>(
    () => ({ status, me, authorized: me?.authorized ?? false, demo: !hasBackend }),
    [status, me],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth(): AuthValue {
  const value = use(AuthContext)
  if (!value) throw new Error('useAuth must be used inside an AuthProvider')
  return value
}
