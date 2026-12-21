// SOURCING: the composer profile mounted over its own page draft
// (./composer-engine, ./composer-draft) inside assistant-ui's trigger
// primitives, which are the menus the app's shell registers around the input:
// TriggerPopoverRoot with one TriggerPopover per character, a directives
// behavior, and the items list the person picks from. The matchers are the
// shapes ./composer-tools and ./composer-mentions register -- a slash that
// starts the text or follows a space, an @ that does the same -- so what these
// hold is the contract those menus rely on: the input tells them where the
// caret is in the composer's own text, and a pick lands where it was typed.
import { afterEach, expect, test } from 'bun:test'
import { act, useEffect } from 'react'
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  defaultDirectiveFormatter,
  useAui,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type {
  TriggerAdapter,
  TriggerItem,
  TriggerMatcher,
  ThreadMessageLike,
} from '@assistant-ui/react'
import { caretOffsets } from './composer-dom'
import { ComposerEngine } from './composer-engine'
import { cleanup, render, waitFor } from '../../../test/blocks/render'

afterEach(cleanup)

const SLASH = /(?:^|\s)\/(\S*)$/u
const AT = /(?:^|\s)@(\S*)$/u

/** The composer-tools slash shape: a slash at the text's start or after space. */
const slashMatcher: TriggerMatcher = (text, _char, cursor) => {
  const query = SLASH.exec(text.slice(0, cursor))?.[1]
  if (query === undefined) return null
  return { query, offset: cursor - query.length - 1, endOffset: cursor }
}

/** The composer-mentions shape: an @ at the text's start or after space. */
const mentionMatcher: TriggerMatcher = (text, _char, cursor) => {
  const query = AT.exec(text.slice(0, cursor))?.[1]
  if (query === undefined) return null
  return { query, offset: cursor - query.length - 1, endOffset: cursor }
}

const TOOLS: TriggerItem[] = [
  { id: 'recall', type: 'tool', label: 'recall' },
  { id: 'remember', type: 'tool', label: 'remember' },
]
const RECORDS: TriggerItem[] = [
  { id: 'acme', type: 'record', label: 'Acme' },
  { id: 'globex', type: 'record', label: 'Globex' },
]
const adapterOf = (items: TriggerItem[]): TriggerAdapter => ({
  categories: () => [],
  categoryItems: () => [],
  search: (query) =>
    items.filter((item) =>
      item.label.toLowerCase().startsWith(query.toLowerCase()),
    ),
})
const slashAdapter = adapterOf(TOOLS)
const mentionAdapter = adapterOf(RECORDS)

function Draft({ text }: { text: string }) {
  const aui = useAui()
  useEffect(() => aui.composer.setText(text), [aui, text])
  return null
}

function Harness({ text }: { text: string }) {
  const runtime = useExternalStoreRuntime({
    messages: [],
    convertMessage: (message: ThreadMessageLike) => message,
    isRunning: false,
    onNew: async () => {},
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Draft text={text} />
      <ComposerPrimitive.TriggerPopoverRoot>
        <ComposerPrimitive.Root>
          {/* The shape ./composer-tools registers: the / list. */}
          <ComposerPrimitive.TriggerPopover
            char="/"
            adapter={slashAdapter}
            matcher={slashMatcher}
          >
            <ComposerPrimitive.TriggerPopover.Directive
              formatter={defaultDirectiveFormatter}
            />
            <ComposerPrimitive.TriggerPopoverItems>
              {(items) => (
                <div role="listbox" aria-label="Tools and commands">
                  {items.map((item, index) => (
                    <ComposerPrimitive.TriggerPopoverItem
                      key={item.id}
                      item={item}
                      index={index}
                    >
                      {item.label}
                    </ComposerPrimitive.TriggerPopoverItem>
                  ))}
                </div>
              )}
            </ComposerPrimitive.TriggerPopoverItems>
          </ComposerPrimitive.TriggerPopover>
          {/* The shape ./composer-mentions registers: the @ list. */}
          <ComposerPrimitive.TriggerPopover
            char="@"
            adapter={mentionAdapter}
            matcher={mentionMatcher}
          >
            <ComposerPrimitive.TriggerPopover.Directive
              formatter={defaultDirectiveFormatter}
            />
            <ComposerPrimitive.TriggerPopoverItems>
              {(items) => (
                <div role="listbox" aria-label="Records and documents">
                  {items.map((item, index) => (
                    <ComposerPrimitive.TriggerPopoverItem
                      key={item.id}
                      item={item}
                      index={index}
                    >
                      {item.label}
                    </ComposerPrimitive.TriggerPopoverItem>
                  ))}
                </div>
              )}
            </ComposerPrimitive.TriggerPopoverItems>
          </ComposerPrimitive.TriggerPopover>
          <ComposerEngine label="Message input" />
          <ComposerPrimitive.Send aria-label="Send message">
            Send
          </ComposerPrimitive.Send>
        </ComposerPrimitive.Root>
      </ComposerPrimitive.TriggerPopoverRoot>
    </AssistantRuntimeProvider>
  )
}

async function mounted(text = '') {
  const { container } = await render(<Harness text={text} />)
  const block = await waitFor(() => {
    if (container.querySelector('[data-composer-ready="true"]') === null)
      return null
    return container.querySelector<HTMLElement>(
      '[data-block-id][contenteditable="true"]',
    )
  })
  const holder = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-note-engine][role="textbox"]'),
  )
  return { container, block, holder }
}

/** Put the caret in a block, at one end of what it holds. */
async function placeCaret(element: HTMLElement, at: 'start' | 'end' = 'end') {
  await act(async () => {
    const range = document.createRange()
    range.selectNodeContents(element)
    range.collapse(at === 'start')
    const selection = window.getSelection()
    if (selection === null) throw new Error('no selection')
    selection.removeAllRanges()
    selection.addRange(range)
  })
}

/**
 * One keystroke's worth of text, as the browser delivers it.
 *
 * The key comes first, so the composer reads the caret it leaves and its own
 * grammar answers what it owns; then `beforeinput`, while the page is still as
 * it was. A binding that consumes the edit writes it to the draft itself and
 * the page follows from the model; anything it does not consume is typed here,
 * at the caret, with the caret left after what was written -- which is what a
 * browser does.
 */
async function type(element: HTMLElement, text: string) {
  for (const character of text) {
    const stroke = new KeyboardEvent('keydown', {
      key: character,
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      element.dispatchEvent(stroke)
      await Bun.sleep(5)
    })
    if (stroke.defaultPrevented) continue
    const before = new InputEvent('beforeinput', {
      inputType: 'insertText',
      data: character,
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      element.dispatchEvent(before)
      await Bun.sleep(5)
    })
    if (before.defaultPrevented) continue
    await act(async () => {
      const selection = window.getSelection()
      const range = selection?.rangeCount === 1 ? selection.getRangeAt(0) : null
      if (selection !== null && range !== null) {
        const node = document.createTextNode(character)
        range.deleteContents()
        range.insertNode(node)
        range.setStartAfter(node)
        range.collapse(true)
        selection.removeAllRanges()
        selection.addRange(range)
      }
      element.dispatchEvent(new InputEvent('input', { bubbles: true }))
      await Bun.sleep(5)
    })
  }
}

const options = () => [...document.querySelectorAll('[role="option"]')]
const labels = () => options().map((option) => option.textContent)

/** The editor reports the menu as open on the input, as the text area did. */
const expanded = (holder: HTMLElement) =>
  holder.getAttribute('aria-expanded') === 'true'
test('a slash typed into an empty draft opens the / menu', async () => {
  const { block } = await mounted()
  await placeCaret(block)
  await type(block, '/')
  await waitFor(() => options().length > 0)
  expect(labels()).toEqual(['recall', 'remember'])
})

test('an @ typed after a space opens the @ menu', async () => {
  const { block } = await mounted()
  await placeCaret(block)
  await type(block, 'ask ')
  await type(block, '@')
  await waitFor(() => options().length > 0)
  expect(labels()).toEqual(['Acme', 'Globex'])
})

test('the open menu narrows as the query is typed', async () => {
  const { block } = await mounted()
  await placeCaret(block)
  await type(block, '/')
  await waitFor(() => options().length === 2)
  expect(labels()).toEqual(['recall', 'remember'])
  await type(block, 'rem')
  await waitFor(() => options().length === 1)
  expect(labels()).toEqual(['remember'])
})

test('a slash continues a draft that was already written', async () => {
  const { block } = await mounted('Hello world')
  await waitFor(() => block.textContent === 'Hello world')
  await placeCaret(block)
  await type(block, ' /')
  await waitFor(() => options().length > 0)
  expect(labels()).toEqual(['recall', 'remember'])
  // The typed characters are the draft's, in the order they were typed: the
  // caret a menu is placed by is also where the next one gets written.
  expect(block.textContent).toBe('Hello world /')
})

test('the input says the menu is open, as the text area did', async () => {
  const { block, holder } = await mounted()
  await placeCaret(block)
  await type(block, '/')
  await waitFor(() => expanded(holder))
  const controls = holder.getAttribute('aria-controls')
  expect(holder.getAttribute('aria-expanded')).toBe('true')
  expect(holder.getAttribute('aria-haspopup')).toBe('listbox')
  // The menu it announces is the one that is open.
  expect(
    controls === null
      ? null
      : document.getElementById(controls)?.contains(options()[0]!),
  ).toBe(true)
})

/** One key, as the browser reports it to the block. */
async function key(element: HTMLElement, name: string) {
  const event = new KeyboardEvent('keydown', {
    key: name,
    bubbles: true,
    cancelable: true,
  })
  await act(async () => {
    element.dispatchEvent(event)
    await Bun.sleep(5)
  })
  return event
}

test('a slash typed into prose is the composer’s, not the block editor’s', async () => {
  const { block } = await mounted()
  await placeCaret(block)
  // The block editor answers its keys from a listener of its own on the block,
  // registered after the composer's. A slash must not reach it -- it would type
  // the character itself (the draft would never see it) and open its toolbox.
  const heard: string[] = []
  const listener = (event: Event) => heard.push((event as KeyboardEvent).key)
  block.addEventListener('keydown', listener)
  try {
    const slash = await key(block, '/')
    expect(slash.defaultPrevented).toBe(false)
    expect(heard).toEqual([])
    // Every other key is still the block editor's to hear.
    await key(block, 'a')
    expect(heard).toEqual(['a'])
  } finally {
    block.removeEventListener('keydown', listener)
  }
})

test('a keystroke leaves the caret after what it typed', async () => {
  const { block } = await mounted()
  await placeCaret(block)
  await type(block, 'hi')
  expect(block.textContent).toBe('hi')
  // Not at the start of the line: the next character, and the `/` and `@` menus,
  // are written where this one ended.
  expect(caretOffsets(block)?.start).toBe(2)
})
