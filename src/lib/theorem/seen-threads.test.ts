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
    store.clearUnreadHolds()
    store.show('open')
    store.keepUnread('open')
    expect(useSeenThreads.getState().showing).toBeUndefined()
    expect(useSeenThreads.getState().kept.open).toBe(true)
    useSeenThreads.getState().show('open')
    expect(useSeenThreads.getState().kept.open).toBe(true)
    useSeenThreads.getState().releaseUnread('open')
    expect(useSeenThreads.getState().kept.open).toBeUndefined()
  })

  test('marking another thread unread preserves the open thread hold and leaves showing alone', () => {
    const store = useSeenThreads.getState()
    store.clearUnreadHolds()
    store.show('reading')
    store.keepUnread('elsewhere')
    expect(useSeenThreads.getState().showing).toBe('reading')
    expect(useSeenThreads.getState().kept.elsewhere).toBe(true)

    store.keepUnread('reading')
    expect(useSeenThreads.getState().showing).toBeUndefined()
    expect(useSeenThreads.getState().kept.reading).toBe(true)

    store.keepUnread('third')
    expect(useSeenThreads.getState().kept.reading).toBe(true)
    expect(useSeenThreads.getState().kept.third).toBe(true)

    store.releaseUnread('third')
    expect(useSeenThreads.getState().kept.reading).toBe(true)
    expect(useSeenThreads.getState().kept.third).toBeUndefined()

    store.clearUnreadHolds()
    expect(useSeenThreads.getState().kept).toEqual({})
  })
})
