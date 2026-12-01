import { describe, expect, test } from 'bun:test'
import { firstUnseen, useSeenThreads } from './seen-threads'

const message = (id: string, role: string, atMs: number) => ({
  id,
  role,
  createdAt: new Date(atMs),
})

const thread = [
  message('ask', 'user', 100),
  message('answer', 'assistant', 200),
  message('follow-up', 'user', 300),
  message('away-1', 'assistant', 400),
  message('away-2', 'assistant', 500),
  message('live', 'assistant', 700),
]

describe('firstUnseen', () => {
  test('marks the first reply that landed while the thread was off screen', () => {
    expect(firstUnseen(thread, { since: 350, openedAt: 600 })).toBe('away-1')
  })

  test('leaves out replies that arrive while the thread is open', () => {
    expect(firstUnseen(thread, { since: 550, openedAt: 600 })).toBeUndefined()
  })

  test('does not mark messages the person sent', () => {
    expect(firstUnseen(thread, { since: 250, openedAt: 350 })).toBeUndefined()
  })

  test('marks nothing in a thread never seen in this browser', () => {
    expect(
      firstUnseen(thread, { since: undefined, openedAt: 600 }),
    ).toBeUndefined()
  })
})

describe('keepUnread', () => {
  test('ends the look on the open thread and holds while it shows again', () => {
    const store = useSeenThreads.getState()
    store.show('open')
    store.keepUnread('open')
    expect(useSeenThreads.getState().showing).toBeUndefined()
    expect(useSeenThreads.getState().kept).toBe('open')
    useSeenThreads.getState().show('open')
    expect(useSeenThreads.getState().kept).toBe('open')
    useSeenThreads.getState().keepUnread(undefined)
    expect(useSeenThreads.getState().kept).toBeUndefined()
  })

  test('leaves another thread on screen alone', () => {
    useSeenThreads.getState().show('reading')
    useSeenThreads.getState().keepUnread('elsewhere')
    expect(useSeenThreads.getState().showing).toBe('reading')
  })
})
