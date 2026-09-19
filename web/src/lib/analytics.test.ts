import { afterEach, describe, expect, it, vi } from 'vitest'
import { track, trackReadFailed } from './analytics'

afterEach(() => { delete (globalThis as { posthog?: unknown }).posthog })

describe('analytics', () => {
  it('forwards a product event to posthog', () => {
    const capture = vi.fn()
    ;(globalThis as { posthog?: unknown }).posthog = { capture }
    track('recipe_read_failed', { page: 'detail' })
    expect(capture).toHaveBeenCalledWith('recipe_read_failed', { page: 'detail' })
  })

  it('counts a failed read with page, recipe and a stringified error', () => {
    const capture = vi.fn()
    ;(globalThis as { posthog?: unknown }).posthog = { capture }
    trackReadFailed('cook', 'SEC-TAR-001', new Error('boom'))
    expect(capture).toHaveBeenCalledWith('recipe_read_failed', {
      page: 'cook', recipe: 'SEC-TAR-001', error: 'Error: boom',
    })
  })

  it('does nothing when posthog is absent', () => {
    expect(() => track('x')).not.toThrow()
    expect(() => trackReadFailed('detail', 'id', new Error('y'))).not.toThrow()
  })
})
