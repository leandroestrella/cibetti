/**
 * The unit table in docs/units.md, rendered from the code it documents, so the
 * doc can't describe a unit the app doesn't have. unitsDoc.test.ts fails when
 * the two drift, and rewrites the doc when run with UPDATE_DOCS=1.
 */
import { LANG_CODES, SYMBOL_ALIASES, UNIT_ALIASES } from './parse'
import { UNITS, UNIT_CODES, type UnitCode } from './units'

export const UNITS_DOC_START = '<!-- unit table: generated from web/src/lib/units.ts and parse.ts -->'
export const UNITS_DOC_END = '<!-- end of unit table -->'

/** A base-unit amount without float noise: 28.349523125 → 28.35. */
function baseText(code: UnitCode): string {
  const { family, base } = UNITS[code]
  if (base === null) return '—'
  const unit = family === 'mass' ? 'g' : family === 'volume' ? 'ml' : 'pcs'
  return `${Number(base.toFixed(3))} ${unit}`
}

/** Every way the parser accepts a unit, symbols first, then per language. */
function aliasesOf(code: UnitCode): string {
  const words = Object.entries(SYMBOL_ALIASES).filter(([, u]) => u === code).map(([a]) => a)
  for (const lang of LANG_CODES) {
    const own = Object.entries(UNIT_ALIASES[lang]).filter(([, u]) => u === code).map(([a]) => a)
    if (own.length) words.push(...own.map((a) => `${a} (${lang})`))
  }
  return words.map((w) => `\`${w}\``).join(', ')
}

/** The markdown table, between its markers. */
export function unitsDocTable(): string {
  const rows = UNIT_CODES.map((code) => `| \`${code}\` | ${UNITS[code].family} | ${baseText(code)} | ${aliasesOf(code)} |`)
  return [UNITS_DOC_START, '', '| code | family | one is | typed as |', '| --- | --- | --- | --- |', ...rows, '', UNITS_DOC_END].join('\n')
}
