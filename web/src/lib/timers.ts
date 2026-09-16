/**
 * Cook-mode countdowns, as plain values computed from timestamps.
 *
 * A timer never counts ticks: it stores when it was last started and how much
 * had already elapsed before that. Remaining time is always `duration −
 * elapsed`, recomputed from `now`, so a tab the browser throttled or
 * backgrounded for ten minutes still reads right the moment it looks again.
 */

export interface Timer {
  id: string
  label: string
  durationMs: number
  /** Epoch ms of the last start; null while paused or never started. */
  startedAt: number | null
  /** Time run before the last start. */
  elapsedMs: number
}

export function newTimer(id: string, label: string, minutes: number): Timer {
  return { id, label, durationMs: Math.max(0, minutes) * 60_000, startedAt: null, elapsedMs: 0 }
}

export function elapsed(t: Timer, now: number): number {
  return t.elapsedMs + (t.startedAt === null ? 0 : Math.max(0, now - t.startedAt))
}

export function remainingMs(t: Timer, now: number): number {
  return Math.max(0, t.durationMs - elapsed(t, now))
}

export function isRunning(t: Timer): boolean {
  return t.startedAt !== null
}

export function isDone(t: Timer, now: number): boolean {
  return remainingMs(t, now) === 0 && t.durationMs > 0 && (isRunning(t) || t.elapsedMs > 0)
}

export function start(t: Timer, now: number): Timer {
  return t.startedAt === null ? { ...t, startedAt: now } : t
}

export function pause(t: Timer, now: number): Timer {
  return t.startedAt === null ? t : { ...t, startedAt: null, elapsedMs: elapsed(t, now) }
}

/** One more minute on the clock, running or not, even after it finished. */
export function addMinute(t: Timer, now: number): Timer {
  const spent = Math.min(elapsed(t, now), t.durationMs)
  const running = t.startedAt !== null
  return { ...t, durationMs: spent + remainingMs(t, now) + 60_000, elapsedMs: spent, startedAt: running ? now : null }
}

export function reset(t: Timer): Timer {
  return { ...t, startedAt: null, elapsedMs: 0 }
}
