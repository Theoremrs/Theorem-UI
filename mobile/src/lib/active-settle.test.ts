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
    const ready = () => readyKey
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
      expect(ready()).toBeNull()
      await wait(45)
      expect(ready()).toBe('req-1')

      // Leaving the app AFTER settling clears readiness immediately.
      setAppState('background')
      expect(ready()).toBeNull()

      // Staying in background does not settle even if the key changes.
      ctrl.setKey('req-2')
      await wait(45)
      expect(ready()).toBeNull()

      // Returning to active starts a fresh wait before settling.
      setAppState('active')
      expect(ready()).toBeNull()
      await wait(10)
      expect(ready()).toBeNull()
      await wait(35)
      expect(ready()).toBe('req-2')

      // Inactive also clears readiness and re-arms on return.
      setAppState('inactive')
      expect(ready()).toBeNull()
      await wait(45)
      expect(ready()).toBeNull()

      // Listener state parameter arms even if getState() lags behind.
      appState = 'background'
      for (const listener of listeners) listener('active')
      expect(ready()).toBeNull()
      await wait(45)
      expect(ready()).toBe('req-2')

      // Streaming/changing key restarts the wait while active.
      appState = 'active'
      ctrl.setKey('req-2-chunk2')
      expect(ready()).toBeNull()
      await wait(45)
      expect(ready()).toBe('req-2-chunk2')

      // Clearing key clears readiness.
      ctrl.setKey(null)
      expect(ready()).toBeNull()
    } finally {
      ctrl.dispose()
    }
  })

  test('arms when initial AppState is unknown on launch so prompts are never stuck', async () => {
    let readyKey: string | null = null
    const ready = () => readyKey
    const ctrl = createActiveSettle({
      delayMs: 30,
      getState: () => 'unknown',
      subscribe: () => () => {},
      onReadyChange: (key) => {
        readyKey = key
      },
    })
    try {
      ctrl.setKey('req-unknown')
      expect(ready()).toBeNull()
      await wait(45)
      expect(ready()).toBe('req-unknown')
    } finally {
      ctrl.dispose()
    }
  })
})
