// The app's tsconfig leaves node's types out on purpose, so this one test file
// reaches for node:fs untyped rather than widening every app file's globals.
// @ts-expect-error node built-in, untyped here
import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { UNITS_DOC_END, UNITS_DOC_START, unitsDocTable } from './unitsDoc'

const DOC = new URL('../../../docs/units.md', import.meta.url)

describe('docs/units.md', () => {
  it('lists exactly the units the app has (UPDATE_DOCS=1 npm test rewrites it)', () => {
    const doc: string = readFileSync(DOC, 'utf8')
    const start = doc.indexOf(UNITS_DOC_START)
    const end = doc.indexOf(UNITS_DOC_END)
    expect(start, 'the table markers are missing from docs/units.md').toBeGreaterThanOrEqual(0)
    const current = doc.slice(start, end + UNITS_DOC_END.length)
    if (import.meta.env.UPDATE_DOCS && current !== unitsDocTable()) {
      writeFileSync(DOC, doc.slice(0, start) + unitsDocTable() + doc.slice(end + UNITS_DOC_END.length))
      return
    }
    expect(current).toBe(unitsDocTable())
  })
})
