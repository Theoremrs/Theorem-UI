// SOURCING: bun:test over happy-dom with the repo's render helpers (test/blocks/render), mounting Crepe through useCrepeMarkdown as note-editor.tsx does and editing it with a ProseMirror transaction from Milkdown's editorViewCtx.
import { afterEach, expect, test } from 'bun:test'
import { Crepe } from '@milkdown/crepe'
import { editorViewCtx } from '@milkdown/kit/core'
import { Milkdown, MilkdownProvider } from '@milkdown/react'
import { act, useEffect } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { useCrepeMarkdown } from './crepe-markdown'
import { noteSyntax } from './editor/note-syntax'

afterEach(cleanup)

const SOURCE = [
  '---',
  'title: Field notes',
  'tags: [alpha, beta]',
  '---',
  '',
  '* starred bullet',
  '* second   item',
  '',
  'First paragraph, __strong__.',
  '',
  'Last paragraph.',
  '',
].join('\n')

let crepe: Crepe | undefined
let flush = () => undefined as void

function Note({ markdown, saved }: { markdown: string; saved: string[] }) {
  const editor = useCrepeMarkdown({
    markdown,
    keepSource: true,
    onChange: (text) => saved.push(text),
    build: (root, { markdown: shown }) => {
      crepe = new Crepe({
        root,
        defaultValue: shown,
        featureConfigs: {
          [Crepe.Feature.CodeMirror]: {
            renderPreview: () => null,
            previewOnlyByDefault: true,
          },
          [Crepe.Feature.ImageBlock]: {
            onUpload: async () => '',
            proxyDomURL: async (url: string) => url,
          },
        },
      })
      // Notes' grammar: wikilinks, embeds, callouts and tags.
      if (markdown.includes('[[')) crepe.editor.use(noteSyntax)
      return crepe
    },
  })
  useEffect(() => {
    flush = editor.flush
  })
  return <Milkdown />
}

async function open(markdown: string) {
  const saved: string[] = []
  crepe = undefined
  const { container } = await render(
    <MilkdownProvider>
      <Note markdown={markdown} saved={saved} />
    </MilkdownProvider>,
  )
  await waitFor(() => container.querySelector('.ProseMirror'))
  // Past the listener's debounce, so opening is over.
  await act(() => new Promise((resolve) => setTimeout(resolve, 300)))
  return { container, saved }
}

function append(marker: string, text: string) {
  const view = crepe!.editor.action((ctx) => ctx.get(editorViewCtx))
  view.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'paragraph' || !node.textContent.includes(marker))
      return true
    view.dispatch(view.state.tr.insertText(text, pos + node.nodeSize - 1))
    return false
  })
}

test('a note with frontmatter shows its body only, and opening it saves nothing', async () => {
  const { container, saved } = await open(SOURCE)
  const page = container.querySelector('.ProseMirror')!
  expect(page.textContent).not.toContain('title: Field notes')
  expect(page.querySelector('hr')).toBeNull()
  act(() => flush())
  expect(saved).toEqual([])
})

test('an edit keeps the frontmatter and the blocks it did not touch as written', async () => {
  const { saved } = await open(SOURCE)
  append('Last paragraph', ' Edited.')
  act(() => flush())
  expect(saved.at(-1)).toBe(
    SOURCE.replace('Last paragraph.', 'Last paragraph. Edited.'),
  )
})

test('CRLF frontmatter and body stay CRLF through an edit', async () => {
  const crlf = SOURCE.replace(/\n/g, '\r\n')
  const { saved } = await open(crlf)
  append('First paragraph', ' More.')
  act(() => flush())
  expect(saved.at(-1)).toBe(crlf.replace('__strong__.', '__strong__. More.'))
})

const LINKED = [
  'Plan in [[Project Alpha]] and [[Work/Plan|the plan]], tagged #research/ml.',
  '',
  '![[img.png|300]]',
  '',
  '![[paper.pdf#page=3]]',
  '',
  'Last paragraph.',
  '',
].join('\n')

test('wikilinks, embeds and tags load as nodes and save as they were written', async () => {
  const { container, saved } = await open(LINKED)
  const page = container.querySelector('.ProseMirror')!
  expect(page.querySelectorAll('[data-wikilink]')).toHaveLength(2)
  expect(page.querySelectorAll('[data-wiki-embed]')).toHaveLength(2)
  expect(page.querySelectorAll('[data-note-tag]')).toHaveLength(1)
  act(() => flush())
  expect(saved).toEqual([])
  act(() => append('Last paragraph', ' More.'))
  act(() => flush())
  expect(saved.at(-1)).toBe(
    LINKED.replace('Last paragraph.', 'Last paragraph. More.'),
  )
})
