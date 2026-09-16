import { describe, expect, it } from 'vitest'
import { addMinute, isDone, isRunning, newTimer, pause, remainingMs, reset, start } from './timers'

const MIN = 60_000

describe('cook-mode timers, from timestamps', () => {
  it('counts down from when it was started', () => {
    const t = start(newTimer('s1', 'simmer', 20), 1_000)
    expect(isRunning(t)).toBe(true)
    expect(remainingMs(t, 1_000)).toBe(20 * MIN)
    expect(remainingMs(t, 1_000 + 5 * MIN)).toBe(15 * MIN)
  })

  it('keeps correct time across a long background gap, with no ticks in between', () => {
    const t = start(newTimer('s1', 'simmer', 20), 0)
    // The tab was throttled for 12 minutes; the first render after reads it right.
    expect(remainingMs(t, 12 * MIN)).toBe(8 * MIN)
    expect(isDone(t, 25 * MIN)).toBe(true)
    expect(remainingMs(t, 25 * MIN)).toBe(0)
  })

  it('pauses and resumes without losing what already ran', () => {
    let t = start(newTimer('s1', 'rest', 10), 0)
    t = pause(t, 3 * MIN)
    expect(remainingMs(t, 50 * MIN)).toBe(7 * MIN)
    t = start(t, 50 * MIN)
    expect(remainingMs(t, 52 * MIN)).toBe(5 * MIN)
    expect(pause(pause(t, 52 * MIN), 99 * MIN)).toEqual(pause(t, 52 * MIN))
  })

  it('adds a minute while running, while paused, and after finishing', () => {
    let t = start(newTimer('s1', 'bake', 2), 0)
    t = addMinute(t, 1 * MIN)
    expect(remainingMs(t, 1 * MIN)).toBe(2 * MIN)
    expect(isRunning(t)).toBe(true)

    const paused = addMinute(pause(start(newTimer('p', 'x', 5), 0), 2 * MIN), 10 * MIN)
    expect(remainingMs(paused, 30 * MIN)).toBe(4 * MIN)

    const finished = start(newTimer('f', 'y', 1), 0)
    expect(isDone(finished, 5 * MIN)).toBe(true)
    const extended = addMinute(finished, 5 * MIN)
    expect(remainingMs(extended, 5 * MIN)).toBe(1 * MIN)
    expect(isDone(extended, 5 * MIN)).toBe(false)
  })

  it('reset puts it back to full and stopped; a never-started timer is not done', () => {
    const t = reset(start(newTimer('s1', 'x', 3), 0))
    expect(isRunning(t)).toBe(false)
    expect(remainingMs(t, 99 * MIN)).toBe(3 * MIN)
    expect(isDone(newTimer('z', 'z', 3), 99 * MIN)).toBe(false)
  })
})
