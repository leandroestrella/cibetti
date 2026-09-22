import { describe, expect, it } from 'vitest'
import type { Lists } from '@/api/types'
import { termInUse, termUsage, withoutTerm, type TermHolders } from '@/lib/terms'

const holders: TermHolders = {
  recipes: [
    { course: 'primi', cuisine: 'italian', tags: ['quick', 'vegetarian'] },
    { course: 'Primi', cuisine: '', tags: [] },
  ],
  ingredients: [
    { category: 'dairy', archived: false },
    { category: 'dairy', archived: true },
  ],
  pantry: [{ location: 'fridge' }],
  grocery: [{ category: 'DAIRY' }],
  plan: [{ slot: 'dinner' }, { slot: 'dinner' }],
}

const none = { recipes: 0, ingredients: 0, pantry: 0, grocery: 0, plan: 0 }

describe('termUsage', () => {
  it('counts the rows of the tabs that store that list, whatever the capitals', () => {
    expect(termUsage('courses', 'PRIMI', holders)).toEqual({ ...none, recipes: 2 })
    expect(termUsage('tags', 'quick', holders)).toEqual({ ...none, recipes: 1 })
    expect(termUsage('cuisines', 'italian', holders)).toEqual({ ...none, recipes: 1 })
    expect(termUsage('locations', 'fridge', holders)).toEqual({ ...none, pantry: 1 })
    expect(termUsage('slots', 'dinner', holders)).toEqual({ ...none, plan: 2 })
  })

  it('leaves an archived ingredient out of a category, and counts the shopping list', () => {
    expect(termUsage('categories', 'dairy', holders)).toEqual({ ...none, ingredients: 1, grocery: 1 })
  })

  it("doesn't mix the lists up: a word in one list isn't a use of another", () => {
    expect(termInUse(termUsage('locations', 'dinner', holders))).toBe(false)
    expect(termInUse(termUsage('tags', 'primi', holders))).toBe(false)
  })
})

describe('withoutTerm', () => {
  const lists: Lists = {
    categories: [
      { name: 'dairy', names: { en: 'dairy', it: 'latticini', es: 'lácteos' } },
      { name: 'cheese', names: { en: 'cheese', it: 'formaggi', es: 'quesos' } },
      { name: 'pet food', names: { en: 'pet food', it: '', es: '' } },
    ],
    categoryToAisle: { dairy: 'dairy', cheese: 'dairy', 'pet food': 'pets' },
    aisleOrder: { dairy: 4, pets: 9 },
    courses: [{ name: 'primi', names: { en: 'primi', it: 'primi', es: 'primeros' } }],
    courseCodes: { primi: 'PRI' },
    cuisines: ['italian', 'japanese'],
    tags: [], slots: [], locations: [],
  }

  it('drops the last category of an aisle together with the aisle', () => {
    const next = withoutTerm(lists, 'categories', 'Pet food')
    expect(next.categories.map((c) => c.name)).toEqual(['dairy', 'cheese'])
    expect(next.aisleOrder).toEqual({ dairy: 4 })
    expect(next.categoryToAisle['pet food']).toBeUndefined()
  })

  it('keeps an aisle placed while another category is still in it', () => {
    expect(withoutTerm(lists, 'categories', 'cheese').aisleOrder).toEqual({ dairy: 4, pets: 9 })
  })

  it("drops a course's code and a cuisine, leaving the lists it was given alone", () => {
    expect(withoutTerm(lists, 'courses', 'primi').courseCodes).toEqual({})
    expect(withoutTerm(lists, 'cuisines', 'JAPANESE').cuisines).toEqual(['italian'])
    expect(lists.cuisines).toEqual(['italian', 'japanese'])
  })
})
