/**
 * Gets a kitchen spreadsheet from before this backend ready for its sync:
 *
 *   - an `ID` column, filled in, on the four tabs that had none
 *     (RecipeIngredients, RecipeSteps, Pantry, MealPlan)
 *   - a `Role` column on Users
 *   - a `Terms` tab, one term a row, from the columns of `Lists`; `Lists`
 *     then shows those terms through formulas, so every dropdown that reads
 *     it keeps working
 *
 *   node scripts/move-sheet.ts --sheet <id> --key <service-account.json> --save <dir>           lists what it would do
 *   node scripts/move-sheet.ts --sheet <id> --key <service-account.json> --save <dir> --apply   does it
 *
 *   --save <dir>   keeps a copy of every tab as it was, one JSON file each; needed to apply
 *   --from <file>  reads the tabs from a JSON file ({ "<tab>": [[cells]] }) instead of Google; only for listing
 *
 * Without `--apply` nothing is written. The only cells replaced are those of
 * `Lists`, below its headers. It refuses to run twice.
 *
 * The planning half (`planMove`) is pure and tested; the rest talks to Google.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readCell, signAssertion, type Cell, type ServiceAccount } from '@lndrstrll/pomuku-server'
import { itemKey } from '../src/ids.ts'
import { schema, type ListKey } from '../src/schema.ts'

type Tabs = Record<string, Cell[][]>

const text = (cell: Cell) => (cell === null || cell === undefined ? '' : String(cell).trim())
const letter = (index: number): string => (index < 0 ? '' : letter(Math.floor(index / 26) - 1) + String.fromCharCode(65 + (index % 26)))

/** The headers of `Lists`, by the vocabulary they hold. */
const VOCABULARIES: { list: ListKey; header: string; names: boolean }[] = [
  { list: 'categories', header: 'Categories', names: true },
  { list: 'courses', header: 'Courses', names: true },
  { list: 'cuisines', header: 'Cuisines', names: false },
  { list: 'tags', header: 'Tags', names: true },
  { list: 'slots', header: 'Slots', names: true },
  { list: 'locations', header: 'Locations', names: true },
]
export const TERMS = ['ID', ...Object.values(schema.tables.terms.columns).map((column) => column.header)]

export interface MovePlan {
  /** The whole `Terms` tab, header first. */
  terms: Cell[][]
  /** Columns to add at the right of a tab: the header, then a cell per row. */
  columns: { tab: string; at: number; cells: string[] }[]
  /** The formula each column of `Lists` gets under its header. */
  lists: { at: number; formula: string }[]
  /** What a person should look at. */
  notes: string[]
}

export async function planMove(tabs: Tabs): Promise<MovePlan> {
  const plan: MovePlan = { terms: [TERMS], columns: [], lists: [], notes: [] }

  /** Mints with a table's own rule, over the ids given so far. */
  const minter = (name: keyof typeof schema.tables) => {
    const used = new Set<string>()
    const taken = async (id: string) => used.has(id)
    return async (row: Record<string, unknown>) => {
      const base = await (schema.tables[name].id as (from: { row: any; taken: typeof taken }) => string | Promise<string>)({ row, taken })
      let id = base
      for (let n = 2; used.has(id); n++) id = `${base}-${n}`
      used.add(id)
      return id
    }
  }

  for (const name of ['recipeIngredients', 'recipeSteps', 'pantry', 'plan'] as const) {
    const { tab, columns } = schema.tables[name]
    const values = tabs[tab]
    if (!values?.length) {
      plan.notes.push(`there is no ${tab} tab`)
      continue
    }
    const header = values[0]!.map(text)
    if (header.includes('ID')) continue
    const mint = minter(name)
    const seen = new Map<string, number>()
    const cells = ['ID']
    for (const [index, line] of values.slice(1).entries()) {
      const row: Record<string, unknown> = {}
      const missing: string[] = []
      for (const [key, column] of Object.entries(columns)) {
        const read = readCell(column, line[header.indexOf(column.header)])
        row[key] = 'value' in read ? read.value : null
        if ('message' in read && line.some((cell) => text(cell))) missing.push(`${column.header} ${read.message}`)
      }
      if (!line.some((cell) => text(cell))) {
        cells.push('')
        continue
      }
      const where = `${tab} row ${index + 2}`
      if (missing.length) plan.notes.push(`${where}: ${missing.join('; ')}`)
      // without what its id is made from, the row waits for a person
      const needs = name === 'pantry' ? row.ingredientId || row.item : name === 'plan' ? row.date && row.slot : row.recipeId
      if (!needs) {
        cells.push('')
        continue
      }
      if (name === 'pantry' || name === 'plan') {
        const key = name === 'pantry' ? itemKey(row.ingredientId as string, row.item as string) : `${row.date} ${row.slot}`
        if (seen.has(key)) plan.notes.push(`${where}: the same thing as row ${seen.get(key)}; keep one of the two`)
        else seen.set(key, index + 2)
      }
      cells.push(await mint(row))
    }
    plan.columns.push({ tab, at: header.length, cells })
  }

  const users = (tabs.Users?.[0] ?? []).map(text)
  if (!users.length) plan.notes.push('there is no Users tab')
  else if (!users.includes('Role')) plan.columns.push({ tab: 'Users', at: users.length, cells: ['Role'] })

  const lists = tabs.Lists ?? []
  const header = (lists[0] ?? []).map(text)
  if (!lists.length) plan.notes.push('there is no Lists tab')
  const mint = minter('terms')
  const cellOf = (line: Cell[], name: string): Cell => line[header.indexOf(name)] ?? ''
  const at = (name: string) => letter(TERMS.indexOf(name))
  for (const { list, header: base, names } of VOCABULARIES) {
    const seen = new Set<string>()
    let sort = 0
    for (const [index, line] of lists.slice(1).entries()) {
      const name = text(cellOf(line, base))
      if (!name) continue
      if (seen.has(name.toLowerCase())) {
        plan.notes.push(`Lists row ${index + 2}: "${name}" is in ${base} twice; the first one is kept`)
        continue
      }
      seen.add(name.toLowerCase())
      const cells: Record<string, Cell> = { ID: await mint({ list, name }), List: list, Name: name, Sort: ++sort }
      if (names) for (const language of ['it', 'es']) cells[`Name (${language})`] = cellOf(line, `${base} (${language})`)
      if (list === 'categories') Object.assign(cells, { Aisle: cellOf(line, 'Aisle'), 'Aisle order': cellOf(line, 'Aisle order') })
      if (list === 'courses') cells['Course code'] = cellOf(line, 'Course code')
      plan.terms.push(TERMS.map((column) => cells[column] ?? ''))
    }
    const shown = [[base, 'Name'], ...(names ? [[`${base} (it)`, 'Name (it)'], [`${base} (es)`, 'Name (es)']] : []),
      ...(list === 'categories' ? [['Aisle', 'Aisle'], ['Aisle order', 'Aisle order']] : []), ...(list === 'courses' ? [['Course code', 'Course code']] : [])]
    for (const [column, source] of shown) {
      const position = header.indexOf(column!)
      if (position === -1) continue
      const only = `Terms!${at('List')}2:${at('List')}="${list}"`
      const of = (name: string) => `FILTER(Terms!${at(name)}2:${at(name)},${only})`
      plan.lists.push({ at: position, formula: `=IFERROR(SORT(${of(source!)},${of('Sort')},TRUE))` })
    }
  }
  return plan
}

/** The plan as a person reads it. */
export function describePlan(plan: MovePlan): string {
  return [
    ...plan.columns.map(({ tab, cells }) => (cells.length > 1 ? `${tab}: an ID column, ${cells.slice(1).filter(Boolean).length} rows named` : `${tab}: a ${cells[0]} column`)),
    `Terms: ${plan.terms.length - 1} terms, which ${plan.lists.length} columns of Lists then show through formulas`,
    '',
    plan.notes.length ? `to look at (${plan.notes.length}):` : 'nothing odd found',
    ...plan.notes.map((note) => `  - ${note}`),
  ].join('\n')
}

// --- google -----------------------------------------------------------------

export async function google(account: ServiceAccount) {
  const answer = await fetch(account.token_uri ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: await signAssertion(account, Math.floor(Date.now() / 1000)) }),
  })
  if (!answer.ok) throw new Error(`google refused the service account: ${answer.status} ${await answer.text()}`)
  const { access_token: token } = (await answer.json()) as { access_token: string }
  return async <T>(url: string, body?: unknown): Promise<T> => {
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!response.ok) throw new Error(`google answered ${response.status}: ${await response.text()}`)
    return (await response.json()) as T
  }
}

interface TabProperties { title: string; sheetId: number; gridProperties: { rowCount: number; columnCount: number } }

async function main() {
  const args = process.argv.slice(2)
  const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
  const [sheet, key, from, save] = [option('--sheet'), option('--key'), option('--from'), option('--save')]
  const apply = args.includes('--apply')
  if (from) return console.log(describePlan(await planMove(JSON.parse(readFileSync(from, 'utf8')))))
  if (!sheet || !key || (apply && !save)) {
    console.error('usage: node scripts/move-sheet.ts --sheet <id> --key <service-account.json> --save <dir> [--apply]')
    process.exit(1)
  }

  const call = await google(JSON.parse(readFileSync(key, 'utf8')) as ServiceAccount)
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheet}`
  const { sheets } = await call<{ sheets: { properties: TabProperties }[] }>(`${base}?fields=sheets.properties(title,sheetId,gridProperties(rowCount,columnCount))`)
  const properties = new Map(sheets.map(({ properties }) => [properties.title, properties]))
  const query = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' })
  for (const title of properties.keys()) query.append('ranges', `'${title.replace(/'/g, "''")}'`)
  const read = await call<{ valueRanges: { values?: Cell[][] }[] }>(`${base}/values:batchGet?${query}`)
  const tabs: Tabs = Object.fromEntries([...properties.keys()].map((title, index) => [title, read.valueRanges[index]?.values ?? []]))

  if (save) {
    mkdirSync(save, { recursive: true })
    for (const [title, values] of Object.entries(tabs)) {
      writeFileSync(join(save, `${title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'tab'}.json`), JSON.stringify(values, null, 1))
    }
    console.log(`kept a copy of ${properties.size} tabs in ${save}\n`)
  }

  const plan = await planMove(tabs)
  console.log(describePlan(plan))
  if (tabs.Terms) return console.log('\nthis sheet already has a Terms tab: it looks moved already, so nothing was written')
  if (!apply) return console.log('\nnothing was written; run again with --apply to do it')
  if (!tabs.Lists?.length || !tabs.Users?.length) throw new Error('the sheet needs its Lists and Users tabs first (see docs/sheet-setup.md)')

  await call(`${base}:batchUpdate`, {
    requests: [
      { addSheet: { properties: { title: 'Terms', gridProperties: { rowCount: Math.max(500, plan.terms.length + 200), columnCount: TERMS.length, frozenRowCount: 1 } } } },
      ...plan.columns.flatMap(({ tab, at }) => {
        const { sheetId, gridProperties } = properties.get(tab)!
        return at >= gridProperties.columnCount ? [{ appendDimension: { sheetId, dimension: 'COLUMNS', length: at + 1 - gridProperties.columnCount } }] : []
      }),
    ],
  })
  // the terms first, exactly as they are, so that Lists never points at nothing
  await call(`${base}/values:batchUpdate`, {
    valueInputOption: 'RAW',
    data: [
      { range: 'Terms!A1', values: plan.terms },
      ...plan.columns.map(({ tab, at, cells }) => ({ range: `${tab}!${letter(at)}1`, values: cells.map((cell) => [cell]) })),
    ],
  })
  await call(`${base}/values:batchClear`, { ranges: plan.lists.map(({ at }) => `Lists!${letter(at)}2:${letter(at)}`) })
  await call(`${base}/values:batchUpdate`, {
    valueInputOption: 'USER_ENTERED',
    data: plan.lists.map(({ at, formula }) => ({ range: `Lists!${letter(at)}2`, values: [[formula]] })),
  })
  console.log('\ndone. now run the sheet\'s "Sync now" for the first import.')
}

if (import.meta.main) await main()
