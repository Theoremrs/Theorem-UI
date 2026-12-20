// SOURCING: none — bun:test over ./runtime with a stub assistant-ui client; no network
import { expect, test } from 'bun:test'
import { conversationRuntimeOf } from './runtime'

/** The main thread's item as assistant-ui names it: `remoteId` once the thread is stored. */
const recipientOf = (item: { id: string; remoteId?: string }) => {
  const client = { threads: () => ({ item: () => ({ getState: () => item }) }) }
  const runtime = conversationRuntimeOf(
    client as unknown as Parameters<typeof conversationRuntimeOf>[0],
  )
  return runtime.recipient!(item.remoteId ?? item.id)
}

test('a message to a thread that was never started is kept under a name the next page finds', () => {
  const here = recipientOf({ id: '__LOCALID_one' })
  const next = recipientOf({ id: '__LOCALID_two' })
  expect(here.draftKey).not.toBe(next.draftKey)
  expect(here.keptDraftKey).toBeDefined()
  expect(here.keptDraftKey).toBe(next.keptDraftKey)
  expect(here.previousDraftKey).toBeUndefined()
})

test('a stored thread keeps its message under its own id, and knows the one it had before', () => {
  const local = recipientOf({ id: '__LOCALID_one' })
  const stored = recipientOf({ id: '__LOCALID_one', remoteId: 't1' })
  expect(stored.previousDraftKey).toBe(local.draftKey)
  expect(stored.keptDraftKey).toBeUndefined()
  // Opened again on another page, it is found by the same key.
  expect(recipientOf({ id: 't1', remoteId: 't1' }).draftKey).toBe(
    stored.draftKey,
  )
})
