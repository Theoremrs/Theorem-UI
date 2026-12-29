// One paste is one undo step, however many blocks, marks and ticks it writes; a paste over a selection too.
import { describe, expect, test } from 'bun:test'
import { blockView, createPage, outline, PageSession, pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import type { NoteEngineDocument } from '../engine/document'
import { htmlBlocks } from './page-paste-html'
import { pasteBlocks } from './page-paste-write'

const capabilities = pageCapabilities(registrationJson)
function docWith(text: string) {
  const session = new PageSession(createPage('person'))
  session.createBlock('p1', { kind: 'paragraph', text }, null, { at: 'last' })
  const fake = {
    capabilities,
    session,
    owner: { edit: (label: string, fn: (s: PageSession) => void) => { session.batch(label, fn); return { status: 'accepted' } } },
  } as unknown as NoteEngineDocument
  return { session, fake }
}
const live = (session: PageSession) => outline(session.doc).ordered.map(([id]) => id).filter((id) => !blockView(session.doc, id).trashed)
const DOCS = '<h1>Plan</h1><p>Start <b>with</b> <a href="https://example.com/x">care</a>.</p><ul><li>one</li><li>two</li></ul><ul><li><input type="checkbox" checked>done</li><li><input type="checkbox">open</li></ul><pre class="language-ts">const a = 1</pre><table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table><hr><blockquote>said</blockquote>'

describe('one undo per paste', () => {
  test('a paste of eight kinds is written by one step, and one undo takes all of it away; one redo puts it back', () => {
    const { session, fake } = docWith('Hello')
    const specs = htmlBlocks(DOCS, capabilities)!
    expect(specs.length).toBeGreaterThanOrEqual(8)
    const placed = pasteBlocks(fake, specs, 'p1', null)
    expect('error' in placed).toBe(false)
    const after = live(session)
    expect(after.length).toBe(1 + specs.length)
    expect(session.undo()).toBe(true)
    expect(live(session)).toEqual(['p1'])
    expect(session.redo()).toBe(true)
    expect(live(session)).toEqual(after)
  })
  test('a paste over a selected span: the words go and the blocks come as one step, one undo gives the words back', () => {
    const { session, fake } = docWith('Hello world')
    const specs = htmlBlocks('<p>one</p><p>two</p>', capabilities)!
    pasteBlocks(fake, specs, 'p1', { blockId: 'p1', start: 6, end: 11 })
    expect(blockView(session.doc, 'p1').text).toBe('Hello ')
    expect(live(session).length).toBe(3)
    expect(session.undo()).toBe(true)
    expect(blockView(session.doc, 'p1').text).toBe('Hello world')
    expect(live(session)).toEqual(['p1'])
  })
  test('a paste into an empty line takes the line\'s place, and one undo restores that line', () => {
    const { session, fake } = docWith('')
    const specs = htmlBlocks('<p>one</p><p>two</p>', capabilities)!
    pasteBlocks(fake, specs, 'p1', null)
    expect(live(session).length).toBe(2)
    expect(session.undo()).toBe(true)
    expect(live(session)).toEqual(['p1'])
    expect(blockView(session.doc, 'p1').trashed).toBe(false)
  })
})
