// SOURCING: the composer profile mounted over its own page draft
// (./composer-engine, ./composer-draft) inside assistant-ui's trigger
// primitives, which are the menus the app's shell registers around the input:
// TriggerPopoverRoot with one TriggerPopover per character, a directives
// behavior, and the items list the person picks from. The matchers are the
// shapes ./composer-tools and ./composer-mentions register -- a slash that
// starts the text or follows a space, an @ that does the same -- so what these
// hold is the contract those menus rely on: the input tells them where the
// caret is in the composer's own text, and a pick lands where it was typed.
import { afterEach, expect, spyOn, test } from 'bun:test'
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
import { caretOffsets, setCaretOffset } from './composer-dom'
import * as projection from './composer-projection'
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

let composer: ReturnType<typeof useAui>['composer']
function Draft({ text }: { text: string }) {
  const aui = useAui()
  useEffect(() => {
    composer = aui.composer
    aui.composer.setText(text)
  }, [aui, text])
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

async function mounted(text = '', { code = false } = {}) {
  const { container } = await render(<Harness text={text} />)
  const block = await waitFor(() => {
    if (container.querySelector('[data-composer-ready="true"]') === null)
      return null
    // A code block is not editable text: its own editor is the place the caret goes.
    return container.querySelector<HTMLElement>(
      code ? '[data-block-id]' : '[data-block-id][contenteditable="true"]',
    )
  })
  const holder = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-note-engine][role="textbox"]'),
  )
  return { container, block, holder }
}

/**
 * Put the caret in a block, at one end of what it holds: where a browser puts it, before the placeholder
 * `<br>` an empty block ends with.
 */
async function placeCaret(element: HTMLElement, at: 'start' | 'end' = 'end') {
  await act(async () => {
    setCaretOffset(element, at === 'start' ? 0 : element.textContent.length)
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

// The caret and the menus: the input tells the menus where the caret is, in the composer's own text, on
// every move of it (arrow, click, Home/End), and it does so from the draft's typed positions: no block is
// rendered again, so moving a caret costs no serialization of the draft.

/** The caret in a block moved by the person: set it, and the browser says the selection changed. */
async function moveCaret(block: HTMLElement, offset: number) {
  await act(async () => {
    setCaretOffset(block, offset)
    document.dispatchEvent(new Event('selectionchange'))
    await Bun.sleep(20)
  })
}

const text = () => composer.getState().text

/** Picks the first item of the open menu. */
const pickFirst = () =>
  act(async () => {
    options()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await Bun.sleep(30)
  })

/** How many blocks have been written out for the message since `count` was made. */
function countProjections() {
  const spy = spyOn(projection, 'projectComposerBlock')
  return {
    get calls() {
      return spy.mock.calls.length
    },
    reset: () => spy.mockClear(),
    stop: () => spy.mockRestore(),
  }
}

test('a slash at the very start of a block opens the menu and picks', async () => {
  const { block } = await mounted('word')
  await waitFor(() => block.textContent === 'word')
  await moveCaret(block, 0)
  await type(block, '/')
  await waitFor(() => options().length > 0)
  expect(labels()).toEqual(['recall', 'remember'])
  await pickFirst()
  expect(text()).toBe(':tool[recall] word')
})

test('a slash at the end of bold text opens the menu inside the mark', async () => {
  const { container, block } = await mounted('**hello**')
  await waitFor(() => container.querySelector('[data-mark="bold"]'))
  await placeCaret(block)
  await type(block, ' /rec')
  expect(text()).toBe('**hello /rec**')
  await waitFor(() => options().length > 0)
  expect(labels()).toEqual(['recall'])
  await pickFirst()
  expect(text()).toBe('**hello :tool[recall]** ')
})

test('a slash in a list item opens the menu and picks', async () => {
  const { container } = await mounted('- one\n- two')
  const list = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="list"]'),
  )
  await placeCaret(list)
  await type(list, ' /')
  await waitFor(() => options().length > 0)
  expect(labels()).toEqual(['recall', 'remember'])
  await pickFirst()
  expect(text()).toBe('- one\n- two :tool[recall] ')
})

test('a slash in a block quote opens the menu and picks', async () => {
  const { container } = await mounted('> quote')
  const quote = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="quote"]'),
  )
  await placeCaret(quote)
  await type(quote, ' /')
  await waitFor(() => options().length > 0)
  expect(labels()).toEqual(['recall', 'remember'])
  await pickFirst()
  expect(text()).toBe('> quote :tool[recall] ')
})

test('a caret move closes the menu and moving back reopens it', async () => {
  const { block } = await mounted('Hello world')
  await waitFor(() => block.textContent === 'Hello world')
  await placeCaret(block)
  await type(block, ' /')
  await waitFor(() => options().length > 0)
  const end = block.textContent.length
  await moveCaret(block, 5)
  expect(options().length).toBe(0)
  await moveCaret(block, end)
  await waitFor(() => options().length > 0)
  expect(labels()).toEqual(['recall', 'remember'])
})

test('a caret move within the query narrows the menu without an edit', async () => {
  const { block } = await mounted('a /rec b')
  await waitFor(() => block.textContent === 'a /rec b')
  await moveCaret(block, 'a /rec'.length)
  await waitFor(() => options().length === 1)
  expect(labels()).toEqual(['recall'])
  await moveCaret(block, 'a /r'.length)
  expect(text()).toBe('a /rec b')
  await waitFor(() => options().length === 2)
})

test('typing a query after the slash keeps the menu and the text', async () => {
  const { block } = await mounted('Hello')
  await waitFor(() => block.textContent === 'Hello')
  await placeCaret(block)
  await type(block, ' /')
  await waitFor(() => options().length > 0)
  await type(block, 'rec')
  expect(text()).toBe('Hello /rec')
  await waitFor(() => options().length === 1)
})

test('backspacing the query keeps the menu and the text', async () => {
  const { block } = await mounted('Hello')
  await waitFor(() => block.textContent === 'Hello')
  await placeCaret(block)
  await type(block, ' /rec')
  await waitFor(() => options().length === 1)
  for (let i = 0; i < 3; i += 1) {
    const stroke = new KeyboardEvent('keydown', {
      key: 'Backspace',
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      block.dispatchEvent(stroke)
      await Bun.sleep(5)
    })
    const before = new InputEvent('beforeinput', {
      inputType: 'deleteContentBackward',
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      block.dispatchEvent(before)
      await Bun.sleep(5)
    })
    // What the browser does after it: the character before the caret goes.
    await act(async () => {
      const range = window.getSelection()!.getRangeAt(0)
      const node = range.startContainer as Text
      node.deleteData(range.startOffset - 1, 1)
      range.setStart(node, range.startOffset - 1)
      range.collapse(true)
      block.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }),
      )
      await Bun.sleep(30)
    })
  }
  expect(text()).toBe('Hello /')
  await waitFor(() => options().length === 2)
})

test('a paste-sized insert then a slash opens the menu at the right offset', async () => {
  const { block } = await mounted('start')
  await waitFor(() => block.textContent === 'start')
  await placeCaret(block)
  await type(block, ' and a long pasted tail')
  expect(text()).toBe('start and a long pasted tail')
  await type(block, ' /')
  await waitFor(() => options().length > 0)
  expect(labels()).toEqual(['recall', 'remember'])
  await pickFirst()
  expect(text()).toBe('start and a long pasted tail :tool[recall] ')
})

test('a slash carried only by a link address still opens the menu', async () => {
  const { container, block } = await mounted('[docs](https://x.com/a/b)')
  await waitFor(() => container.querySelector('a, [data-mark="link"]'))
  expect(block.textContent).toBe('docs')
  expect(text().includes('/')).toBe(true)
  await placeCaret(block)
  // A second paragraph, so the caret is outside the link.
  await type(block, ' ')
  await type(block, '/')
  await waitFor(() => options().length > 0)
  expect(labels()).toEqual(['recall', 'remember'])
})

test('a slash typed in a code block stays literal and opens no menu', async () => {
  const { container } = await mounted('```ts\nconst x = 1\n```', {
    code: true,
  })
  const code = await waitFor(() =>
    container.querySelector<HTMLElement>('.cm-content'),
  )
  await act(async () => {
    code.focus()
    await Bun.sleep(250)
  })
  const line = code.querySelector('.cm-line')!
  await act(async () => {
    line.textContent = 'const x = 1 /'
    window
      .getSelection()!
      .collapse(line.firstChild ?? line, line.textContent.length)
    code.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '/' }),
    )
    await Bun.sleep(50)
  })
  expect(text()).toBe('```ts\nconst x = 1 /\n```')
  expect(options().length).toBe(0)
})

test('moving the caret renders no block and serializes no draft', async () => {
  const { block } = await mounted('Hello world')
  await waitFor(() => block.textContent === 'Hello world')
  await placeCaret(block)
  const cost = countProjections()
  try {
    await moveCaret(block, 3)
    await moveCaret(block, 7)
    await moveCaret(block, 11)
    expect(cost.calls).toBe(0)
    expect(text()).toBe('Hello world')
  } finally {
    cost.stop()
  }
})

test('a keystroke renders the block it was typed in, once', async () => {
  const { block } = await mounted('Hello world')
  await waitFor(() => block.textContent === 'Hello world')
  await placeCaret(block)
  const cost = countProjections()
  try {
    await type(block, '!')
    expect(text()).toBe('Hello world!')
    expect(cost.calls).toBe(1)
  } finally {
    cost.stop()
  }
})
