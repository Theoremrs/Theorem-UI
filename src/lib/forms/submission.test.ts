// SOURCING: bun:test over the submission rules (./submission).
import { describe, expect, test } from 'bun:test'
import {
  afterSave,
  createIntent,
  stableJson,
  textAfterSave,
} from './submission'

describe('a form submission (DATA-04)', () => {
  test('a save clears only what it sent; an edit made meanwhile stays unsaved', () => {
    const submitted = { title: 'A', due: '2026-12-01' }
    const draft = { title: 'A', due: '2026-12-02', notes: 'typed while saving' }
    expect(afterSave(draft, submitted)).toEqual({
      due: '2026-12-02',
      notes: 'typed while saving',
    })
    expect(afterSave(submitted, submitted)).toEqual({})
  })

  test('structured values compare by content, not key order', () => {
    expect(stableJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(
      stableJson({ a: [{ c: 2, d: 1 }], b: 1 }),
    )
    expect(
      afterSave({ tags: { y: 1, x: 2 } }, { tags: { x: 2, y: 1 } }),
    ).toEqual({})
  })

  test('a text draft goes only when it is still what was sent', () => {
    expect(textAfterSave('body', 'body')).toBeUndefined()
    expect(textAfterSave('body, more', 'body')).toBe('body, more')
  })

  test('the same intent retried keeps its key; new values or a settled one mint another', () => {
    let n = 0
    const intent = createIntent(() => `k${++n}`)
    expect(intent.keyFor({ a: 1, b: 2 })).toBe('k1')
    expect(intent.keyFor({ b: 2, a: 1 })).toBe('k1')
    expect(intent.keyFor({ a: 2 })).toBe('k2')
    intent.settle()
    expect(intent.keyFor({ a: 2 })).toBe('k3')
  })
})
