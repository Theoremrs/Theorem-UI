import { afterEach, describe, expect, test } from 'bun:test'

import {
  lockedBlock,
  type BlockCapability,
  type BlockCapabilityPolicy,
  type HistoryProvider,
  type EditorChange,
  type EditorStateKey,
  type OwnerStatus,
  type OwnerStatusSource,
} from '../src/controller/index.ts'
import { mount, settle, type Mounted } from './mount.ts'

let mounted: Mounted | null = null
afterEach(() => {
  mounted?.dispose()
  mounted = null
})

const paragraph = (text: string) => ({ type: 'paragraph', data: { text } })
const heading = (text: string) => ({
  type: 'header',
  data: { text, level: 2 },
})

/** A controllable stand-in for a document owner's status channel. */
function fakeOwner(initial: OwnerStatus) {
  let status = initial
  const listeners = new Set<(change?: EditorChange) => void>()
  const source: OwnerStatusSource = {
    status: () => status,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return {
    source,
    set(next: OwnerStatus, change?: EditorChange) {
      status = next
      for (const listener of [...listeners]) listener(change)
    },
  }
}

const action = (m: Mounted, id: string) =>
  m.controller.describeActions().find((candidate) => candidate.id === id)

describe('owner status', () => {
  test('a hydrating owner disables every edit with its reason and refuses execute', async () => {
    const owner = fakeOwner({
      phase: 'hydrating',
      reason: 'Opening the page',
      revision: 'h1',
    })
    mounted = await mount([paragraph('Hello brave world')], {
      owner: owner.source,
    })
    const { controller, select, input } = mounted
    select(0, 6, 11)
    await settle()

    const state = controller.getState()
    expect(state.editable).toBe(false)
    expect(state.readOnlyReason).toBe('Opening the page')
    expect(state.revision).toBe('h1')
    const bold = action(mounted, 'mark:bold')!
    expect(bold.enabled).toBe(false)
    expect(bold.disabledReason).toBe('Opening the page')
    expect(action(mounted, 'move:to')?.enabled).toBe(false)

    const target = controller.captureSelection()!
    expect(target.revision).toBe('h1')
    const result = await controller.execute({ action: 'mark:bold', target })
    expect(result).toEqual({
      status: 'refused',
      reason: 'not-ready',
      message: 'Opening the page',
      code: 'owner:hydrating',
    })
    expect(input(0).innerHTML).toBe('Hello brave world')
  })

  test("an owner's own code replaces owner:<phase> in the refusal", async () => {
    const owner = fakeOwner({
      phase: 'failed',
      reason: 'The server refused a change',
      code: 'page_admission[unregistered_kind]',
      revision: 'h1',
    })
    mounted = await mount([paragraph('Hello brave world')], { owner: owner.source })
    mounted.select(0, 6, 11)
    await settle()
    expect(mounted.controller.getState().readOnlyReason).toBe('The server refused a change')
    const result = await mounted.controller.execute({
      action: 'mark:bold',
      target: mounted.controller.captureSelection(),
    })
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'not-ready',
      code: 'page_admission[unregistered_kind]',
    })
  })

  test('becoming ready re-enables actions and publishes the change', async () => {
    const owner = fakeOwner({ phase: 'hydrating', revision: 'h1' })
    mounted = await mount([paragraph('Hello brave world')], {
      owner: owner.source,
    })
    const { controller, select, input } = mounted
    select(0, 6, 11)
    await settle()
    const seen: ReadonlySet<EditorStateKey>[] = []
    controller.subscribe((_, changed) => seen.push(changed))

    owner.set({ phase: 'ready', revision: 'h2' })
    expect(controller.getState().editable).toBe(true)
    expect(controller.getState().readOnlyReason).toBeNull()
    expect(seen.some((keys) => keys.has('editable'))).toBe(true)
    expect(seen.some((keys) => keys.has('revision'))).toBe(true)

    const target = controller.captureSelection()!
    expect(target.revision).toBe('h2')
    const result = await controller.execute({ action: 'mark:bold', target })
    expect(result.status).toBe('accepted')
    expect(input(0).innerHTML).toBe('Hello <b>brave</b> world')
  })

  test('a read-only owner refuses as read-only, with the default reason', async () => {
    const owner = fakeOwner({ phase: 'read-only' })
    mounted = await mount([paragraph('Old revision')], { owner: owner.source })
    mounted.select(0, 0, 3)
    await settle()
    expect(mounted.controller.getState().readOnlyReason).toBe(
      'This document is read-only',
    )
    const result = await mounted.controller.execute({
      action: 'mark:bold',
      target: mounted.controller.captureSelection(),
    })
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'read-only',
      code: 'owner:read-only',
    })
  })

  test("a target captured before the owner's revision moved is checked against its text", async () => {
    const owner = fakeOwner({ phase: 'ready', revision: 'r1' })
    mounted = await mount([paragraph('Hello brave world')], {
      owner: owner.source,
    })
    const { controller, select, input } = mounted
    select(0, 6, 11)
    await settle()
    const target = controller.captureSelection()!
    expect(target.revision).toBe('r1')

    // A remote change elsewhere moves the revision but not this text.
    owner.set({ phase: 'ready', revision: 'r2' })
    const unchanged = controller.resolveSelection(target)
    expect(unchanged).toMatchObject({
      status: 'resolved',
      target: { revision: 'r2' },
    })

    // A change to this block's text makes the old target a conflict.
    input(0).textContent = 'Hello other world'
    owner.set({ phase: 'ready', revision: 'r3' })
    const result = await controller.execute({ action: 'mark:bold', target })
    expect(result.status).toBe('conflict')
  })

  test('the last reported change and its origin reach state subscribers', async () => {
    const owner = fakeOwner({ phase: 'ready', revision: 'r1' })
    mounted = await mount([paragraph('One'), paragraph('Two')], {
      owner: owner.source,
    })
    const { controller } = mounted
    let changed: ReadonlySet<EditorStateKey> | null = null
    controller.subscribe((_, keys) => {
      changed = keys
    })
    expect(controller.getState().lastChange).toBeNull()
    const change: EditorChange = { origin: 'remote', blockIds: ['b1'] }
    owner.set({ phase: 'ready', revision: 'r2' }, change)
    expect(controller.getState().lastChange).toEqual(change)
    expect(changed!.has('lastChange')).toBe(true)
  })
})

describe('block capabilities', () => {
  // Mirrors the shape an owner registry would give: paragraphs and headings
  // are editable, anything else is kept read-only with its data intact.
  const policy: BlockCapabilityPolicy = (block) =>
    block.tool === 'paragraph'
      ? {
          editable: true,
          marks: ['bold', 'italic', 'link'],
          convertsTo: ['paragraph', 'heading'],
        }
      : block.tool === 'header'
        ? { editable: true, marks: ['italic'], movable: false }
        : { editable: false, reason: 'This block is shown read-only here' }

  test('marks a block kind does not hold are disabled with a reason', async () => {
    mounted = await mount([paragraph('Body'), heading('Title')], {
      capabilities: policy,
    })
    mounted.select(1, 0, 5)
    await settle()
    expect(action(mounted, 'mark:italic')?.enabled).toBe(true)
    const bold = action(mounted, 'mark:bold')!
    expect(bold.enabled).toBe(false)
    expect(bold.disabledReason).toBe('Bold is not available in this block')
    const refused = await mounted.controller.execute({
      action: 'mark:bold',
      target: mounted.controller.captureSelection(),
    })
    expect(refused).toMatchObject({ status: 'refused', reason: 'disabled' })
    expect(mounted.input(1).innerHTML).toBe('Title')
  })

  test('a range across blocks only offers marks every block holds', async () => {
    mounted = await mount([paragraph('Body'), heading('Title')], {
      capabilities: policy,
    })
    const { editor, controller } = mounted
    const range = document.createRange()
    range.setStart(mounted.input(0).firstChild!, 1)
    range.setEnd(mounted.input(1).firstChild!, 3)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(range)
    await settle()
    expect(editor.blocks.getBlocksCount()).toBe(2)
    expect(controller.captureSelection()?.kind).toBe('range')
    expect(action(mounted, 'mark:italic')?.enabled).toBe(true)
    expect(action(mounted, 'mark:bold')?.enabled).toBe(false)
  })

  test('kind changes follow convertsTo, and an immovable block cannot move', async () => {
    mounted = await mount([paragraph('Body'), heading('Title')], {
      capabilities: policy,
    })
    mounted.select(0, 1)
    await settle()
    expect(action(mounted, 'block:heading-2')?.enabled).toBe(true)
    expect(action(mounted, 'move:down')?.enabled).toBe(true)

    mounted.select(1, 1)
    await settle()
    const moveUp = action(mounted, 'move:up')!
    expect(moveUp.enabled).toBe(false)
    expect(moveUp.disabledReason).toBe(
      'This block cannot be moved or removed here',
    )
    expect(action(mounted, 'block:remove')?.enabled).toBe(false)
  })

  test('a read-only block offers no text, mark or kind actions', async () => {
    mounted = await mount([paragraph('Body'), heading('Title')], {
      capabilities: (block) =>
        block.tool === 'header'
          ? { editable: false, reason: 'This block is shown read-only here' }
          : { editable: true },
    })
    mounted.select(1, 0, 5)
    await settle()
    for (const id of ['mark:bold', 'link:set', 'mark:clear', 'block:paragraph']) {
      const descriptor = action(mounted, id)!
      expect(descriptor.enabled).toBe(false)
      expect(descriptor.disabledReason).toBe(
        'This block is shown read-only here',
      )
    }
  })
})

describe('placement-relative moves', () => {
  const blocks = () => [
    paragraph('A'),
    paragraph('B'),
    paragraph('C'),
    paragraph('D'),
  ]
  const order = (m: Mounted) => m.controller.blockIds?.() ?? []

  test('before and after a sibling, in both directions; ids survive', async () => {
    mounted = await mount(blocks())
    const { controller, select } = mounted
    select(0, 0)
    await settle()
    let result = await controller.execute({
      action: 'move:to',
      target: controller.captureSelection(),
      args: { after: 'b2' },
    })
    expect(result.status).toBe('accepted')
    expect(order(mounted)).toEqual(['b1', 'b2', 'b0', 'b3'])

    select(3, 0)
    await settle()
    result = await controller.execute({
      action: 'move:to',
      target: controller.captureSelection(),
      args: { before: 'b1' },
    })
    expect(result.status).toBe('accepted')
    expect(order(mounted)).toEqual(['b3', 'b1', 'b2', 'b0'])
  })

  test('refuses an ambiguous, self-referential or missing placement', async () => {
    mounted = await mount(blocks())
    const { controller, select } = mounted
    select(1, 0)
    await settle()
    const target = controller.captureSelection()
    const run = (args: Record<string, unknown>) =>
      controller.execute({ action: 'move:to', target, args })

    expect(await run({ index: 2, after: 'b3' })).toMatchObject({
      status: 'refused',
      reason: 'invalid-argument',
    })
    expect(await run({ before: 'b1' })).toMatchObject({
      status: 'refused',
      reason: 'invalid-argument',
    })
    expect(await run({ after: 'gone' })).toMatchObject({
      status: 'refused',
      reason: 'target-missing',
    })
    expect(order(mounted)).toEqual(['b0', 'b1', 'b2', 'b3'])
  })
})

/*
 * Adapter-boundary fixtures. These stand in for the page owner: an id -> kind
 * table plays the role of `blockView(session.doc, id).kind` and a fake history
 * plays the session's undo by origin. They prove the controller's side of the
 * contract only. Owner behaviour itself (real kinds, admission, peer-preserving
 * undo, hydration) needs the paired `@theorem/automerge-editorjs` source.
 */
describe('adapter boundary (fixtures)', () => {
  // `quote` and `paragraph` are both drawn by the paragraph tool, as the
  // owner's lossy `toolFor` does; only the block id says which is which.
  const variants = [
    { id: 'paragraph', kind: 'paragraph', tool: 'paragraph', label: 'Text', textBearing: true },
    { id: 'quote', kind: 'quote', tool: 'paragraph', label: 'Quote', textBearing: true },
    { id: 'heading-2', kind: 'heading', tool: 'header', data: { level: 2 }, label: 'Heading 2', textBearing: true },
  ]
  const registry: Record<string, BlockCapability> = {
    paragraph: { kind: 'paragraph', editable: true, marks: ['bold', 'italic'], convertsTo: ['heading', 'quote'] },
    quote: { kind: 'quote', editable: true, marks: ['italic'], convertsTo: ['paragraph'] },
  }
  const pageKinds: Record<string, string> = { b0: 'paragraph', b1: 'quote' }
  const byId: BlockCapabilityPolicy = (block) => {
    const kind = pageKinds[block.id]
    if (kind === undefined) throw new Error(`no page block ${block.id}`)
    return registry[kind] ?? lockedBlock('This kind is shown read-only here')
  }

  test('the block id, not the shared renderer, decides kind, marks and conversions', async () => {
    mounted = await mount([paragraph('Body'), paragraph('Said')], {
      variants,
      capabilities: byId,
    })
    mounted.select(1, 0, 4)
    await settle()
    expect(mounted.controller.getState().blockVariant).toBe('quote')
    expect(action(mounted, 'block:quote')?.pressed).toBe('on')
    expect(action(mounted, 'block:paragraph')?.pressed).toBe('off')
    expect(action(mounted, 'mark:bold')?.enabled).toBe(false)
    expect(action(mounted, 'mark:italic')?.enabled).toBe(true)
    expect(action(mounted, 'block:heading-2')?.enabled).toBe(false)
    expect(action(mounted, 'block:paragraph')?.enabled).toBe(true)

    mounted.select(0, 0, 4)
    await settle()
    expect(mounted.controller.getState().blockVariant).toBe('paragraph')
    expect(action(mounted, 'mark:bold')?.enabled).toBe(true)
    expect(action(mounted, 'block:heading-2')?.enabled).toBe(true)
  })

  test('a block the owner has no record of, or an unregistered kind, fails closed', async () => {
    pageKinds.b2 = 'pageUnknownKind'
    mounted = await mount([paragraph('Body'), paragraph('Ghost'), paragraph('Opaque')], {
      variants,
      capabilities: (block) =>
        block.id === 'b1' ? (() => { throw new Error('missing') })() : byId(block),
    })
    for (const [index, reason] of [
      [1, 'This block could not be checked'],
      [2, 'This kind is shown read-only here'],
    ] as const) {
      mounted.select(index, 0, 3)
      await settle()
      for (const id of ['mark:italic', 'block:paragraph', 'move:up', 'block:remove']) {
        const descriptor = action(mounted, id)!
        expect(descriptor.enabled).toBe(false)
        expect(descriptor.disabledReason).toBe(reason)
      }
      const result = await mounted.controller.execute({
        action: 'mark:italic',
        target: mounted.controller.captureSelection(),
      })
      expect(result).toMatchObject({ status: 'refused' })
    }
    expect(mounted.input(1).innerHTML).toBe('Ghost')
    expect(mounted.input(2).innerHTML).toBe('Opaque')
    delete pageKinds.b2
  })

  test('undo goes to the owner once and the controller never rewrites a peer edit', async () => {
    const owner = fakeOwner({ phase: 'ready', revision: 'r1' })
    const calls: string[] = []
    const history: HistoryProvider = {
      state: () => ({ canUndo: true, canRedo: false }),
      undo: () => (calls.push('undo'), true),
      redo: () => (calls.push('redo'), false),
      subscribe: () => () => {},
    }
    mounted = await mount([paragraph('Mine'), paragraph('Theirs')], {
      owner: owner.source,
      history,
    })
    const { controller, select, input } = mounted
    select(0, 0, 4)
    await settle()
    expect(
      (await controller.execute({ action: 'mark:bold', target: controller.captureSelection() })).status,
    ).toBe('accepted')

    // A peer edits the other block; the owner reports it as remote.
    input(1).textContent = 'Theirs, edited'
    owner.set({ phase: 'ready', revision: 'r2' }, { origin: 'remote', blockIds: ['b1'] })
    expect(controller.getState().lastChange).toEqual({ origin: 'remote', blockIds: ['b1'] })

    const undone = await controller.execute({ action: 'history:undo', target: null })
    expect(undone.status).toBe('accepted')
    expect(calls).toEqual(['undo'])
    // The fake owner changed nothing, so anything different would be the
    // controller's own doing: it keeps no stack and replays no snapshot.
    expect(input(0).innerHTML).toBe('<b>Mine</b>')
    expect(input(1).innerHTML).toBe('Theirs, edited')
  })

  test('undo is refused, not queued, while the owner is hydrating', async () => {
    const owner = fakeOwner({ phase: 'hydrating', reason: 'page_hydrating' })
    let undos = 0
    mounted = await mount([paragraph('Text')], {
      owner: owner.source,
      history: {
        state: () => ({ canUndo: true, canRedo: true }),
        undo: () => (undos += 1, true),
        redo: () => true,
        subscribe: () => () => {},
      },
    })
    for (const actionId of ['history:undo', 'history:redo']) {
      expect(action(mounted, actionId)?.enabled).toBe(false)
      const result = await mounted.controller.execute({ action: actionId, target: null })
      expect(result).toMatchObject({ status: 'refused', code: 'owner:hydrating', message: 'page_hydrating' })
    }
    expect(undos).toBe(0)
  })
})
