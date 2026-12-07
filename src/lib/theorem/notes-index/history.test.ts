import { expect, test } from 'bun:test'
import { QueryClient } from '@tanstack/react-query'
import { noteKey } from '@/lib/theorem/notes'
import { historyKey } from './history'

test("a note's revisions are cached under note-history, not under the note", async () => {
  expect(historyKey('d1')).toEqual(['theorem', 'note-history', 'd1'])
  const client = new QueryClient()
  client.setQueryData(historyKey('d1'), [{ revision: 1 }])
  client.setQueryData(noteKey('d1'), { markdown: '' })
  await client.invalidateQueries({ queryKey: noteKey('d1') })
  expect(client.getQueryState(historyKey('d1'))?.isInvalidated).toBe(false)
  await client.invalidateQueries({ queryKey: historyKey('d1') })
  expect(client.getQueryState(historyKey('d1'))?.isInvalidated).toBe(true)
})
