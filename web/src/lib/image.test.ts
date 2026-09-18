import { describe, expect, it } from 'vitest'
import { MAX_IMAGE_EDGE, scaleToFit } from './image'

describe('scaleToFit', () => {
  it('shrinks the longest edge to the limit and keeps the proportions', () => {
    expect(scaleToFit(4032, 3024)).toEqual({ width: 1400, height: 1050 })
    expect(scaleToFit(3024, 4032)).toEqual({ width: 1050, height: 1400 })
    expect(scaleToFit(4000, 1000, 1000)).toEqual({ width: 1000, height: 250 })
  })

  it('leaves an image that already fits alone, rather than upscaling it', () => {
    expect(scaleToFit(800, 600)).toEqual({ width: 800, height: 600 })
    expect(scaleToFit(MAX_IMAGE_EDGE, MAX_IMAGE_EDGE)).toEqual({ width: MAX_IMAGE_EDGE, height: MAX_IMAGE_EDGE })
  })

  it('never rounds an edge down to nothing', () => {
    expect(scaleToFit(4000, 1, 100)).toEqual({ width: 100, height: 1 })
  })

  it('refuses an image with no size, which is a decode that went wrong', () => {
    expect(() => scaleToFit(0, 0)).toThrow(/no size/)
  })
})
