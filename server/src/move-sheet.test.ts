import type { Cell } from '@lndrstrll/pomuku-server'
import { afterAll, expect, it } from 'vitest'
import { describePlan, planMove, TERMS } from '../scripts/move-sheet.ts'
import { kitchenSheet, testBackend } from './testing.ts'

/** The test kitchen as its sheet was before: no ids on four tabs, no roles, the terms side by side on Lists. */
function before(): Record<string, Cell[][]> {
  const { Terms: _, ...tabs } = kitchenSheet()
  for (const tab of ['RecipeIngredients', 'RecipeSteps', 'Pantry', 'MealPlan']) tabs[tab] = tabs[tab]!.map((row) => row.slice(1))
  tabs.Users = tabs.Users!.map((row) => row.slice(0, 3))
  // a day as the old backend wrote it: text
  tabs.MealPlan![1]![0] = '2026-09-17'
  tabs.Lists = [
    ['Categories', 'Categories (it)', 'Categories (es)', 'Aisle', 'Aisle order', 'Courses', 'Courses (it)', 'Courses (es)', 'Course code', 'Cuisines', 'Tags', 'Tags (it)', 'Tags (es)', 'Slots', 'Slots (it)', 'Slots (es)', 'Locations', 'Locations (it)', 'Locations (es)'],
    ['vegetables', 'verdura', 'verdura', 'produce', 1, 'primi', '', '', 'PRI', 'Italian', 'quick', 'veloce', 'rápido', 'dinner', 'cena', 'cena', 'fridge', 'frigo', 'heladera'],
    ['meat', 'carne', 'carne', 'butcher', 3, 'dolci', '', '', 'DOL', '', 'Quick'],
  ]
  return tabs
}

const cleanup: (() => Promise<void>)[] = []
afterAll(async () => void (await Promise.all(cleanup.map((dispose) => dispose()))))

it('names the rows that had no id, and gathers the terms', async () => {
  const plan = await planMove(before())
  expect(plan.columns.map(({ tab, at, cells }) => [tab, at, cells])).toEqual([
    ['RecipeIngredients', 9, ['ID', 'PRI-CAR-001-01', 'PRI-CAR-001-02', 'PRI-CAR-001-03']],
    ['RecipeSteps', 6, ['ID', 'PRI-CAR-001-01', 'PRI-CAR-001-02']],
    ['Pantry', 11, ['ID', 'guanciale', 'pasta', 'fish-sauce']],
    ['MealPlan', 8, ['ID', '2026-09-17-dinner']],
    ['Users', 3, ['Role']],
  ])
  expect(plan.terms).toEqual([
    TERMS,
    ['categories-vegetables', 'categories', 'vegetables', 'verdura', 'verdura', 'produce', 1, '', 1],
    ['categories-meat', 'categories', 'meat', 'carne', 'carne', 'butcher', 3, '', 2],
    ['courses-primi', 'courses', 'primi', '', '', '', '', 'PRI', 1],
    ['courses-dolci', 'courses', 'dolci', '', '', '', '', 'DOL', 2],
    ['cuisines-italian', 'cuisines', 'Italian', '', '', '', '', '', 1],
    ['tags-quick', 'tags', 'quick', 'veloce', 'rápido', '', '', '', 1],
    ['slots-dinner', 'slots', 'dinner', 'cena', 'cena', '', '', '', 1],
    ['locations-fridge', 'locations', 'fridge', 'frigo', 'heladera', '', '', '', 1],
  ])
  expect(plan.lists).toHaveLength(19)
  expect(plan.lists[3]).toEqual({ at: 3, formula: '=IFERROR(SORT(FILTER(Terms!F2:F,Terms!B2:B="categories"),FILTER(Terms!I2:I,Terms!B2:B="categories"),TRUE))' })
  expect(plan.notes).toEqual(['Lists row 3: "Quick" is in Tags twice; the first one is kept'])
  expect(describePlan(plan)).toContain('Pantry: an ID column, 3 rows named')
})

it('says what a person should look at, and leaves alone what it cannot name', async () => {
  const tabs = before()
  tabs.Pantry!.push(['pasta', 'spaghetti', 1, 'handful'], [], ['', '', 3, 'g'])
  const plan = await planMove(tabs)
  expect(plan.columns[2]!.cells.slice(4)).toEqual(['pasta-2', '', ''])
  expect(plan.notes.slice(0, 2)).toEqual([expect.stringContaining('Pantry row 5: Unit "handful" is not a known unit'), 'Pantry row 5: the same thing as row 3; keep one of the two'])
})

it('leaves a sheet the backend loads without a complaint', async () => {
  const tabs = before()
  const plan = await planMove(tabs)
  for (const { tab, at, cells } of plan.columns) tabs[tab]!.forEach((row, i) => { while (row.length < at) row.push(''); row[at] = cells[i] ?? '' })
  tabs.Terms = plan.terms
  const backend = await testBackend(tabs)
  cleanup.push(backend.dispose)
  await backend.syncNow()
  expect(backend.sheet.tabs['Sync problems']).toBeUndefined()
  const { json } = await backend.call('GET', '/bootstrap')
  expect([json.recipes.length, json.lists.tags, json.lists.courseCodes]).toEqual([3, [{ name: 'quick', names: { en: 'quick', it: 'veloce', es: 'rápido' } }], { primi: 'PRI', dolci: 'DOL' }])
  const token = await backend.signIn('cook@example.com')
  expect((await backend.call('GET', '/kitchen', { token })).json.kitchen.plan[0].date).toBe('2026-09-17')
})
