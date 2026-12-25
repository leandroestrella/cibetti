import { describe, expect, it } from 'vitest'
import i18n, { LANGUAGES } from '@/i18n'

const pages = import.meta.glob<string>('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true })
const asked = new Set<string>()
for (const [path, code] of Object.entries(pages)) {
  if (path.includes('.test.')) continue
  for (const [, key] of code.matchAll(/\bt\('([\w.]+)'/g)) if (key) asked.add(key)
}

/** Part of the strings are cibetti's and part are the ones every pomuku app shares: together they have to cover the pages. */
describe('translations', () => {
  it.each(LANGUAGES.map((l) => l.code))('has every string the pages ask for in %s', (lng) => {
    const has = (key: string) => typeof i18n.getResource(lng, 'translation', key) === 'string'
    expect(asked.size).toBeGreaterThan(200)
    expect([...asked].filter((key) => !has(key) && !has(`${key}_other`))).toEqual([])
  })

  it('has the same strings in every language', () => {
    const keys = (value: unknown, path = ''): string[] =>
      typeof value === 'object' && value ? Object.entries(value).flatMap(([k, v]) => keys(v, `${path}.${k}`)) : [path]
    const [en, ...rest] = LANGUAGES.map((l) => keys(i18n.getResourceBundle(l.code, 'translation')).sort())
    for (const other of rest) expect(other).toEqual(en)
  })
})
