import { afterEach, expect, test } from 'bun:test'
import { act, useEffect } from 'react'
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  useAui,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { AppendMessage, ThreadMessageLike } from '@assistant-ui/react'
import { Schema } from '@milkdown/kit/prose/model'
import { composerSerializer } from './composer-markdown'
import { holdPick, newPick, pickWords } from '@/lib/studio/picks'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { ComposerEditor } from './composer-editor'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'

afterEach(cleanup)

function Draft({ text }: { text: string }) {
  const aui = useAui()
  useEffect(() => aui.composer.setText(text), [aui, text])
  return null
}

function Harness({ text, sent }: { text: string; sent: AppendMessage[] }) {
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
      <ComposerPrimitive.Root>
        <ComposerEditor label="Message input" />
        <ComposerPrimitive.Send aria-label="Send message">
          Send
        </ComposerPrimitive.Send>
      </ComposerPrimitive.Root>
    </AssistantRuntimeProvider>
  )
}

/** Edit the rendered document, then inspect the payload accepted by the runtime. */
async function appendAndSend(
  markdown: string,
  append: string,
  ...edits: string[]
) {
  const sent: AppendMessage[] = []
  const { container } = await render(<Harness text={markdown} sent={sent} />)
  const editor = await waitFor(() =>
    container.querySelector<HTMLElement>(
      '.ProseMirror[contenteditable="true"]',
    ),
  )
  await waitFor(() => editor.textContent !== '')
  for (const edit of [append, ...edits])
    await act(async () => {
      Array.from(editor.querySelectorAll('p')).at(-1)!.append(edit)
      editor.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'insertText' }),
      )
      await Bun.sleep(10)
    })
  const send = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Send message"]',
  )!
  await waitFor(() => !send.disabled)
  await click(send)
  await waitFor(() => sent.length)
  return sent[0]!.content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('\n')
}

test('editing and sending preserves literal Markdown punctuation', async () => {
  const payload = await appendAndSend(
    'Use \\*literal\\* and \\[brackets\\](https://example.com).',
    '!',
  )
  const paragraph = fromMarkdown(payload).children[0]
  expect(paragraph?.type).toBe('paragraph')
  if (paragraph?.type !== 'paragraph') return
  expect(paragraph.children).toHaveLength(1)
  expect(paragraph.children[0]).toMatchObject({
    type: 'text',
    value: 'Use *literal* and [brackets](https://example.com).!',
  })
})

test('editing and sending preserves a hard line break', async () => {
  const payload = await appendAndSend('First line\\\nSecond line', '!')
  const paragraph = fromMarkdown(payload).children[0]
  expect(paragraph?.type).toBe('paragraph')
  if (paragraph?.type !== 'paragraph') return
  expect(paragraph.children).toMatchObject([
    { type: 'text', value: 'First line' },
    { type: 'break' },
    { type: 'text', value: 'Second line!' },
  ])
})

test('tool directives keep their protocol syntax when neighboring text is edited', async () => {
  const payload = await appendAndSend(
    'Use :tool[recall] and :tool[rustyweb_search] before answering',
    '.',
  )
  expect(payload).toBe(
    'Use :tool[recall] and :tool[rustyweb_search] before answering.',
  )
})

test('skill directives keep their protocol syntax, title and id, when sent', async () => {
  const payload = await appendAndSend(
    ':skill[Prototype Theorem]{name=prototype-theorem} and :skill[recall] first',
    '.',
  )
  expect(payload).toBe(
    ':skill[Prototype Theorem]{name=prototype-theorem} and :skill[recall] first.',
  )
})

test('literal link syntax next to a tool directive stays literal', async () => {
  const payload = await appendAndSend(
    'Use :tool\\[recall]\\(https://example.com) literally',
    '.',
  )
  const paragraph = fromMarkdown(payload).children[0]
  expect(paragraph?.type).toBe('paragraph')
  if (paragraph?.type !== 'paragraph') return
  expect(paragraph.children).toHaveLength(1)
  expect(paragraph.children[0]).toMatchObject({
    type: 'text',
    value: 'Use :tool[recall](https://example.com) literally.',
  })
})

test('successive edits in the last paragraph send the full draft with literal punctuation', async () => {
  const payload = await appendAndSend(
    '**First** paragraph\n\nA / path\n\nLast',
    ' and ',
    '[literal]',
    ' :tool[recall]',
  )
  const tree = fromMarkdown(payload)
  expect(tree.children).toHaveLength(3)
  expect(tree.children[0]).toMatchObject({
    type: 'paragraph',
    children: [{ type: 'strong' }, { type: 'text', value: ' paragraph' }],
  })
  expect(tree.children[1]).toMatchObject({
    type: 'paragraph',
    children: [{ value: 'A / path' }],
  })
  expect(tree.children[2]).toMatchObject({
    type: 'paragraph',
    children: [{ type: 'text', value: 'Last and [literal] :tool[recall]' }],
  })
})

test('serialization reuses only an unchanged paragraph prefix, including for caret probes', () => {
  const schema = new Schema({
    nodes: {
      doc: { content: 'paragraph+' },
      paragraph: { content: 'text*' },
      text: { inline: true },
    },
    marks: { strong: {} },
  })
  const paragraph = (text: string, strong = false) =>
    schema.node(
      'paragraph',
      null,
      text ? schema.text(text, strong ? [schema.mark('strong')] : []) : [],
    )
  const original = paragraph('original')
  const draft = (first = original, last = paragraph('last')) =>
    schema.node('doc', null, [first, last])
  const writes: number[] = []
  const serialize = composerSerializer((doc) => {
    writes.push(doc.childCount)
    const blocks: string[] = []
    doc.forEach((node) => blocks.push(node.textContent))
    return blocks.join('\n\n') + '\n'
  })
  expect(serialize(draft())).toBe('original\n\nlast\n')
  writes.length = 0
  expect(serialize(draft(original, paragraph('last!')))).toBe(
    'original\n\nlast!\n',
  )
  expect(serialize(draft(original, paragraph('last!\uE000')))).toBe(
    'original\n\nlast!\uE000\n',
  )
  expect(writes).toEqual([1, 1])
  expect(serialize(draft(paragraph('changed')))).toBe('changed\n\nlast\n')
  expect(writes.at(-1)).toBe(2)
  for (const last of [paragraph('marked', true), paragraph('')]) {
    serialize(draft(original, last))
    expect(writes.at(-1)).toBe(2)
  }
  const custom = composerSerializer((doc) => doc.textContent + '\n')
  expect(custom(draft())).toBe('originallast\n')
  expect(custom(draft(original, paragraph('new')))).toBe('originalnew\n')
})

test('S18: the words of a pick keep their syntax when sent; typed text in that shape stays typed text', async () => {
  const made = newPick({
    label: 'Row a_b *c*',
    owner: { program: { record: 'program-draft:a', content: 'program:sha256:a' } },
    place: { kind: 'control', control: 'row' },
    view: 'view-1',
  })
  holdPick(made)
  const typed = `:pick[Increment]{name=pick-000000000000} and :pick[Other]{name=${made.id}}`
  const payload = await appendAndSend('Widen', ` ${pickWords(made)}, not ${typed}`)
  expect(payload).toStartWith('Widen :pick[')
  expect(payload.match(/:pick\[/gu)).toHaveLength(1)
  expect(payload.match(/:pick\\\[/gu)).toHaveLength(2)
  // Read as Markdown, both are the words that were written.
  const paragraph = fromMarkdown(payload).children[0]
  expect(paragraph?.type === 'paragraph' && paragraph.children[0]).toMatchObject({
    value: `Widen ${pickWords(made)}, not ${typed}`,
  })
})
