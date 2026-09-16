import { describe, expect, it } from 'vitest'
import readmeEn from '../../../README.md?raw'
import readmeIt from '../../../README.it.md?raw'
import readmeEs from '../../../README.es.md?raw'
import { readmeForApp, readmeHref, readmeImageSrc, REPO_URL } from './readme'

describe('the README as the About page', () => {
  it('drops the language line in every language, and nothing else', () => {
    for (const md of [readmeEn, readmeIt, readmeEs]) {
      const out = readmeForApp(md)
      expect(out).not.toMatch(/README\.(it|es)\.md\)/)
      expect(out.split('\n').length).toBe(md.split('\n').length - 1)
      expect(out).toContain('# cibetti')
    }
  })

  it('sends repo files to GitHub and leaves the rest alone', () => {
    expect(readmeHref('docs/units.md')).toEqual({ href: `${REPO_URL}/blob/master/docs/units.md`, external: true })
    expect(readmeHref('LICENSE')).toEqual({ href: `${REPO_URL}/blob/master/LICENSE`, external: true })
    expect(readmeHref('https://vitejs.dev/')).toEqual({ href: 'https://vitejs.dev/', external: true })
    expect(readmeHref('#features')).toEqual({ href: '#features', external: false })
    expect(readmeHref(undefined)).toBeNull()
  })

  it('serves README images from the app root', () => {
    expect(readmeImageSrc('assets/cibetti.gif')).toBe('/cibetti.gif')
    expect(readmeImageSrc('https://example.com/a.png')).toBe('https://example.com/a.png')
  })

  it('every image the READMEs use is shipped with the app', () => {
    const shipped = Object.keys(import.meta.glob('../../public/*', { query: '?url' })).map((p) => p.replace('../../public', ''))
    for (const md of [readmeEn, readmeIt, readmeEs]) {
      for (const [, src] of md.matchAll(/src="([^"]+)"/g)) expect(shipped, src).toContain(readmeImageSrc(src))
    }
  })
})
