// SOURCING: the composer profile mounted over its own page draft
// (./composer-engine) inside assistant-ui's external-store runtime -- the
// composer's real surroundings -- and the selection controls that mount with it
// (./composer-selection), driven the way a person drives them: a selected range,
// a press on a toolbar item, an address typed into the field the link opens.
//
// What these hold: the toolbar is offered over a selected range and not over a
// caret, its marks are the draft's own operations (so the message carries them),
// a link is applied on Enter without the form sending, an address a browser
// would not follow is refused rather than written, and the words stay selected
// and focused after a mark lands.
import { afterEach, expect, test } from 'bun:test'
import { act, useEffect, useState } from 'react'
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  useAui,
  useAuiState,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { AppendMessage, ThreadMessageLike } from '@assistant-ui/react'
import { ComposerEngine } from './composer-engine'
import { linkAddress } from './composer-selection'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'

afterEach(cleanup)

function Draft({ text }: { text: string }) {
  const aui = useAui()
  useEffect(() => aui.composer.setText(text), [aui, text])
  return null
}

function Harness({ text, sent }: { text: string; sent: AppendMessage[] }) {
  // The form is the composer's: a submit is the message being sent, and it is
  // this paragraph that says whether one happened without a message.
  const [submits, setSubmits] = useState(0)
  const runtime = useExternalStoreRuntime({
    messages: [],
    convertMessage: (message: ThreadMessageLike) => message,
    isRunning: false,
    onNew: async (message) => {
      sent.push(message)
    },
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Draft text={text} />
      <ComposerPrimitive.Root
        onSubmitCapture={() => setSubmits((count) => count + 1)}
      >
        <ComposerEngine label="Message input" />
        <ComposerPrimitive.Send aria-label="Send message">
          Send
        </ComposerPrimitive.Send>
      </ComposerPrimitive.Root>
      <DraftText />
      <p data-testid="submits">{submits}</p>
    </AssistantRuntimeProvider>
  )
}

/** The composer's own text, which is what a send carries: the draft projected. */
function DraftText() {
  const text = useAuiState((state) => state.composer.text)
  return <pre data-testid="draft">{text}</pre>
}

/** The composer mounted over `text`, with the block it draws once it is open. */
async function mounted(text = '') {
  const sent: AppendMessage[] = []
  const { container } = await render(<Harness text={text} sent={sent} />)
  const block = await waitFor(() => {
    if (container.querySelector('[data-composer-ready="true"]') === null)
      return null
    return container.querySelector<HTMLElement>(
      '[data-block-id][contenteditable="true"]',
    )
  })
  const holder = container.querySelector<HTMLElement>('[data-note-engine]')!
  return { container, sent, block, holder }
}

/** The toolbar, as the page holds it: it is mounted beside the composer. */
const toolbar = () =>
  document.querySelector<HTMLElement>('.composer-selection')!
const item = (key: string) =>
  document.querySelector<HTMLElement>(`[data-toolbar-item="${key}"]`)
const field = () =>
  document.querySelector<HTMLInputElement>('.composer-link__address')!
const error = () =>
  document.querySelector<HTMLElement>('.composer-link__error')!

/** Select all of a block's text, as a drag over it would. */
async function selectAll(holder: HTMLElement, block: HTMLElement) {
  await act(async () => {
    const range = document.createRange()
    range.selectNodeContents(block)
    const selection = window.getSelection()
    if (selection === null) throw new Error('no selection')
    selection.removeAllRanges()
    selection.addRange(range)
    // A selection is also stated by the end of the gesture that made it, which
    // is what a DOM without `selectionchange` reports it through.
    holder.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    await Bun.sleep(10)
  })
}

/** The composer's own text, which is what a send would carry. */
const draft = (container: HTMLElement) =>
  container.querySelector('[data-testid="draft"]')?.textContent ?? ''

/** How many times the composer's form was submitted. */
const submits = (container: HTMLElement) =>
  container.querySelector('[data-testid="submits"]')?.textContent ?? ''

test('the toolbar is offered over a selection and not over a caret', async () => {
  const { holder, block } = await mounted('Select this text')
  await waitFor(() => block.textContent === 'Select this text')
  // A caret is not a range: nothing to format.
  await act(async () => {
    const range = document.createRange()
    range.setStart(block.firstChild!, 0)
    range.collapse(true)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    holder.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    await Bun.sleep(10)
  })
  expect(toolbar().hidden).toBe(true)
  await selectAll(holder, block)
  expect(toolbar().hidden).toBe(false)
  // The marks a message carries, and no others: no valued mark the composer has
  // no field for, no mark the projection would drop.
  expect(
    [...toolbar().querySelectorAll('[data-toolbar-item]')].map(
      (button) => (button as HTMLElement).dataset.toolbarItem,
    ),
  ).toEqual(['bold', 'italic', 'strike', 'code', 'link'])
})

test('a toolbar press writes the mark into the draft', async () => {
  const { container, sent, holder, block } = await mounted('Select this text')
  await waitFor(() => block.textContent === 'Select this text')
  await selectAll(holder, block)
  await click(item('bold')!)
  await waitFor(() => draft(container) === '**Select this text**')
  expect(sent).toHaveLength(0)
  expect(submits(container)).toBe('0')
  // The words the mark was applied to are still the selected ones, and the
  // caret is still in the message: the next press belongs to them.
  expect(window.getSelection()?.toString()).toBe('Select this text')
  expect(holder.contains(document.activeElement)).toBe(true)
})

test('Enter in the address applies the link without sending the message', async () => {
  const { container, sent, holder, block } = await mounted('Select this text')
  await waitFor(() => block.textContent === 'Select this text')
  await selectAll(holder, block)
  await click(item('link')!)
  expect(toolbar().hidden).toBe(true)
  await waitFor(
    () =>
      document.querySelector<HTMLElement>('.composer-link')!.hidden === false,
  )
  expect(document.activeElement).toBe(field())
  await act(async () => {
    field().value = 'https://example.com/docs'
    field().dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    )
    await Bun.sleep(10)
  })
  await waitFor(
    () => draft(container) === '[Select this text](https://example.com/docs)',
  )
  expect(sent).toHaveLength(0)
  expect(submits(container)).toBe('0')
  expect(holder.contains(document.activeElement)).toBe(true)
  expect(window.getSelection()?.toString()).toBe('Select this text')
})

test('an address a browser would not follow is refused, not written', async () => {
  const { container, holder, block } = await mounted('Select this text')
  await waitFor(() => block.textContent === 'Select this text')
  await selectAll(holder, block)
  await click(item('link')!)
  await act(async () => {
    field().value = 'javascript:alert(1)'
    field().dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    )
    await Bun.sleep(10)
  })
  expect(draft(container)).toBe('Select this text')
  expect(error().hidden).toBe(false)
  expect(
    document.querySelector('.composer-link')?.getAttribute('data-invalid'),
  ).toBe('true')
  // Still open: the address can be corrected.
  expect(document.activeElement).toBe(field())
})

test('an address is held to a protocol a message can carry', () => {
  expect(linkAddress('https://example.com/docs')).toBe(
    'https://example.com/docs',
  )
  expect(linkAddress('  https://example.com  ')).toBe('https://example.com')
  // A host on its own is what a person writing a host means.
  expect(linkAddress('example.com/docs')).toBe('https://example.com/docs')
  expect(linkAddress('mailto:person@example.com')).toBe(
    'mailto:person@example.com',
  )
  expect(linkAddress('tel:+15551234567')).toBe('tel:+15551234567')
  // A message's link is followed outside the app: nothing that runs, and no
  // address relative to whatever happens to read it.
  for (const refused of [
    '',
    '   ',
    'javascript:alert(1)',
    ' JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    'vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    '/docs',
    '#heading',
  ])
    expect(linkAddress(refused)).toBeUndefined()
})
