// A hostile clipboard: what a page may put there that the paste refuses or writes as plain words.
import { expect, test } from 'bun:test'
import { blockView, createPage, marksOf, outline, PageSession, pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../lib/pages/registry/blocks-registration.json'
import { decodeCopied } from './page-paste-copy'
import { pasteBlocks } from './page-paste-write'
import type { NoteEngineDocument } from '../engine/document'

const capabilities = pageCapabilities(registrationJson)
const dec = (v: unknown) => decodeCopied(typeof v === 'string' ? v : JSON.stringify({ v: 1, blocks: v }), capabilities)

test('proto / constructor keys and odd shapes', () => {
  expect(dec('{"v":1,"blocks":[{"kind":"paragraph","text":"x","attrs":{"__proto__":{"p":1}}}]}')).toBeNull()
  expect(dec('{"v":1,"blocks":[{"kind":"__proto__","text":"x"}]}')).toBeNull()
  expect(dec('{"v":1,"blocks":[{"kind":"constructor","text":"x"}]}')).toBeNull()
  expect(({} as any).p).toBeUndefined()
  expect(dec('{"__proto__":{"v":1},"blocks":[{"kind":"paragraph","text":"x"}]}')).toBeNull()
  expect(dec([{ kind: 'paragraph', text: 'x', marks: [{ start: 0, end: 1, mark: '__proto__', value: true }] }])).not.toBeNull()
  const deep = '['.repeat(100000) + ']'.repeat(100000)
  expect(dec('{"v":1,"blocks":' + deep + '}')).toBeNull()
  expect(dec([{ kind: 'table', text: '', attrs: { rows: 'x', with_headings: 'no' } }])).toBeNull()
  expect(dec([{ kind: 'heading', text: 'x', attrs: { level: 1e99 } }])).not.toBeNull()
  expect(dec([{ kind: 'heading', text: 'x', attrs: { level: 99 } }])).not.toBeNull() // level range is not checked here
})
test('a copy of 12,000 marks decodes, and pastes as its plain words without holding the tab', () => {
  const text = 'a'.repeat(12500)
  const marks = Array.from({ length: 12000 }, (_, i) => ({ start: i, end: i + 1, mark: i % 2 ? 'bold' : 'italic', value: true }))
  const specs = decodeCopied(JSON.stringify({ v: 1, blocks: [{ kind: 'paragraph', text, marks }] }), capabilities)
  expect(specs?.[0]?.marks).toHaveLength(12000)
  const session = new PageSession(createPage('p'))
  session.createBlock('a', { kind: 'paragraph', text: '' }, null, { at: 'last' })
  const doc = { capabilities, session, owner: { edit: (label: string, run: (s: PageSession) => void) => { session.batch(label, run); return { status: 'accepted' } } } } as unknown as NoteEngineDocument
  const began = performance.now()
  pasteBlocks(doc, specs!, 'a')
  expect(performance.now() - began).toBeLessThan(1500)
  const pasted = outline(session.doc).ordered.map(([id]) => id).filter((id) => id !== 'a')
  expect(blockView(session.doc, pasted[0]!).text).toBe(text)
  expect(marksOf(session.doc, pasted[0]!)).toEqual([])
})
test('4000 blocks of 5 levels', () => {
  const blocks = Array.from({ length: 4000 }, (_, i) => ({ kind: 'paragraph', text: 'p' + i }))
  const t0 = performance.now(); const s = dec(blocks); console.log('decode 4000', (performance.now() - t0).toFixed(0), s?.length)
})
