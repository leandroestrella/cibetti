/**
 * Turning the repo's READMEs into the About page. The READMEs are written for
 * GitHub, so a few things need adjusting to read right inside the app.
 */

/** Where repo-relative links in the README point once they're outside the repo. */
export const REPO_URL = 'https://github.com/leandroestrella/cibetti'

/**
 * Drops the README's own language line ("🇬🇧 English · 🇮🇹 Italiano · …"): the
 * app has its own language switcher, and those links would leave the page.
 */
export function readmeForApp(markdown: string): string {
  return markdown
    .split('\n')
    .filter((line) => !/\]\(README(\.[a-z]{2})?\.md\)/.test(line))
    .join('\n')
}

/**
 * Where a README link goes from inside the app: external links as they are,
 * repo files (`docs/units.md`, `LICENSE`) to their page on GitHub. In-page
 * anchors stay anchors.
 */
export function readmeHref(href: string | undefined): { href: string; external: boolean } | null {
  if (!href) return null
  if (/^(https?:)?\/\//i.test(href) || href.startsWith('mailto:')) return { href, external: true }
  if (href.startsWith('#')) return { href, external: false }
  const path = href.replace(/^\.?\//, '')
  return { href: `${REPO_URL}/blob/master/${path}`, external: true }
}

/** README images live under `assets/`; the app serves the same files from its root. */
export function readmeImageSrc(src: string | undefined): string | undefined {
  return src?.replace(/^\.?\/?assets\//, '/')
}
