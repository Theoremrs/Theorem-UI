// What draws a note outside its editor (a canvas card, a transclusion, the library's row) reads the note again when the
// authority accepts a push of it. The push of a person's last words is accepted after the editor they typed in has gone,
// so the listener belongs to the document, never to an editor.
import { describe, expect, test } from 'bun:test'
import { QueryClient } from '@tanstack/react-query'
import { noteKey, noteLibraryKey } from '@/lib/theorem/notes'
import { refreshOnCommit } from './use-mounted-page'

/** A document's commit hook, as the engine document has it: listeners that can be removed, and a push accepted. */
function fakeDocument(documentId = 'note:a') {
  const listeners = new Set<(id: string) => void>()
  return {
    documentId,
    onCommitted: (listener: (id: string) => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    accept: () => {
      for (const listener of listeners) listener(documentId)
    },
    listeners,
  }
}

function watched() {
  const client = new QueryClient()
  const invalidated: unknown[][] = []
  client.invalidateQueries = ((filters?: { queryKey?: unknown[] }) => {
    invalidated.push(filters?.queryKey ?? [])
    return Promise.resolve()
  }) as typeof client.invalidateQueries
  return { client, invalidated }
}

describe('a note is read again when its push is accepted', () => {
  test('the push accepted after the editor has gone still refreshes the note and the library', () => {
    const document = fakeDocument()
    const { client, invalidated } = watched()
    // The editor mounts; it lets go of the document (its teardowns run) before the push is accepted.
    refreshOnCommit(document, client)
    document.accept()
    expect(invalidated).toEqual([[...noteKey('note:a')], [...noteLibraryKey]])
  })

  test('a note reopened twice is read once per accepted push, not twice', () => {
    const document = fakeDocument()
    const { client, invalidated } = watched()
    refreshOnCommit(document, client)
    refreshOnCommit(document, client)
    document.accept()
    expect(invalidated).toHaveLength(2)
    expect(document.listeners.size).toBe(1)
  })

  test('another cache of the same document is told as well', () => {
    const document = fakeDocument()
    const one = watched()
    const two = watched()
    refreshOnCommit(document, one.client)
    refreshOnCommit(document, two.client)
    document.accept()
    expect(one.invalidated).toHaveLength(2)
    expect(two.invalidated).toHaveLength(2)
  })

  test('each accepted push refreshes again', () => {
    const document = fakeDocument()
    const { client, invalidated } = watched()
    refreshOnCommit(document, client)
    document.accept()
    document.accept()
    expect(invalidated).toHaveLength(4)
  })
})
