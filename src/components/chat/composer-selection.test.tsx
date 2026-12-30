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
import { capturedRegistration } from '@/lib/pages/registry/captured'
import { markDefinitions } from '@/lib/pages/registry/registry'
import { ComposerDraft } from './composer-draft'
import { ComposerEngine } from './composer-engine'
import { setSelectionOffsets } from './composer-dom'
import { createComposerSelection, linkAddress } from './composer-selection'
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
      <ComposerPrimitive.Root onSubmit={() => setSubmits((count) => count + 1)}>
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

const toolbar = () =>
  document.querySelector<HTMLElement>(
    '[data-composer-formatting] [role="toolbar"]',
  )
const item = (key: string) =>
  toolbar()?.querySelector<HTMLElement>(`[data-ec-action="mark:${key}"]`)
const link = () =>
  toolbar()?.querySelector<HTMLElement>('button[aria-label="Link"]')
const field = () =>
  document.querySelector<HTMLInputElement>('.ec-link-editor input')
const error = () =>
  document.querySelector<HTMLElement>('.ec-link-editor .ec-field-error')

async function enterAddress(input: HTMLInputElement, address: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!
    setter.call(input, address)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    input.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(false)
  })
  // Happy DOM does not synthesize a native form submit from Enter. Submit
  // the popup's real form and observe whether the enclosing composer runs too.
  await act(async () => input.form!.requestSubmit())
}

/** Select all of a block's text, as a drag over it would. */
async function selectAll(holder: HTMLElement, block: HTMLElement) {
  await act(async () => {
    block.focus()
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
  expect(toolbar()).toBeNull()
  await selectAll(holder, block)
  const bar = await waitFor(toolbar)
  expect(
    [...bar.querySelectorAll<HTMLButtonElement>('[data-ec-action]')].map(
      (button) => button.dataset.ecAction,
    ),
  ).toEqual(['mark:bold', 'mark:italic', 'mark:strike', 'mark:code'])
  expect(link()).not.toBeNull()
})

test('a toolbar press writes the mark into the draft', async () => {
  const { container, sent, holder, block } = await mounted('Select this text')
  await waitFor(() => block.textContent === 'Select this text')
  await selectAll(holder, block)
  await click(await waitFor(() => item('bold')))
  await waitFor(() => draft(container) === '**Select this text**')
  expect(sent).toHaveLength(0)
  expect(submits(container)).toBe('0')
  // The words the mark was applied to are still the selected ones, and the
  // caret is still in the message: the next press belongs to them.
  expect(window.getSelection()?.toString()).toBe('Select this text')
  expect(holder.contains(document.activeElement)).toBe(true)
  await act(async () => {
    block.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'z',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  await waitFor(() => draft(container) === 'Select this text')
})

test('the shared toolbar fills a mixed mark and toggles off a uniform mark', async () => {
  const { container, holder, block } = await mounted('Select **this** text')
  await selectAll(holder, block)
  const bold = () => item('bold')
  expect((await waitFor(bold)).getAttribute('aria-pressed')).toBe('mixed')
  await click(await waitFor(bold))
  await waitFor(() => draft(container) === '**Select this text**')
  expect((await waitFor(bold)).getAttribute('aria-pressed')).toBe('true')
  await click(await waitFor(bold))
  await waitFor(() => draft(container) === 'Select this text')
  expect((await waitFor(bold)).getAttribute('aria-pressed')).toBe('false')
  expect(window.getSelection()?.toString()).toBe('Select this text')
  expect(document.activeElement).toBe(block)
})

test('the shared address form applies a link without submitting the message', async () => {
  const { container, sent, holder, block } = await mounted('Select this text')
  await selectAll(holder, block)
  await click(await waitFor(link))
  const address = await waitFor(field)
  await waitFor(() => document.activeElement === address)
  await enterAddress(address, 'https://example.com/docs')
  await waitFor(
    () => draft(container) === '[Select this text](https://example.com/docs)',
  )
  expect(sent).toHaveLength(0)
  expect(submits(container)).toBe('0')
  expect(holder.contains(document.activeElement)).toBe(true)
  expect(window.getSelection()?.toString()).toBe('Select this text')

  await click(await waitFor(link))
  const remove = await waitFor(() =>
    [
      ...document.querySelectorAll<HTMLButtonElement>('.ec-link-editor button'),
    ].find((button) => button.textContent === 'Remove link'),
  )
  await click(remove)
  await waitFor(() => draft(container) === 'Select this text')
})

test('an address a browser would not follow is refused and remains editable', async () => {
  const { container, holder, block } = await mounted('Select this text')
  await selectAll(holder, block)
  await click(await waitFor(link))
  const address = await waitFor(field)
  await waitFor(() => document.activeElement === address)
  await enterAddress(address, 'javascript:alert(1)')
  expect(draft(container)).toBe('Select this text')
  expect((await waitFor(error)).textContent).toBe(
    'Enter a valid absolute link address',
  )
  expect(address.getAttribute('aria-invalid')).toBe('true')
  expect(document.activeElement).toBe(address)
})

test('formatting keyboard focus returns to the selected draft text on Escape', async () => {
  const { holder, block } = await mounted('Select this text')
  await selectAll(holder, block)
  const bold = await waitFor(() => item('bold'))
  await act(async () =>
    block.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'F10',
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  )
  expect(document.activeElement).toBe(bold)
  await act(async () =>
    bold.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    ),
  )
  expect(document.activeElement).toBe(block)
  await waitFor(
    () => !toolbar()?.closest('.ec-bubble')?.hasAttribute('data-open'),
  )
  expect(window.getSelection()?.toString()).toBe('Select this text')
})

test('a captured target follows the same Unicode text and refuses after that text is replaced', async () => {
  const registration = capturedRegistration()
  const draft = new ComposerDraft({ registration, text: 'a😀b' })
  const id = draft.blocks()[0]!.id
  const root = document.createElement('div')
  const block = document.createElement('div')
  block.contentEditable = 'true'
  block.tabIndex = 0
  block.dataset.blockId = id
  block.textContent = 'a😀b'
  root.append(block)
  document.body.append(root)
  const mounted = createComposerSelection(root, {
    draft,
    marks: markDefinitions(registration),
    editable: () => true,
    chrome: () => null,
    flush() {},
    placingSelection() {},
  })
  try {
    block.focus()
    setSelectionOffsets(block, 1, 3)
    const held = mounted.controller.captureSelection()!
    expect(held.kind).toBe('range')
    draft.session.insertText(id, 0, 'x')
    block.textContent = 'xa😀b'
    expect(
      await mounted.controller.execute({ action: 'mark:bold', target: held }),
    ).toMatchObject({ status: 'accepted' })
    expect(draft.text).toBe('xa**😀**b')
    draft.session.setText(id, 'xayb')
    expect(
      await mounted.controller.execute({ action: 'mark:italic', target: held }),
    ).toMatchObject({ status: 'conflict', reason: 'stale-target' })
  } finally {
    mounted.dispose()
    draft.dispose()
    root.remove()
  }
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
