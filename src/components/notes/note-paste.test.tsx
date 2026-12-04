// SOURCING: none — bun:test over happy-dom; Crepe mounted as crepe-markdown.test.tsx does, with the text pasted through ProseMirror's own paste path, which Crepe's clipboard plugin (Milkdown's Markdown parser) reads
import { afterEach, expect, test } from 'bun:test'
import { Crepe } from '@milkdown/crepe'
import { editorViewCtx } from '@milkdown/kit/core'
import { Milkdown, MilkdownProvider } from '@milkdown/react'
import { act, useEffect } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { useCrepeMarkdown } from './crepe-markdown'

afterEach(cleanup)

let crepe: Crepe | undefined

function Note() {
  const editor = useCrepeMarkdown({
    markdown: '',
    onChange: () => undefined,
    build: (root, { markdown }) => {
      crepe = new Crepe({
        root,
        defaultValue: markdown,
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
      return crepe
    },
  })
  useEffect(() => void editor, [editor])
  return <Milkdown />
}

test('pasted Markdown becomes blocks, not one paragraph of text', async () => {
  const { container } = await render(
    <MilkdownProvider>
      <Note />
    </MilkdownProvider>,
  )
  await waitFor(() => container.querySelector('.ProseMirror'))
  await act(() => new Promise((resolve) => setTimeout(resolve, 300)))
  const view = crepe!.editor.action((ctx) => ctx.get(editorViewCtx))
  await act(async () => {
    const text = '# Plan\n\n- one\n- two\n\n**bold** and `code`'
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(paste, 'clipboardData', {
      value: {
        types: ['text/plain'],
        getData: (type: string) => (type === 'text/plain' ? text : ''),
        files: [],
        items: [],
      },
    })
    view.dom.dispatchEvent(paste)
  })
  const names: string[] = []
  view.state.doc.forEach((node) => names.push(node.type.name))
  expect(names).toContain('heading')
  expect(names).toContain('bullet_list')
  expect(container.querySelector('.ProseMirror h1')?.textContent).toBe('Plan')
  expect(container.querySelectorAll('.ProseMirror li')).toHaveLength(2)
  expect(container.querySelector('.ProseMirror strong')?.textContent).toBe(
    'bold',
  )
})
