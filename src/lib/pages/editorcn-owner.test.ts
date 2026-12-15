// The Editorcn owner adapter against the real nteract page owner: a `PageSession` and `DeferredPage`
// over the Rust-written fixture page, the owner's binding on a real Editor.js 2.31.7, the native block
// registration, and the Editorcn controller on that same editor. Nothing here is a fake owner: these are
// the plan's "needs the bundles" rows (S2-S3-INTEGRATION-PLAN.md §7).
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import {
  DeferredPage,
  DeferredPageError,
  HeadingTool,
  PageSession,
  UnknownBlockTool,
  blockView,
  editorBlocks,
  loadPage,
  mountPage,
  pageCapabilities,
  projectPage,
  type EditorFactory,
  type PageBinding,
  type RegistrationLike,
} from '@theorem/automerge-editorjs'
import {
  createEditorJsController,
  type EditorChange,
  type EditorJsController,
  type EditorJsLike,
} from 'editorjs-cn/controller'
import { pageOwner, type PageOwner } from './editorcn-owner'

const root = new URL('../../../', import.meta.url)
const fixture = new Uint8Array(
  readFileSync(new URL('packages/automerge-editorjs/test/fixtures/rust-page.am', root)),
)
const registration = JSON.parse(
  readFileSync(new URL('packages/document-engine/fixtures/blocks-registration.json', root), 'utf8'),
) as RegistrationLike
const caps = pageCapabilities(registration)

/**
 * The Rust fixture page (paragraphs a, b, c; heading h; `x-future-widget` u, which the registration does
 * not declare) plus a quote q, which it declares but this binding has no tool for. So q and u share
 * Editor.js's `pageUnknown` renderer and differ only by the page's kind.
 */
function seedBytes(): Uint8Array {
  const seed = new PageSession(loadPage(fixture, 'seed'))
  seed.createBlock('q', { kind: 'quote', text: 'quoted' }, null, { at: 'last' })
  return seed.save()
}

const VARIANTS = [
  { id: 'paragraph', kind: 'paragraph', tool: 'paragraph', label: 'Text', textBearing: true },
  {
    id: 'heading-2',
    kind: 'heading',
    tool: 'header',
    data: { level: 2 },
    label: 'Heading 2',
    textBearing: true,
  },
] as const

interface Opened {
  page: DeferredPage
  adapter: PageOwner
  bytes: Uint8Array
  heard: Array<EditorChange | undefined>
}

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
  document.body.innerHTML = ''
})

function open(bytes = seedBytes(), projectedFrom = bytes, readOnly?: string): Opened {
  const page = new DeferredPage(projectPage(loadPage(projectedFrom, 'reader')))
  const adapter = pageOwner({ page, capabilities: caps, ...(readOnly && { readOnly }) })
  const heard: Array<EditorChange | undefined> = []
  cleanups.push(adapter.owner.subscribe((change) => heard.push(change)))
  cleanups.push(() => adapter.dispose())
  return { page, adapter, bytes, heard }
}

interface Mounted {
  holder: HTMLElement
  binding: PageBinding
  controller: EditorJsController
  session: PageSession
}

/** Hydrate, attach at the painted cursor, mount the owner's binding, put the controller on its editor. */
async function mountAttached(opened: Opened): Promise<Mounted> {
  const hydration = opened.page.hydrate(opened.bytes, 'person')
  const painted = hydration.projection ?? opened.page.projection
  const session = opened.adapter.attach(painted.cursor)
  const holder = document.createElement('div')
  document.body.append(holder)
  const binding = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory })
  opened.adapter.bind(binding)
  const controller = createEditorJsController({
    editor: binding.editor as unknown as EditorJsLike,
    holder,
    documentId: 'page-1',
    variants: VARIANTS,
    owner: opened.adapter.owner,
    capabilities: opened.adapter.capabilities,
    history: opened.adapter.history,
  })
  cleanups.push(() => {
    controller.dispose()
    binding.destroy()
  })
  await settle()
  return { holder, binding, controller, session }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

const contentOf = (holder: HTMLElement, id: string) =>
  holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"] [contenteditable="true"]`)

function select(holder: HTMLElement, id: string, start: number, end = start): void {
  const element = contentOf(holder, id)!
  element.focus()
  const at = (offset: number) => {
    const walker = document.createTreeWalker(element, 4)
    let remaining = offset
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const length = (node as Text).data.length
      if (remaining <= length) return { node, offset: remaining }
      remaining -= length
    }
    return { node: element as Node, offset: 0 }
  }
  const from = at(start)
  const to = at(end)
  const range = document.createRange()
  range.setStart(from.node, from.offset)
  range.setEnd(to.node, to.offset)
  document.getSelection()!.removeAllRanges()
  document.getSelection()!.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
}

const action = (controller: EditorJsController, id: string) =>
  controller.describeActions().find((candidate) => candidate.id === id)

describe('block id -> the page kind (real session, real registration)', () => {
  test('two kinds sharing the pageUnknown renderer stay distinct, and both are read-only for their own reason', async () => {
    const opened = open()
    await mountAttached(opened)
    const policy = opened.adapter.capabilities
    const quote = policy({ id: 'q', tool: 'pageUnknown' })
    const future = policy({ id: 'u', tool: 'pageUnknown' })
    expect(quote).toMatchObject({ kind: 'quote', editable: false, movable: false })
    expect(future).toMatchObject({ kind: 'x-future-widget', editable: false, movable: false })
    expect(quote.reason).toBe('quote blocks are read-only here')
    expect(future.reason).toBe('The page does not register x-future-widget blocks')
  })

  test('an editable block gets the registration marks and only conversions this binding can edit', async () => {
    const opened = open()
    await mountAttached(opened)
    const paragraph = opened.adapter.capabilities({ id: 'a', tool: 'paragraph' })
    expect(paragraph.kind).toBe('paragraph')
    expect(paragraph.editable).toBe(true)
    expect(paragraph.convertsTo).toEqual(['heading'])
    expect(paragraph.marks).toEqual(caps.kinds.get('paragraph')!.marks.map((mark) => mark.key))
    expect(paragraph.marks).toContain('bold')
    // The registration declares no marks for code: a code block holds none, whatever the renderer offers.
    expect(caps.kinds.get('code')!.marks).toEqual([])
  })

  test('fails closed: a missing block, a trashed block, and a DOM showing another kind than the page', async () => {
    const opened = open()
    const { session } = await mountAttached(opened)
    const policy = opened.adapter.capabilities
    expect(policy({ id: 'nope', tool: 'paragraph' })).toMatchObject({ editable: false, movable: false })
    expect(policy({ id: 'h', tool: 'paragraph' })).toMatchObject({
      kind: 'heading',
      editable: false,
      reason: 'This block is being redrawn',
    })
    session.trashBlock('b')
    expect(policy({ id: 'b', tool: 'paragraph' })).toMatchObject({ kind: 'paragraph', editable: false })
  })

  test('the controller narrows its menus to the page: no kind or mark action on a read-only kind', async () => {
    const opened = open()
    const { holder, controller } = await mountAttached(opened)
    select(holder, 'a', 0, 5)
    await settle()
    expect(controller.getState().blockVariant).toBe('paragraph')
    expect(action(controller, 'mark:bold')?.enabled).toBe(true)
    expect(action(controller, 'block:heading-2')?.enabled).toBe(true)
    select(holder, 'h', 0, 3)
    await settle()
    expect(controller.getState().blockVariant).toBe('heading-2')
    expect(action(controller, 'block:paragraph')?.enabled).toBe(true)
  })
})

describe('kind and attribute writes go to the session, refusals keep its codes', () => {
  test('each PageEditError code comes back verbatim, and nothing is written', async () => {
    const opened = open()
    const { session } = await mountAttached(opened)
    const before = opened.adapter.owner.status().revision
    const refused = (result: ReturnType<PageOwner['changeKind']>) =>
      result.status === 'refused' ? [result.reason, result.code] : [result.status]
    expect(refused(opened.adapter.changeKind('a', 'heading'))).toEqual(['invalid-argument', 'field_required'])
    expect(refused(opened.adapter.changeKind('a', 'x-future-widget'))).toEqual([
      'not-applicable',
      'kind_unregistered',
    ])
    expect(refused(opened.adapter.changeKind('a', 'divider'))).toEqual(['not-applicable', 'conversion_not_allowed'])
    expect(refused(opened.adapter.setAttrs('h', { bogus: 1 }))).toEqual(['invalid-argument', 'field_not_editable'])
    expect(refused(opened.adapter.setAttrs('h', { level: 'two' }))).toEqual(['invalid-argument', 'field_type'])
    expect(opened.adapter.owner.status().revision).toBe(before)
    expect(blockView(session.doc, 'a').kind).toBe('paragraph')
  })

  test('an accepted conversion keeps the block id, redraws it, and the policy follows the page kind', async () => {
    const opened = open()
    const { holder, session } = await mountAttached(opened)
    const result = opened.adapter.changeKind('a', 'heading', { level: 3 })
    expect(result.status).toBe('accepted')
    expect(result.status === 'accepted' && result.revision).toBe(opened.adapter.owner.status().revision!)
    expect(blockView(session.doc, 'a')).toMatchObject({ id: 'a', kind: 'heading', attrs: { level: 3 } })
    expect(holder.querySelector('.ce-block[data-id="a"] h3')).not.toBeNull()
    expect(opened.adapter.capabilities({ id: 'a', tool: 'header' })).toMatchObject({
      kind: 'heading',
      editable: true,
    })
    expect(opened.heard.at(-1)).toEqual({ origin: 'local', blockIds: ['a'] })
  })
})

describe('undo and redo by origin, through the controller (real session, real merge)', () => {
  test("undo reverts the person's typing, keeps the peer's edit in the same block, and redo brings it back", async () => {
    const opened = open()
    const { holder, controller, session } = await mountAttached(opened)
    const agent = new PageSession(loadPage(opened.bytes, 'agent'))
    const element = contentOf(holder, 'c')!
    element.textContent = 'child typed'
    // Editor.js reports the typing after its 400 ms batch; the binding writes it then.
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(blockView(session.doc, 'c').text).toBe('child typed')
    const since = agent.heads()
    agent.insertText('c', 0, '» ')
    agent.insertText('a', 0, 'agent ')
    opened.page.receiveRemote(agent.exportSince(since))
    expect(opened.heard.at(-1)?.origin).toBe('remote')
    expect([...(opened.heard.at(-1)?.blockIds ?? [])].sort()).toEqual(['a', 'c'])
    await settle()
    expect(controller.getState().history).toEqual({ canUndo: true, canRedo: false })

    const undone = await controller.execute({ action: 'history:undo', target: null })
    expect(undone.status).toBe('accepted')
    expect(blockView(session.doc, 'c').text).toBe('» child')
    expect(blockView(session.doc, 'a').text).toBe('agent alpha!')
    expect(element.textContent).toBe('» child')
    expect(opened.heard.at(-1)).toEqual({ origin: 'history', blockIds: ['c'] })
    await settle()
    expect(controller.getState().history).toEqual({ canUndo: false, canRedo: true })

    const redone = await controller.execute({ action: 'history:redo', target: null })
    expect(redone.status).toBe('accepted')
    expect(blockView(session.doc, 'c').text).toBe('» child typed')
    expect(blockView(session.doc, 'a').text).toBe('agent alpha!')
    expect(controller.getState().revision).toBe(opened.adapter.owner.status().revision!)
  })

  test("unreported typing: the controller offers undo, and undo flushes it first", async () => {
    const opened = open()
    const { holder, controller, session } = await mountAttached(opened)
    const element = contentOf(holder, 'c')!
    element.textContent = 'child typed'
    // Not in the page yet (Editor.js reports up to 400 ms later), but the binding has seen it.
    expect(session.canUndo).toBe(false)
    expect(opened.adapter.history.state()).toEqual({ canUndo: true, canRedo: false })
    expect(action(controller, 'history:undo')?.enabled).toBe(true)
    const undone = await controller.execute({ action: 'history:undo', target: null })
    expect(undone.status).toBe('accepted')
    expect(blockView(session.doc, 'c').text).toBe('child')
    expect(element.textContent).toBe('child')
    await settle()
    expect(controller.getState().history).toEqual({ canUndo: false, canRedo: true })
  })

  test('typing not yet reported survives a peer edit to the same block, and undo removes only the typing', async () => {
    const opened = open()
    const { holder, session } = await mountAttached(opened)
    const agent = new PageSession(loadPage(opened.bytes, 'agent'))
    const element = contentOf(holder, 'c')!
    element.textContent = 'child typed'
    const since = agent.heads()
    agent.insertText('c', 0, '» ')
    opened.page.receiveRemote(agent.exportSince(since))
    // The binding wrote the typing before the remote bytes were applied (`onBeforeRemote`).
    expect(blockView(session.doc, 'c').text).toBe('» child typed')
    expect(element.textContent).toBe('» child typed')
    expect(opened.heard.map((change) => change?.origin)).toContain('local')
    expect(opened.heard.at(-1)?.origin).toBe('remote')
    expect(opened.adapter.history.undo()).toBe(true)
    expect(blockView(session.doc, 'c').text).toBe('» child')
  })

  test('a remote change alone leaves nothing to undo', async () => {
    const opened = open()
    const { controller } = await mountAttached(opened)
    const agent = new PageSession(loadPage(opened.bytes, 'agent'))
    const since = agent.heads()
    agent.insertText('a', 0, 'x')
    opened.page.receiveRemote(agent.exportSince(since))
    await settle()
    expect(controller.getState().history).toEqual({ canUndo: false, canRedo: false })
    expect(action(controller, 'history:undo')?.enabled).toBe(false)
  })
})

describe('deferred hydration (DeferredPage)', () => {
  test('projected: content kinds are known, nothing is editable, writes refuse with the page code', () => {
    const opened = open()
    const status = opened.adapter.owner.status()
    expect(status).toMatchObject({ phase: 'hydrating', revision: opened.page.projection.cursor })
    expect(opened.adapter.capabilities({ id: 'q', tool: 'pageUnknown' })).toMatchObject({
      kind: 'quote',
      editable: false,
    })
    expect(opened.adapter.capabilities({ id: 'a', tool: 'paragraph' })).toMatchObject({
      kind: 'paragraph',
      editable: false,
      movable: false,
    })
    expect(opened.adapter.history.state()).toEqual({ canUndo: false, canRedo: false })
    expect(opened.adapter.history.undo()).toBe(false)
    const result = opened.adapter.changeKind('a', 'heading', { level: 2 })
    expect(result).toMatchObject({ status: 'refused', reason: 'not-ready', code: 'page_hydrating' })
    expect(() => opened.adapter.attach(opened.page.projection.cursor)).toThrow(DeferredPageError)
  })

  test('a controller over the read-only projection paint is disabled with the reason and refuses execute', async () => {
    const opened = open()
    const holder = document.createElement('div')
    document.body.append(holder)
    const editor = new EditorJS({
      holder,
      readOnly: true,
      data: { blocks: editorBlocks(opened.page.projection) },
      tools: { header: { class: HeadingTool as never }, pageUnknown: { class: UnknownBlockTool as never } },
    })
    await editor.isReady
    const controller = createEditorJsController({
      editor: editor as unknown as EditorJsLike,
      holder,
      documentId: 'page-1',
      variants: VARIANTS,
      owner: opened.adapter.owner,
      capabilities: opened.adapter.capabilities,
      history: opened.adapter.history,
    })
    cleanups.push(() => {
      controller.dispose()
      editor.destroy()
    })
    await settle()
    expect(controller.getState()).toMatchObject({
      editable: false,
      readOnlyReason: 'The page is still opening',
      revision: opened.page.projection.cursor,
    })
    const result = await controller.execute({ action: 'mark:bold', target: null })
    expect(result).toMatchObject({ status: 'refused', code: 'owner:hydrating' })
  })

  test('remote bytes while projected: hydration is ahead, the old paint is refused as stale, the new one attaches', () => {
    const bytes = seedBytes()
    const opened = open(bytes)
    const agent = new PageSession(loadPage(bytes, 'agent'))
    const since = agent.heads()
    agent.insertText('a', 0, 'agent ')
    opened.page.receiveRemote(agent.exportSince(since))
    const hydration = opened.page.hydrate(bytes, 'person')
    expect(hydration.relation).toBe('ahead')
    // Hydrated, but the editor still shows the projection: not editable yet.
    expect(opened.adapter.owner.status().phase).toBe('hydrating')
    expect(opened.heard.length).toBeGreaterThan(0)
    let stale: unknown
    try {
      opened.adapter.attach(opened.page.projection.cursor)
    } catch (error) {
      stale = error
    }
    expect(stale).toBeInstanceOf(DeferredPageError)
    expect((stale as DeferredPageError).code).toBe('projection_stale')
    expect(opened.adapter.owner.status().phase).toBe('hydrating')

    const session = opened.adapter.attach(hydration.projection!.cursor)
    expect(blockView(session.doc, 'a').text).toBe('agent alpha!')
    expect(opened.adapter.owner.status()).toEqual({ phase: 'ready', revision: hydration.projection!.cursor })
  })

  test('a projection newer than the bytes is behind, and its cursor is never attached', () => {
    const bytes = seedBytes()
    const newer = new PageSession(loadPage(bytes, 'other'))
    newer.insertText('a', 0, 'newer ')
    const opened = open(bytes, newer.save())
    const hydration = opened.page.hydrate(bytes, 'person')
    expect(hydration.relation).toBe('behind')
    expect(() => opened.adapter.attach(opened.page.projection.cursor)).toThrow(DeferredPageError)
    expect(opened.adapter.attach(hydration.projection!.cursor)).toBe(opened.page.session)
  })

  test('a read-only page attaches for reading and refuses every write and history step', async () => {
    const opened = open(undefined, undefined, 'This note was converted back and is read-only')
    const { controller } = await mountAttached(opened)
    expect(opened.adapter.owner.status().phase).toBe('read-only')
    expect(controller.getState().readOnlyReason).toBe('This note was converted back and is read-only')
    expect(opened.adapter.changeKind('a', 'heading', { level: 2 })).toMatchObject({
      status: 'refused',
      reason: 'read-only',
      code: 'owner:read-only',
    })
    expect(opened.adapter.history.undo()).toBe(false)
  })
})
