import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import type { TreeID } from 'loro-crdt/base64'
import {
  LoroEditorSession,
  PlainLoroSchemaAdapter,
  SessionRefusal,
  offset,
} from '../src/index.ts'
import type { BlockId, ProjectionPatch } from '../src/index.ts'

/**
 * A schema that parks deleted blocks under one marker root, like a trash root:
 * the marker node carries an attribute the adapter treats as hidden, and blocks
 * are parked underneath it. Nothing here names a Theorem identifier.
 */
const MARKER_ATTR = 'parking.marker'
const MARKER_ID = 'parking'

class ParkingAdapter extends PlainLoroSchemaAdapter {
  private marker: TreeID | null = null

  constructor() {
    super({ kinds: ['paragraph', 'heading', 'parking'] })
  }

  isHidden(doc: LoroDoc, tree: TreeID): boolean {
    return this.attrs(doc, tree).get(MARKER_ATTR) === true
  }

  trashRoot(doc: LoroDoc): BlockId {
    const tree = this.tree(doc)
    const durable = (treeId: TreeID): BlockId =>
      this.durableIdOfTreeId(doc, treeId) ?? treeId
    if (this.marker !== null) {
      const known = tree.getNodeByID(this.marker)
      if (known !== undefined && !known.isDeleted()) return durable(this.marker)
    }
    for (const node of tree.roots()) {
      if (this.attrs(doc, node.id).get(MARKER_ATTR) === true) {
        this.marker = node.id
        return durable(node.id)
      }
    }
    const created = tree.createNode()
    this.attrs(doc, created.id).set(MARKER_ATTR, true)
    this.marker = created.id
    return durable(created.id)
  }
}

/** A schema with no `isHidden`: nothing is ever hidden. */
const plainAdapter = () =>
  new PlainLoroSchemaAdapter({ kinds: ['paragraph', 'heading'] })

function openSession(
  doc: LoroDoc,
  adapter: PlainLoroSchemaAdapter = new ParkingAdapter(),
) {
  return new LoroEditorSession({
    doc,
    adapter,
    peer: '1',
    undo: { mergeInterval: 0 },
  })
}

/**
 * A document whose marker root already holds a parked subtree and sits between
 * two visible blocks: physical root order `a`, marker, `c`.
 */
function seedParkedDocument(): LoroDoc {
  const doc = new LoroDoc()
  doc.setPeerId('1')
  const tree = doc.getTree('blocks')
  const id = (treeId: TreeID, value: string, kind: string) => {
    const attrs = doc.getMap(`attrs:${treeId}`)
    attrs.set('id', value)
    attrs.set('kind', kind)
    return treeId
  }
  const a = tree.createNode()
  id(a.id, 'a', 'paragraph')
  doc.getText(`text:${a.id}`).insert(0, 'alpha')
  const marker = tree.createNode()
  doc.getMap(`attrs:${marker.id}`).set(MARKER_ATTR, true)
  id(marker.id, MARKER_ID, 'parking')
  const parked = tree.createNode(marker.id)
  id(parked.id, 'parked', 'paragraph')
  doc.getText(`text:${parked.id}`).insert(0, 'gone')
  const nested = tree.createNode(parked.id)
  id(nested.id, 'nested', 'paragraph')
  const c = tree.createNode()
  id(c.id, 'c', 'paragraph')
  doc.getText(`text:${c.id}`).insert(0, 'charlie')
  doc.commit()
  return doc
}

function patchLog(session: LoroEditorSession) {
  const batches: Array<{
    types: string[]
    blocks: BlockId[]
    affected: readonly BlockId[]
  }> = []
  session.subscribe((batch) => {
    batches.push({
      types: batch.patches.map((patch) => patch.type),
      blocks: batch.patches.map((patch) =>
        patch.type === 'block-inserted' ? patch.block.id : patch.block,
      ),
      affected: batch.affected,
    })
  })
  return batches
}

function removedIds(patches: readonly ProjectionPatch[]): BlockId[] {
  return patches.flatMap((patch) =>
    patch.type === 'block-removed' ? [patch.block] : [],
  )
}

describe('hidden subtree hook', () => {
  test('excludes a hidden root and its descendants from the visible index', () => {
    const doc = seedParkedDocument()
    const session = openSession(doc)

    expect(session.rootIds()).toEqual(['a', 'c'])
    expect(session.blockIds()).toEqual(['a', 'c'])
    expect(session.snapshot().blocks.map((block) => block.id)).toEqual([
      'a',
      'c',
    ])
    expect(session.childIds('a')).toEqual([])
    expect(session.parentOf('a')).toBe(null)

    // The marker root and everything parked under it are not blocks.
    expect(session.hasBlock(MARKER_ID)).toBe(false)
    expect(session.hasBlock('parked')).toBe(false)
    expect(session.hasBlock('nested')).toBe(false)
    expect(session.parentOf('parked')).toBe(null)
    expect(session.subtreeIds('parked')).toEqual([])
    expect(() => session.blockText('parked')).toThrow(SessionRefusal)

    // Human-visible positions are dense even though the container is not.
    expect(
      session.snapshot().blocks.map((block) => [block.id, block.index]),
    ).toEqual([
      ['a', 0],
      ['c', 1],
    ])
  })

  test('parking hides a block and restoring shows it again', () => {
    const doc = new LoroDoc()
    doc.setPeerId('1')
    const session = openSession(doc)
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'keep' })
    session.addBlock({ id: 'b', parent: null, kind: 'paragraph', text: 'bye' })
    session.addBlock({ id: 'kid', parent: 'b', kind: 'paragraph', text: 'kid' })
    const batches = patchLog(session)

    session.trashBlock({ block: 'b' })
    expect(session.rootIds()).toEqual(['a'])
    expect(session.blockIds()).toEqual(['a'])
    expect(session.hasBlock('b')).toBe(false)
    expect(session.hasBlock('kid')).toBe(false)
    expect(() => session.blockText('b')).toThrow(SessionRefusal)

    // Parking projects a removal for the block and its parked subtree.
    const parked = batches.at(-1)
    expect(parked?.types).toEqual(['block-removed', 'block-removed'])
    expect(parked?.blocks).toEqual(['b', 'kid'])
    expect(parked?.affected).toEqual(['b', 'kid'])

    session.restoreBlock({ block: 'b', parent: null, index: 1 })
    expect(session.rootIds()).toEqual(['a', 'b'])
    expect(session.parentOf('b')).toBe(null)
    expect(session.blockText('b')).toBe('bye')
    expect(session.subtreeIds('b')).toEqual(['b', 'kid'])
    const restored = batches.at(-1)
    expect(restored?.types).toEqual(['block-inserted', 'block-inserted'])
    expect(restored?.blocks).toEqual(['b', 'kid'])
    expect(restored?.affected).toEqual(['b', 'kid'])
  })

  test('undo of a park shows the parked block again', () => {
    const doc = new LoroDoc()
    doc.setPeerId('1')
    const session = openSession(doc)
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'one' })
    session.addBlock({ id: 'b', parent: null, kind: 'paragraph', text: 'two' })
    session.trashBlock({ block: 'b' })
    expect(session.rootIds()).toEqual(['a'])
    expect(session.undo()).toBe(true)
    expect(session.rootIds()).toEqual(['a', 'b'])
    expect(session.blockText('b')).toBe('two')
  })

  test('a remote park hides the block for every other session', () => {
    const local = new LoroDoc()
    local.setPeerId('1')
    const localSession = openSession(local)
    localSession.addBlock({
      id: 'a',
      parent: null,
      kind: 'paragraph',
      text: 'a',
    })
    localSession.addBlock({
      id: 'b',
      parent: null,
      kind: 'paragraph',
      text: 'b',
    })
    const before = local.oplogVersion()

    const remote = new LoroDoc()
    remote.setPeerId('2')
    remote.import(local.export({ mode: 'snapshot' }))
    const remoteSession = new LoroEditorSession({
      doc: remote,
      adapter: new ParkingAdapter(),
      peer: '2',
      undo: false,
    })
    remoteSession.trashBlock({ block: 'b' })

    const patches: ProjectionPatch[] = []
    localSession.subscribe((batch) => {
      for (const patch of batch.patches) patches.push(patch)
    })
    localSession.importRemote(remote.export({ mode: 'update', from: before }))

    expect(removedIds(patches)).toEqual(['b'])
    expect(localSession.rootIds()).toEqual(['a'])
    expect(localSession.hasBlock('b')).toBe(false)
    expect(localSession.blockText('a')).toBe('a')
  })

  test('restores a block from deep inside a hidden subtree', () => {
    const doc = seedParkedDocument()
    const session = openSession(doc)
    const batches = patchLog(session)

    session.restoreBlock({ block: 'nested', parent: null, index: 1 })
    expect(session.rootIds()).toEqual(['a', 'nested', 'c'])
    expect(batches.at(-1)?.types).toEqual(['block-inserted'])

    // The marker root and the block it still holds stay invisible.
    expect(session.hasBlock(MARKER_ID)).toBe(false)
    expect(session.hasBlock('parked')).toBe(false)

    // A node the schema designates as bookkeeping is not a parked block.
    let refusal: unknown
    try {
      session.restoreBlock({ block: MARKER_ID })
    } catch (error) {
      refusal = error
    }
    expect((refusal as SessionRefusal).code).toBe('hidden-block')
  })

  test('parks several blocks in one transaction under one parking root', () => {
    const doc = new LoroDoc()
    doc.setPeerId('1')
    const session = openSession(doc)
    for (const id of ['a', 'b', 'c'])
      session.addBlock({ id, parent: null, kind: 'paragraph', text: id })

    session.transact([
      { type: 'block-trash', block: 'a' },
      { type: 'block-trash', block: 'c' },
    ])

    expect(session.rootIds()).toEqual(['b'])
    expect(session.blockIds()).toEqual(['b'])
    session.restoreBlock({ block: 'a' })
    expect(session.rootIds()).toEqual(['b', 'a'])
    expect(session.blockText('a')).toBe('a')
  })

  test('keeps visible positions dense when a marker root sits between blocks', () => {
    const doc = seedParkedDocument()
    const session = openSession(doc)

    expect(session.childIds(null)).toEqual(['a', 'c'])
    session.addBlock({ id: 'd', parent: null, kind: 'paragraph', index: 2 })
    expect(session.rootIds()).toEqual(['a', 'c', 'd'])
    session.addBlock({ id: 'e', parent: null, kind: 'paragraph', index: 1 })
    expect(session.rootIds()).toEqual(['a', 'e', 'c', 'd'])
    session.moveBlock({ block: 'd', parent: null, index: 0 })
    expect(session.rootIds()).toEqual(['d', 'a', 'e', 'c'])
    expect(session.snapshot().blocks.map((block) => block.index)).toEqual([
      0, 1, 2, 3,
    ])

    // A child of a visible block is appended in visible order too.
    session.addBlock({ id: 'kid', parent: 'a', kind: 'paragraph' })
    expect(session.childIds('a')).toEqual(['kid'])
    session.moveBlock({ block: 'kid', parent: null, index: 4 })
    expect(session.rootIds()).toEqual(['d', 'a', 'e', 'c', 'kid'])
  })

  test('refuses edits on hidden blocks and under a hidden parent', () => {
    const doc = seedParkedDocument()
    const session = openSession(doc)

    let refusal: unknown
    try {
      session.insertText({
        block: 'parked',
        at: offset(0, 'utf16'),
        text: 'x',
      })
    } catch (error) {
      refusal = error
    }
    expect((refusal as SessionRefusal).code).toBe('hidden-block')

    expect(() =>
      session.addBlock({ parent: MARKER_ID, kind: 'paragraph' }),
    ).toThrow(SessionRefusal)
    expect(() => session.trashBlock({ block: 'parked' })).toThrow(
      SessionRefusal,
    )
  })

  test('does not add whole-document work to the park/restore path', () => {
    const doc = seedParkedDocument()
    const session = openSession(doc)
    const snapshots = session.metrics.fullSnapshots
    const scans = session.metrics.indexScans

    session.trashBlock({ block: 'a' })
    session.restoreBlock({ block: 'a', parent: null, index: 0 })
    session.insertText({
      block: 'a',
      at: offset(0, 'utf16'),
      text: '> ',
    })

    expect(session.metrics.fullSnapshots).toBe(snapshots)
    expect(session.metrics.indexScans).toBe(scans)
    expect(session.rootIds()).toEqual(['a', 'c'])
  })

  test('a schema without the hook behaves exactly as before', () => {
    const doc = seedParkedDocument()
    const session = openSession(doc, plainAdapter())

    // Nothing is hidden: the marker root and its children are ordinary blocks.
    expect(session.rootIds()).toEqual(['a', MARKER_ID, 'c'])
    expect(session.blockIds()).toEqual([
      'a',
      MARKER_ID,
      'parked',
      'nested',
      'c',
    ])
    expect(session.snapshot().blocks.map((block) => block.index)).toEqual([
      0, 1, 0, 0, 2,
    ])
    expect(session.parentOf('parked')).toBe(MARKER_ID)
    expect(session.blockText('parked')).toBe('gone')
  })

  test('parks through a trash root that the schema does not hide', () => {
    const doc = new LoroDoc()
    doc.setPeerId('1')
    const session = openSession(doc, plainAdapter())
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'a' })
    session.trashBlock({ block: 'a' })
    // No trash root declared: the node is removed, exactly as before.
    expect(session.hasBlock('a')).toBe(false)
    expect(session.rootIds()).toEqual([])
  })

  test('a parking root created for a refused op never becomes a block', () => {
    const doc = new LoroDoc()
    doc.setPeerId('1')
    const session = openSession(doc)
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'a' })
    session.addBlock({ id: 'k', parent: 'a', kind: 'paragraph', text: 'k' })
    session.addBlock({ id: 'b', parent: null, kind: 'paragraph', text: 'b' })
    // Removing `a` takes its subtree out of the visible model with it, so the
    // child's record is gone rather than waiting for a stale restore.
    session.joinBlock({ block: 'a', into: 'b' })
    expect(() => session.restoreBlock({ block: 'k' })).toThrow(SessionRefusal)

    // Resolving the parking root creates it, then the restore refuses: the
    // created root must not surface in the visible model.
    expect(() =>
      session.restoreBlock({ block: 'b', parent: 'missing' }),
    ).toThrow(SessionRefusal)
    expect(session.rootIds()).toEqual(['b'])
    expect(() => session.snapshot()).not.toThrow()
    expect(session.snapshot().blocks.map((block) => block.id)).toEqual(['b'])

    // And the next park still works, reusing the root that already exists.
    session.trashBlock({ block: 'b' })
    expect(session.rootIds()).toEqual([])
    expect(() => session.snapshot()).not.toThrow()
  })

  test('a hook-free schema reports tree-diff indices unchanged', () => {
    const doc = new LoroDoc()
    doc.setPeerId('1')
    const session = openSession(doc, plainAdapter())
    for (const id of ['a', 'b', 'c', 'd'])
      session.addBlock({ id, parent: null, kind: 'paragraph', text: id })

    type Item = {
      action: string
      index?: number
      oldIndex?: number
      parent?: string
      oldParent?: string
    }
    const diffs: Item[] = []
    doc.subscribe((batch) => {
      for (const event of batch.events)
        if (event.diff.type === 'tree')
          for (const item of event.diff.diff) diffs.push(item as Item)
    })
    const moves = (patches: readonly ProjectionPatch[]) =>
      patches.filter((patch) => patch.type === 'block-moved')

    // Same-parent move, backwards: the reported indices are the tree diff's.
    const backwards = session.moveBlock({ block: 'd', parent: null, index: 1 })
    const movedBack = moves(backwards.patches)[0]
    const diffBack = diffs.find((item) => item.action === 'move')
    expect(movedBack?.index).toBe(diffBack?.index)
    expect(movedBack?.oldIndex).toBe(diffBack?.oldIndex)
    expect(movedBack?.oldParent).toBe(null)

    // Move into a child position: the parent it left was the root, not the new
    // parent the operation already wrote onto the record.
    const into = session.moveBlock({ block: 'c', parent: 'a', index: 0 })
    const movedIn = moves(into.patches)[0]
    expect(movedIn?.parent).toBe('a')
    expect(movedIn?.oldParent).toBe(null)
    expect(movedIn?.oldIndex).toBe(
      diffs.filter((item) => item.action === 'move')[1]?.oldIndex,
    )

    // Several removals in one batch: indices describe the state they leave.
    diffs.length = 0
    const joins = session.transact([
      { type: 'block-join', block: 'd', into: 'a' },
      { type: 'block-join', block: 'b', into: 'a' },
    ])
    const removed = joins.patches.filter(
      (patch) => patch.type === 'block-removed',
    )
    const deleted = diffs.filter((item) => item.action === 'delete')
    expect(removed.map((patch) => patch.index)).toEqual(
      deleted.map((item) => item.oldIndex ?? -1),
    )
  })

  test('a hook-free schema pays nothing for visibility translation', () => {
    const doc = new LoroDoc()
    doc.setPeerId('1')
    const session = openSession(doc, plainAdapter())
    for (let index = 0; index < 40; index += 1)
      session.addBlock({
        id: `b${index}`,
        parent: null,
        kind: 'paragraph',
        text: `t${index}`,
      })

    const scans = session.metrics.siblingScans
    session.blockSnapshot('b0')
    session.splitBlock({ block: 'b3', at: offset(1, 'utf16'), newBlock: 'x' })
    session.moveBlock({ block: 'b7', parent: null, index: 34 })
    session.trashBlock({ block: 'b9' })
    expect(session.metrics.siblingScans).toBe(scans)
  })

  test('reports the visible old index of a move past a hidden sibling', () => {
    // Container order a, b, marker, c: the marker sits directly before `c`, so a
    // move of `c` really does shift the counting window.
    const doc = new LoroDoc()
    doc.setPeerId('1')
    const tree = doc.getTree('blocks')
    const add = (value: string) => {
      const node = tree.createNode()
      const attrs = doc.getMap(`attrs:${node.id}`)
      attrs.set('id', value)
      attrs.set('kind', value === MARKER_ID ? 'parking' : 'paragraph')
      return node
    }
    add('a')
    add('b')
    const marker = add(MARKER_ID)
    doc.getMap(`attrs:${marker.id}`).set(MARKER_ATTR, true)
    add('c')
    doc.commit()

    const session = openSession(doc)
    expect(session.rootIds()).toEqual(['a', 'b', 'c'])
    expect(
      session.snapshot().blocks.map((block) => [block.id, block.index]),
    ).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
    ])

    const moved = session.moveBlock({ block: 'c', parent: null, index: 0 })
    const patch = moved.patches.find((item) => item.type === 'block-moved')
    expect(patch?.type === 'block-moved' ? patch.oldIndex : -1).toBe(2)
    expect(session.rootIds()).toEqual(['c', 'a', 'b'])
  })

  test('parking again after undo re-resolves a recreated parking root', () => {
    const doc = new LoroDoc()
    doc.setPeerId('1')
    const session = openSession(doc)
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'a' })
    session.addBlock({ id: 'b', parent: null, kind: 'paragraph', text: 'b' })
    session.trashBlock({ block: 'b' })
    expect(session.hasBlock('b')).toBe(false)

    // Undo removes the parking root the schema created for that park.
    expect(session.undo()).toBe(true)
    expect(session.hasBlock('b')).toBe(true)

    session.trashBlock({ block: 'b' })
    expect(session.hasBlock('b')).toBe(false)
    expect(session.rootIds()).toEqual(['a'])
  })

  test('keeps the index true for later operations in the same transaction', () => {
    const doc = new LoroDoc()
    doc.setPeerId('1')
    const session = openSession(doc)
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'a' })
    session.addBlock({ id: 'b', parent: null, kind: 'paragraph', text: 'b' })
    session.trashBlock({ block: 'b' })

    // Restore and edit in one gesture: the block is visible already.
    session.transact([
      { type: 'block-restore', block: 'b' },
      { type: 'text-insert', block: 'b', at: offset(1, 'utf16'), text: '!' },
    ])
    expect(session.blockText('b')).toBe('b!')

    // Parking and editing in one gesture refuses: the block is not visible.
    expect(() =>
      session.transact([
        { type: 'block-trash', block: 'b' },
        { type: 'text-insert', block: 'b', at: offset(0, 'utf16'), text: 'x' },
      ]),
    ).toThrow(SessionRefusal)
  })

  test('a batch that parks and then removes a block keeps the session usable', () => {
    const local = new LoroDoc()
    local.setPeerId('1')
    const author = openSession(local)
    author.addBlock({ id: 'p', parent: null, kind: 'paragraph', text: 'p' })
    author.addBlock({ id: 'b', parent: null, kind: 'paragraph', text: 'b' })

    const follower = new LoroDoc()
    follower.setPeerId('2')
    follower.import(local.export({ mode: 'snapshot' }))
    const followerSession = new LoroEditorSession({
      doc: follower,
      adapter: new ParkingAdapter(),
      peer: '2',
      undo: false,
    })
    const before = local.oplogVersion()

    // The follower learns the park first, so the next update reaches it as a
    // restore move followed by the removal of the same block in one batch.
    author.trashBlock({ block: 'b' })
    const parked = local.oplogVersion()
    followerSession.importRemote(local.export({ mode: 'update', from: before }))
    expect(followerSession.hasBlock('b')).toBe(false)

    author.restoreBlock({ block: 'b', parent: null, index: 1 })
    author.joinBlock({ block: 'b', into: 'p' })
    author.insertText({ block: 'p', at: offset(0, 'utf16'), text: 'X' })

    const patches: ProjectionPatch[] = []
    followerSession.subscribe((batch) => {
      for (const patch of batch.patches) patches.push(patch)
    })
    followerSession.importRemote(local.export({ mode: 'update', from: parked }))

    expect(followerSession.blockIds()).toEqual(['p'])
    expect(followerSession.rootIds()).toEqual(['p'])
    expect(followerSession.hasBlock('b')).toBe(false)
    expect(
      patches.some((patch) => patch.type === 'text' && patch.block === 'p'),
    ).toBe(true)
  })
})
