// SOURCING: StructuredBlocksEditor mounted with the repo's render helpers
// (test/workspace), typed into as the composer's tests type (set the text of
// an editable, then the input events the browser sends).
//
// What these hold: opening a text writes nothing, and one typed edit gives the
// text with that block's bytes changed and every other block as it was written.
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { flushTextFiles } from '@/lib/handlers/file-sync'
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

/** Shows the editor again with other props, as its parent does. */
async function show(
  view: Awaited<ReturnType<typeof render>>,
  props: Parameters<typeof StructuredBlocksEditor>[0],
) {
  await act(async () => {
    view.root.render(
      <QueryClientProvider client={view.queryClient}>
        <StructuredBlocksEditor {...props} />
      </QueryClientProvider>,
    )
    await Bun.sleep(0)
  })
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

  test('_x_ and __y__ in a card are italic and bold as the file says, and a card edited beside them writes them untouched', async () => {
    const body = 'See _x_ and __y__.\n\nSecond.\n\nThird.\n'
    const writes: string[] = []
    const { container } = await mount(body, (next) => writes.push(next))
    const first = editables(container).find((block) =>
      block.textContent.startsWith('See '),
    )!
    // The file's Markdown is read: the underscores are not text.
    expect(first.textContent).toBe('See x and y.')
    expect(writes).toEqual([])
    const second = editables(container).find(
      (block) => block.textContent === 'Second.',
    )!
    await type(second, 'Second, edited.')
    await waitFor(() => writes.length > 0)
    expect(writes.at(-1)).toBe(
      'See _x_ and __y__.\n\nSecond, edited.\n\nThird.\n',
    )
  })

  test('a link to a script is text on the card: no href, and opening writes nothing', async () => {
    // A vault file can come from anywhere. The card draws a link only to an address the page opens, and
    // keeps the others as the words they were written as.
    const body =
      'See [run](javascript:alert(1)), [data](data:text/html,x), [vb](vbscript:x) and [ok](https://example.com/ok).\n\nSecond.\n\nThird.\n'
    const writes: string[] = []
    const { container } = await mount(body, (next) => writes.push(next))
    await waitFor(() => container.querySelector('a') !== null)
    const hrefs = [...container.querySelectorAll('a')].map((a) =>
      a.getAttribute('href'),
    )
    expect(hrefs.filter((href) => href !== null)).toEqual([
      'https://example.com/ok',
    ])
    const paragraph = editables(container).find((block) =>
      block.textContent.startsWith('See '),
    )!
    expect(paragraph.textContent).toBe(
      'See [run](javascript:alert(1)), [data](data:text/html,x), [vb](vbscript:x) and ok.',
    )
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

  test('typing and closing the card at once keeps the last edit, without a blur', async () => {
    const writes: string[] = []
    const view = await mount(TEXT, (next) => writes.push(next))
    const first = editables(view.container).find(
      (block) => block.textContent === 'First para.',
    )!
    await type(first, 'First para, edited.')
    cleanup()
    await act(async () => {
      await Bun.sleep(300)
    })
    expect(writes.at(-1)).toBe(
      TEXT.replace('First para.', 'First para, edited.'),
    )
  })

  test('a change of read-only state keeps what was just typed', async () => {
    const writes: string[] = []
    const view = await render(
      <StructuredBlocksEditor
        body={TEXT}
        onBody={(next) => writes.push(next)}
      />,
    )
    await waitFor(() => editables(view.container).length >= 3)
    await act(async () => {
      await Bun.sleep(200)
    })
    const first = editables(view.container).find(
      (block) => block.textContent === 'First para.',
    )!
    await type(first, 'First para, edited.')
    await show(view, {
      body: TEXT,
      readOnly: true,
      onBody: (next) => writes.push(next),
    })
    await act(async () => {
      await Bun.sleep(300)
    })
    expect(writes.at(-1)).toBe(
      TEXT.replace('First para.', 'First para, edited.'),
    )
  })

  test('an outside change arriving while typing reports the typed text first', async () => {
    const writes: string[] = []
    const view = await render(
      <StructuredBlocksEditor
        body={TEXT}
        onBody={(next) => writes.push(next)}
      />,
    )
    await waitFor(() => editables(view.container).length >= 3)
    await act(async () => {
      await Bun.sleep(200)
    })
    const first = editables(view.container).find(
      (block) => block.textContent === 'First para.',
    )!
    await type(first, 'First para, edited.')
    await show(view, {
      body: 'Outside.\n\nSecond.\n',
      onBody: (next) => writes.push(next),
    })
    await act(async () => {
      await Bun.sleep(300)
    })
    expect(writes[0]).toBe(TEXT.replace('First para.', 'First para, edited.'))
  })

  test('a page that is going away (window close, quit) takes the edit that was just typed', async () => {
    const writes: string[] = []
    const view = await mount(TEXT, (next) => writes.push(next))
    const first = editables(view.container).find(
      (block) => block.textContent === 'First para.',
    )!
    await type(first, 'First para, edited.')
    // What the desktop's `leaving` event and the page's `pagehide` both call.
    flushTextFiles()
    expect(writes.at(-1)).toBe(
      TEXT.replace('First para.', 'First para, edited.'),
    )
  })

  test('a closing tab (pagehide) takes the edit that was just typed', async () => {
    const writes: string[] = []
    const view = await mount(TEXT, (next) => writes.push(next))
    const first = editables(view.container).find(
      (block) => block.textContent === 'First para.',
    )!
    await type(first, 'First para, edited.')
    window.dispatchEvent(new Event('pagehide'))
    expect(writes.at(-1)).toBe(
      TEXT.replace('First para.', 'First para, edited.'),
    )
  })
})
