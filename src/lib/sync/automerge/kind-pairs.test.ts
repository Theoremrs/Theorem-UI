// SOURCING: the server's page admission (`theorem-doc-session/src/page/admission.rs`, `check_attr`): every write or
// delete under `blocks/<id>/attrs/<field>` in a pushed batch must be a field the block's kind declares, as the
// server accepted it OR as it stands at the END of the batch. A block made a list (`style`) and a paragraph again in
// one push is refused, though each change is legal alone and in order. This models that rule over real PageSession
// changes and the roster's own fields, to say which quick pairs it refuses and that the adapter's parts are all
// admissible: docs/plans/editorcn-editorjs/page-admission-final-kind.md.
import * as A from '@automerge/automerge'
import { describe, expect, test } from 'bun:test'
import { createPage, pageCapabilities, PageSession } from '@theorem/automerge-editorjs'
import registrationJson from '../../pages/registry/blocks-registration.json'
import { changeChunks, deliverSince } from './adapter'

const capabilities = pageCapabilities(registrationJson)
type AnyDoc = A.Doc<unknown>

const declared = (kind: string | undefined, field: string): boolean =>
  kind !== undefined &&
  ((capabilities.kinds.get(kind)?.fields ?? []).some((entry) => entry.name === field) ||
    // A checklist's `checked` flags are storage of its `items`.
    (kind === 'checklist' && field === 'checked'))

const kindOf = (doc: AnyDoc, id: string): string | undefined => {
  const block = (doc as { blocks?: Record<string, { kind?: unknown }> }).blocks?.[id]
  return block === undefined ? undefined : String(block.kind)
}

/** The (block, field) pairs of a push the server would refuse, in the order it reads the changes. */
function refusals(accepted: AnyDoc, push: Uint8Array): Array<{ block: string; field: string }> {
  const touched: Array<{ block: string; field: string }> = []
  let doc = A.clone(accepted)
  for (const chunk of changeChunks(push) ?? []) {
    doc = A.loadIncremental(doc, chunk, {
      patchCallback: (patches: A.Patch[]) => {
        for (const patch of patches) {
          const [root, block, part, field] = patch.path as string[]
          // (The attrs map itself, made with its block, is not a field.)
          if (root === 'blocks' && part === 'attrs' && block !== undefined && field !== undefined) touched.push({ block, field })
        }
      },
    })
  }
  return touched.filter(({ block, field }) => !declared(kindOf(accepted, block), field) && !declared(kindOf(doc, block), field))
}

/** A page of one paragraph `p` (and a second, `q`), accepted by the server; then `steps`, each one stored batch. */
function scene(steps: Array<(session: PageSession) => void>) {
  const session = new PageSession(createPage('person'))
  session.createBlock('p', { kind: 'paragraph', text: 'one' }, null, { at: 'last' })
  session.createBlock('q', { kind: 'paragraph', text: 'two' }, null, { at: 'last' })
  session.closeGroup()
  const accepted = A.clone(session.doc as AnyDoc)
  const batches: Uint8Array[] = []
  for (const step of steps) {
    const before = session.heads()
    step(session)
    session.closeGroup()
    batches.push(session.exportSince(before))
  }
  return { accepted, batches, live: session.doc as AnyDoc }
}

const concat = (parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

/** The pushes the adapter makes of what the page holds beyond the accepted heads, each judged on the page as the one before left it. */
function pushesOf(accepted: AnyDoc, live: AnyDoc, limit?: number) {
  let doc = A.clone(accepted)
  let since = A.getHeads(doc)
  const refused: unknown[] = []
  const sizes: number[] = []
  while (!A.equals(since, A.getHeads(live))) {
    const push = deliverSince(live, since, limit)
    refused.push(...refusals(doc, push.bytes))
    doc = A.loadIncremental(doc, push.bytes)
    since = push.heads
    sizes.push(push.parts)
    if (sizes.length > 50) throw new Error('a push that carries nothing')
  }
  // Every change arrived, once.
  expect(A.getHeads(doc)).toEqual(A.getHeads(live))
  return { refused, pushes: sizes.length, sizes }
}

const pairs: Array<[string, Array<(session: PageSession) => void>, boolean]> = [
  ['List, then Cmd+Z', [(s) => s.changeKind('p', 'list', capabilities, { style: 'unordered' }), (s) => s.undo()], true],
  ['Heading 1, then Cmd+Z', [(s) => s.changeKind('p', 'heading', capabilities, { level: 1 }), (s) => s.undo()], true],
  ['List, then Heading (Turn into twice)', [(s) => s.changeKind('p', 'list', capabilities, { style: 'unordered' }), (s) => s.changeKind('p', 'heading', capabilities, { level: 2 })], true],
  [
    'a Markdown shortcut (the marker leaves, the kind changes), then Cmd+Z',
    [(s) => s.batch('shortcut', (t) => { t.deleteText('p', 0, 3); t.changeKind('p', 'heading', capabilities, { level: 1 }) }), (s) => s.undo()],
    true,
  ],
  [
    'List, Cmd+Z, Cmd+Shift+Z (a redo)',
    [(s) => s.changeKind('p', 'list', capabilities, { style: 'unordered' }), (s) => s.undo(), (s) => s.redo()],
    false,
  ],
  ['List, then the block deleted', [(s) => s.changeKind('p', 'list', capabilities, { style: 'unordered' }), (s) => s.trashBlock('p')], false],
  ['List, then its text edited', [(s) => s.changeKind('p', 'list', capabilities, { style: 'unordered' }), (s) => s.insertText('p', 0, 'x')], false],
  ['a paste (blocks made with their fields), then Cmd+Z', [(s) => s.createBlock('n', { kind: 'heading', text: 'h', attrs: { level: 2 } }, null, { at: 'last' }), (s) => s.undo()], false],
  ['Heading, then another block turned into a list', [(s) => s.changeKind('p', 'heading', capabilities, { level: 1 }), (s) => s.changeKind('q', 'list', capabilities, { style: 'unordered' })], false],
  ['Heading 1, then Heading 2 (the level changes, the kind does not)', [(s) => s.changeKind('p', 'heading', capabilities, { level: 1 }), (s) => s.changeKind('p', 'heading', capabilities, { level: 2 })], false],
]

describe('which quick pairs the server refuses when they go in one push, and what the adapter sends', () => {
  for (const [name, steps, refusedTogether] of pairs) {
    test(name, () => {
      const { accepted, batches, live } = scene(steps)
      expect(refusals(accepted, concat(batches)).length > 0).toBe(refusedTogether)
      // The pushes the adapter makes, in order, are each judged on their own: never refused.
      expect(pushesOf(accepted, live).refused).toEqual([])
    })
  }

  test('a pair that is refused together is two pushes; one that is not stays one', () => {
    const refused = scene(pairs[0]![1])
    expect(pushesOf(refused.accepted, refused.live).pushes).toBe(2)
    const fine = scene(pairs[5]![1])
    expect(pushesOf(fine.accepted, fine.live).pushes).toBe(1)
  })

  test('typing after a kind change is sent with it, and a later kind change of the same block starts the next push', () => {
    const { accepted, live } = scene([
      (s) => s.changeKind('p', 'list', capabilities, { style: 'unordered' }),
      (s) => s.insertText('p', 3, 'a'),
      (s) => s.insertText('p', 4, 'b'),
      (s) => s.changeKind('p', 'paragraph', capabilities),
      (s) => s.insertText('p', 5, 'c'),
    ])
    const sent = pushesOf(accepted, live)
    expect(sent.refused).toEqual([])
    expect(sent.sizes.length).toBe(2)
  })

  test('a limit takes fewer changes, in order, and every change still arrives once', () => {
    const { accepted, live } = scene([
      (s) => s.insertText('p', 0, 'a'),
      (s) => s.insertText('p', 1, 'b'),
      (s) => s.insertText('p', 2, 'c'),
    ])
    const sent = pushesOf(accepted, live, 2)
    expect(sent.sizes).toEqual([2, 1])
  })
})
