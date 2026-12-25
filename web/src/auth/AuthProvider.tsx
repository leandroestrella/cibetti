import { useCallback, type ReactNode } from 'react'
import { AuthProvider as SessionProvider, useAuth as useSession, type AuthValue as SessionValue } from '@lndrstrll/pomuku-auth'
import { auth, openIn } from '@/backend'
import { config, hasBackend } from '@/config'
import type { LangCode } from '@/lib/parse'

/**
 * Who is using the app. The sign-in itself lives in pomuku's auth package:
 * Google vouches for a person once, the backend trades Google's ID token for a
 * session, and the next visit opens signed in at once. Google's script loads
 * only when someone clicks "sign in". This file shapes it for cibetti's pages.
 *
 * Recipes are public, so a visitor starts `anonymous` and browses freely.
 * `status` is `signed-in` for anyone Google vouched for; `authorized` says
 * whether the backend found them on the Users tab. Gated pages use both to pick
 * between the kitchen, the sign-in prompt and the "not on the list" wall. With
 * no backend the app runs as a sample cook who may do everything.
 */
interface AuthValue extends Omit<SessionValue, 'language' | 'setLanguage'> {
  /** The interface language saved on the account, or '' to follow the browser. */
  language: LangCode | ''
  /** Saves that choice on the account and switches the app over to it. */
  setLanguage: (language: LangCode | '') => Promise<void>
}

export function AuthProvider({ children }: { children: ReactNode }) {
  return <SessionProvider auth={auth} googleClientId={hasBackend ? config.googleClientId : undefined}>{children}</SessionProvider>
}

export function useAuth(): AuthValue {
  const session = useSession()
  const saveLanguage = session.setLanguage
  const setLanguage = useCallback(async (language: LangCode | '') => {
    await saveLanguage(language)
    openIn(language)
  }, [saveLanguage])
  return { ...session, language: session.language as LangCode | '', setLanguage }
}
