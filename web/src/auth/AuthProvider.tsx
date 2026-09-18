import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { clearReadCache, fetchMe, saveLanguage as postLanguage, setIdTokenProvider, TransientApiError } from '@/api/client'
import { config, hasBackend } from '@/config'
import i18n, { LANGUAGES } from '@/i18n'
import type { LangCode } from '@/lib/parse'
import { decodeJwt, forgetToken, readAccount, readStoredToken, storeAccount, storeToken } from './token'

/**
 * Who is using the app.
 *
 *  - **mock mode** (no backend URL): no Google at all; the demo user is
 *    authorized so every write in the UI can be tried on the fixtures.
 *  - **backend mode**: recipes are public, so a visitor starts `anonymous` and
 *    browses freely. Google Identity Services is NOT loaded on page load —
 *    loading the script contacts Google and `initialize()` sets its `g_state`
 *    cookie, for visitors who never sign in. It loads only when someone clicks
 *    "sign in" (`startSignIn`).
 *  - a remembered token (see token.ts) is replayed to the backend on load
 *    without touching Google; if the backend refuses it, the visitor silently
 *    drops to signed-out. When the backend already authorized that account on
 *    this device, the app opens signed in straight away and the check runs in
 *    the background, so the kitchen copy kept on the device shows at once.
 *
 * `status` is `signed-in` for anyone Google vouched for; `authorized` says
 * whether the backend found them on the Users tab. Gated pages use both to pick
 * between the kitchen, the sign-in prompt and the "not on the list" wall.
 */
export type AuthStatus = 'loading' | 'anonymous' | 'signed-in'

interface AuthValue {
  status: AuthStatus
  /** The name from the Users tab (or Google, before the backend answers). */
  name: string
  /** Google profile picture, when there is one. */
  picture: string
  /** True when this user may read the kitchen and write anything at all. */
  authorized: boolean
  /** The interface language saved on the account, or '' to follow the browser. */
  language: LangCode | ''
  /** Saves that choice on the account and switches the app over to it. */
  setLanguage: (language: LangCode | '') => Promise<void>
  /** True when the app is running on fixtures rather than a real sheet. */
  demo: boolean
  /** Whether Google sign-in can work here (a client id is configured). */
  configured: boolean
  googleReady: boolean
  googleLoading: boolean
  error: string | null
  startSignIn: () => void
  signOut: () => void
  renderButton: (el: HTMLElement | null) => void
}

const AuthContext = createContext<AuthValue | null>(null)

const GSI_SRC = 'https://accounts.google.com/gsi/client'

/**
 * `loading` must never outlive a real request: above a read's worst case in the
 * client (three 45 s attempts with pauses between), so a slow but legitimate
 * restore on a cold backend is not cut short.
 */
const LOADING_BACKSTOP_MS = 150_000

/** Loads the Google Identity Services script once. */
function loadGsi(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve()
    const fail = () => reject(new Error('failed to load Google sign-in'))
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SRC}"]`)
    if (existing) {
      existing.addEventListener('load', () => resolve())
      existing.addEventListener('error', fail)
      return
    }
    const script = document.createElement('script')
    script.src = GSI_SRC
    script.async = true
    script.onload = () => resolve()
    script.onerror = fail
    document.head.appendChild(script)
  })
}

/** Follow the language saved on the Users tab, unless a `?lng=` link asked for one. */
function applyServerLanguage(language: string): void {
  if (!language || new URLSearchParams(window.location.search).has('lng')) return
  if (!LANGUAGES.some((l) => l.code === language)) return
  if (language !== i18n.resolvedLanguage) void i18n.changeLanguage(language)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const configured = hasBackend && config.googleClientId.length > 0
  const tokenRef = useRef<string | null>(null)
  const gsiStartedRef = useRef(false)

  // Read once: a remembered token to replay, or none.
  const [storedToken] = useState(() => (configured ? readStoredToken() : null))
  const [status, setStatus] = useState<AuthStatus>(() => {
    if (!hasBackend) return 'loading'
    return storedToken ? 'loading' : 'anonymous'
  })
  const [name, setName] = useState('')
  const [picture, setPicture] = useState('')
  const [authorized, setAuthorized] = useState(false)
  const [language, setLanguageState] = useState<LangCode | ''>('')
  const [googleReady, setGoogleReady] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Every gated request carries the current token.
  useEffect(() => {
    setIdTokenProvider(() => tokenRef.current)
  }, [])

  /** `keepToken` leaves a remembered sign-in for the next load to try again. */
  const dropToAnonymous = useCallback((keepToken = false) => {
    tokenRef.current = null
    if (!keepToken) forgetToken()
    clearReadCache()
    setName('')
    setPicture('')
    setAuthorized(false)
    setLanguageState('')
    setStatus('anonymous')
  }, [])

  /** `restored` marks a token replayed from storage: its failure is silent. */
  const handleCredential = useCallback(async (credential: string, restored: boolean) => {
    tokenRef.current = credential
    const remembered = restored ? readAccount(credential) : null
    try {
      const claims = decodeJwt(credential)
      setName(remembered?.name || String(claims.given_name ?? claims.name ?? ''))
      setPicture(String(claims.picture ?? ''))
      if (remembered) {
        applyServerLanguage(remembered.language)
        setLanguageState(remembered.language as LangCode | '')
        setAuthorized(true)
        setStatus('signed-in')
      }
      const me = await fetchMe()
      if (restored && !me.authorized) {
        dropToAnonymous()
        return
      }
      if (me.authorized) {
        storeToken(credential)
        storeAccount(credential, { name: me.name, language: me.language })
        if (me.name) setName(me.name)
        applyServerLanguage(me.language)
        setLanguageState(me.language)
      } else {
        forgetToken()
      }
      setAuthorized(me.authorized)
      setError(null)
      setStatus('signed-in')
    } catch (err) {
      // The backend never answered (not a refusal): a remembered token is still
      // good, so keep it for the next load rather than signing the person out.
      // An account the backend authorized before stays signed in meanwhile.
      if (remembered && err instanceof TransientApiError) return
      dropToAnonymous(restored && err instanceof TransientApiError)
      if (!restored) setError(String(err))
    }
  }, [dropToAnonymous])

  // Mock mode: no Google, the demo user may do everything.
  useEffect(() => {
    if (hasBackend) return
    let cancelled = false
    void fetchMe().then((me) => {
      if (cancelled) return
      setName(me.name)
      setAuthorized(me.authorized)
      setLanguageState(me.language)
      setStatus('signed-in')
    })
    return () => { cancelled = true }
  }, [])

  // Backend mode: replay a remembered token. Both dependencies are stable, so
  // this runs once; later credentials arrive through Google's callback.
  useEffect(() => {
    if (storedToken) void handleCredential(storedToken, true)
  }, [storedToken, handleCredential])

  // Backstop: whatever goes wrong, `loading` cannot hang the app.
  useEffect(() => {
    if (status !== 'loading' || !hasBackend) return
    const id = setTimeout(() => dropToAnonymous(true), LOADING_BACKSTOP_MS)
    return () => clearTimeout(id)
  }, [status, dropToAnonymous])

  const startSignIn = useCallback(() => {
    if (!configured || gsiStartedRef.current) return
    gsiStartedRef.current = true
    setGoogleLoading(true)
    setError(null)
    loadGsi()
      .then(() => {
        if (!window.google) throw new Error('failed to load Google sign-in')
        window.google.accounts.id.initialize({
          client_id: config.googleClientId,
          callback: (resp) => void handleCredential(resp.credential, false),
          auto_select: false,
          cancel_on_tap_outside: true,
        })
        setGoogleReady(true)
      })
      .catch((err: unknown) => {
        gsiStartedRef.current = false
        setError(String(err))
      })
      .finally(() => setGoogleLoading(false))
  }, [configured, handleCredential])

  /**
   * The account's own language: saved on the Users tab, so it is what the app
   * opens in on the next device too, and applied here at once. The remembered
   * account is updated in the same breath, or the next restore would show the
   * old language for as long as the backend takes to answer.
   */
  const setLanguage = useCallback(async (next: LangCode | '') => {
    const me = await postLanguage(next)
    setLanguageState(me.language)
    const token = tokenRef.current
    if (token) storeAccount(token, { name: me.name || name, language: me.language })
    if (me.language && me.language !== i18n.resolvedLanguage) await i18n.changeLanguage(me.language)
  }, [name])

  const signOut = useCallback(() => {
    window.google?.accounts.id.disableAutoSelect()
    setError(null)
    dropToAnonymous(false)
  }, [dropToAnonymous])

  const renderButton = useCallback((el: HTMLElement | null) => {
    if (el && window.google) {
      el.innerHTML = ''
      window.google.accounts.id.renderButton(el, { theme: 'outline', size: 'medium', shape: 'pill' })
    }
  }, [])

  const value = useMemo<AuthValue>(() => ({
    status, name, picture, authorized, language, setLanguage, demo: !hasBackend, configured,
    googleReady, googleLoading, error, startSignIn, signOut, renderButton,
  }), [status, name, picture, authorized, language, setLanguage, configured, googleReady, googleLoading, error, startSignIn, signOut, renderButton])

  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth(): AuthValue {
  const value = use(AuthContext)
  if (!value) throw new Error('useAuth must be used inside an AuthProvider')
  return value
}
