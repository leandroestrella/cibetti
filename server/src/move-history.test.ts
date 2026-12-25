import { expect, it } from 'vitest'
import { planHistory } from '../scripts/move-history.ts'
import { backend, get, post } from './testkitchen.ts'

const HEADER = ['Timestamp', 'Actor', 'Action', 'Entity', 'Entity ID', 'Label', 'Changes']
const LOG = [
  HEADER,
  ['2025-01-02T10:00:00.000Z', 'cook', 'create', 'recipe', 'PRI-GRI-007', "nonna's gricia", 'title: gricia; notes: it\'s good\r\nand quick'],
  ['2025-01-03T10:00:00.000Z', 'cook', 'delete', 'recipe', 'PRI-GRI-007', "nonna's gricia", 'title: gricia'],
  ['2025-01-04T10:00:00.000Z', 'cook', 'overwrite', 'pantry', 'pasta', 'pasta', 'units could not be reconciled, old row replaced; qty: 2 pcs → 300 g'],
  ['', '', '', '', '', '', ''],
  ['yesterday', 'cook', 'create', 'recipe', 'X', 'x', ''],
]

const run = async (sql: string) => {
  for (const line of sql.split('\n').filter(Boolean)) await backend.env.DB!.prepare(line).run()
}
const gricia = { title: 'gricia', course: 'primi', servings: 2, ingredients: [], steps: [], language: 'it' }

it('keeps a deleted recipe\'s number from being given again', async () => {
  const plan = planHistory(LOG)
  expect([plan.entries, plan.deletedRecipes]).toEqual([3, ['PRI-GRI-007']])
  expect(plan.notes).toEqual(["History row 6 was left out: it isn't an entry this can read"])
  await run(plan.sql)
  const { json } = await post('/cookbook', { recipe: { ...(await get('/cookbook/PRI-CAR-001')).json.recipe, ...gricia, id: '' } })
  expect(json.recipe.id).toBe('PRI-GRI-008')
})

it('puts the old entries before the new ones, and only once', async () => {
  const before = (await get('/activity')).json.total
  await run(planHistory(LOG).sql)
  await run(planHistory(LOG).sql)
  const { json } = await get('/activity?limit=200')
  expect(json.total).toBe(before + 3)
  expect(json.entries.slice(-3)).toMatchObject([
    { action: 'overwrite', entity: 'pantry', changes: 'qty: 2 pcs → 300 g' },
    { action: 'delete', entityId: 'PRI-GRI-007', label: "nonna's gricia" },
    { action: 'create', entity: 'recipes', timestamp: '2025-01-02T10:00:00.000Z', changes: "title: gricia; notes: it's good\nand quick" },
  ])
})
