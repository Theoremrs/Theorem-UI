import { expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import EditorJS from '@editorjs/editorjs'
import type { EditorFactory } from '../src/binding.ts'
import { mountPage } from '../src/binding.ts'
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
    const editor = new EditorJS(options)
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
    const editor = new EditorJS(options)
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
    retry = await mountPage({ session, holder, EditorJS })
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

test('the Enter batch saves title text typed before Editor.js starts watching the first block', async () => {
  const seed = new PageSession(createPage('early-input'))
  seed.createBlock('title', { kind: 'paragraph' }, null, { at: 'first' })
  const replica = new PageSession(loadPage(A.save(seed.doc), 'replica'))
  const session = new PageSession(loadPage(A.save(seed.doc), 'browser'))
  const from = replica.heads()
  const holder = document.createElement('div')
  document.body.append(holder)
  const idle = window.requestIdleCallback
  const held: IdleRequestCallback[] = []
  // Delay Editor.js 2.31.7's block watchers without blocking its startup work.
  window.requestIdleCallback = (callback, options) =>
    callback.toString().includes('watchBlockMutations') ? held.push(callback) : idle.call(window, callback, options)
  let binding: Awaited<ReturnType<typeof mountPage>> | undefined
  try {
    binding = await mountPage({ session, holder, EditorJS })
    expect(held.length).toBeGreaterThan(0)
    const title = holder.querySelector<HTMLElement>('[contenteditable="true"]')!
    title.textContent = '# Field notes'
    // The Editor.js Enter handler inserts a default paragraph after the title.
    binding.editor.blocks.insert('paragraph', {}, undefined, 1)
    const fields = [...holder.querySelectorAll<HTMLElement>('[contenteditable="true"]')]
    expect(fields).toHaveLength(2)
    fields[1]!.textContent = 'Fresh body.'
    await Bun.sleep(650)
    expect(fields.map((field) => field.textContent)).toEqual(['# Field notes', 'Fresh body.'])
    replica.importRemote(session.exportSince(from))
    expect(outline(replica.doc).ordered.map(([id]) => blockView(replica.doc, id).text)).toEqual(['# Field notes', 'Fresh body.'])
  } finally {
    window.requestIdleCallback = idle
    for (const callback of held) callback({ didTimeout: false, timeRemaining: () => 50 })
    binding?.destroy()
    holder.remove()
  }
})

test('a title typed before the idle subscription saves without another interaction', async () => {
  const seed = new PageSession(createPage('paused-title'))
  seed.createBlock('title', { kind: 'paragraph' }, null, { at: 'first' })
  const replica = new PageSession(loadPage(A.save(seed.doc), 'replica'))
  const session = new PageSession(loadPage(A.save(seed.doc), 'browser'))
  const from = replica.heads()
  const holder = document.createElement('div')
  document.body.append(holder)
  const idle = window.requestIdleCallback
  const held: IdleRequestCallback[] = []
  window.requestIdleCallback = (callback, options) =>
    callback.toString().includes('watchBlockMutations') ? held.push(callback) : idle.call(window, callback, options)
  let binding: Awaited<ReturnType<typeof mountPage>> | undefined
  try {
    binding = await mountPage({ session, holder, EditorJS })
    expect(held.length).toBeGreaterThan(0)
    const title = holder.querySelector('[contenteditable="true"]')
    if (title === null) throw new Error('missing title')
    title.textContent = '# Paused title'
    // Deliver both observers' records before installing Editor.js's block watcher.
    await Bun.sleep(30)
    for (const callback of held) callback({ didTimeout: false, timeRemaining: () => 50 })
    window.requestIdleCallback = idle
    await Bun.sleep(1500)
    expect(title.textContent).toBe('# Paused title')
    replica.importRemote(session.exportSince(from))
    expect(blockView(replica.doc, 'title').text).toBe('# Paused title')
  } finally {
    window.requestIdleCallback = idle
    binding?.destroy()
    holder.remove()
  }
})

test('automatic saves wait for composition and stop at teardown', async () => {
  const session = new PageSession(createPage('composition'))
  session.createBlock('title', { kind: 'paragraph' }, null, { at: 'first' })
  const holder = document.createElement('div')
  document.body.append(holder)
  const binding = await mountPage({ session, holder, EditorJS })
  try {
    const title = holder.querySelector('[contenteditable="true"]')
    if (title === null) throw new Error('missing title')
    title.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    title.textContent = 'Draft composition'
    await Bun.sleep(550)
    expect(blockView(session.doc, 'title').text).toBe('')
    title.textContent = 'Committed composition'
    title.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    await Bun.sleep(550)
    expect(blockView(session.doc, 'title').text).toBe('Committed composition')
    title.textContent = 'Discarded on teardown'
    await Bun.sleep(30)
    binding.destroy()
    await Bun.sleep(550)
    expect(blockView(session.doc, 'title').text).toBe('Committed composition')
  } finally {
    binding.destroy()
    holder.remove()
  }
})

for (const importPeer of [false, true]) {
  test(`composition end drains an empty insertion ${importPeer ? 'after a peer import' : 'without a text change'}`, async () => {
    const session = new PageSession(createPage('queued-insert'))
    session.createBlock('title', { kind: 'paragraph' }, null, { at: 'first' })
    const seed = A.save(session.doc)
    const replica = new PageSession(loadPage(seed, 'replica'))
    const peer = new PageSession(loadPage(seed, 'peer'))
    const from = replica.heads()
    const holder = document.createElement('div')
    document.body.append(holder)
    const binding = await mountPage({ session, holder, EditorJS })
    try {
      if (importPeer) {
        peer.createBlock('peer', { kind: 'paragraph', text: 'Remote' }, null, { at: 'first' })
      }
      holder.dispatchEvent(new CompositionEvent('compositionstart'))
      // Enter's structural mutation can be delivered without a content change.
      const index = importPeer ? 2 : 1
      if (importPeer) session.importRemote(peer.exportSince(from))
      const inserted = binding.editor.blocks.insert('paragraph', {}, undefined, index)
      await Bun.sleep(550)
      expect(session.doc.blocks[inserted.id]).toBeUndefined()
      holder.dispatchEvent(new CompositionEvent('compositionend'))
      await Bun.sleep(550)
      expect(binding.hasPendingEdits()).toBe(false)
      replica.importRemote(session.exportSince(from))
      expect(outline(replica.doc).ordered.map(([id]) => id)).toEqual(
        importPeer ? ['peer', 'title', inserted.id] : ['title', inserted.id],
      )
    } finally {
      binding.destroy()
      holder.remove()
    }
  })
}

for (const action of ['delete', 'move', 'save', 'peer']) {
  test(`observer-first insert preserves nested rows across ${action}`, async () => {
    const session = new PageSession(createPage('mixed-structure'))
    session.createBlock('parent', { kind: 'paragraph', text: 'Parent' }, null, { at: 'first' })
    session.createBlock('child', { kind: 'paragraph', text: 'Child' }, 'parent', { at: 'first' })
    session.createBlock('last', { kind: 'paragraph', text: 'Last' }, null, { at: 'last' })
    const seed = A.save(session.doc)
    const replica = new PageSession(loadPage(seed, 'replica'))
    const from = replica.heads()
    const holder = document.createElement('div')
    document.body.append(holder)
    let deliver = () => {}
    const EditorWithHeldEvents = function (options: ConstructorParameters<EditorFactory>[0]) {
      const config = options as Exclude<ConstructorParameters<typeof EditorJS>[0], string | undefined>
      return new EditorJS({
        ...config,
        onChange: (api, events) => {
          deliver = () => config.onChange?.(api, events)
        },
      })
    } as unknown as EditorFactory
    const binding = await mountPage({ session, holder, EditorJS: EditorWithHeldEvents })
    try {
      if (action === 'delete') binding.editor.blocks.delete(2)
      else binding.editor.blocks.move(0, 2)
      const body = binding.editor.blocks.insert('paragraph', {}, undefined, action === 'delete' ? 2 : 3)
      const editable = body.holder.querySelector('[contenteditable="true"]')
      if (editable === null) throw new Error('missing inserted paragraph')
      editable.textContent = 'Body'
      if (action === 'save') binding.flush()
      if (action === 'peer') {
        const peer = new PageSession(loadPage(seed, 'peer'))
        peer.createBlock('remote', { kind: 'paragraph', text: 'Remote' }, null, { at: 'first' })
        session.importRemote(peer.exportSince(from))
      }
      await Bun.sleep(550)
      const expected = action === 'delete' ? ['parent', 'child', body.id] : ['last', 'parent', 'child', body.id]
      // Concurrent first placements share an order key and sort by block ID.
      if (action === 'peer') expected.splice(1, 0, 'remote')
      const check = () => {
        expect([...holder.querySelectorAll<HTMLElement>('.ce-block')].map((row) => row.dataset.id)).toEqual(expected)
        replica.importRemote(session.exportSince(replica.heads()))
        expect(outline(replica.doc).ordered.map(([id]) => id)).toEqual(expected)
        expect(blockView(replica.doc, 'child').parent).toBe('parent')
        expect(blockView(replica.doc, body.id).text).toBe('Body')
      }
      check()
      const accepted = session.heads()
      deliver()
      check()
      expect(session.heads()).toEqual(accepted)
    } finally {
      binding.destroy()
      holder.remove()
    }
  })
}

test('a failed peer paint cannot turn into a local deletion', async () => {
  const session = new PageSession(createPage('failed-peer-paint'))
  session.createBlock('title', { kind: 'paragraph' }, null, { at: 'first' })
  const peer = new PageSession(loadPage(A.save(session.doc), 'peer'))
  const initial = peer.heads()
  peer.createBlock('peer', { kind: 'paragraph', text: 'Peer' }, null, { at: 'first' })
  const holder = document.createElement('div')
  document.body.append(holder)
  const errors: unknown[] = []
  const binding = await mountPage({ session, holder, EditorJS, onError: (error) => errors.push(error) })
  try {
    const blocks = binding.editor.blocks
    const insert = blocks.insert.bind(blocks)
    const failure = new Error('peer paint failed once')
    blocks.insert = (...args) => {
      if (args[6] === 'peer' && errors.length === 0) throw failure
      return insert(...args)
    }
    session.importRemote(peer.exportSince(initial))
    expect(errors).toEqual([failure])
    const row = blocks.insert('paragraph', {}, undefined, 1)
    const text = row.holder.querySelector('[contenteditable="true"]')
    if (text === null) throw new Error('missing paragraph')
    text.textContent = 'Body'
    await Bun.sleep(550)
    peer.importRemote(session.exportSince(peer.heads()))
    expect(blockView(peer.doc, 'peer').trashed).toBe(false)
    const expected = ['peer', 'title', row.id]
    expect(outline(peer.doc).ordered.map(([id]) => id)).toEqual(expected)
    expect([...holder.querySelectorAll<HTMLElement>('.ce-block')].map((el) => el.dataset.id)).toEqual(expected)
  } finally {
    binding.destroy()
    holder.remove()
  }
})

test('a moved child keeps its parent across a newly inserted sibling', async () => {
  const session = new PageSession(createPage('moved-child'))
  session.createBlock('title', { kind: 'paragraph' }, null, { at: 'first' })
  session.createBlock('last', { kind: 'paragraph', text: 'Last' }, 'title', { at: 'first' })
  session.createBlock('second', { kind: 'paragraph', text: 'Second' }, 'title', { at: 'last' })
  const replica = new PageSession(loadPage(A.save(session.doc), 'replica'))
  const holder = document.createElement('div')
  document.body.append(holder)
  const binding = await mountPage({ session, holder, EditorJS })
  try {
    binding.editor.blocks.move(1, 2)
    const row = binding.editor.blocks.insert('paragraph', {}, undefined, 2)
    const text = row.holder.querySelector('[contenteditable="true"]')
    if (text === null) throw new Error('missing paragraph')
    text.textContent = 'Body'
    await Bun.sleep(650)
    replica.importRemote(session.exportSince(replica.heads()))
    const expected = ['title', 'second', row.id, 'last']
    expect(outline(replica.doc).ordered.map(([id]) => id)).toEqual(expected)
    expect(expected.slice(1).map((id) => blockView(replica.doc, id).parent)).toEqual(['title', 'title', 'title'])
    expect([...holder.querySelectorAll<HTMLElement>('.ce-block')].map((el) => el.dataset.id)).toEqual(expected)
  } finally {
    binding.destroy()
    holder.remove()
  }
})
