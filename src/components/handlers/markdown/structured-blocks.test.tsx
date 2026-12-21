// SOURCING: StructuredBlocksEditor mounted with the repo's render helpers
// (test/workspace), typed into as the composer's tests type (set the text of
// an editable, then the input events the browser sends).
//
// What these hold: opening a text writes nothing, and one typed edit gives the
// text with that block's bytes changed and every other block as it was written.
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { StructuredBlocksEditor } from './structured-blocks'

afterEach(cleanup)

const TEXT =
  '---\ntitle: A\n---\n\nFirst para.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n<div>raw</div>\n\n- one\n  - nested\n\nLast.\n'

const editables = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLElement>(
    '[data-structured-blocks] [contenteditable="true"]',
  ),
]

async function mount(body: string, onBody: (next: string) => void) {
  const view = await render(
    <StructuredBlocksEditor body={body} onBody={onBody} />,
  )
  await waitFor(() => editables(view.container).length >= 3)
  // Let the editor settle: nothing it does on opening may reach the text.
  await act(async () => {
    await Bun.sleep(200)
  })
  return view
}

async function type(line: HTMLElement, value: string) {
  await act(async () => {
    line.textContent = value
    line.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        inputType: 'insertText',
        data: value,
      }),
    )
    line.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText' }),
    )
    await Bun.sleep(50)
  })
}

describe('a canvas text card', () => {
  test('opening writes nothing', async () => {
    const writes: string[] = []
    await mount(TEXT, (next) => writes.push(next))
    expect(writes).toEqual([])
  })

  test('typing in one block changes that block and no other byte', async () => {
    const writes: string[] = []
    const { container } = await mount(TEXT, (next) => writes.push(next))
    const blocks = editables(container)
    const first = blocks.find((block) => block.textContent === 'First para.')!
    await type(first, 'First para, edited.')
    await waitFor(() => writes.length > 0)
    expect(writes.at(-1)).toBe(
      TEXT.replace('First para.', 'First para, edited.'),
    )
  })

  test('typing in a table block writes the table as typed', async () => {
    const writes: string[] = []
    const { container } = await mount(TEXT, (next) => writes.push(next))
    const table = editables(container).find((block) =>
      block.textContent.startsWith('| a | b |'),
    )!
    await type(table, '| a | b |\n| - | - |\n| 1 | 3 |')
    await waitFor(() => writes.length > 0)
    expect(writes.at(-1)).toBe(TEXT.replace('| 1 | 2 |', '| 1 | 3 |'))
  })
})
