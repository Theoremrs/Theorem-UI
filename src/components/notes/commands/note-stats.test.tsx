// SOURCING: bun:test over React in happy-dom; the note and its dates are read through spies on the two hooks note-stats composes
import { afterEach, expect, spyOn, test } from 'bun:test'
import { cleanup, render } from '../../../../test/workspace'
import * as notes from '@/lib/theorem/notes'
import * as dates from '@/lib/theorem/notes-index/note-dates'
import { useNoteFacts } from './note-stats'

afterEach(cleanup)

function Facts() {
  const facts = useNoteFacts('doc-1')
  return <output>{JSON.stringify(facts)}</output>
}

test('counts move with the note as it is typed, and the dates come from its summary', async () => {
  const note = {
    markdown: '# Plan\n\nTwo words',
    revision: { position: 7, contentDigest: 'd' },
  }
  const useNote = spyOn(notes, 'useNote').mockImplementation((() => ({
    data: note,
  })) as never)
  const useDates = spyOn(dates, 'useNoteDates').mockImplementation((() => ({
    data: {
      createdAt: new Date('2026-01-02T03:04:00Z'),
      updatedAt: new Date('2026-02-03T04:05:00Z'),
    },
  })) as never)
  const { container } = await render(<Facts />)
  const facts = JSON.parse(container.querySelector('output')?.textContent ?? '')
  expect(facts.words).toBe(3)
  expect(facts.characters).toBe(13)
  expect(facts.created).toContain('2026')
  expect(facts.edited).toContain('2026')
  expect(useDates).toHaveBeenCalledWith('doc-1', 7)
  useNote.mockRestore()
  useDates.mockRestore()
})
