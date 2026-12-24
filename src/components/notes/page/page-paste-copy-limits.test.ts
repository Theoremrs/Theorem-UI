// What a pasted page's clipboard type may say, line by line: marks only inside the text and over a character, the depth, size and kind limits.
import { describe, expect, test } from 'bun:test'
import { pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../lib/pages/registry/blocks-registration.json'
import { decodeCopied } from './page-paste-copy'

const capabilities = pageCapabilities(registrationJson)
const dec = (blocks: unknown) => decodeCopied(JSON.stringify({ v: 1, blocks }), capabilities)
const p = (extra: object = {}) => ({ kind: 'paragraph', text: 'abcdef', ...extra })
const marks = (...ms: object[]) => dec([p({ marks: ms })])?.[0]?.marks ?? []

describe('a mark of the clipboard is kept only inside the text, as whole numbers, over at least one character', () => {
  const ok = { start: 1, end: 3, mark: 'bold', value: true }
  test('the good one is kept', () => expect(marks(ok)).toEqual([ok] as never))
  test('negative start', () => expect(marks({ ...ok, start: -1 })).toEqual([]))
  test('fractional start / end', () => { expect(marks({ ...ok, start: 0.5 })).toEqual([]); expect(marks({ ...ok, end: 2.5 })).toEqual([]) })
  test('end past the text', () => expect(marks({ ...ok, end: 7 })).toEqual([]))
  test('end at the text is kept', () => expect(marks({ ...ok, end: 6 }).length).toBe(1))
  test('empty and backwards ranges', () => { expect(marks({ ...ok, start: 3, end: 3 })).toEqual([]); expect(marks({ ...ok, start: 4, end: 2 })).toEqual([]) })
  test('not numbers, not objects, a mark the kind lacks', () => {
    expect(marks({ ...ok, start: '1' })).toEqual([]); expect(marks(null as never, 7 as never, 'x' as never)).toEqual([]); expect(marks({ ...ok, mark: 5 })).toEqual([]); expect(marks({ ...ok, mark: 'nonsense' })).toEqual([])
  })
  test('more marks than characters + 1 refuses the block', () => {
    expect(dec([p({ text: 'ab', marks: Array.from({ length: 4 }, () => ({ start: 0, end: 1, mark: 'bold', value: true })) })])).toBeNull()
    expect(dec([p({ text: 'ab', marks: Array.from({ length: 3 }, () => ({ start: 0, end: 1, mark: 'bold', value: true })) })])).not.toBeNull()
    expect(dec([p({ marks: 'bold' })])).toBeNull()
  })
})
describe('limits', () => {
  test('depth 8 is the last; 9 is refused', () => {
    const nest = (n: number): object => (n === 0 ? p() : p({ children: [nest(n - 1)] }))
    expect(dec([nest(8)])).not.toBeNull()
    expect(dec([nest(9)])).toBeNull()
  })
  test('5,000 blocks pass, 5,001 do not', () => {
    expect(dec(Array.from({ length: 5000 }, () => ({ kind: 'paragraph', text: 'x' })))).not.toBeNull()
    expect(dec(Array.from({ length: 5001 }, () => ({ kind: 'paragraph', text: 'x' })))).toBeNull()
  })
  test('exactly 1,000,000 characters passes, one more does not', () => {
    const head = '{"v":1,"blocks":[{"kind":"paragraph","text":"'; const tail = '"}]}'
    const at = (n: number) => head + 'a'.repeat(n - head.length - tail.length) + tail
    expect(at(1_000_000).length).toBe(1_000_000)
    expect(decodeCopied(at(1_000_000), capabilities)).not.toBeNull()
    expect(decodeCopied(at(1_000_001), capabilities)).toBeNull()
  })
  test('an upload name of 128 word characters is kept, 129 is not, an empty one is not', () => {
    const img = (upload_id: string) => dec([{ kind: 'image', text: '', attrs: { upload_id } }])
    expect(img('a'.repeat(128))).not.toBeNull(); expect(img('a'.repeat(129))).toBeNull(); expect(img('')).toBeNull()
    expect(img('../../x')).toBeNull(); expect(img('a b')).toBeNull()
  })
  test('an empty block list, and a first block that is not one', () => { expect(dec([])).toBeNull(); expect(dec([5])).toBeNull(); expect(dec([p(), 5])).toBeNull() })
})
