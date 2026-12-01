import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt'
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
