// A copy made inside the page pastes back as the same blocks: kinds, ticks, cells, marks, what is nested, with ids
// of their own, in one undo step; and only for the clipboard it was made for.
import { describe, expect, test } from 'bun:test'
import { blockView, createPage, marksOf, outline, PageSession, pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import type { NoteEngineDocument } from '../engine/document'
import { copiedFrom, decodeCopied, encodeCopied } from './page-paste-copy'
import { decidePaste } from './page-paste-plan'
import { pasteBlocks, pasteRich } from './page-paste-write'

const capabilities = pageCapabilities(registrationJson)
function pageWith(build: (session: PageSession) => void) {
  const session = new PageSession(createPage('person'))
  build(session)
  const fake = {
    capabilities,
    session,
    owner: { edit: (label: string, fn: (s: PageSession) => void) => { session.batch(label, fn); return { status: 'accepted' } } },
  } as unknown as NoteEngineDocument
  return { session, fake }
}
const live = (session: PageSession) =>
  outline(session.doc).ordered.filter(([id]) => !blockView(session.doc, id).trashed)
/** The blocks as the page says them: depth, kind, text, attributes and marks, without ids. */
const shape = (session: PageSession) =>
  live(session).map(([id, depth]) => {
    const view = blockView(session.doc, id)
    return { depth, kind: view.kind, text: view.text, attrs: view.attrs, marks: marksOf(session.doc, id).map((m) => `${m.name}:${m.start}-${m.end}:${String(m.value)}`).sort() }
  })

const MIXED = (session: PageSession) => {
  session.createBlock('h', { kind: 'heading', text: 'Plan', attrs: { level: 2 } }, null, { at: 'last' })
  session.createBlock('p', { kind: 'paragraph', text: 'a bold word and a link' }, null, { at: 'last' })
  session.setMark('p', 2, 6, 'bold', true, 'none')
  session.setMark('p', 18, 22, 'link', 'https://example.com/x', 'none')
  session.createBlock('c', { kind: 'checklist', text: 'one\ntwo\nthree', attrs: { checked: [false, true, false] } }, null, { at: 'last' })
  session.createBlock('k', { kind: 'code', text: 'let a = 1', attrs: { language: 'ts' } }, null, { at: 'last' })
  session.createBlock('t', { kind: 'toggle', text: 'Summary' }, null, { at: 'last' })
  session.createBlock('t1', { kind: 'paragraph', text: 'inside the toggle' }, 't', { at: 'last' })
  session.setMark('t1', 0, 6, 'italic', true, 'none')
  session.createBlock('co', { kind: 'callout', text: 'Careful' }, null, { at: 'last' })
  session.createBlock('tail', { kind: 'paragraph', text: 'after' }, null, { at: 'last' })
}

/** The blocks as another page would read them off the clipboard. */
const carried = (session: PageSession, ids: string[]) => {
  const specs = copiedFrom(session.doc, capabilities, { kind: 'blocks', ids })!
  return decodeCopied(encodeCopied(specs)!, capabilities)!
}

describe('what a copy keeps and a paste writes', () => {
  test('several blocks of different kinds come back whole, under ids of their own, in one undo step', () => {
    const { session } = pageWith(MIXED)
    const before = shape(session)
    const specs = carried(session, ['h', 'co'])
    const target = pageWith((s) => s.createBlock('x', { kind: 'paragraph', text: 'x' }, null, { at: 'last' }))
    pasteBlocks(target.fake, specs, 'x', null)
    // Everything between the first and last marked block, with the toggle's content nested in it.
    expect(shape(target.session).slice(1)).toEqual(before.slice(0, before.length - 1))
    const ids = live(target.session).map(([id]) => id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(target.session.undo()).toBe(true)
    expect(live(target.session).map(([id]) => id)).toEqual(['x'])
  })
  test('pasted into the same page the blocks are copies: their own ids, the originals untouched', () => {
    const { session, fake } = pageWith(MIXED)
    pasteBlocks(fake, carried(session, ['p', 'c']), 'tail', null)
    const rows = shape(session)
    expect(rows.filter((row) => row.text === 'a bold word and a link').length).toBe(2)
    expect(rows.filter((row) => row.kind === 'checklist' && row.attrs.checked?.toString() === 'false,true,false').length).toBe(2)
    expect(live(session).length).toBe(8 + 2)
  })
  test('a native range keeps the end of the first block, the whole between and the start of the last, with their marks', () => {
    const { session } = pageWith(MIXED)
    const copied = copiedFrom(session.doc, capabilities, { kind: 'range', from: { blockId: 'p', offset: 2 }, to: { blockId: 'k', offset: 3 } })!
    expect(copied.map((spec) => [spec.kind, spec.text])).toEqual([
      ['paragraph', 'bold word and a link'],
      ['checklist', 'one\ntwo\nthree'],
      ['code', 'let'],
    ])
    expect(copied[0]!.marks).toEqual([
      { start: 0, end: 4, mark: 'bold', value: true },
      { start: 16, end: 20, mark: 'link', value: 'https://example.com/x' },
    ])
  })
  test('an image or an embed (no words) travels whole', () => {
    const { session, fake } = pageWith((s) => {
      s.createBlock('i', { kind: 'image', text: '', attrs: { upload_id: 'chatupload_sha256:abc123', caption: 'cap' } }, null, { at: 'last' })
      s.createBlock('e', { kind: 'code', text: '{"kind":"file","id":"f1"}', attrs: { language: 'theorem-embed' } }, null, { at: 'last' })
    })
    const specs = carried(session, ['i', 'e'])
    const decision = decidePaste({ plain: '', copied: specs, selection: null, focusedId: 'i', page: session.doc, capabilities })
    expect(decision.kind).toBe('blocks')
    if (decision.kind === 'blocks') pasteBlocks(fake, decision.specs, 'e', null)
    expect(shape(session).map((row) => row.kind)).toEqual(['image', 'code', 'image', 'code'])
    expect(shape(session)[2]!.attrs).toMatchObject({ upload_id: 'chatupload_sha256:abc123', caption: 'cap' })
  })
  test('words pasted at the end of a bold word are not made bold; at the middle of one they stay inside it', () => {
    const { session, fake } = pageWith((s) => {
      s.createBlock('b', { kind: 'paragraph', text: 'hello world' }, null, { at: 'last' })
      s.setMark('b', 6, 11, 'bold', true, 'both')
    })
    pasteRich(fake, { kind: 'rich', blockId: 'b', text: 'AB', marks: [{ start: 1, end: 2, name: 'italic', value: true }], over: null }, 11)
    expect(blockView(session.doc, 'b').text).toBe('hello worldAB')
    expect(marksOf(session.doc, 'b').map((m) => `${m.name}:${m.start}-${m.end}`).sort()).toEqual(['bold:6-11', 'italic:12-13'])
    pasteRich(fake, { kind: 'rich', blockId: 'b', text: 'XY', marks: [{ start: 0, end: 1, name: 'italic', value: true }], over: null }, 8)
    expect(marksOf(session.doc, 'b').find((m) => m.name === 'bold')).toMatchObject({ start: 6, end: 13 })
  })
})

describe('what a web page may put in the clipboard type of ours', () => {
  const read = (blocks: unknown, v: unknown = 1) => decodeCopied(JSON.stringify({ v, blocks }), capabilities)
  test('a well-formed copy is read, with no id taken from it', () => {
    const specs = read([{ id: 'victim', kind: 'paragraph', text: 'hi', marks: [{ start: 0, end: 2, mark: 'bold', value: true }] }])!
    expect(specs).toEqual([{ kind: 'paragraph', text: 'hi', marks: [{ start: 0, end: 2, mark: 'bold', value: true }] }])
    expect('id' in specs[0]!).toBe(false)
  })
  test('a link it may not follow is dropped, the words stay; an address of the web and of a note are kept', () => {
    const links = ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', ' https://a b', 'https://ok.example/x', '/notes?target=Plan']
    const specs = read([{ kind: 'paragraph', text: 'abcdef', marks: links.map((value) => ({ start: 0, end: 6, mark: 'link', value })) }])!
    expect(specs[0]!.text).toBe('abcdef')
    expect(specs[0]!.marks?.map((mark) => mark.value)).toEqual(['https://ok.example/x', '/notes?target=Plan'])
  })
  test('a mark the kind does not carry, or out of the text, or with a value it does not take, is dropped', () => {
    const specs = read([{ kind: 'code', text: 'abc', marks: [{ start: 0, end: 3, mark: 'bold', value: true }, { start: 0, end: 9, mark: 'bold', value: true }] }, { kind: 'paragraph', text: 'abc', marks: [{ start: 0, end: 3, mark: 'bold', value: 'x' }, { start: 2, end: 1, mark: 'bold', value: true }] }])!
    expect(specs.map((spec) => spec.marks)).toEqual([undefined, undefined])
  })
  test('markup in the words stays words', () => {
    expect(read([{ kind: 'paragraph', text: '<img src=x onerror=alert(1)><script>x</script>' }])![0]!.text).toBe('<img src=x onerror=alert(1)><script>x</script>')
  })
  test('what is not this shape is not used: wrong version, no blocks, not JSON, not an object', () => {
    expect(read([{ kind: 'paragraph', text: 'x' }], 2)).toBeNull()
    expect(read([])).toBeNull()
    expect(read('paragraph')).toBeNull()
    expect(read([null, 3, 'x'])).toBeNull()
    expect(decodeCopied('{not json', capabilities)).toBeNull()
    expect(decodeCopied('', capabilities)).toBeNull()
    expect(read([{ kind: 'paragraph' }])).toBeNull()
    expect(read([{ kind: 7, text: 'x' }])).toBeNull()
  })
  test('a kind the page does not declare is not used, nor one nested inside a good one', () => {
    expect(read([{ kind: 'definitely-not-a-kind', text: 'x' }])).toBeNull()
    expect(read([{ kind: 'toggle', text: 'x', children: [{ kind: 'nope', text: 'y' }] }])).toBeNull()
  })
  test('attributes of the wrong type, undeclared, or the server\'s own are not used', () => {
    expect(read([{ kind: 'heading', text: 'x', attrs: { level: 'two' } }])).toBeNull()
    expect(read([{ kind: 'heading', text: 'x', attrs: { evil: 1 } }])).toBeNull()
    expect(read([{ kind: 'heading', text: 'x', attrs: ['level'] }])).toBeNull()
    expect(read([{ kind: 'attachment', text: '', attrs: { upload_id: 'chatupload_sha256:abc', size: 99999 } }])).toBeNull()
    expect(read([{ kind: 'checklist', text: 'a', attrs: { checked: 'yes' } }])).toBeNull()
    expect(read([{ kind: 'paragraph', text: 'a', attrs: { checked: [true] } }])).toBeNull()
    expect(read([{ kind: 'heading', text: 'x', attrs: { level: 2 } }])).toEqual([{ kind: 'heading', text: 'x', attrs: { level: 2 } }])
  })
  test('an address in a field, and an upload named by a link, are not used; an upload of the page\'s form is', () => {
    expect(read([{ kind: 'image', text: '', attrs: { upload_id: 'https://tracker.example/p.png' } }])).toBeNull()
    expect(read([{ kind: 'image', text: '', attrs: { upload_id: '//tracker.example/p.png' } }])).toBeNull()
    expect(read([{ kind: 'image', text: '', attrs: { upload_id: 'javascript:alert(1)' } }])).toBeNull()
    expect(read([{ kind: 'bookmark', text: '', attrs: { url: 'javascript:alert(1)' } }])).toBeNull()
    expect(read([{ kind: 'image', text: '', attrs: { upload_id: 'chatupload_sha256:abc123' } }])).not.toBeNull()
  })
  test('too big, too many blocks, too deep: not used', () => {
    expect(decodeCopied(JSON.stringify({ v: 1, blocks: [{ kind: 'paragraph', text: 'x'.repeat(1_000_001) }] }), capabilities)).toBeNull()
    expect(read(Array.from({ length: 5_001 }, () => ({ kind: 'paragraph', text: 'x' })))).toBeNull()
    let deep: unknown = { kind: 'paragraph', text: 'leaf' }
    for (let level = 0; level < 20; level += 1) deep = { kind: 'toggle', text: 'x', children: [deep] }
    expect(read([deep])).toBeNull()
    let nestedAttr: unknown = 1
    for (let level = 0; level < 20; level += 1) nestedAttr = [nestedAttr]
    expect(read([{ kind: 'table', text: '', attrs: { rows: nestedAttr } }])).toBeNull()
    expect(encodeCopied([{ kind: 'paragraph', text: 'x'.repeat(1_000_001) }])).toBeNull()
  })
  test('what a page may write of it is one undo step and under ids of its own', () => {
    const { session, fake } = pageWith((s) => s.createBlock('x', { kind: 'paragraph', text: '' }, null, { at: 'last' }))
    const specs = read([{ id: 'x', kind: 'paragraph', text: 'one' }, { id: 'x', kind: 'paragraph', text: 'two' }])!
    pasteBlocks(fake, specs, 'x', null)
    const ids = live(session).map(([id]) => id)
    expect(ids.length).toBe(2)
    expect(ids).not.toContain('x')
    expect(session.undo()).toBe(true)
    expect(live(session).map(([id]) => id)).toEqual(['x'])
  })
})
