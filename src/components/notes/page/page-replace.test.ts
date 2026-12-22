// SOURCING: ./page-replace over a page built from block specs (lib/pages/markdown-blocks `buildPage`), against the
// captured registration. The cost of making a long page read as a changed copy of itself.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  PageSession,
  blockView,
  marksOf,
  createPage,
  orderKeyBetween,
  outline,
  pageCapabilities,
} from '@theorem/automerge-editorjs'
import type { PageRoot } from '@theorem/automerge-editorjs'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { buildPage } from '@/lib/pages/markdown-blocks'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'
import { anchors, replaceBlocks } from './page-replace'

const capabilities = pageCapabilities(registrationJson)
const LONG = 5000
/** Far above what these take (a few hundred ms), so a busy machine does not fail them; the cost is held by the reads counted below. */
const LIMIT_MS = 20_000
const spec = (index: number, text = `Block number ${index}`): BlockSpec => ({
  id: `b${index}`,
  kind: 'paragraph',
  text,
})
const specs = (changes: Record<number, string> = {}, count = LONG): BlockSpec[] =>
  Array.from({ length: count }, (_, index) => spec(index, changes[index]))
const texts = (session: PageSession) =>
  outline(session.doc).ordered.map(([id]) => blockView(session.doc, id).text)

/**
 * A page of these paragraphs, written record by record. `createBlock` finds each block's place among all the
 * others, which is how a person adds one block and costs minutes for thousands, so a long page is laid out
 * here with each key after the last.
 */
function longPage(blocks: readonly BlockSpec[]): PageRoot {
  return A.change(createPage('seed'), (draft) => {
    let last: string | undefined
    for (const block of blocks) {
      last = orderKeyBetween(last, undefined)
      draft.blocks[String(block.id)] = {
        kind: new A.ImmutableString(block.kind),
        parentId: null,
        orderKey: new A.ImmutableString(String(last)),
        trashedAt: null,
        richText: block.text,
        attrs: {},
      }
    }
  })
}

/** Runs `replaceBlocks` and says how long it took and which blocks it kept. */
function replaced(from: BlockSpec[], to: BlockSpec[]) {
  const session = new PageSession(longPage(from))
  const started = performance.now()
  const kept = replaceBlocks(session, capabilities, to)
  const ms = performance.now() - started
  return { session, kept, ms }
}

describe('replacing a long page by a changed copy of itself', () => {
  test('5,000 blocks with one changed in the middle: the others stay, and it is quick', () => {
    const { session, kept, ms } = replaced(specs(), specs({ 2500: 'Changed in the middle' }))
    expect(texts(session)[2500]).toBe('Changed in the middle')
    expect(texts(session)).toHaveLength(LONG)
    expect(kept).toHaveLength(LONG)
    expect(ms).toBeLessThan(LIMIT_MS)
  })

  test('5,000 blocks with a change near each end: the blocks between stay, and it is quick', () => {
    const { session, kept, ms } = replaced(
      specs(),
      specs({ 5: 'Near the start', 4994: 'Near the end' }),
    )
    const now = texts(session)
    expect(now[5]).toBe('Near the start')
    expect(now[4994]).toBe('Near the end')
    expect(now).toHaveLength(LONG)
    // Only the two blocks changed were written again: every other block is the block it was.
    expect(kept).toHaveLength(LONG)
    expect(kept.slice(6, 4994).every((id, index) => id === `b${index + 6}`)).toBe(true)
    expect(ms).toBeLessThan(LIMIT_MS)
  })

  test('5,000 blocks with a block taken out of the middle and another put in', () => {
    const to = specs()
    to.splice(2000, 1)
    to.splice(3500, 0, { kind: 'paragraph', text: 'A new one' })
    const { session, kept, ms } = replaced(specs(), to)
    expect(texts(session)).toEqual(to.map((block) => block.text))
    expect(kept).toHaveLength(LONG - 1)
    expect(ms).toBeLessThan(LIMIT_MS)
  })
})

describe('what comparing a long page costs', () => {
  /** `list` that counts every element read, so the work is measured, not the clock. */
  const counted = (list: string[]) => {
    const reads = { count: 0 }
    const proxy = new Proxy(list, {
      get(target, name, receiver) {
        if (typeof name === 'string' && /^\d+$/.test(name)) reads.count += 1
        return Reflect.get(target, name, receiver) as unknown
      },
    })
    return { proxy, reads }
  }
  const blocks = (changes: Record<number, string> = {}) =>
    Array.from({ length: LONG }, (_, index) => changes[index] ?? `block ${index}`)

  test('one change in 5,000 blocks reads each block about once, not 25 million table cells', () => {
    const old = counted(blocks())
    const now = counted(blocks({ 2500: 'changed' }))
    const pairs = anchors(old.proxy, now.proxy)
    expect(pairs).toHaveLength(LONG - 1)
    expect(old.reads.count + now.reads.count).toBeLessThan(LONG * 6)
  })

  test('a change near each end of 5,000 blocks costs in step with the page, and keeps the blocks between', () => {
    const old = counted(blocks())
    const now = counted(blocks({ 5: 'near the start', 4994: 'near the end' }))
    const pairs = anchors(old.proxy, now.proxy)
    expect(pairs).toHaveLength(LONG - 2)
    expect(old.reads.count + now.reads.count).toBeLessThan(LONG * 40)
  })
})

describe('which blocks stay', () => {
  /** Longest common subsequence length, the plain way. */
  const lcs = (a: readonly string[], b: readonly string[]) => {
    const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
    for (let i = a.length - 1; i >= 0; i--)
      for (let j = b.length - 1; j >= 0; j--)
        t[i]![j] = a[i] === b[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!)
    return t[0]![0]!
  }
  let seed = 7
  const next = (n: number) => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed % n
  }

  test('pairs are equal blocks in the same order, with the most kept when the gap fits a table', () => {
    for (let round = 0; round < 300; round++) {
      const old = Array.from({ length: next(14) }, () => String(next(5)))
      const now = Array.from({ length: next(14) }, () => String(next(5)))
      const pairs = anchors(old, now)
      expect(pairs.every(([i, j]) => old[i] === now[j])).toBe(true)
      expect(pairs.every(([i, j], at) => at === 0 || (i > pairs[at - 1]![0] && j > pairs[at - 1]![1]))).toBe(true)
      expect(pairs.length).toBe(lcs(old, now))
    }
  })

  test('a gap too big for a table is split at the blocks that are unique, and still pairs equal blocks in order', () => {
    for (let round = 0; round < 300; round++) {
      // Unique blocks in a shuffled-a-little order: the split is exact for these.
      const old = Array.from({ length: 40 }, (_, i) => `b${i}`)
      const now = old.filter(() => next(6) !== 0)
      for (let swap = 0; swap < 3; swap++) {
        const at = next(Math.max(1, now.length - 1))
        ;[now[at], now[at + 1]] = [now[at + 1]!, now[at]!]
      }
      now.splice(next(now.length + 1), 0, 'new')
      const pairs = anchors(old, now.filter(Boolean), 4)
      expect(pairs.every(([i, j]) => old[i] === now[j])).toBe(true)
      expect(pairs.every(([i, j], at) => at === 0 || (i > pairs[at - 1]![0] && j > pairs[at - 1]![1]))).toBe(true)
      expect(pairs.length).toBe(lcs(old, now))
    }
  })

  test('in a gap too big for a table, a block that occurs twice is not an anchor, and one that occurs once is', () => {
    const old = ['a', 'p', 'x', 'x', 'q', 'z']
    const now = ['a', 'x', 'p', 'q', 'x', 'z']
    expect(anchors(old, now, 2)).toEqual([
      [0, 0],
      [1, 2],
      [4, 3],
      [5, 5],
    ])
    // Nothing unique between the equal ends: only the ends stay.
    expect(anchors(['a', 'x', 'x', 'z'], ['a', 'y', 'y', 'z'], 2)).toEqual([
      [0, 0],
      [3, 3],
    ])
  })
})

describe('what a page keeps when it is made to read as a list of blocks', () => {
  const small = (blocks: BlockSpec[]) => new PageSession(buildPage('t', blocks, capabilities))
  const view = (session: PageSession, id: string) => {
    const block = blockView(session.doc, id)
    return { kind: block.kind, text: block.text, attrs: block.attrs, trashed: block.trashed }
  }
  const live = (session: PageSession) => outline(session.doc).ordered.map(([id]) => id)
  const bold = (start: number, end: number) => ({ start, end, mark: 'bold', value: true as const })

  test('a block that says the same, marks split in runs or not, stays and nothing is written', () => {
    const session = small([{ id: 'a', kind: 'paragraph', text: 'abcdef', marks: [bold(0, 6)] }])
    const heads = session.heads()
    const kept = replaceBlocks(session, capabilities, [
      { kind: 'paragraph', text: 'abcdef', marks: [bold(0, 3), bold(3, 6)] },
    ])
    expect(kept).toEqual(['a'])
    expect(session.heads()).toEqual(heads)
  })

  test('a block whose marks differ is rewritten where it stands, keeping its id and its place', () => {
    const session = small([
      { id: 'a', kind: 'paragraph', text: 'one' },
      { id: 'b', kind: 'paragraph', text: 'abcdef', marks: [bold(0, 6)] },
      { id: 'c', kind: 'paragraph', text: 'three' },
    ])
    const kept = replaceBlocks(session, capabilities, [
      { kind: 'paragraph', text: 'one' },
      { kind: 'paragraph', text: 'abcdef', marks: [bold(0, 2), { start: 3, end: 5, mark: 'italic', value: true }] },
      { kind: 'paragraph', text: 'three' },
    ])
    expect(kept).toEqual(['a', 'b', 'c'])
    expect(live(session)).toEqual(['a', 'b', 'c'])
    expect(
      marksOf(session.doc, 'b').map((mark) => [mark.name, mark.start, mark.end]).sort(),
    ).toEqual([
      ['bold', 0, 2],
      ['italic', 3, 5],
    ])
  })

  test('one block changed in kind and text between two that stay becomes the new block in place', () => {
    const session = small([
      { id: 'a', kind: 'paragraph', text: 'one' },
      { id: 'b', kind: 'paragraph', text: 'old words' },
      { id: 'c', kind: 'paragraph', text: 'three' },
    ])
    const kept = replaceBlocks(session, capabilities, [
      { kind: 'paragraph', text: 'one' },
      { kind: 'heading', text: 'New words', attrs: { level: 2 } },
      { kind: 'paragraph', text: 'three' },
    ])
    expect(kept).toEqual(['a', 'b', 'c'])
    expect(view(session, 'b')).toMatchObject({ kind: 'heading', text: 'New words', attrs: { level: 2 } })
  })

  test('an attribute the new block does not have is taken away, one it has is set', () => {
    const session = small([
      { id: 'a', kind: 'heading', text: 'T', attrs: { level: 2 } },
      { id: 'z', kind: 'paragraph', text: 'z' },
    ])
    replaceBlocks(session, capabilities, [
      { kind: 'paragraph', text: 'T' },
      { kind: 'paragraph', text: 'z' },
    ])
    expect(view(session, 'a')).toMatchObject({ kind: 'paragraph', text: 'T' })
    expect(view(session, 'a').attrs).not.toHaveProperty('level')
  })

  test('blocks that go are trashed and new ones written where they belong; nothing is erased', () => {
    const session = small([
      { id: 'a', kind: 'paragraph', text: 'keep' },
      { id: 'b', kind: 'paragraph', text: 'goes one' },
      { id: 'c', kind: 'paragraph', text: 'goes two' },
      { id: 'd', kind: 'paragraph', text: 'keep too' },
    ])
    const kept = replaceBlocks(session, capabilities, [
      { kind: 'paragraph', text: 'keep' },
      { kind: 'paragraph', text: 'new one' },
      { kind: 'paragraph', text: 'new two' },
      { kind: 'paragraph', text: 'new three' },
      { kind: 'paragraph', text: 'keep too' },
    ])
    expect(kept).toEqual(['a', 'd'])
    expect(view(session, 'b').trashed).toBe(true)
    expect(view(session, 'c').trashed).toBe(true)
    const texts = live(session).map((id) => view(session, id).text)
    expect(texts).toEqual(['keep', 'new one', 'new two', 'new three', 'keep too'])
    // The ones kept are the same blocks, in their places.
    expect(live(session)[0]).toBe('a')
    expect(live(session)[4]).toBe('d')
  })

  test('a block with blocks under it is replaced whole when it changes, and stays whole when it does not', () => {
    const toggle: BlockSpec = {
      id: 't',
      kind: 'toggle',
      text: 'More',
      children: [{ id: 't1', kind: 'paragraph', text: 'inside' }],
    }
    const same = small([toggle])
    const heads = same.heads()
    expect(replaceBlocks(same, capabilities, [{ ...toggle, id: undefined, children: [{ kind: 'paragraph', text: 'inside' }] }])).toEqual(['t'])
    expect(same.heads()).toEqual(heads)

    const changed = small([toggle])
    replaceBlocks(changed, capabilities, [
      { kind: 'toggle', text: 'More', children: [{ kind: 'paragraph', text: 'changed inside' }] },
    ])
    expect(view(changed, 't').trashed).toBe(true)
    const [top] = outline(changed.doc).ordered
    expect(view(changed, top![0])).toMatchObject({ kind: 'toggle', text: 'More' })
    const nested = outline(changed.doc).ordered.find(([, depth]) => depth === 1)
    expect(view(changed, nested![0]).text).toBe('changed inside')
  })

  test('an empty list of blocks trashes everything, and from an empty page writes them all', () => {
    const session = small([
      { id: 'a', kind: 'paragraph', text: 'a' },
      { id: 'b', kind: 'paragraph', text: 'b' },
    ])
    expect(replaceBlocks(session, capabilities, [])).toEqual([])
    expect(live(session)).toEqual([])
    expect(replaceBlocks(session, capabilities, [{ kind: 'paragraph', text: 'again' }])).toEqual([])
    expect(live(session).map((id) => view(session, id).text)).toEqual(['again'])
  })
})
