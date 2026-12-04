// SOURCING: bun:test over buildPathIndex, the map between a Notes document id, its vault path and its Files entry id.
import { expect, test } from 'bun:test'
import type { WorkspaceEntry } from '@/lib/workspace/types'
import { buildPathIndex, documentIdOfEntryId, entryIdOfDocument } from './paths'

const file = (id: string, path: string, documentId?: string): WorkspaceEntry =>
  ({
    id,
    path,
    kind: 'file',
    size: 1,
    mtimeMs: 1,
    ...(documentId && { theorem: { documentId } }),
  }) as WorkspaceEntry

test('Markdown documents map by id, path and entry; folders and other files do not', () => {
  const index = buildPathIndex([
    file('doc:a1', 'Notes/Ada.md'),
    file('vf_2', 'Notes/Engine.md', 'e2'),
    file('doc:img', 'Notes/pic.png'),
    { ...file('x', 'Notes'), kind: 'directory' },
  ])
  expect(index.byDocument.get('a1')?.path).toBe('Notes/Ada.md')
  expect(index.byDocument.get('e2')?.entryId).toBe('vf_2')
  expect(index.byPath.get('Notes/Engine.md')?.documentId).toBe('e2')
  expect(index.byEntry.get('doc:a1')?.documentId).toBe('a1')
  expect(index.byDocument.size).toBe(2)
})

test('entry ids and document ids convert both ways', () => {
  expect(documentIdOfEntryId('doc:abc')).toBe('abc')
  expect(documentIdOfEntryId('vf_1')).toBeUndefined()
  expect(entryIdOfDocument('abc')).toBe('doc:abc')
  expect(entryIdOfDocument('doc:abc')).toBe('doc:abc')
})
