// SOURCING: bun:test over a real EditorView (test-doc.ts) with the agent-edits plugin. NP-AI-01: each block the agent changed is marked, Undo puts that block alone back, Review hands the change to the host.
import { afterEach, expect, test } from 'bun:test'
import type { AgentBlockEdit } from '@/lib/theorem/notes-index/ai'
import { agentEditsKey, agentEditsPlugin, pushAgentEdits } from './agent-edits'
import { docOf, h, p, schema, viewOf } from './test-doc'

afterEach(() => (document.body.innerHTML = ''))

const ORDER = ['b1', 'b2', 'b3', 'b4']
const doc = docOf(h(1, 'Plan'), p('Tightened second.'), p('Third.'), p('New.'))
const edit = (
  blockId: string,
  before: string | null,
  after: string,
): AgentBlockEdit => ({ blockId, actorId: 'agent:theorem', before, after })

function setup() {
  const reviewed: AgentBlockEdit[] = []
  const plugin = agentEditsPlugin({
    parse: (markdown) => [
      schema.node('paragraph', null, [schema.text(markdown)]),
    ],
    onReview: (e) => reviewed.push(e),
  })
  const mounted = viewOf(doc, [plugin])
  pushAgentEdits(mounted.view, ORDER, [
    edit('b2', 'A long, wandering second paragraph.', 'Tightened second.'),
    edit('b4', null, 'New.'),
  ])
  return { ...mounted, reviewed }
}

const bar = (view: { dom: HTMLElement }, id: string) =>
  view.dom.querySelector<HTMLElement>(`[data-agent-edit-bar="${id}"]`)!
const click = (el: Element | null | undefined, label: string) =>
  el!.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click()
const texts = (view: {
  state: { doc: { forEach: (f: (n: { textContent: string }) => void) => void } }
}) => {
  const out: string[] = []
  view.state.doc.forEach((n) => out.push(n.textContent))
  return out
}

test('NP-AI-01: a block the agent changed carries a mark with Undo and Review; the others do not', () => {
  const { view } = setup()
  const marked = [...view.dom.querySelectorAll('[data-agent-edit]')]
  expect(marked.map((el) => el.getAttribute('data-agent-edit'))).toEqual([
    'b2',
    'b4',
  ])
  expect(marked[0]!.getAttribute('data-agent-actor')).toBe('agent:theorem')
  expect(bar(view, 'b2').textContent).toBe('ReviewUndo')
  expect(view.dom.querySelector('[data-agent-edit-bar="b1"]')).toBeNull()
})

test('NP-AI-01: Undo restores that block alone and clears its mark', () => {
  const { view } = setup()
  click(bar(view, 'b2'), 'Undo the agent edit')
  expect(texts(view)).toEqual([
    'Plan',
    'A long, wandering second paragraph.',
    'Third.',
    'New.',
  ])
  expect(
    [...view.dom.querySelectorAll('[data-agent-edit]')].map((el) =>
      el.getAttribute('data-agent-edit'),
    ),
  ).toEqual(['b4'])
  expect(agentEditsKey.getState(view.state)!.edits.has('b2')).toBe(false)
})

test('NP-AI-01: Undo on a block the agent added removes it', () => {
  const { view } = setup()
  click(bar(view, 'b4'), 'Undo the agent edit')
  expect(texts(view)).toEqual(['Plan', 'Tightened second.', 'Third.'])
})

test('NP-AI-01: Undo is one transaction, so it saves as one person edit', () => {
  const { view, dispatched } = setup()
  const before = dispatched.length
  click(bar(view, 'b2'), 'Undo the agent edit')
  expect(dispatched.length - before).toBe(1)
})

test('NP-AI-01: Review hands the change, with its before text, to the host', () => {
  const { view, reviewed } = setup()
  click(bar(view, 'b2'), 'Review the agent edit')
  expect(reviewed).toEqual([
    edit('b2', 'A long, wandering second paragraph.', 'Tightened second.'),
  ])
  expect(texts(view)[1]).toBe('Tightened second.')
})

test('NP-AI-01: when the block count no longer matches the read, nothing is marked wrongly', () => {
  const { view } = setup()
  view.dispatch(view.state.tr.insert(0, p('Typed above')))
  expect(view.dom.querySelectorAll('[data-agent-edit]').length).toBe(0)
})
