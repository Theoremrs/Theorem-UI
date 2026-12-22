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
