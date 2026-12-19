// SOURCING: bun:test's fake timers (Bun's documented `jest.useFakeTimers`). They replace every clock
// the page can read: setTimeout, setInterval, Date, performance.now and AbortSignal.timeout. Moving
// this clock moves what the product itself waits on, not a clock a test handed to it.
import { jest } from 'bun:test'
import { act } from 'react'

/**
 * Lets promises, lazy imports and file reads that are ready finish, without moving the page's clock.
 * setImmediate and I/O are the only things Bun leaves running in real time.
 */
const breathe = (rounds = 4) =>
  act(async () => {
    for (let round = 0; round < rounds; round += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
  })

export function pageClock() {
  jest.useFakeTimers()
  const startedAt = Date.now()
  return {
    /** Milliseconds the page has lived through. */
    get elapsed() {
      return Date.now() - startedAt
    },
    breathe,
    /** Lives through `ms`, letting the page answer after every step. */
    async pass(ms: number, step = 500) {
      for (let left = ms; left > 0; left -= step) {
        act(() => void jest.advanceTimersByTime(Math.min(step, left)))
        await breathe()
      }
    },
    /** Waits for the page to show something, moving its clock a millisecond at a time. */
    async until<T>(
      read: () => T | null | undefined | false,
      what: string,
      rounds = 3_000,
    ): Promise<T> {
      for (let round = 0; round < rounds; round += 1) {
        const found = read()
        if (found) return found
        act(() => void jest.advanceTimersByTime(1))
        await breathe()
      }
      throw new Error(`Never saw ${what}`)
    },
    /**
     * Puts real time back, after what the page left waiting has run. A timer still pending then is
     * dropped, and shared module state waiting for it would hold up whichever test came next.
     */
    async stop() {
      for (let left = 0; left < 4; left += 1) {
        act(() => void jest.advanceTimersByTime(250))
        await breathe()
      }
      jest.useRealTimers()
    },
  }
}

export type PageClock = ReturnType<typeof pageClock>
