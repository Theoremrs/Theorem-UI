// SOURCING: bun:test over the handle a frame is shown under (running-apps.ts).
import { expect, test } from 'bun:test'
import { createViewHandle, runningApps } from './running-apps'
import type { FrameConnection } from './executor'

const connection = () => ({ connected: new Promise(() => {}) }) as unknown as Pick<FrameConnection, 'connected'>

test('a view handle names the frame being tracked, and nothing once it is untracked', () => {
  const handle = createViewHandle()
  expect(handle.current()).toBeUndefined()
  const untrack = handle.track('doc-a', 'App', connection(), { revision: '1' })
  const first = handle.current()
  expect(first).toMatch(/^view-/)
  untrack()
  expect(handle.current()).toBeUndefined()
  // Another connection is another view with another handle.
  const again = handle.track('doc-a', 'App', connection())
  expect(handle.current()).toMatch(/^view-/)
  expect(handle.current()).not.toBe(first)
  again()
  expect(runningApps().some((view) => view.documentId === 'doc-a')).toBe(false)
})

test('an old untrack does not clear the handle of the view that replaced it', () => {
  const handle = createViewHandle()
  const old = handle.track('doc-b', 'App', connection())
  const first = handle.current()
  const next = handle.track('doc-b', 'App', connection())
  const second = handle.current()
  old()
  expect(handle.current()).toBe(second)
  expect(second).not.toBe(first)
  next()
  expect(handle.current()).toBeUndefined()
})
