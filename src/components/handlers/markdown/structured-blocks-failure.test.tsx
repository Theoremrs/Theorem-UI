// SOURCING: StructuredBlocksEditor mounted with the repo's render helpers (test/workspace), with the Markdown
// reader made to fail as it would for a text it cannot read.
//
// What this holds: a card that cannot be opened as blocks says so and shows its text, rather than drawing nothing.
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from 'bun:test'
import { cleanup, render, waitFor } from '../../../../test/workspace'

import * as markdownImport from '@/lib/pages/markdown-import'
import { StructuredBlocksEditor } from './structured-blocks'

let reader: ReturnType<typeof spyOn>
beforeAll(() => {
  reader = spyOn(markdownImport, 'importMarkdownSpans').mockImplementation(
    () => {
      throw new Error('the text could not be read as blocks')
    },
  )
})
afterAll(() => reader.mockRestore())
afterEach(cleanup)

test('a card that cannot be opened as blocks says why and shows its text', async () => {
  const writes: string[] = []
  const { container } = await render(
    <StructuredBlocksEditor
      body={'First para.\n\n| a | b |\n| - | - |\n'}
      onBody={(next) => writes.push(next)}
    />,
  )
  const alert = await waitFor(() => container.querySelector('[role="alert"]'))
  expect(alert.textContent).toContain('could not be opened as blocks')
  expect(alert.textContent).toContain('the text could not be read as blocks')
  expect(alert.textContent).toContain('First para.')
  expect(alert.textContent).toContain('| a | b |')
  expect(writes).toEqual([])
})
