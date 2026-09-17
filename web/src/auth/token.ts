/**
 * The remembered sign-in: a Google ID token kept in `localStorage` so a refresh
 * or a new tab stays signed in.
 *
 * Rules the session follows:
 *  - the token is written only after the backend confirmed this person is on
 *    the allowlist, and removed on sign-out or on any rejection;
 *  - a token that expires within the next minute counts as already expired,
 *    so a restore never succeeds only for the next request to be refused;
 *  - anything unreadable (storage blocked, a mangled token) is treated as "no
 *    session", never as an error.
 *
 * Next to the token sits what the backend last said about that account (its
 * name and language). A restore whose token belongs to the same account opens
 * signed in at once and checks with the backend in the background, since a
 * backend answer can take many seconds.
 */

export const TOKEN_STORAGE_KEY = 'cibetti.idToken'
export const ACCOUNT_STORAGE_KEY = 'cibetti.account'

/** A token must outlive this margin to be worth restoring. */
const EXPIRY_MARGIN_MS = 60_000

/** Decodes a JWT payload without verifying it — display and expiry only; the backend verifies. */
export function decodeJwt(token: string): Record<string, unknown> {
  const part = token.split('.')[1] ?? ''
  const base64 = part.replace(/-/g, '+').replace(/_/g, '/')
  const json = decodeURIComponent(
    atob(base64)
      .split('')
      .map((ch) => '%' + ch.charCodeAt(0).toString(16).padStart(2, '0'))
      .join(''),
  )
  return JSON.parse(json) as Record<string, unknown>
}

/** True when the token is malformed, has no expiry, or expires within a minute of `now`. */
export function tokenUnusable(token: string, now = Date.now()): boolean {
  try {
    const exp = Number(decodeJwt(token).exp ?? 0)
    return !exp || exp * 1000 <= now + EXPIRY_MARGIN_MS
  } catch {
    return true
  }
}

/** The stored token if it is still usable; an unusable one is removed. */
export function readStoredToken(now = Date.now()): string | null {
  try {
    const stored = localStorage.getItem(TOKEN_STORAGE_KEY)
    if (!stored) return null
    if (tokenUnusable(stored, now)) {
      localStorage.removeItem(TOKEN_STORAGE_KEY)
      return null
    }
    return stored
  } catch {
    return null
  }
}

export function storeToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token)
  } catch {
    // Storage blocked: the session just won't survive a refresh.
  }
}

export function forgetToken(): void {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY)
    localStorage.removeItem(ACCOUNT_STORAGE_KEY)
  } catch {
    // Nothing stored, nothing to remove.
  }
}

/** What the backend confirmed about an account, kept for the next restore. */
export interface RememberedAccount {
  name: string
  language: string
}

function subjectOf(token: string): string {
  try {
    const sub = decodeJwt(token).sub
    return typeof sub === 'string' ? sub : ''
  } catch {
    return ''
  }
}

/** Remember that the backend authorized the account this token belongs to. */
export function storeAccount(token: string, account: RememberedAccount): void {
  const sub = subjectOf(token)
  if (!sub) return
  try {
    localStorage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify({ sub, ...account }))
  } catch {
    // Storage blocked: the next restore just waits for the backend.
  }
}

/** The remembered account, only when it is the one this token belongs to. */
export function readAccount(token: string): RememberedAccount | null {
  const sub = subjectOf(token)
  if (!sub) return null
  try {
    const stored = JSON.parse(localStorage.getItem(ACCOUNT_STORAGE_KEY) ?? 'null') as ({ sub?: unknown } & RememberedAccount) | null
    if (!stored || stored.sub !== sub) return null
    return { name: String(stored.name ?? ''), language: String(stored.language ?? '') }
  } catch {
    return null
  }
}
