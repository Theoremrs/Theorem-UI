// The page model in JS against what the Rust page wrote (AT-NC-10 fixtures emitted by
// `cargo run -p theorem-doc-session --example page_wire -- emit`), and undo by origin (AT-NC-08).
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { orderKeyBetween } from '../src/fractional.ts'
import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  createPage,
  loadPage,
  moveBlock,
  outline,
  summary,
  type PageDocument,
  type PageRoot,
} from '../src/page.ts'
import { PageSession } from '../src/session.ts'

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url)
const rustPage = () => new Uint8Array(readFileSync(fixture('rust-page.am')))

describe('Rust fixtures', () => {
  test('every order key the Rust page chose is the key the JS port chooses', () => {
    const cases = JSON.parse(readFileSync(fixture('rust-order-keys.json'), 'utf8')) as Array<{
      lower: string | null
      upper: string | null
      key: string
    }>
    expect(cases.length).toBeGreaterThan(50)
    for (const c of cases) {
      expect(orderKeyBetween(c.lower ?? undefined, c.upper ?? undefined)).toBe(c.key)
    }
  })

  test('the page Rust saved reads in JS as the summary Rust printed', () => {
    const expected = JSON.parse(readFileSync(fixture('rust-page.json'), 'utf8'))
    expect(summary(loadPage(rustPage(), 'js'))).toEqual(expected)
  })
})

/** Two peers on one page: the person in the browser and an agent, exchanging bytes only. */
function pair() {
  const person = new PageSession(loadPage(rustPage(), 'person'))
  const agent = new PageSession(loadPage(rustPage(), 'agent'))
  const send = (from: PageSession, to: PageSession, since = to.heads()) => {
    to.importRemote(from.exportSince(since))
  }
  return { person, agent, send }
}

describe('undo by origin (AT-NC-08)', () => {
  test("undo reverts the person's typing and keeps the agent's text typed around it", () => {
    const { person, agent, send } = pair()
    const before = blockView(person.doc, 'a').text
    person.insertText('a', 0, 'Mine ')
    send(person, agent)
    agent.insertText('a', 0, '[agent] ')
    agent.insertText('a', blockView(agent.doc, 'a').text.length, ' [end]')
    send(agent, person)
    expect(person.undo()).toBe(true)
    expect(blockView(person.doc, 'a').text).toBe(`[agent] ${before} [end]`)
    expect(person.undo()).toBe(false)
  })

  test('an agent commit splits the person\'s typing into two undo steps', () => {
    const { person, agent, send } = pair()
    person.insertText('c', 0, 'one ')
    send(person, agent)
    agent.insertText('c', blockView(agent.doc, 'c').text.length, '!')
    send(agent, person)
    person.insertText('c', 0, 'two ')
    person.undo()
    expect(blockView(person.doc, 'c').text).toBe('one child!')
    person.undo()
    expect(blockView(person.doc, 'c').text).toBe('child!')
  })

  test("undoing a deletion restores the person's text where it was, after the agent edited", () => {
    const { person, agent, send } = pair()
    const text = blockView(person.doc, 'b').text
    person.deleteText('b', 0, 6)
    send(person, agent)
    agent.insertText('b', 0, '> ')
    send(agent, person)
    person.undo()
    expect(blockView(person.doc, 'b').text).toBe(`> ${text}`)
  })

  test("undoing a move leaves the block where the agent moved it later", () => {
    const { person, agent, send } = pair()
    person.moveBlock('h', null, { at: 'last' })
    send(person, agent)
    agent.moveBlock('h', 'b', { at: 'first' })
    send(agent, person)
    person.undo()
    expect(blockView(person.doc, 'h').parent).toBe('b')
  })

  test('undoing a create trashes the block; nothing is ever removed from the page', () => {
    const person = new PageSession(loadPage(rustPage(), 'person'))
    person.createBlock('n1', { kind: 'paragraph', text: 'new' }, null, { at: 'last' })
    person.undo()
    expect(blockView(person.doc, 'n1').trashed).toBe(true)
    expect(outline(person.doc).ordered.map(([id]) => id)).not.toContain('n1')
  })

  test("undoing a mark restores the marks that were there, not the agent's", () => {
    const { person, agent, send } = pair()
    person.setMark('b', 0, 5, 'italic', true, 'after')
    send(person, agent)
    agent.setMark('b', 6, 8, 'underline', true, 'after')
    send(agent, person)
    person.undo()
    const marks = (summary(person.doc) as { blocks: Record<string, { marks: Array<{ name: string }> }> }).blocks.b?.marks.map((m) => m.name)
    expect(marks).toContain('underline')
    expect(marks).toContain('bold')
    expect(marks).not.toContain('italic')
  })

  test('remote bytes are never undone', () => {
    const { person, agent, send } = pair()
    agent.insertText('a', 0, 'agent ')
    send(agent, person)
    expect(person.undo()).toBe(false)
    expect(blockView(person.doc, 'a').text.startsWith('agent ')).toBe(true)
  })
})

test('a page a browser founds is the same shape the Rust page founds', () => {
  const page = createPage('6a73')
  expect(summary(page)).toEqual({ blocks: {}, order: [], unreachable: [] })
})

test('reading siblings from the materialized page writes exactly the keys reading the draft writes', () => {
  // TR-NC-015: the `view` fast path must not change one order key, parent or refusal.
  type Step = (draft: PageRoot, view: PageRoot | undefined) => void
  const existing = outline(loadPage(rustPage(), 'js')).ordered.map(([id]) => id)
  const nested = existing.find((id) => blockView(loadPage(rustPage(), 'js'), id).parent !== null)
  expect(nested).toBeDefined()
  const nestedParent = blockView(loadPage(rustPage(), 'js'), nested as string).parent as string
  const steps: Step[] = [
    (d, v) => createBlock(d, 'n1', { kind: 'paragraph', text: 'one' }, null, { at: 'last' }, v),
    (d, v) => createBlock(d, 'n2', { kind: 'paragraph', text: 'two' }, null, { at: 'first' }, v),
    (d, v) => createBlock(d, 'n3', { kind: 'paragraph' }, null, { at: 'after', block: 'n1' }, v),
    (d, v) => createBlock(d, 'n4', { kind: 'paragraph' }, nestedParent, { at: 'before', block: nested as string }, v),
    (d, v) => moveBlock(d, existing[0] as string, 'n1', { at: 'first' }, v),
    (d, v) => moveBlock(d, 'n2', null, { at: 'after', block: 'n3' }, v),
    (d, v) => moveBlock(d, 'n4', null, { at: 'before', block: 'n1' }, v),
  ]
  const run = (useView: boolean) => {
    let doc: PageDocument = loadPage(rustPage(), 'js')
    for (const step of steps) {
      const base = doc
      doc = A.change(doc, (draft) => step(draft, useView ? base : undefined))
    }
    const base = doc
    expect(() =>
      A.change(base, (draft) => moveBlock(draft, 'n1', existing[0] as string, { at: 'last' }, useView ? base : undefined)),
    ).toThrow('own subtree')
    return summary(doc)
  }
  expect(run(true)).toEqual(run(false))
})
