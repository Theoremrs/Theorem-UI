// SOURCING: ./page-replace over a page built from block specs (lib/pages/markdown-blocks `buildPage`), against the
// captured registration. The cost of making a long page read as a changed copy of itself.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  PageSession,
  blockView,
  createPage,
  orderKeyBetween,
  outline,
  pageCapabilities,
} from '@theorem/automerge-editorjs'
import type { PageRoot } from '@theorem/automerge-editorjs'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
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
        orderKey: new A.ImmutableString(last),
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
