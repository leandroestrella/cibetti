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
 */

export const TOKEN_STORAGE_KEY = 'cibetti.idToken'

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
  } catch {
    // Nothing stored, nothing to remove.
  }
}
