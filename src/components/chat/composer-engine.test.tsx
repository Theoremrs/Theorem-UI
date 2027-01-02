// SOURCING: the composer profile mounted over its own page draft
// (./composer-engine, ./composer-draft) inside assistant-ui's external-store
// runtime, which is the composer's real surroundings: the text it holds IS the
// composer's state and the message a send produces.
//
// What these hold: the draft is what the editor writes, the composer's text is
// the draft's projection, a keyboard paste reaches the draft as a text
// operation, the grammar transforms what is typed, the fence a keystroke opens
// and the word that follows it, and the text sent is the draft's projection at
// the moment of the send.
//
// What they do not: text typed *into* a code block's CodeMirror view. Its input
// path is the browser's, and in this emulator a view that dispatches a selection
// nests its own update; the same case is driven through the real browser by
// `scripts/e2e/composer.mjs` (`--profile`).
import { afterEach, expect, test } from 'bun:test'
import { StrictMode, act, useEffect } from 'react'
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  useAui,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { AppendMessage, ThreadMessageLike } from '@assistant-ui/react'
import { useIncognitoMode } from '@/lib/theorem/memory-session'
import { ComposerEngine } from './composer-engine'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'

afterEach(cleanup)

function Draft({ text }: { text: string }) {
  const aui = useAui()
  useEffect(() => aui.composer.setText(text), [aui, text])
  return null
}

function Harness({
  text,
  sent,
  disabled = false,
}: {
  text: string
  sent: AppendMessage[]
  disabled?: boolean
}) {
  const runtime = useExternalStoreRuntime({
    messages: [],
    isDisabled: disabled,
    convertMessage: (message: ThreadMessageLike) => message,
    isRunning: false,
    onNew: async (message) => {
      sent.push(message)
    },
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Draft text={text} />
      <ComposerPrimitive.Root>
        <ComposerEngine label="Message input" />
        <ComposerPrimitive.Send aria-label="Send message">
          Send
        </ComposerPrimitive.Send>
      </ComposerPrimitive.Root>
    </AssistantRuntimeProvider>
  )
}

test('focus put on the input as a whole goes to the end of the draft', async () => {
  const { container } = await mounted('First\n\nSecond')
  const holder = container.querySelector<HTMLElement>('[role="textbox"]')!
  await act(async () => {
    holder.focus()
    await Bun.sleep(10)
  })
  const active = document.activeElement as HTMLElement
  expect(active.dataset.blockId).toBeDefined()
  expect(active.textContent).toBe('Second')
  expect(window.getSelection()?.anchorOffset).toBe('Second'.length)
})

test('a composer disabled before Editor.js mounts opens read-only', async () => {
  const { container } = await render(
    <Harness text="Held draft" sent={[]} disabled />,
  )
  const ready = await waitFor(() =>
    container.querySelector('[data-composer-ready="true"]'),
  )
  expect(ready.textContent).toContain('Held draft')
  expect(ready.querySelector('[contenteditable="true"]')).toBeNull()
})

/** The block the composer's draft is drawn as, once the editor has mounted. */
async function mounted(markdown = '') {
  const sent: AppendMessage[] = []
  const { container } = await render(<Harness text={markdown} sent={sent} />)
  const block = await waitFor(() => {
    if (container.querySelector('[data-composer-ready="true"]') === null)
      return null
    return container.querySelector<HTMLElement>(
      '[data-block-id][contenteditable="true"]',
    )
  })
  return { container, sent, block }
}

/** Type into the composer, through the editor's own input path. */
async function type(editor: HTMLElement, text: string) {
  await act(async () => {
    editor.textContent = text
    editor.dispatchEvent(
      new InputEvent('beforeinput', {
        inputType: 'insertText',
        data: text,
        bubbles: true,
      }),
    )
    editor.dispatchEvent(new InputEvent('input', { bubbles: true }))
    await Bun.sleep(10)
  })
}

/** Put the caret in a block, as a click or a keystroke would. */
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

/** One key, as the browser reports it to the editor. */
async function press(element: HTMLElement, key: string) {
  await act(async () => {
    element.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    )
    await Bun.sleep(10)
  })
}

test('a double-invoked mount leaves one editor, and the first line is its own', async () => {
  // React runs a mount effect, its cleanup and the effect again in development
  // (StrictMode). The first mount is cancelled while Editor.js is still opening,
  // and what it opened must not stay in the composer: an editable with no block
  // behind it takes the caret and the whole first line typed into it -- a fence,
  // a `/`, an `@` -- and the composer's own text stays empty.
  const sent: AppendMessage[] = []
  const { container } = await render(
    <StrictMode>
      <Harness text="" sent={sent} />
    </StrictMode>,
  )
  const holder = await waitFor(() =>
    container.querySelector<HTMLElement>('.theorem-composer-engine'),
  )
  // The composer's own block is here, and it is the only editor in the holder:
  // the cancelled mount's editor is not.
  await waitFor(() =>
    holder.querySelector('[data-composer-ready="true"]') !== null &&
    holder.querySelector('[data-block-id][contenteditable="true"]') !== null &&
    holder.querySelectorAll('.codex-editor').length === 1
      ? true
      : null,
  )
  const editables = [
    ...holder.querySelectorAll<HTMLElement>('[contenteditable="true"]'),
  ]
  expect(editables).toHaveLength(1)
  // The paragraph a person clicks first -- the first one in the composer -- is
  // the draft's own block, so the keys typed into it are the block's: three
  // backticks open a code block.
  const first = editables[0]!
  expect(first.dataset.blockId).toBeDefined()
  await placeCaret(first)
  for (const character of '```') await typeKey(first, character)
  await waitFor(() => container.querySelector('[data-kind="code"]'))
})

test('a fence line opened with Enter is a code block, with its language', async () => {
  const { container, block } = await mounted()
  await placeCaret(block)
  await type(block, '```py')
  await placeCaret(block)
  await press(block, 'Enter')
  const code = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="code"]'),
  )
  // The code block is edited in its own CodeMirror view, and its fence word is
  // what was typed on the line the fence was opened on -- not the first line
  // of the code.
  expect(code.querySelector('.cm-content')).not.toBeNull()
  expect(code.querySelector('.language-button')?.textContent).toContain('py')
})

/**
 * One key typed into a block, the way the browser delivers it: the keydown, and
 * then the text edit it makes when nothing claimed the key.
 */
async function typeKey(element: HTMLElement, key: string) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
  })
  await act(async () => {
    element.dispatchEvent(event)
    await Bun.sleep(10)
  })
  if (event.defaultPrevented) return event
  await act(async () => {
    element.textContent = `${element.textContent}${key}`
    const range = document.createRange()
    range.selectNodeContents(element)
    range.collapse(false)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    element.dispatchEvent(
      new InputEvent('beforeinput', {
        inputType: 'insertText',
        data: key,
        bubbles: true,
      }),
    )
    element.dispatchEvent(new InputEvent('input', { bubbles: true }))
    await Bun.sleep(10)
  })
  return event
}

/**
 * A key into the code view, which answers its own keys.
 *
 * `mod` is the platform's command key as CodeMirror resolves `Mod-` off macOS:
 * Control.
 */
async function keyInCode(code: HTMLElement, key: string, mod = false) {
  await act(async () => {
    code.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        keyCode: mod
          ? key.toUpperCase().charCodeAt(0)
          : key === 'Enter'
            ? 13
            : 0,
        ctrlKey: mod,
        bubbles: true,
        cancelable: true,
      }),
    )
    await Bun.sleep(10)
  })
}

/** The message a send carries, as assistant-ui hands it over. */
const payloadOf = (sent: AppendMessage[]) =>
  sent[0]!.content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('\n')

/** A fence typed the way it is typed: three backticks, then its word. */
async function fence(block: HTMLElement) {
  await placeCaret(block)
  for (const character of '```') await typeKey(block, character)
}

/** Shift+Enter: a line break in the block. */
async function breakLine(block: HTMLElement) {
  await act(async () => {
    block.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    await Bun.sleep(10)
  })
}

/** Shift+Enter twice: a blank line, which is the next paragraph. */
async function nextParagraph(block: HTMLElement) {
  await breakLine(block)
  await breakLine(block)
}

test('three backticks make a code block at once, and its word is its language', async () => {
  const { container, block } = await mounted()
  await fence(block)
  const code = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="code"] .cm-content'),
  )
  // The fence made the block on its third backtick, with nothing left over: the
  // backticks are the fence's punctuation, not the block's text.
  // Editor.js replaces the tool on a kind change; logical identity stays.
  expect(code.closest<HTMLElement>('[data-block-id]')?.dataset.blockId).toBe(
    block.dataset.blockId,
  )
  expect(code.textContent).toBe('')
  const blockElement =
    container.querySelector<HTMLElement>('[data-kind="code"]')!
  // The word typed next is the fence's word -- the language -- and never the
  // code's first line, which is what keeps `c++` a language. It is stated in the
  // block's own control while it is being typed.
  for (const character of 'c++') await typeKey(code, character)
  expect(blockElement.querySelector('.language-button')?.textContent).toContain(
    'c++',
  )
  expect(code.textContent).toBe('')
  // The space that ends the word is the fence's too: the code starts after it.
  await typeKey(code, ' ')
  expect(code.textContent).toBe('')
  expect(blockElement.querySelector('.language-button')?.textContent).toContain(
    'c++',
  )
})

test('a fence word is written when a send arrives before it is ended', async () => {
  const { container, sent, block } = await mounted('Draft')
  await placeCaret(block)
  await nextParagraph(block)
  const next = await waitFor(
    () => container.querySelectorAll<HTMLElement>('[data-block-id]')[1],
  )
  await fence(next)
  const code = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="code"] .cm-content'),
  )
  for (const character of 'ts') await typeKey(code, character)
  // Control+Enter is the composer's own send from inside a code block, and it
  // arrives before any space has ended the word.
  await keyInCode(code, 'Enter', true)
  await waitFor(() => sent.length)
  // The message is read from the draft, so the word a person was still typing
  // is the block's fence word in it.
  expect(payloadOf(sent)).toBe('Draft\n\n```ts\n\n```')
})

test('a fence word is written when the caret leaves the block', async () => {
  const { container, sent, block } = await mounted('Draft')
  await placeCaret(block)
  await nextParagraph(block)
  const next = await waitFor(
    () => container.querySelectorAll<HTMLElement>('[data-block-id]')[1],
  )
  await fence(next)
  const code = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="code"] .cm-content'),
  )
  await typeKey(code, 'p')
  await typeKey(code, 'y')
  // Reaching for the send button, the `+` menu or another block takes the caret
  // out of the code view, and the word goes with it into the block.
  await act(async () => {
    code.dispatchEvent(new FocusEvent('blur'))
    await Bun.sleep(10)
  })
  const send = await waitFor(() => {
    const found = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Send message"]',
    )
    return found !== null && !found.disabled ? found : null
  })
  await click(send)
  await waitFor(() => sent.length)
  expect(payloadOf(sent)).toBe('Draft\n\n```py\n\n```')
})

test('one Backspace makes an empty code block the paragraph it was typed from', async () => {
  const { container, block } = await mounted()
  const id = block.dataset.blockId
  await fence(block)
  const code = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="code"] .cm-content'),
  )
  await keyInCode(code, 'Backspace')
  const prose = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="paragraph"]'),
  )
  // The same block, in place: no code block is left behind and no other block
  // takes its place, so what was written around it stays where it was.
  expect(prose.dataset.blockId).toBe(id)
  expect(container.querySelectorAll('[data-block-id]')).toHaveLength(1)
  expect(container.querySelector('[data-kind="code"]')).toBeNull()
  expect(prose.textContent).toBe('')
  // The caret is in the paragraph that is that block, where the code was.
  expect(document.activeElement === prose).toBe(true)
})
test('a code block left for prose takes no fence word with it', async () => {
  const { container, block } = await mounted()
  await fence(block)
  const code = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="code"] .cm-content'),
  )
  for (const character of 'py') await typeKey(code, character)
  // The space settles the word: it is the block's language, not a draft.
  await typeKey(code, ' ')
  expect(container.querySelector('.language-button')?.textContent).toContain(
    'py',
  )
  await keyInCode(code, 'Backspace')
  const prose = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="paragraph"]'),
  )
  expect(prose.dataset.blockId).toBe(block.dataset.blockId)
  // The same block typed into as a bare fence again: the code block it becomes
  // states no word of its own, because the one it had left with the kind.
  await fence(prose)
  const again = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="code"]'),
  )
  expect(again.querySelector('.language-button')?.textContent).toContain('Text')
})

test('Backspace in code that holds text edits it, and stays', async () => {
  const { container, block } = await mounted(
    'Before\n\n```ts\nconst a = 1\n```',
  )
  const codeBlock = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="code"]'),
  )
  const code = codeBlock.querySelector<HTMLElement>('.cm-content')
  if (code === null) throw new Error('no code view')
  await keyInCode(code, 'Backspace')
  // Code with text is the code's: the block is still the code block it was, at
  // its place in the message, with its fence word.
  expect(block.dataset.kind).toBe('paragraph')
  expect(codeBlock.dataset.kind).toBe('code')
  expect(container.querySelector('[data-kind="code"]')).toBe(codeBlock)
  expect(codeBlock.querySelector('.language-button')?.textContent).toContain(
    'ts',
  )
})

test('one undo takes the fence back', async () => {
  const { container, block } = await mounted()
  await fence(block)
  const code = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="code"] .cm-content'),
  )
  await typeKey(code, 'p')
  await typeKey(code, ' ')
  await keyInCode(code, 'z', true)
  const restored = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="paragraph"]'),
  )
  expect(restored.dataset.blockId).toBe(block.dataset.blockId)
  // The transform was one transaction, and here the word and the backticks are
  // within the history's merge interval too, so the whole gesture comes back in
  // one undo: no code block, and nothing of the fence left behind.
  expect(container.querySelector('[data-kind="code"]')).toBeNull()
  expect(restored.textContent).toBe('')
})

/** Type a line key by key and send it: what the model gets. */
async function typedAndSent(line: string) {
  const { container, sent, block } = await mounted()
  await placeCaret(block)
  for (const character of line) await typeKey(block, character)
  const send = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Send message"]',
  )!
  await waitFor(() => !send.disabled)
  await click(send)
  await waitFor(() => sent.length)
  return { container, block, payload: payloadOf(sent) }
}

for (const line of [
  'use snake_case_name here and my_var_2 and __init__.py, __main__ and _private_',
  '2 * 3 * 4 and a_b_c and x *a)*b',
  'a ~~ b ~~ c, ` x ` and == y ==',
])
  test(`${line}, typed key by key, stays what was typed and is sent as typed`, async () => {
    const { block, payload } = await typedAndSent(line)
    expect(block.textContent).toBe(line)
    // Sent as Markdown that reads back as the typed text: an escape appears only where a pair would read.
    expect(payload.replaceAll('\\', '')).toBe(line)
  })

const PAIRS: Array<[typed: string, shown: string, sentAs?: string]> = [
  ['a *star*', 'a star'],
  ['a **bold**', 'a bold'],
  ['a ~~gone~~', 'a gone'],
  ['a `code`', 'a code'],
  // An underscore is never syntax: nothing is marked, and nothing is lost or escaped.
  ['a _under_', 'a _under_'],
  ['__init__.py', '__init__.py'],
  ['**__init__**', '__init__'],
]
for (const [typed, shown, sentAs] of PAIRS)
  test(`${typed} typed key by key is a mark, and is sent as Markdown that reads the same`, async () => {
    const { block, payload } = await typedAndSent(typed)
    expect(block.textContent).toBe(shown)
    expect(payload).toBe(sentAs ?? typed)
  })

test('one undo after a typed pair gives back the characters that were typed', async () => {
  const { block } = await mounted()
  await placeCaret(block)
  for (const character of 'x *star*') await typeKey(block, character)
  await waitFor(() => block.textContent === 'x star')
  await act(async () => {
    block.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'z',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    await Bun.sleep(30)
  })
  await waitFor(() => block.textContent === 'x *star*')
})

test('a fence typed under a line of text opens a code block after it', async () => {
  const { container, block } = await mounted()
  await placeCaret(block)
  for (const character of 'Before') await typeKey(block, character)
  await breakLine(block)
  for (const character of '```') await typeKey(block, character)
  const code = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="code"]'),
  )
  // The words stay a paragraph of their own; the fence is the code block after it.
  expect(block.dataset.kind).toBe('paragraph')
  expect(block.textContent).toBe('Before')
  expect(code.dataset.blockId).not.toBe(block.dataset.blockId)
})

test('Enter on a fence line under other lines opens it, and sends nothing', async () => {
  const { container, sent, block } = await mounted('Before')
  await waitFor(() => block.textContent === 'Before')
  await placeCaret(block)
  await breakLine(block)
  await type(block, 'Before\n```ts')
  await placeCaret(block)
  await press(block, 'Enter')
  const code = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-kind="code"]'),
  )
  expect(code.querySelector('.language-button')?.textContent).toContain('ts')
  expect(block.textContent).toBe('Before')
  expect(sent).toHaveLength(0)
})

test('backticks inside a line are literal, not a fence', async () => {
  const { container, block } = await mounted('see')
  await waitFor(() => block.textContent === 'see')
  await placeCaret(block)
  for (const character of '```ts') await typeKey(block, character)
  expect(container.querySelector('[data-kind="code"]')).toBeNull()
  expect(block.dataset.kind).toBe('paragraph')
  expect(block.textContent).toBe('see```ts')
})

test('typing is a draft operation and the composer text follows it', async () => {
  const { container, block } = await mounted()
  await type(block, 'Hello composer')
  await waitFor(() => block.textContent === 'Hello composer')
  expect(block.dataset.kind).toBe('paragraph')
  // The composer's own text is the draft's projection, and the send button is
  // usable on the strength of it.
  const send = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Send message"]',
  )!
  await waitFor(() => !send.disabled)
})

test('a reopened draft is the composer’s text and the message it sends', async () => {
  const { container, sent, block } = await mounted('Some **bold** text')
  await waitFor(() => block.textContent !== '')
  expect(block.textContent).toBe('Some bold text')
  const send = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Send message"]',
  )!
  await waitFor(() => !send.disabled)
  await click(send)
  await waitFor(() => sent.length)
  const payload = sent[0]!.content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('\n')
  expect(payload).toBe('Some **bold** text')
})

test('a long paste in a private chat stays in the draft, where elsewhere it becomes a file', async () => {
  const long = ['  indented', '', '', '* not a list', '1) nor this', ...Array.from({ length: 80 }, (_, n) => `private line ${n + 1}`)].join('\n')
  const attached: string[] = []
  const held: { aui?: ReturnType<typeof useAui> } = {}
  function Probe() {
    const current = useAui()
    useEffect(() => {
      held.aui = current
    }, [current])
    return null
  }
  function Chat() {
    const runtime = useExternalStoreRuntime({
      messages: [],
      convertMessage: (message: ThreadMessageLike) => message,
      onNew: async () => {},
      adapters: {
        attachments: {
          accept: 'text/plain',
          add: async ({ file }) => {
            attached.push(file.name)
            return { id: file.name, type: 'document', name: file.name, file, status: { type: 'requires-action', reason: 'composer-send' } }
          },
          remove: async () => {},
          send: async (attachment) => ({ ...attachment, status: { type: 'complete' }, content: [] }),
        },
      },
    })
    return (
      <AssistantRuntimeProvider runtime={runtime}>
        <Probe />
        <ComposerPrimitive.Root>
          <ComposerEngine label="Message input" />
        </ComposerPrimitive.Root>
      </AssistantRuntimeProvider>
    )
  }
  const { container } = await render(<Chat />)
  const block = await waitFor(() => container.querySelector<HTMLElement>('[data-composer-ready="true"] [data-block-id][contenteditable="true"]'))
  const paste = async () => {
    const data = new DataTransfer()
    data.setData('text/plain', long)
    await act(async () => {
      block.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: data }))
      await Bun.sleep(30)
    })
  }
  const chat = held.aui!.threadListItem().getState().id
  useIncognitoMode.getState().set(chat, true)
  await paste()
  await waitFor(() => held.aui!.composer().getState().text.includes(long))
  expect(attached).toEqual([])
  useIncognitoMode.getState().set(chat, false)
  await paste()
  await waitFor(() => attached.length === 1)
})

// The hint over an empty draft follows what is drawn in it, not the composer's text: that text is written after the
// binding's flush, and not at all while an input method composes. The browser changes the block's markup on its own
// (no React update is involved), so the blocks are changed here the same way.
const holderOf = (container: HTMLElement) => container.querySelector<HTMLElement>('.theorem-composer-engine')!
/** The observer answers in a microtask after the markup changes. */
const seen = () => Bun.sleep(0)

test('the hint is shown over an empty draft, hidden by a key, by a composed word and by a block with no words', async () => {
  const { container, block } = await mounted('')
  const holder = holderOf(container)
  expect(holder.getAttribute('data-draft-empty')).toBe('true')
  // A key: the block holds a word the moment it is typed, before the composer's own text has it.
  block.textContent = 'a'
  await seen()
  expect(holder.getAttribute('data-draft-empty')).toBe('false')
  block.textContent = ''
  await seen()
  expect(holder.getAttribute('data-draft-empty')).toBe('true')
  // An input method's candidate text is in the block, and the hint is not drawn over it.
  block.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  block.textContent = 'に'
  await seen()
  expect(holder.getAttribute('data-draft-empty')).toBe('false')
  block.textContent = ''
  block.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
  await seen()
  expect(holder.getAttribute('data-draft-empty')).toBe('true')
  // A block that holds something with no words in it (a list's empty item, a chip) is drawn, as it always was.
  block.innerHTML = '<ul><li></li></ul>'
  await seen()
  expect(holder.getAttribute('data-draft-empty')).toBe('false')
})

test('a draft restored from before is drawn, so the hint is not', async () => {
  const { container } = await mounted('First words')
  expect(holderOf(container).getAttribute('data-draft-empty')).toBe('false')
})
