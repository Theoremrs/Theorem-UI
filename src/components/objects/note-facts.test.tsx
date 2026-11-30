import { afterEach, expect, spyOn, test } from 'bun:test'
import { cleanup, render } from '../../../test/workspace'
import * as notes from '@/lib/theorem/notes'
import * as dates from '@/lib/theorem/notes-index/note-dates'
import { NoteFacts } from './object-inspector'

afterEach(cleanup)

test("Info lists a note's footnotes next to its counts", async () => {
  const useNote = spyOn(notes, 'useNote').mockImplementation((() => ({
    data: {
      markdown: 'Claim[^a] and more[^b].\n\n[^a]: First source.\n[^b]: Second.',
      revision: { position: 1, contentDigest: 'd' },
    },
  })) as never)
  const useDates = spyOn(dates, 'useNoteDates').mockImplementation((() => ({
    data: undefined,
  })) as never)
  const { container } = await render(
    <dl>
      <NoteFacts documentId="doc-1" />
    </dl>,
  )
  const text = container.textContent
  expect(text).toContain('Words')
  expect(text).toContain('Footnote a')
  expect(text).toContain('First source.')
  expect(text).toContain('Footnote b')
  useNote.mockRestore()
  useDates.mockRestore()
})
