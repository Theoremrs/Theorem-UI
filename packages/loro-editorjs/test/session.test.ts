import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import {
  LoroEditorSession,
  PlainLoroSchemaAdapter,
  SessionRefusal,
  createPlainSchemaAdapter,
  offset,
  range,
} from '../src/index.ts'
import type { BlockId, SchemaAdapter } from '../src/index.ts'

function makeSession(options: { peer?: string; adapter?: SchemaAdapter } = {}) {
  const peer = options.peer ?? '1'
  const doc = new LoroDoc()
  doc.setPeerId(peer as `${number}`)
  const adapter =
    options.adapter ??
    createPlainSchemaAdapter({ kinds: ['paragraph', 'heading', 'code'] })
  const session = new LoroEditorSession({
    doc,
    adapter,
    peer,
    undo: { mergeInterval: 0 },
  })
  return { doc, adapter, session }
}

class TrashAdapter extends PlainLoroSchemaAdapter {
  constructor(readonly trashId: BlockId) {
    super({ kinds: ['paragraph', 'trash'] })
  }

  trashRoot(): BlockId {
    return this.trashId
  }
}

describe('LoroEditorSession', () => {
  test('adds blocks with durable identity and edits text with explicit offsets', () => {
    const { session } = makeSession()
    const added = session.addBlock({
      parent: null,
      kind: 'paragraph',
      text: 'hello',
    })
    const id = added.patches.flatMap((patch) =>
      patch.type === 'block-inserted' ? [patch.block.id] : [],
    )[0]
    expect(id).toBeDefined()
    expect(session.blockIds()).toHaveLength(1)
    const blockId = id as BlockId

    session.insertText({
      block: blockId,
      at: offset(5, 'utf16'),
      text: ' world',
    })
    expect(session.blockText(blockId)).toBe('hello world')
    expect(session.blockKind(blockId)).toBe('paragraph')
  })

  test('converts UTF-8, scalar and UTF-16 offsets at the boundary', () => {
    const { session } = makeSession()
    const { session: s2 } = makeSession()
    s2.addBlock({
      id: 'a',
      parent: null,
      kind: 'paragraph',
      text: 'a\u{1F600}b\u4E2D',
    })

    // UTF-16: "a" + surrogate pair + "b" + CJK = 5 units.
    expect(s2.blockText('a').length).toBe(5)
    // UTF-8: "a" = 1 byte, the emoji = 4, "b" = 1, CJK = 3.
    s2.insertText({ block: 'a', at: offset(5, 'utf8'), text: 'X' })
    expect(s2.blockText('a')).toBe('a\u{1F600}Xb\u4E2D')

    // Unicode scalars: index 2 is after the emoji.
    s2.insertText({ block: 'a', at: offset(2, 'scalar'), text: 'Y' })
    expect(s2.blockText('a')).toBe('a\u{1F600}YXb\u4E2D')

    // CJK is one UTF-16 unit but three UTF-8 bytes.
    s2.insertText({ block: 'a', at: offset(8, 'utf8'), text: 'Z' })
    expect(s2.blockText('a')).toBe('a\u{1F600}YXbZ\u4E2D')

    expect(session.blockIds()).toHaveLength(0)
  })

  test('refuses offsets that split a code point instead of throwing from wasm', () => {
    const { session } = makeSession()
    session.addBlock({
      id: 'a',
      parent: null,
      kind: 'paragraph',
      text: 'a\u{1F600}b',
    })
    let refusal: unknown
    try {
      session.insertText({ block: 'a', at: offset(2, 'utf16'), text: 'X' })
    } catch (error) {
      refusal = error
    }
    expect(refusal).toBeInstanceOf(SessionRefusal)
    expect((refusal as SessionRefusal).code).toBe('offset-splits-codepoint')
    expect(session.blockText('a')).toBe('a\u{1F600}b')
  })

  test('deletes across a combining sequence and keeps marks correct', () => {
    const { session } = makeSession()
    session.addBlock({
      id: 'a',
      parent: null,
      kind: 'paragraph',
      text: 'e\u0301clair',
    })
    session.deleteText({
      block: 'a',
      at: offset(0, 'utf16'),
      length: offset(2, 'utf16'),
    })
    expect(session.blockText('a')).toBe('clair')
    session.mark({
      block: 'a',
      range: range(offset(0, 'scalar'), offset(5, 'scalar')),
      mark: 'bold',
      value: true,
    })
    expect(session.blockMarks('a')).toEqual([
      { start: 0, end: 5, mark: 'bold', value: true },
    ])
    session.unmark({
      block: 'a',
      range: range(offset(0, 'utf16'), offset(2, 'utf16')),
      mark: 'bold',
    })
    expect(session.blockMarks('a')).toEqual([
      { start: 2, end: 5, mark: 'bold', value: true },
    ])
  })

  test('splits and joins blocks preserving marks within one transaction', () => {
    const { session } = makeSession()
    session.addBlock({
      id: 'a',
      parent: null,
      kind: 'paragraph',
      text: 'hello world',
    })
    session.mark({
      block: 'a',
      range: range(offset(0, 'utf16'), offset(5, 'utf16')),
      mark: 'bold',
      value: true,
    })
    const transactions = session.metrics.transactions
    session.splitBlock({ block: 'a', at: offset(5, 'utf16'), newBlock: 'b' })
    expect(session.metrics.transactions).toBe(transactions + 1)
    expect(session.blockText('a')).toBe('hello')
    expect(session.blockText('b')).toBe(' world')
    expect(session.blockMarks('a')).toEqual([
      { start: 0, end: 5, mark: 'bold', value: true },
    ])
    expect(session.blockMarks('b')).toEqual([])

    session.joinBlock({ block: 'b', into: 'a' })
    expect(session.blockText('a')).toBe('hello world')
    expect(session.hasBlock('b')).toBe(false)
  })

  test('keeps tree invariants: move, reparent and refuse cycles', () => {
    const { session } = makeSession()
    session.addBlock({
      id: 'root',
      parent: null,
      kind: 'paragraph',
      text: 'root',
    })
    session.addBlock({
      id: 'child',
      parent: null,
      kind: 'paragraph',
      text: 'child',
    })
    session.addBlock({
      id: 'grand',
      parent: 'child',
      kind: 'paragraph',
      text: 'grand',
    })
    session.moveBlock({ block: 'child', parent: 'root', index: 0 })
    expect(session.parentOf('child')).toBe('root')
    expect(session.childIds('root')).toEqual(['child'])
    expect(session.subtreeIds('child')).toEqual(['child', 'grand'])

    let refusal: unknown
    try {
      session.moveBlock({ block: 'root', parent: 'grand', index: 0 })
    } catch (error) {
      refusal = error
    }
    expect((refusal as SessionRefusal).code).toBe('cycle')
    expect((refusal as SessionRefusal).applied).toBe(0)
    expect(session.parentOf('root')).toBe(null)
  })

  test('a join reports the removed block by durable id', () => {
    const { session } = makeSession()
    session.addBlock({
      id: 'a',
      parent: null,
      kind: 'paragraph',
      text: 'hello',
    })
    session.addBlock({
      id: 'b',
      parent: null,
      kind: 'paragraph',
      text: ' world',
    })

    const result = session.joinBlock({ block: 'b', into: 'a' })
    const removed = result.patches.filter(
      (patch) => patch.type === 'block-removed',
    )
    expect(removed).toEqual([
      { type: 'block-removed', block: 'b', parent: null, index: 1 },
    ])
    expect(session.blockIds()).toEqual(['a'])
    expect(session.blockText('a')).toBe('hello world')
  })

  test('removing a subtree removes its descendants from the visible model', () => {
    const { session } = makeSession()
    session.addBlock({
      id: 'root',
      parent: null,
      kind: 'paragraph',
      text: 'root',
    })
    session.addBlock({
      id: 'kid',
      parent: 'root',
      kind: 'paragraph',
      text: 'kid',
    })
    session.addBlock({
      id: 'grand',
      parent: 'kid',
      kind: 'paragraph',
      text: 'grand',
    })
    session.addBlock({
      id: 'other',
      parent: null,
      kind: 'paragraph',
      text: 'other',
    })

    const removed = session
      .transact([{ type: 'block-trash', block: 'root' }])
      .patches.flatMap((patch) =>
        patch.type === 'block-removed'
          ? [{ block: patch.block, parent: patch.parent, index: patch.index }]
          : [],
      )

    // A removal takes the whole subtree with it — ancestors first, each block
    // addressed by durable id at the position it leaves.
    expect(removed).toEqual([
      { block: 'root', parent: null, index: 0 },
      { block: 'kid', parent: 'root', index: 0 },
      { block: 'grand', parent: 'kid', index: 0 },
    ])
    expect(session.blockIds()).toEqual(['other'])
    expect(session.hasBlock('kid')).toBe(false)
    expect(session.hasBlock('grand')).toBe(false)
    expect(() => session.blockText('kid')).toThrow(SessionRefusal)
    expect(session.snapshot().blocks.map((block) => block.id)).toEqual([
      'other',
    ])

    // Undo re-creates every node of the subtree, so nothing was dropped for
    // good on the way out.
    expect(session.undo()).toBe(true)
    expect(session.rootIds()).toEqual(['root', 'other'])
    expect(session.blockIds().sort()).toEqual(['grand', 'kid', 'other', 'root'])
    expect(session.blockText('grand')).toBe('grand')
  })

  test('removing a block without a parking root reports its durable id', () => {
    const { session } = makeSession()
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'a' })

    const result = session.transact([{ type: 'block-trash', block: 'a' }])
    expect(result.patches).toEqual([
      { type: 'block-removed', block: 'a', parent: null, index: 0 },
    ])
    expect(session.blockIds()).toEqual([])
  })

  test('places and removes typed references without touching block text', () => {
    const { session } = makeSession()
    session.addBlock({
      id: 'a',
      parent: null,
      kind: 'paragraph',
      text: 'see theorem',
    })
    session.placeReference({
      block: 'a',
      range: range(offset(4, 'utf16'), offset(11, 'utf16')),
      reference: { type: 'note', id: 'n-1' },
    })
    const marks = session.blockMarks('a')
    expect(marks).toEqual([
      {
        start: 4,
        end: 11,
        mark: 'reference',
        value: { type: 'note', id: 'n-1' },
      },
    ])
    session.removeReference({ block: 'a', referenceId: 'n-1' })
    expect(session.blockMarks('a')).toEqual([])
    expect(session.blockText('a')).toBe('see theorem')
  })

  test('stores a reference as JSON when the schema keeps string marks', () => {
    // The canonical Theorem schema is string-valued: a mark whose value is not a
    // scalar is read back as bare presence. The adapter says how its schema
    // stores a reference, and the caller never sees the encoding.
    const { session } = makeSession({
      adapter: createPlainSchemaAdapter({
        kinds: ['paragraph'],
        marks: {
          styles: {
            bold: { expand: 'after' },
            reference: { expand: 'none' },
          },
          referenceKey: 'reference',
          referenceValue: 'json',
        },
      }),
    })
    session.addBlock({
      id: 'a',
      parent: null,
      kind: 'paragraph',
      text: 'see theorem',
    })
    const reference = { type: 'note', id: 'n-1', title: 'Theorem' }
    session.placeReference({
      block: 'a',
      range: range(offset(4, 'utf16'), offset(11, 'utf16')),
      reference,
    })
    expect(session.blockMarks('a')).toEqual([
      {
        start: 4,
        end: 11,
        mark: 'reference',
        value: JSON.stringify(reference),
      },
    ])
    expect(session.referencesOf('a')).toEqual([
      { start: 4, end: 11, reference },
    ])
    session.removeReference({ block: 'a', referenceId: 'n-1' })
    expect(session.referencesOf('a')).toEqual([])
    expect(session.blockText('a')).toBe('see theorem')
  })

  test('a reference-shaped mark value that is not a reference is not reported', () => {
    // A peer (or an older build) wrote something else under the key: the mark is
    // real, the target is not, and the typed view says so instead of inventing one.
    const { session } = makeSession({
      adapter: createPlainSchemaAdapter({
        kinds: ['paragraph'],
        marks: {
          styles: { reference: { expand: 'none' } },
          referenceKey: 'reference',
          referenceValue: 'json',
        },
      }),
    })
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'abc' })
    // Straight into the container, as a peer that does not use this binding's
    // operation vocabulary would: the session refuses `mark` on the reference
    // key (use reference-place), but the document can still hold anything.
    const tree = session.adapter.tree(session.doc).roots()[0]
    if (tree === undefined) throw new Error('no root')
    session.adapter
      .text(session.doc, tree.id)
      .mark({ start: 0, end: 2 }, 'reference', 'not json')
    expect(session.blockMarks('a')).toHaveLength(1)
    expect(session.referencesOf('a')).toEqual([])
  })

  test('writes structured fields only for declared fields', () => {
    const { session } = makeSession({
      adapter: createPlainSchemaAdapter({
        kinds: ['paragraph'],
        structuredFields: ['language', 'checked'],
      }),
    })
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'x' })
    session.updateStructuredField({
      block: 'a',
      field: 'language',
      value: 'ts',
    })
    expect(session.blockAttrs('a')).toEqual({ language: 'ts' })
    expect(() =>
      session.updateStructuredField({ block: 'a', field: 'nope', value: 1 }),
    ).toThrow(SessionRefusal)
  })

  test("trash and restore use the schema's trash container when declared", () => {
    const doc = new LoroDoc()
    doc.setPeerId('1')
    const adapter = new TrashAdapter('trash')
    const session = new LoroEditorSession({
      doc,
      adapter,
      peer: '1',
      undo: { mergeInterval: 0 },
    })
    session.addBlock({ id: 'trash', parent: null, kind: 'trash', text: '' })
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'bye' })
    session.trashBlock({ block: 'a' })
    expect(session.parentOf('a')).toBe('trash')
    expect(session.blockText('a')).toBe('bye')
    session.restoreBlock({ block: 'a', parent: null, index: 0 })
    expect(session.parentOf('a')).toBe(null)
  })

  test('emits affected-block patches only and counts whole-document reads', () => {
    const { session } = makeSession()
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'one' })
    session.addBlock({ id: 'b', parent: null, kind: 'paragraph', text: 'two' })
    const batches: Array<{
      affected: readonly BlockId[]
      types: string[]
      source: string
    }> = []
    const unsubscribe = session.subscribe((batch) => {
      batches.push({
        affected: batch.affected,
        types: batch.patches.map((patch) => patch.type),
        source: batch.source,
      })
    })
    const snapshotsBefore = session.metrics.fullSnapshots
    session.insertText({ block: 'a', at: offset(3, 'utf16'), text: '!' })
    expect(session.metrics.fullSnapshots).toBe(snapshotsBefore)
    expect(batches).toHaveLength(1)
    expect(batches[0]?.affected).toEqual(['a'])
    expect(batches[0]?.types).toEqual(['text'])
    expect(batches[0]?.source).toBe('local')
    unsubscribe()
  })

  test('keeps identity and content across reopen from a snapshot', () => {
    const { session, doc } = makeSession()
    session.addBlock({
      id: 'a',
      parent: null,
      kind: 'paragraph',
      text: 'persisted',
    })
    session.addBlock({ id: 'b', parent: 'a', kind: 'heading', text: 'nested' })
    session.insertText({ block: 'a', at: offset(0, 'utf16'), text: '> ' })
    const snapshotBytes = doc.export({ mode: 'snapshot' })

    const reopened = new LoroDoc()
    reopened.import(snapshotBytes)
    const reopenedSession = new LoroEditorSession({
      doc: reopened,
      adapter: createPlainSchemaAdapter({
        kinds: ['paragraph', 'heading', 'code'],
      }),
      peer: '2',
    })
    expect(reopenedSession.blockIds().sort()).toEqual(['a', 'b'])
    expect(reopenedSession.blockText('a')).toBe('> persisted')
    expect(reopenedSession.blockKind('b')).toBe('heading')
    expect(reopenedSession.parentOf('b')).toBe('a')
  })

  test('a durable id the adapter reports late replaces the provisional TreeID', () => {
    const { session, doc } = makeSession()
    // A writer outside the session creates the node before it can name it, then
    // assigns identity in a second commit — the shape a sync owner sees when a
    // peer writes a node and its attribute map in separate updates.
    const other = new LoroDoc()
    other.setPeerId('2')
    other.import(doc.export({ mode: 'snapshot' }))
    const created = other.oplogVersion()
    const node = other.getTree('blocks').createNode()
    other.commit()
    session.importRemote(other.export({ mode: 'update', from: created }))

    // Nothing can name it yet, so the visible model reports its TreeID.
    expect(session.blockIds()).toEqual([node.id])

    const unnamed = other.oplogVersion()
    other.getMap(`attrs:${node.id}`).set('id', 'late')
    other.getMap(`attrs:${node.id}`).set('kind', 'paragraph')
    other.commit()
    session.importRemote(other.export({ mode: 'update', from: unnamed }))

    // One node, one record: the id the adapter reports is the key, and the
    // provisional TreeID is gone rather than lingering beside it.
    expect(session.blockIds()).toEqual(['late'])
    expect(session.hasBlock(node.id)).toBe(false)
    expect(session.blockKind('late')).toBe('paragraph')
  })

  test('undo excludes remote work and keeps the peer for its lifetime', () => {
    const { session, doc } = makeSession({ peer: '1' })
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'base' })
    session.insertText({ block: 'a', at: offset(4, 'utf16'), text: ' local' })

    const remoteDoc = new LoroDoc()
    remoteDoc.setPeerId('9')
    remoteDoc.import(doc.export({ mode: 'snapshot' }))
    const remote = new LoroEditorSession({
      doc: remoteDoc,
      adapter: createPlainSchemaAdapter({
        kinds: ['paragraph', 'heading', 'code'],
      }),
      peer: '9',
      undo: false,
    })
    remote.insertText({ block: 'a', at: offset(0, 'utf16'), text: 'REMOTE ' })
    const update = remoteDoc.export({
      mode: 'update',
      from: doc.oplogVersion(),
    })
    session.importRemote(update)
    expect(session.blockText('a')).toBe('REMOTE base local')

    expect(session.undo()).toBe(true)
    expect(session.blockText('a')).toBe('REMOTE base')
    expect(session.redo()).toBe(true)
    expect(session.blockText('a')).toBe('REMOTE base local')
  })

  test('redo of an add restores durable identity, not the tree id', () => {
    const { session } = makeSession()
    session.addBlock({
      id: 'a',
      parent: null,
      kind: 'paragraph',
      text: 'hello',
    })
    const inserted: BlockId[] = []
    session.subscribe((batch) => {
      for (const patch of batch.patches)
        if (patch.type === 'block-inserted') inserted.push(patch.block.id)
    })

    expect(session.undo()).toBe(true)
    expect(session.blockIds()).toEqual([])

    // Redo re-creates the node; its durable identity comes back with it, so no
    // read may fall back to the TreeID the node was re-created under.
    expect(session.redo()).toBe(true)
    expect(inserted).toEqual(['a'])
    expect(session.blockIds()).toEqual(['a'])
    expect(session.hasBlock('a')).toBe(true)
    expect(session.blockText('a')).toBe('hello')
    expect(session.parentOf('a')).toBe(null)
    expect(session.snapshot().blocks.map((block) => block.id)).toEqual(['a'])
  })

  test('exports incremental update bytes for a sync owner', () => {
    const { session, doc } = makeSession({ peer: '1' })
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'one' })
    const checkpoint = doc.oplogVersion()
    session.insertText({ block: 'a', at: offset(3, 'utf16'), text: ' two' })

    const peer = new LoroDoc()
    peer.setPeerId('5')
    peer.import(doc.export({ mode: 'snapshot' }))
    const peerSession = new LoroEditorSession({
      doc: peer,
      adapter: createPlainSchemaAdapter(),
      peer: '5',
      undo: false,
    })
    peerSession.importRemote(doc.export({ mode: 'update', from: checkpoint }))
    expect(peerSession.blockText('a')).toBe('one two')
  })

  test('refuses a stale causal baseline instead of overwriting the head', () => {
    const { session } = makeSession()
    session.addBlock({
      id: 'a',
      parent: null,
      kind: 'paragraph',
      text: 'baseline',
    })
    session.insertText({ block: 'a', at: offset(8, 'utf16'), text: ' moved' })
    let refusal: unknown
    try {
      session.insertText({
        block: 'a',
        at: offset(0, 'utf16'),
        text: 'stale ',
        base: { text: 'baseline' },
      })
    } catch (error) {
      refusal = error
    }
    expect((refusal as SessionRefusal).code).toBe('stale-base')
    expect(session.blockText('a')).toBe('baseline moved')
  })

  test('changes kind and attributes without touching identity', () => {
    const { session } = makeSession()
    session.addBlock({
      id: 'a',
      parent: null,
      kind: 'paragraph',
      text: 'title',
    })
    session.changeKind({ block: 'a', kind: 'heading' })
    expect(session.blockKind('a')).toBe('heading')
    expect(session.blockText('a')).toBe('title')
    expect(session.blockIds()).toEqual(['a'])

    session.updateAttrs({ block: 'a', attrs: { checked: true } })
    expect(session.blockAttrs('a')).toEqual({ checked: true })

    // A schema-declared kind list refuses unknown kinds instead of guessing.
    let refusal: unknown
    try {
      session.changeKind({ block: 'a', kind: 'table' })
    } catch (error) {
      refusal = error
    }
    expect((refusal as SessionRefusal).code).toBe('unknown-kind')
    expect(session.blockKind('a')).toBe('heading')
  })

  test('disposes subscriptions without leaving listeners behind', () => {
    const { session, doc } = makeSession()
    let batches = 0
    session.subscribe(() => {
      batches += 1
    })
    session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'x' })
    expect(batches).toBeGreaterThan(0)
    session.dispose()
    const before = batches
    doc.getText('text:0@1').insert(0, 'y')
    doc.commit()
    expect(batches).toBe(before)
    expect(() => session.addBlock({ parent: null, kind: 'paragraph' })).toThrow(
      SessionRefusal,
    )
  })
})
