/**
 * Bookmarks: recipes that live on another site. cibetti keeps the link, a
 * title and whatever else you want to remember, but no ingredients or steps,
 * so a bookmark is never matched against the pantry, suggested or planned.
 */
import type { RecipeCard } from '@/api/types'

/** A link the backend accepts for a bookmark: http or https, with a dotted host. */
export function isWebUrl(url: string): boolean {
  return /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url.trim())
}

/** The site a link points at, without `www.`: `giallozafferano.it`. '' when it isn't a link. */
export function siteOf(url: string): string {
  try {
    return new URL(url.trim()).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * A title guessed from the link's last path segment, when it reads like words:
 * `/ricetta/Pasta-alla-Norma.html` → `pasta alla norma`. '' when it doesn't.
 */
export function titleFromUrl(url: string): string {
  let path: string
  try {
    path = new URL(url.trim()).pathname
  } catch {
    return ''
  }
  const last = path.split('/').filter(Boolean).at(-1) ?? ''
  let words: string
  try {
    words = decodeURIComponent(last)
  } catch {
    words = last
  }
  words = words.replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_+]+/g, ' ').trim()
  // Ids and hashes ("a8f3c2", "12345") aren't titles.
  if (!/\p{L}{3,}/u.test(words) || !/\s/.test(words)) return ''
  return words.toLowerCase()
}

/** A link reduced to what makes two links the same page: no scheme, `www.`, fragment or trailing slash. */
export function urlKey(url: string): string {
  const s = url.trim()
  if (!s) return ''
  try {
    const u = new URL(s)
    return (u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '') + u.search).toLowerCase()
  } catch {
    return s.toLowerCase()
  }
}

/** The other recipe or bookmark already saved with this link, if any. */
export function sameLink(url: string, cards: RecipeCard[], selfId: string): RecipeCard | null {
  const key = urlKey(url)
  if (!key) return null
  return cards.find((c) => c.id !== selfId && urlKey(c.sourceUrl) === key) ?? null
}
