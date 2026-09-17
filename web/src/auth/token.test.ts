import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeJwt, forgetToken, readAccount, readStoredToken, storeAccount, storeToken, TOKEN_STORAGE_KEY, tokenUnusable } from './token'

const NOW = Date.UTC(2026, 8, 16, 10, 0, 0)

/** A JWT-shaped string with the given payload (unsigned: the client never verifies). */
function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${b64({ alg: 'none' })}.${b64(payload)}.sig`
}

let store: Map<string, string>

beforeEach(() => {
  store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  })
})

afterEach(() => { vi.unstubAllGlobals() })

describe('the remembered token', () => {
  it('decodes a payload, including non-ASCII names', () => {
    expect(decodeJwt(jwt({ name: 'Leandro Estrella Muñoz', exp: 1 }))).toEqual({ name: 'Leandro Estrella Muñoz', exp: 1 })
  })

  it('treats a token expiring within a minute as already expired', () => {
    const exp = (ms: number) => jwt({ exp: Math.floor((NOW + ms) / 1000) })
    expect(tokenUnusable(exp(10 * 60_000), NOW)).toBe(false)
    expect(tokenUnusable(exp(59_000), NOW)).toBe(true)
    expect(tokenUnusable(exp(-1_000), NOW)).toBe(true)
    expect(tokenUnusable(jwt({}), NOW)).toBe(true)
    expect(tokenUnusable('not a token', NOW)).toBe(true)
  })

  it('restores a usable token and bins an unusable one', () => {
    const good = jwt({ exp: Math.floor(NOW / 1000) + 3600 })
    storeToken(good)
    expect(store.get(TOKEN_STORAGE_KEY)).toBe(good)
    expect(readStoredToken(NOW)).toBe(good)

    storeToken(jwt({ exp: Math.floor(NOW / 1000) + 30 }))
    expect(readStoredToken(NOW)).toBeNull()
    expect(store.has(TOKEN_STORAGE_KEY)).toBe(false)
  })

  it('forgets on sign-out', () => {
    storeToken(jwt({ exp: Math.floor(NOW / 1000) + 3600 }))
    forgetToken()
    expect(readStoredToken(NOW)).toBeNull()
  })

  it('treats blocked storage as no session instead of throwing', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
      removeItem: () => { throw new Error('blocked') },
    })
    expect(readStoredToken(NOW)).toBeNull()
    expect(() => storeToken('x')).not.toThrow()
    expect(() => forgetToken()).not.toThrow()
  })
})

describe('the remembered account', () => {
  const exp = Math.floor(NOW / 1000) + 3600

  it('is returned only for a token of the same account', () => {
    storeAccount(jwt({ sub: 'u1', exp }), { name: 'Leandro', language: 'it' })
    expect(readAccount(jwt({ sub: 'u1', exp: exp + 60 }))).toEqual({ name: 'Leandro', language: 'it' })
    expect(readAccount(jwt({ sub: 'u2', exp }))).toBeNull()
    expect(readAccount('not a token')).toBeNull()
  })

  it('is forgotten with the token', () => {
    const token = jwt({ sub: 'u1', exp })
    storeToken(token)
    storeAccount(token, { name: 'Leandro', language: 'it' })
    forgetToken()
    expect(readAccount(token)).toBeNull()
  })
})
