import { describe, expect, it } from 'vitest'
import type { RecipeCard } from '@/api/types'
import { isWebUrl, sameLink, siteOf, titleFromUrl, urlKey } from './bookmark'

describe('bookmark links', () => {
  it('accepts only http and https links with a host', () => {
    expect(isWebUrl('https://www.giallozafferano.it/ricetta/Pasta-alla-Norma.html')).toBe(true)
    expect(isWebUrl(' http://example.com/a ')).toBe(true)
    expect(isWebUrl('example.com/a')).toBe(false)
    expect(isWebUrl('javascript:alert(1)')).toBe(false)
    expect(isWebUrl('https://localhost/a')).toBe(false)
    expect(isWebUrl('')).toBe(false)
  })

  it('names the site without www', () => {
    expect(siteOf('https://www.giallozafferano.it/ricetta/x')).toBe('giallozafferano.it')
    expect(siteOf('https://youtube.com/watch?v=1')).toBe('youtube.com')
    expect(siteOf('not a link')).toBe('')
  })

  it('treats scheme, www, case, fragment and trailing slash as the same page', () => {
    expect(urlKey('https://www.Example.com/Norma/#step-2')).toBe(urlKey('http://example.com/norma'))
    expect(urlKey('https://example.com/watch?v=1')).not.toBe(urlKey('https://example.com/watch?v=2'))
  })

  it('guesses a title from a link whose last segment reads like words', () => {
    expect(titleFromUrl('https://www.giallozafferano.it/ricetta/Pasta-alla-Norma.html')).toBe('pasta alla norma')
    expect(titleFromUrl('https://example.com/recipes/pastiera_napoletana/')).toBe('pastiera napoletana')
    expect(titleFromUrl('https://it.wikipedia.org/wiki/Pasta_alla_Norma')).toBe('pasta alla norma')
    expect(titleFromUrl('https://youtube.com/watch?v=abc')).toBe('')
    expect(titleFromUrl('https://example.com/r/48213')).toBe('')
    expect(titleFromUrl('nope')).toBe('')
  })

  it('finds another card saved with the same link, never the one being edited', () => {
    const card = (id: string, sourceUrl: string) => ({ id, sourceUrl }) as RecipeCard
    const cards = [card('A', 'https://example.com/norma'), card('B', '')]
    expect(sameLink('http://www.example.com/norma/', cards, '')?.id).toBe('A')
    expect(sameLink('https://example.com/norma', cards, 'A')).toBeNull()
    expect(sameLink('', cards, '')).toBeNull()
  })
})
