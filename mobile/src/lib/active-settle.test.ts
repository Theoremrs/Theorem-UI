// SOURCING: bun:test
import { describe, expect, test } from 'bun:test'
import { createActiveSettle } from './active-settle'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('createActiveSettle', () => {
  test('waits while active, clears after leaving the app post-settle, and restarts the wait on return or key change', async () => {
    let appState = 'active'
    const listeners = new Set<(state: string) => void>()
    const setAppState = (next: string) => {
      appState = next
      for (const listener of listeners) listener(next)
    }

    let readyKey: string | null = null
    const ctrl = createActiveSettle({
      delayMs: 30,
      getState: () => appState,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      onReadyChange: (key) => {
        readyKey = key
      },
    })

    try {
      ctrl.setKey('req-1')
      expect(readyKey).toBeNull()
      await wait(45)
      expect(readyKey).toBe('req-1')

      // Leaving the app AFTER settling clears readiness immediately.
      setAppState('background')
      expect(readyKey).toBeNull()

      // Staying in background does not settle even if the key changes.
      ctrl.setKey('req-2')
      await wait(45)
      expect(readyKey).toBeNull()

      // Returning to active starts a fresh wait before settling.
      setAppState('active')
      expect(readyKey).toBeNull()
      await wait(10)
      expect(readyKey).toBeNull()
      await wait(35)
      expect(readyKey).toBe('req-2')

      // Streaming/changing key restarts the wait while active.
      ctrl.setKey('req-2-chunk2')
      expect(readyKey).toBeNull()
      await wait(45)
      expect(readyKey).toBe('req-2-chunk2')

      // Clearing key clears readiness.
      ctrl.setKey(null)
      expect(readyKey).toBeNull()
    } finally {
      ctrl.dispose()
    }
  })
})
