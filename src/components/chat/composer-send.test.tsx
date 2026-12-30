// SOURCING: ComposerEditor inside assistant-ui's composer (the same seam
// composer-editor.test.tsx uses), driven the way a person drives it: typed
// text, Shift+Enter, a paste. What is read is what the provider receives.
//
// What these hold: what is sent is what the person typed. A line break stays
// a line break, a blank line starts a paragraph, a trailing break is not sent,
// and ordinary punctuation reaches the model without backslashes.
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { AppendMessage, ThreadMessageLike } from '@assistant-ui/react'
import { ComposerEditor } from './composer-editor'
import { setCaretOffset } from './composer-dom'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'

afterEach(cleanup)

function Harness({ sent }: { sent: AppendMessage[] }) {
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
      <ComposerPrimitive.Root>
        <ComposerEditor label="Message input" />
        <ComposerPrimitive.Send aria-label="Send message">
          Send
        </ComposerPrimitive.Send>
      </ComposerPrimitive.Root>
    </AssistantRuntimeProvider>
  )
}

const blocks = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLElement>(
    '[data-composer-ready="true"] [data-block-id][contenteditable="true"]',
  ),
]

/** The block holds these lines, as the browser makes them: text, `<br>`, text. */
async function typeLines(line: HTMLElement, lines: string[]) {
  await act(async () => {
    line.replaceChildren(
      ...lines.flatMap((text, index) => [
        ...(index > 0 ? [line.ownerDocument.createElement('br')] : []),
        line.ownerDocument.createTextNode(text),
      ]),
    )
    setCaretOffset(line, lines.join('\n').length)
    line.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        inputType: 'insertText',
        data: lines.at(-1),
      }),
    )
    line.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'insertText',
        data: lines.at(-1),
      }),
    )
    await Bun.sleep(15)
  })
}

const shiftEnter = (line: HTMLElement) =>
  act(async () => {
    line.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Enter',
        shiftKey: true,
      }),
    )
    await Bun.sleep(15)
  })

const paste = (line: HTMLElement, text: string) =>
  act(async () => {
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: {
        files: [],
        getData: (type: string) => (type === 'text/plain' ? text : ''),
      },
    })
    line.dispatchEvent(event)
    await Bun.sleep(15)
  })

/** Run the steps in a fresh composer, send, and read the text the provider got. */
async function sentAfter(
  steps: (container: HTMLElement) => Promise<void>,
): Promise<string[]> {
  const sent: AppendMessage[] = []
  const { container } = await render(<Harness sent={sent} />)
  await waitFor(() => blocks(container)[0])
  await act(async () => {
    await Bun.sleep(100)
  })
  await steps(container)
  const send = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Send message"]',
  )!
  await waitFor(() => !send.disabled)
  await click(send)
  await waitFor(() => sent.length)
  return sent.map((message) =>
    message.content
      .map((part) => (part.type === 'text' ? part.text : `<${part.type}>`))
      .join('|'),
  )
}

describe('what the provider receives', () => {
  test('a pasted list keeps its lines', async () => {
    expect(
      await sentAfter((c) => paste(blocks(c)[0]!, '- one\n- two')),
    ).toEqual(['- one\n- two'])
  })

  test('pasted commands keep their line breaks, with no backslash at the end of a line', async () => {
    expect(
      await sentAfter((c) => paste(blocks(c)[0]!, 'cd app\nbun test')),
    ).toEqual(['cd app\nbun test'])
  })

  test('a blank line in a paste starts a paragraph, and a trailing newline is dropped', async () => {
    let count = 0
    expect(
      await sentAfter(async (c) => {
        await paste(blocks(c)[0]!, 'one\ntwo\n\nthree\n')
        count = blocks(c).length
      }),
    ).toEqual(['one\ntwo\n\nthree'])
    expect(count).toBe(2)
  })

  test('Shift+Enter is a line break inside the paragraph', async () => {
    let count = 0
    expect(
      await sentAfter(async (c) => {
        await typeLines(blocks(c)[0]!, ['line one'])
        await shiftEnter(blocks(c)[0]!)
        await typeLines(blocks(c)[0]!, ['line one', 'line two'])
        count = blocks(c).length
      }),
    ).toEqual(['line one\nline two'])
    expect(count).toBe(1)
  })

  test('Shift+Enter on an empty line starts a new paragraph', async () => {
    let count = 0
    expect(
      await sentAfter(async (c) => {
        await typeLines(blocks(c)[0]!, ['a'])
        await shiftEnter(blocks(c)[0]!)
        await shiftEnter(blocks(c)[0]!)
        count = blocks(c).length
        await typeLines(blocks(c)[1]!, ['b'])
      }),
    ).toEqual(['a\n\nb'])
    expect(count).toBe(2)
  })

  test('a break left at the end of the message is not sent', async () => {
    expect(
      await sentAfter(async (c) => {
        await typeLines(blocks(c)[0]!, ['Draft'])
        await shiftEnter(blocks(c)[0]!)
      }),
    ).toEqual(['Draft'])
  })

  test('identifiers and punctuation typed in prose arrive as typed', async () => {
    const typed =
      'run snake_case_fn on C:\\temp with 2*3 and arr[0] and ~/x and a_b'
    expect(
      await sentAfter((c) => typeLines(blocks(c)[0]!, [typed])),
    ).toEqual([typed])
  })

  test('punctuation Markdown would read as formatting is escaped, and only that', async () => {
    expect(
      await sentAfter((c) =>
        typeLines(blocks(c)[0]!, ['keep *this* and snake_case_fn']),
      ),
    ).toEqual(['keep \\*this\\* and snake_case_fn'])
  })
})
