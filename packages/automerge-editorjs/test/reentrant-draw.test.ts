import { expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { mountPage } from '../src/binding.ts'
import { createPage } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

// A page change that removes the focused empty line and adds a block: Editor.js moves focus when it deletes a
// block, the host's blur handler flushes the binding, and that flush draws the page from inside the draw that
// was already running. The block must still be drawn once.
test('a draw that makes Editor.js flush the binding draws a new block once', async () => {
  const session = new PageSession(createPage('reentrant'))
  session.createBlock('p1', { kind: 'paragraph', text: 'Heron ledger' }, null, { at: 'first' })
  session.createBlock('p2', { kind: 'paragraph', text: '' }, null, { at: 'after', block: 'p1' })
  const holder = document.createElement('div')
  document.body.append(holder)
  let binding: PageBinding | null = null
  const FocusFlushing = function (options: ConstructorParameters<EditorFactory>[0]) {
    const editor = new EditorJS(options)
    const ready = editor.isReady.then(() => {
      const remove = editor.blocks.delete.bind(editor.blocks)
      editor.blocks.delete = (index?: number) => {
        remove(index)
        binding?.flush(true)
      }
    })
    Object.defineProperty(editor, 'isReady', { value: ready })
    return editor
  } as unknown as EditorFactory
  binding = await mountPage({ session, holder, EditorJS: FocusFlushing })
  try {
    session.batch('insert embed block', (s) => {
      s.createBlock('code1', { kind: 'code', text: '{}', attrs: { language: 'theorem-embed' } }, null, { at: 'after', block: 'p2' })
      s.trashBlock('p2')
    })
    const ids = [...holder.querySelectorAll<HTMLElement>('.ce-block[data-id]')].map((block) => block.dataset.id)
    expect(ids).toEqual(['p1', 'code1'])
  } finally {
    binding.destroy()
    holder.remove()
  }
})
