// A run of structural writes reads the page once, not once per block, and writes what the one-by-one run
// writes: the same order keys, parents and trash marks. Counted in whole-page reads (`pageScans`), not time.
import { describe, expect, test } from 'bun:test'
import { orderKeyBetween } from '../src/fractional.ts'
import { blockView, createPage, loadPage, pageScans, summary, type Placement } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

type Op =
  | { op: 'create'; id: string; parent: string | null; placement: Placement }
  | { op: 'move'; id: string; parent: string | null; placement: Placement }
  | { op: 'trash'; id: string }
  | { op: 'restore'; id: string }

/** A small deterministic generator, so a failing seed can be replayed. */
function random(seed: number) {
  let state = seed >>> 0 || 1
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return (state >>> 8) % below
  }
}

/** The ops for a random tree: creations with every placement kind, then moves, trashes and restores. */
function script(seed: number, count: number): Op[] {
  const pick = random(seed)
  const ids: string[] = []
  const parentOf = new Map<string, string | null>()
  const ops: Op[] = []
  const inside = (id: string, ancestor: string): boolean => {
    for (let cursor: string | null | undefined = id; cursor != null; cursor = parentOf.get(cursor)) {
      if (cursor === ancestor) return true
    }
    return false
  }
  const placementIn = (parent: string | null, except?: string): Placement => {
    const siblings = ids.filter((id) => parentOf.get(id) === parent && id !== except)
    const kind = pick(4)
    if (siblings.length === 0 || kind === 0) return pick(2) === 0 ? { at: 'first' } : { at: 'last' }
    const block = siblings[pick(siblings.length)] as string
    return kind === 1 ? { at: 'before', block } : kind === 2 ? { at: 'after', block } : { at: 'last' }
  }
  for (let step = 0; step < count; step += 1) {
    const roll = pick(10)
    if (ids.length < 3 || roll < 6) {
      const id = `n${ids.length}`
      const parent = ids.length === 0 || pick(3) === 0 ? null : (ids[pick(ids.length)] as string)
      ops.push({ op: 'create', id, parent, placement: placementIn(parent) })
      ids.push(id)
      parentOf.set(id, parent)
    } else if (roll < 8) {
      const id = ids[pick(ids.length)] as string
      const candidates = [null, ...ids.filter((other) => !inside(other, id))]
      const parent = candidates[pick(candidates.length)] ?? null
      ops.push({ op: 'move', id, parent, placement: placementIn(parent, id) })
      parentOf.set(id, parent)
    } else {
      ops.push({ op: pick(2) === 0 ? 'trash' : 'restore', id: ids[pick(ids.length)] as string })
    }
  }
  return ops
}

function run(session: PageSession, ops: Op[]): void {
  for (const op of ops) {
    if (op.op === 'create') session.createBlock(op.id, { kind: 'paragraph', text: op.id }, op.parent, op.placement)
    else if (op.op === 'move') session.moveBlock(op.id, op.parent, op.placement)
    else if (op.op === 'trash') session.trashBlock(op.id)
    else session.restoreBlock(op.id)
  }
}

const fresh = () => new PageSession(createPage('bulk'), { now: () => '2026-12-22T00:00:00.000Z' })

/** The key a plain read of the whole page picks: every sibling, sorted, then the key between its neighbours. */
function naiveKey(session: PageSession, parent: string | null, placement: Placement, moving?: string): string {
  const doc = session.doc
  const siblings = Object.keys(doc.blocks)
    .map((id) => blockView(doc, id))
    .filter((view) => view.parent === parent && view.id !== moving)
    .sort((a, b) => (a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : a.id < b.id ? -1 : 1))
  const keys = siblings.map((view) => view.orderKey)
  const at = (block: string) => siblings.findIndex((view) => view.id === block)
  let lower: string | undefined
  let upper: string | undefined
  if (placement.at === 'first') upper = keys[0]
  else if (placement.at === 'last') lower = keys[keys.length - 1]
  else if (placement.at === 'before') [lower, upper] = [keys[at(placement.block) - 1], keys[at(placement.block)]]
  else [lower, upper] = [keys[at(placement.block)], keys[at(placement.block) + 1]]
  return orderKeyBetween(lower, upper) as string
}

describe('a run of structural writes', () => {
  test('creating 300 blocks in a batch reads the page once', () => {
    const session = fresh()
    const before = pageScans.count
    session.batch('fill', (inside) => {
      for (let i = 0; i < 300; i += 1) {
        const placement: Placement = i === 0 ? { at: 'last' } : { at: 'after', block: `b${i - 1}` }
        inside.createBlock(`b${i}`, { kind: 'paragraph', text: `line ${i}` }, null, placement)
      }
    })
    expect(pageScans.count - before).toBeLessThanOrEqual(1)
    expect(blockView(session.doc, 'b299').text).toBe('line 299')
  })

  test('the reads do not grow with the number of blocks', () => {
    const reads = (count: number) => {
      const session = fresh()
      const before = pageScans.count
      session.batch('fill', (inside) => {
        for (let i = 0; i < count; i += 1) inside.createBlock(`b${i}`, { kind: 'paragraph' }, null, { at: 'last' })
      })
      return pageScans.count - before
    }
    expect(reads(400)).toBe(reads(50))
  })

  test('moves and trashes in a batch read the page once, not once each', () => {
    const session = fresh()
    session.batch('fill', (inside) => {
      for (let i = 0; i < 200; i += 1) inside.createBlock(`b${i}`, { kind: 'paragraph' }, null, { at: 'last' })
    })
    const before = pageScans.count
    session.batch('shuffle', (inside) => {
      for (let i = 0; i < 200; i += 1) {
        inside.moveBlock(`b${i}`, null, { at: 'first' })
        if (i % 3 === 0) inside.trashBlock(`b${i}`)
      }
    })
    expect(pageScans.count - before).toBeLessThanOrEqual(1)
  })

  test('a trash in a batch reads the page only if something after it needs the order', () => {
    const session = fresh()
    session.batch('fill', (inside) => {
      for (let i = 0; i < 20; i += 1) inside.createBlock(`b${i}`, { kind: 'paragraph' }, null, { at: 'last' })
    })
    const before = pageScans.count
    session.batch('lone trash', (inside) => inside.trashBlock('b3'))
    expect(pageScans.count - before).toBe(0)
    expect(blockView(session.doc, 'b3').trashed).toBe(true)
    // A block made in the same batch is there to be trashed, and a block that is nowhere is refused.
    session.batch('made and trashed', (inside) => {
      inside.createBlock('made', { kind: 'paragraph' }, null, { at: 'last' })
      inside.trashBlock('made')
      inside.createBlock('after', { kind: 'paragraph' }, null, { at: 'last' })
      expect(() => inside.trashBlock('nowhere')).toThrow('block nowhere is not in the page')
    })
    expect(blockView(session.doc, 'made').trashed).toBe(true)
    expect(blockView(session.doc, 'after').orderKey > blockView(session.doc, 'made').orderKey).toBe(true)
  })

  for (const seed of [1, 2, 3, 7, 11, 42, 99, 123]) {
    test(`random tree ${seed}: a batch writes what the one-by-one run writes, and one-by-one picks the keys a plain read picks`, () => {
      const ops = script(seed, 120)
      const oneByOne = fresh()
      for (const op of ops) {
        const expected =
          op.op === 'create' || op.op === 'move'
            ? naiveKey(oneByOne, op.parent, op.placement, op.op === 'move' ? op.id : undefined)
            : null
        run(oneByOne, [op])
        if (expected !== null && 'id' in op) expect(blockView(oneByOne.doc, op.id).orderKey).toBe(expected)
      }
      const batched = fresh()
      batched.batch('all', (inside) => run(inside, ops))
      expect(summary(batched.doc)).toEqual(summary(oneByOne.doc))
    })
  }

  test('a read in the middle of a batch sees the queued blocks, and the run goes on right', () => {
    const ops = script(5, 60)
    const oneByOne = fresh()
    run(oneByOne, ops)
    const batched = fresh()
    batched.batch('all', (inside) => {
      for (const [index, op] of ops.entries()) {
        run(inside, [op])
        if (index % 7 === 0) expect(inside.doc.blocks[op.id]).toBeDefined()
      }
    })
    expect(summary(batched.doc)).toEqual(summary(oneByOne.doc))
  })

  test("a peer's block that arrives between two batches is read by the second one", () => {
    const base = fresh()
    base.createBlock('a', { kind: 'paragraph' }, null, { at: 'last' })
    const peer = new PageSession(loadPage(base.save(), 'peer'))
    const mine = new PageSession(loadPage(base.save(), 'mine'))
    mine.batch('one', (inside) => inside.createBlock('m1', { kind: 'paragraph' }, null, { at: 'last' }))
    peer.createBlock('p1', { kind: 'paragraph' }, null, { at: 'last' })
    mine.importRemote(peer.exportSince())
    mine.batch('two', (inside) => inside.createBlock('m2', { kind: 'paragraph' }, null, { at: 'last' }))
    const last = ['a', 'm1', 'p1'].map((id) => blockView(mine.doc, id).orderKey).sort().at(-1) as string
    expect(blockView(mine.doc, 'm2').orderKey > last).toBe(true)
  })

  test('a batch that throws in the middle undoes what it queued, and the next batch reads the page again', () => {
    const session = fresh()
    session.createBlock('keep', { kind: 'paragraph' }, null, { at: 'last' })
    expect(() =>
      session.batch('boom', (inside) => {
        inside.createBlock('x1', { kind: 'paragraph' }, null, { at: 'last' })
        inside.createBlock('x2', { kind: 'paragraph' }, 'nowhere', { at: 'last' })
      }),
    ).toThrow('parent nowhere is not in the page')
    expect(blockView(session.doc, 'x1').trashed).toBe(true)
    session.batch('after', (inside) => inside.createBlock('y', { kind: 'paragraph' }, null, { at: 'last' }))
    expect(blockView(session.doc, 'y').orderKey > blockView(session.doc, 'x1').orderKey).toBe(true)
  })
})
