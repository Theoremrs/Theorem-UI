import { expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import EditorJS from '@editorjs/editorjs'
import { mountPage, type EditorFactory } from '../src/binding.ts'
import { blockView, createPage, loadPage, outline } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

test('an edit after the initial render preserves a title committed during mount', async () => {
  const session = new PageSession(createPage('mount-order'))
  const original = A.save(session.doc)
  const server = new PageSession(loadPage(original, 'server'))
  const originalHeads = server.heads()
  server.createBlock('heading', { kind: 'heading', text: 'Field notes' }, null, { at: 'first' })
  const serverHeads = server.heads()
  const titleDelta = server.exportSince(originalHeads)
  const holder = document.createElement('div')
  document.body.append(holder)
  const EditorWithConcurrentTitle = function (options: ConstructorParameters<EditorFactory>[0]) {
    const editor = new EditorJS(options as ConstructorParameters<typeof EditorJS>[0])
    const ready = editor.isReady.then(() => {
      session.importRemote(titleDelta)
    })
    Object.defineProperty(editor, 'isReady', { value: ready })
    return editor
  } as unknown as EditorFactory
  const binding = await mountPage({ session, holder, EditorJS: EditorWithConcurrentTitle })
  try {
    const current = binding.editor.blocks.getBlockByIndex(0)
    if (current === undefined) throw new Error('no editable block')
    const predecessorIsTitle = current.id === 'heading'
    const paragraph = binding.editor.blocks.insert('paragraph', {}, undefined, predecessorIsTitle ? 1 : 0)
    const editable = paragraph.holder.querySelector('[contenteditable="true"]')
    if (editable === null) throw new Error('no paragraph text surface')
    editable.textContent = 'Body paragraph.'
    binding.flush()
    server.importRemote(session.exportSince(serverHeads))
    const visible = outline(server.doc).ordered.map(([id]) => blockView(server.doc, id).text)
    const title = blockView(server.doc, 'heading')
    expect(title.trashed).toBe(false)
    expect(visible).toEqual(['Field notes', 'Body paragraph.'])
  } finally {
    binding.destroy()
    holder.remove()
  }
})

for (const removalPath of ['during mount', 'after mount', 'through the editor']) {
  test(`last heading removed ${removalPath} leaves an unauthored placeholder`, async () => {
    const seed = new PageSession(createPage('empty-outline'))
    seed.createBlock('heading', { kind: 'heading', text: 'Field notes' }, null, { at: 'first' })
    const server = new PageSession(loadPage(A.save(seed.doc), 'server'))
    const session = new PageSession(loadPage(A.save(seed.doc), 'browser'))
    const before = server.heads()
    server.trashBlock('heading')
    const removal = server.exportSince(before)
    const serverHeads = server.heads()
    const holder = document.createElement('div')
    document.body.append(holder)
    const errors: unknown[] = []
    const reported: string[] = []
    let deletions = 0
    const EditorWithDeleteLimit = function (options: ConstructorParameters<EditorFactory>[0]) {
      const config = options as Exclude<ConstructorParameters<typeof EditorJS>[0], string | undefined>
      const editor = new EditorJS({
        ...config,
        onChange: (api, events) => {
          reported.push(...(Array.isArray(events) ? events : [events]).map(({ type }) => type))
          config.onChange?.(api, events)
        },
      })
      const ready = editor.isReady.then(() => {
        const remove = editor.blocks.delete
        editor.blocks.delete = (index) => {
          if (++deletions > 3) throw new Error('repeatedly deleted the Editor.js placeholder')
          remove(index)
        }
        if (removalPath === 'during mount') session.importRemote(removal)
      })
      Object.defineProperty(editor, 'isReady', { value: ready })
      return editor
    } as unknown as EditorFactory
    let binding: Awaited<ReturnType<typeof mountPage>> | undefined
    try {
      binding = await mountPage({ session, holder, EditorJS: EditorWithDeleteLimit, onError: (error) => errors.push(error) })
      if (removalPath === 'after mount') session.importRemote(removal)
      if (removalPath === 'through the editor') binding.editor.blocks.delete(0)
      // Editor.js batches remove/add notifications for 400 ms, even for its own placeholder.
      await Bun.sleep(650)
      expect(reported).toContain('block-removed')
      expect(reported).toContain('block-added')
      expect(errors).toEqual([])
      expect(deletions).toBe(1)
      expect(binding.editor.blocks.getBlocksCount()).toBe(1)
      if (removalPath === 'through the editor') {
        expect(outline(session.doc).ordered).toEqual([])
        expect(Object.keys(session.doc.blocks)).toEqual(['heading'])
      } else {
        expect(session.heads()).toEqual(serverHeads)
      }
      const readback = new PageSession(loadPage(A.save(seed.doc), 'readback'))
      const persistedHeads = removalPath === 'through the editor' ? before : serverHeads
      if (removalPath !== 'through the editor') readback.importRemote(removal)
      const placeholder = binding.editor.blocks.getBlockByIndex(0)
      const editable = placeholder?.holder.querySelector('[contenteditable="true"]')
      if (editable == null) throw new Error('no editable placeholder')
      expect(editable.textContent).toBe('')
      editable.textContent = 'Fresh text.'
      // Exercise the immediate save path before Editor.js reports the change.
      binding.flush()
      await Bun.sleep(650)
      expect(errors).toEqual([])
      expect(binding.editor.blocks.getBlocksCount()).toBe(1)
      readback.importRemote(session.exportSince(persistedHeads))
      expect(blockView(readback.doc, 'heading').trashed).toBe(true)
      const visible = outline(readback.doc).ordered.map(([id]) => blockView(readback.doc, id).text)
      expect(visible).toEqual(['Fresh text.'])
    } finally {
      binding?.destroy()
      holder.remove()
    }
  })
}

test('failed initial paint tears down the binding before retry', async () => {
  const session = new PageSession(createPage('failed-paint'))
  session.createBlock('heading', { kind: 'heading', text: 'Original' }, null, { at: 'first' })
  const holder = document.createElement('div')
  document.body.append(holder)
  const failure = new Error('initial paint')
  const errors: unknown[] = []
  let destroyed = 0
  let reads = 0
  let lateChange = () => {}
  const EditorWithFailedPaint = function (options: ConstructorParameters<EditorFactory>[0]) {
    const notify = options.onChange as (api: unknown, event: unknown) => void
    lateChange = () => notify(undefined, { type: 'block-added', detail: { target: { id: 'heading' } } })
    const editor = new EditorJS(options as ConstructorParameters<typeof EditorJS>[0])
    const ready = editor.isReady.then(() => {
      editor.blocks.getBlocksCount = () => {
        reads += 1
        throw failure
      }
      const destroy = editor.destroy.bind(editor)
      editor.destroy = () => {
        destroyed += 1
        destroy()
        throw new Error('cleanup failed after destroy')
      }
    })
    Object.defineProperty(editor, 'isReady', { value: ready })
    return editor
  } as unknown as EditorFactory
  const heads = session.heads()
  let retry: Awaited<ReturnType<typeof mountPage>> | undefined
  try {
    await expect(mountPage({
      session, holder, EditorJS: EditorWithFailedPaint, onError: (error) => errors.push(error),
    })).rejects.toBe(failure)
    expect(destroyed).toBe(1)
    expect(holder.querySelector('.codex-editor')).toBeNull()
    retry = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory })
    lateChange()
    holder.dispatchEvent(new Event('page-check'))
    expect(reads).toBe(1)
    expect(session.heads()).toEqual(heads)
    expect(errors.map(String)).toEqual(['Error: cleanup failed after destroy'])
    const element = holder.querySelector('[contenteditable="true"]')
    if (element === null) throw new Error('retry has no editable heading')
    element.textContent = 'Edited after retry'
    retry.flush()
    expect(blockView(session.doc, 'heading').text).toBe('Edited after retry')
    const peer = new PageSession(loadPage(A.save(session.doc), 'retry-peer'))
    const beforeRemote = peer.heads()
    peer.createBlock('body', { kind: 'paragraph', text: 'Remote body' }, null, { at: 'last' })
    session.importRemote(peer.exportSince(beforeRemote))
    expect(holder.textContent).toContain('Remote body')
    expect(reads).toBe(1)
    expect(errors.map(String)).toEqual(['Error: cleanup failed after destroy'])
  } finally {
    retry?.destroy()
    holder.remove()
  }
})
