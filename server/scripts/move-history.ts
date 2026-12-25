/**
 * Carries the activity log of the backend before this one, the sheet's
 * `History` tab, into the database.
 *
 * Besides keeping the household's activity, this is what stops an id from
 * being given twice: a new recipe takes the next number no recipe has ever
 * had, and a deleted recipe's number is only remembered by the log. Without
 * the old entries, a link shared years ago could open another dish.
 *
 *   node scripts/move-history.ts --sheet <id> --key <service-account.json> --out <file.sql>
 *   node scripts/move-history.ts --from <History.json> --out <file.sql>       from a copy move-sheet.ts kept
 *   npx wrangler d1 execute DB --remote -c <settings file> --file <file.sql>
 *
 * The old entries take the numbers below zero, before anything the database
 * logged itself, so it can run before or after the first import. Running it
 * again replaces what it brought.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import type { Cell, ServiceAccount } from '@lndrstrll/pomuku-server'
import { google } from './move-sheet.ts'

const HEADERS = ['Timestamp', 'Actor', 'Action', 'Entity', 'Entity ID', 'Label', 'Changes']

/** What the old log called each table. */
const TABLES: Record<string, string> = {
  recipe: 'recipes', ingredient: 'ingredients', product: 'products', pantry: 'pantry', grocery: 'grocery', plan: 'plan', list: 'terms', user: 'users',
}
/** The old log wrote this into the changes; the web app now adds it itself. */
const OVERWRITE = /^units could not be reconciled, old row replaced(; )?/

/** A text as SQL. A line break is written as its code, so that every entry stays on a line of its own. */
const quote = (value: string) =>
  `'${value.replace(/'/g, "''").replaceAll('\0', '').replace(/\r\n?|\n/g, "'||char(10)||'")}'`

export function planHistory(tab: Cell[][]): { sql: string; entries: number; deletedRecipes: string[]; notes: string[] } {
  const [header = [], ...lines] = tab
  const at = HEADERS.map((name) => header.findIndex((cell) => String(cell ?? '').trim() === name))
  if (at.includes(-1)) throw new Error(`the History tab has no ${HEADERS[at.indexOf(-1)]} column`)
  const notes: string[] = []
  const rows: string[][] = []
  for (const [index, line] of lines.entries()) {
    const [when, actor, action, entity, id, label, changes] = at.map((column) => String(line[column] ?? '').trim()) as [string, string, string, string, string, string, string]
    if (![when, actor, action, entity, id].some(Boolean)) continue
    const table = TABLES[entity]
    if (!table || !action || !id || Number.isNaN(Date.parse(when))) {
      notes.push(`History row ${index + 2} was left out: it isn't an entry this can read`)
      continue
    }
    rows.push([new Date(when).toISOString(), actor || 'someone', 'person', action, table, id, label || id, changes.replace(OVERWRITE, '')])
  }
  const insert = rows.map((row, index) =>
    `INSERT INTO history (seq, at, actor, actor_kind, action, entity, entity_id, label, changes) VALUES (${index - rows.length}, ${row.map(quote).join(', ')});`)
  return {
    sql: ['DELETE FROM history WHERE seq < 0;', ...insert, ''].join('\n'),
    entries: rows.length,
    deletedRecipes: [...new Set(rows.filter((row) => row[3] === 'delete' && row[4] === 'recipes').map((row) => row[5]!))],
    notes,
  }
}

async function main() {
  const args = process.argv.slice(2)
  const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
  const [sheet, key, from, out] = [option('--sheet'), option('--key'), option('--from'), option('--out')]
  if (!out || !(from || (sheet && key))) {
    console.error('usage: node scripts/move-history.ts (--sheet <id> --key <service-account.json> | --from <History.json>) --out <file.sql>')
    process.exit(1)
  }
  let tab: Cell[][]
  if (from) tab = JSON.parse(readFileSync(from, 'utf8')) as Cell[][]
  else {
    const call = await google(JSON.parse(readFileSync(key!, 'utf8')) as ServiceAccount)
    tab = (await call<{ values?: Cell[][] }>(`https://sheets.googleapis.com/v4/spreadsheets/${sheet}/values/History`)).values ?? []
  }
  const plan = planHistory(tab)
  writeFileSync(out, plan.sql)
  console.log(`${plan.entries} entries written to ${out}`)
  console.log(plan.deletedRecipes.length ? `deleted recipes whose numbers stay taken: ${plan.deletedRecipes.join(', ')}` : 'no recipe was ever deleted')
  for (const note of plan.notes) console.log(`  - ${note}`)
}

if (import.meta.main) await main()
