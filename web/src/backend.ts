/**
 * The SPA's wiring to its backend: the client everything in `api/client.ts`
 * goes through, and who is signed in. With no backend configured there is no
 * client, and the app runs on the fixtures in `api/mock.ts` as a sample cook.
 */
import { createAuth } from '@lndrstrll/pomuku-auth'
import { createClient } from '@lndrstrll/pomuku-data'
import { config, hasBackend } from '@/config'
import i18n, { LANGUAGES } from '@/i18n'

/**
 * A photo is fetched and stored on another host, and an import waits for the
 * AI model, which alone can take tens of seconds: both get longer than the rest.
 */
const SLOW = /\/(image|import\/\w+)$/
const SLOW_TIMEOUT_MS = 120_000

const patientFetch: typeof fetch = (input, init) =>
  fetch(input, SLOW.test(String(input)) ? { ...init, signal: AbortSignal.timeout(SLOW_TIMEOUT_MS) } : init)

const client = createClient({
  baseUrl: hasBackend ? config.apiUrl : 'https://demo.invalid',
  app: 'cibetti',
  fetch: patientFetch,
  storage: hasBackend ? undefined : null,
  // A write changes more than the row it names (a check-off fills the pantry),
  // so nothing is answered from memory: a read after a write is always fresh.
  cacheMs: 0,
})

/** The backend's client; null in mock mode. */
export const real = hasBackend ? client : null

export const auth = createAuth({
  client,
  app: 'cibetti',
  demo: hasBackend ? undefined : { name: 'you', role: 'member' },
  onLanguage: openIn,
})

/** Opens the app in the account's language, unless a `?lng=` link asked for another. */
export function openIn(language: string): void {
  if (!LANGUAGES.some((l) => l.code === language) || new URLSearchParams(globalThis.location?.search ?? '').has('lng')) return
  if (language !== i18n.resolvedLanguage) void i18n.changeLanguage(language)
}

/** Runs when someone signs out, or their session ends. */
export function onSignOut(listener: () => void): void {
  let signedIn = false
  auth.subscribe(() => {
    const now = auth.getState().authorized
    if (signedIn && !now) listener()
    signedIn = now
  })
}

/** Tells the backend someone opened the app, so it looks at the spreadsheet if its last look is a few minutes old. */
export function visit(): void {
  real?.visit()
}

// Earlier versions kept Google's own ID token on the device, and copies of the
// data in another shape. Don't leave either lying around.
try {
  for (const key of Object.keys(localStorage)) {
    if (key === 'cibetti.idToken' || key === 'cibetti.account' || /^cibetti\.data\.(kitchen\.|recipe:)/.test(key)) localStorage.removeItem(key)
  }
} catch {
  // storage blocked, or none: there was nothing to remove
}
