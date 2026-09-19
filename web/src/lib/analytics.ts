/**
 * Thin, safe access to the PostHog snippet loaded in `index.html`.
 *
 * The snippet stubs `capture` before the library loads, so calling it is safe
 * at any time. When PostHog is absent — an ad blocker, or a test — the call is
 * skipped. Nothing here throws: analytics must never break a page.
 */
interface PostHogLike {
  capture: (event: string, properties?: Record<string, unknown>) => void
}

function posthog(): PostHogLike | null {
  const ph = (globalThis as { posthog?: Partial<PostHogLike> }).posthog
  return ph && typeof ph.capture === 'function' ? (ph as PostHogLike) : null
}

/** Record a product event. */
export function track(event: string, properties?: Record<string, unknown>): void {
  try {
    posthog()?.capture(event, properties)
  } catch { /* analytics is best effort */ }
}

/**
 * Count a recipe read that failed — usually a cold backend timing out after the
 * client's retries. Recording it here keeps a slow read as data instead of an
 * uncaught error, and keeps the event's shape in one place.
 */
export function trackReadFailed(page: string, recipeId: string | undefined, error: unknown): void {
  track('recipe_read_failed', { page, recipe: recipeId, error: String(error) })
}
