// SOURCING: the composer mounted in assistant-ui's runtime, as
// ./composer-engine.test.tsx mounts it; the page around it is a button that
// takes the focus, as the Appearance dialog's controls do.
//
// What these hold: the person's selection in the message box comes back when
// focus returns to it from elsewhere on the page, and it does not override a
// caret the person puts down themselves or the composer places.
import { afterEach, expect, test } from 'bun:test'
import { act, useEffect } from 'react'
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  useAui,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { ComposerEngine } from './composer-engine'
import { setCaretOffset, setSelectionOffsets } from './composer-dom'
import { cleanup, render, waitFor } from '../../../test/blocks/render'

afterEach(cleanup)

function Draft({ text }: { text: string }) {
  const aui = useAui()
  useEffect(() => aui.composer.setText(text), [aui, text])
  return null
}

function Harness({ text }: { text: string }) {
  const runtime = useExternalStoreRuntime({
    messages: [],
    isRunning: false,
    convertMessage: (message: ThreadMessageLike) => message,
    onNew: async () => undefined,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Draft text={text} />
      <button type="button">Appearance</button>
      <ComposerPrimitive.Root>
        <ComposerEngine label="Message input" />
      </ComposerPrimitive.Root>
    </AssistantRuntimeProvider>
  )
}

async function mounted(text: string) {
  const { container } = await render(<Harness text={text} />)
  const block = await waitFor(() => {
    if (container.querySelector('[data-composer-ready="true"]') === null)
      return null
    return container.querySelector<HTMLElement>(
      '[data-block-id][contenteditable="true"]',
    )
  })
  const button = container.querySelector('button')!
  return { block, button }
}

const selected = () => window.getSelection()?.toString() ?? ''

/** The browser's focus on a block with no selection in it: a caret at its start. */
function focusFromOutside(block: HTMLElement) {
  block.focus()
  setCaretOffset(block, 0)
}

/** The person selects in the box, then works in a control elsewhere. */
async function leave(block: HTMLElement, button: HTMLElement) {
  await act(async () => {
    block.focus()
    setSelectionOffsets(block, 6, 10)
    await Bun.sleep(10)
  })
  expect(selected()).toBe(block.textContent.slice(6, 10))
  await act(async () => {
    button.focus()
    window.getSelection()?.removeAllRanges()
    await Bun.sleep(10)
  })
  expect(selected()).toBe('')
}

test('focus coming back to the message box finds the selection it left', async () => {
  const { block, button } = await mounted('Draft with a file')
  await leave(block, button)
  await act(async () => {
    focusFromOutside(block)
    await Bun.sleep(30)
  })
  expect(selected()).toBe('with')
})

test('a press in the box places the caret where it lands', async () => {
  const { block, button } = await mounted('Draft with a file')
  await leave(block, button)
  await act(async () => {
    block.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    focusFromOutside(block)
    await Bun.sleep(30)
    block.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  expect(selected()).toBe('')
})

test('a draft that changed while the person was away takes the nearest place', async () => {
  const { block, button } = await mounted('Draft with a file')
  await leave(block, button)
  await act(async () => {
    block.textContent = 'Dr'
    focusFromOutside(block)
    await Bun.sleep(30)
  })
  expect(selected()).toBe('')
  expect(block.textContent).toBe('Dr')
})

test('a caret the composer or the person put elsewhere in the block is left', async () => {
  const { block, button } = await mounted('Draft with a file')
  await leave(block, button)
  await act(async () => {
    block.focus()
    setCaretOffset(block, 3)
    await Bun.sleep(30)
  })
  expect(selected()).toBe('')
  expect(window.getSelection()?.anchorOffset).toBe(3)
})

// The message box is one stop in the tab order: Tab and Shift+Tab reach one block, which gives back the
// place the person left (the end of the draft the first time), and one more Tab leaves the box.

const blocksOf = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLElement>(
    '[data-block-id][contenteditable="true"]',
  ),
]
/** The ids of the blocks Tab can reach. */
const stops = (container: HTMLElement) =>
  blocksOf(container)
    .filter((block) => block.tabIndex >= 0)
    .map((block) => block.dataset.blockId)
const idOf = (block: HTMLElement) => block.dataset.blockId

async function mountedAll(text: string) {
  const view = await render(<Harness text={text} />)
  await waitFor(() => {
    if (view.container.querySelector('[data-composer-ready="true"]') === null)
      return null
    return blocksOf(view.container).length >= 3 ? true : null
  })
  await act(async () => {
    await Bun.sleep(30)
  })
  return view
}

const THREE = 'alpha beta\n\ngamma\n\ndelta epsilon'

test('several blocks are one tab stop, the last until the person is in another', async () => {
  const { container } = await mountedAll(THREE)
  const blocks = blocksOf(container)
  expect(stops(container)).toEqual([idOf(blocks[2]!)])
  await act(async () => {
    blocks[0]!.focus()
    setCaretOffset(blocks[0]!, 3)
    document.dispatchEvent(new Event('selectionchange'))
    await Bun.sleep(30)
  })
  expect(stops(container)).toEqual([idOf(blocks[0]!)])
})

test('arriving by Tab the first time puts the caret at the end of the draft', async () => {
  const { container } = await mountedAll(THREE)
  const last = blocksOf(container).find(
    (block) => block.tabIndex >= 0,
  )!
  await act(async () => {
    focusFromOutside(last)
    await Bun.sleep(30)
  })
  expect(last.textContent).toBe('delta epsilon')
  expect(window.getSelection()?.anchorOffset).toBe('delta epsilon'.length)
})

test('arriving by Tab again gives back the selection that was left, in whichever block', async () => {
  const { container } = await mountedAll(THREE)
  const blocks = blocksOf(container)
  await act(async () => {
    blocks[0]!.focus()
    setSelectionOffsets(blocks[0]!, 6, 10)
    document.dispatchEvent(new Event('selectionchange'))
    await Bun.sleep(10)
  })
  await act(async () => {
    container.querySelector('button')!.focus()
    window.getSelection()?.removeAllRanges()
    await Bun.sleep(10)
  })
  const stop = blocksOf(container).find((block) => block.tabIndex >= 0)!
  expect(idOf(stop)).toBe(idOf(blocks[0]!))
  await act(async () => {
    focusFromOutside(stop)
    await Bun.sleep(30)
  })
  expect(selected()).toBe('beta')
})

test('a Tab pressed outside the editor is not read as a block move by the block editor', async () => {
  const { container } = await mountedAll(THREE)
  const outside = document.createElement('input')
  document.body.append(outside)
  const heard: number[] = []
  // The block editor listens on the document, and moves to the next or previous block on a Tab by `keyCode`.
  const listener = (event: KeyboardEvent) => heard.push(event.keyCode)
  document.addEventListener('keydown', listener)
  try {
    await act(async () => {
      outside.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', keyCode: 9, bubbles: true }),
      )
    })
    expect(heard).toEqual([0])
    // A Tab inside an editor is still its own.
    const editor = document.createElement('div')
    editor.className = 'codex-editor'
    const inner = document.createElement('input')
    editor.append(inner)
    document.body.append(editor)
    await act(async () => {
      inner.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', keyCode: 9, bubbles: true }),
      )
    })
    expect(heard).toEqual([0, 9])
    // And other keys are untouched.
    await act(async () => {
      outside.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'a', keyCode: 65, bubbles: true }),
      )
    })
    expect(heard).toEqual([0, 9, 65])
  } finally {
    document.removeEventListener('keydown', listener)
    outside.remove()
  }
  expect(container.isConnected).toBe(true)
})
