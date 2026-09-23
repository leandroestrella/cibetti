import { describe, expect, it } from 'vitest'
import { MOCK_INGREDIENTS, MOCK_PRODUCTS } from '@/api/mock'
import { blankProduct, productLabel, productMatchesQuery, productsByIngredient, productsOf } from './products'

const wine = MOCK_INGREDIENTS.find((i) => i.id === 'red-wine')!

describe('products', () => {
  it('lists an ingredient\'s products, liked first, leaving out archived ones', () => {
    const archived = { ...blankProduct('red-wine'), id: 'PRD-009', name: 'Aaa old bottle', archived: true }
    expect(productsOf('red-wine', [...MOCK_PRODUCTS, archived]).map((p) => [p.name, p.verdict])).toEqual([
      ['Solemoro Salice Salentino', 'liked'], ['Tavernello rosso', 'disliked'],
    ])
    expect(productsOf(null, MOCK_PRODUCTS)).toEqual([])
  })

  it('groups liked and disliked per ingredient', () => {
    const map = productsByIngredient(MOCK_PRODUCTS)
    expect(map.get('red-wine')?.liked.map((p) => p.id)).toEqual(['PRD-001'])
    expect(map.get('red-wine')?.disliked.map((p) => p.id)).toEqual(['PRD-002'])
    expect(map.get('passata')?.liked.map((p) => p.id)).toEqual(['PRD-003'])
    expect(map.has('onion')).toBe(false)
  })

  it('finds a product by its own words or by its ingredient in any language, ignoring accents', () => {
    const p = MOCK_PRODUCTS[0]
    expect(productMatchesQuery(p, 'salice', wine)).toBe(true)
    expect(productMatchesQuery(p, 'DUE PALME', wine)).toBe(true)
    expect(productMatchesQuery(p, 'vino rosso', wine)).toBe(true)
    expect(productMatchesQuery(p, 'ragu', wine)).toBe(true)
    expect(productMatchesQuery(p, 'birra', wine)).toBe(false)
    expect(productMatchesQuery(p, '  ', wine)).toBe(true)
  })

  it('labels a product with its brand when it has one', () => {
    expect(productLabel(MOCK_PRODUCTS[0])).toBe('Solemoro Salice Salentino · Cantine Due Palme')
    expect(productLabel({ ...blankProduct(), name: 'x' })).toBe('x')
  })
})
