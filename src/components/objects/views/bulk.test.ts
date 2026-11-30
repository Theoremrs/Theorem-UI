// SOURCING: bun:test over the pure bulk planner (bulk.ts) with plain object entries; no Theorem, no DOM. NP-TYPE-06
import { describe, expect, test } from 'bun:test'
import type { ObjectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import { batchDocument, planBulk } from './bulk'

const cls = (id: string, fields: string[]) =>
  ({
    id,
    label: id,
    plural: id,
    type: { node_label: id, fields: fields.map((key) => ({ key })) },
  }) as unknown as ObjectClass
const book = cls('book', ['title', 'tags', 'status'])
const entry = (
  id: string,
  values: Record<string, unknown>,
  of: ObjectClass = book,
): ObjectEntry => ({
  ref: `record:book/${id}`,
  cls: of,
  title: id,
  record: { id, values, relations: {} },
  origin: 'unknown',
})

describe('NP-TYPE-06: add tag to a selection', () => {
  const picked = [
    entry('a', { tags: ['read'] }),
    entry('b', {}),
    entry('c', { tags: ['new'] }),
  ]
  test('adds the tag to each, keeping what they hold, once', () => {
    const plan = planBulk(picked, { kind: 'tag', tag: '#new' })
    // c already has it, so only a and b are written.
    expect(plan.calls.map((c) => [c.input.id, c.input.tags])).toEqual([
      ['a', ['read', 'new']],
      ['b', ['new']],
    ])
    expect(plan.calls.every((c) => c.verb === 'update_one')).toBe(true)
  })
  test('the inverse puts back what each held, and a class without tags is skipped', () => {
    const plan = planBulk([...picked, entry('d', {}, cls('note', ['title']))], {
      kind: 'tag',
      tag: 'new',
    })
    expect(plan.inverse!.map((c) => [c.input.id, c.input.tags])).toEqual([
      ['a', ['read']],
      ['b', null],
    ])
    expect(plan.skipped).toBe(1)
  })
  test('the whole selection is one document', () => {
    const plan = planBulk(picked, { kind: 'tag', tag: 'x' })
    const { query } = batchDocument(plan.calls)
    expect(query.match(/^mutation Batch\(/)).not.toBeNull()
    expect(query.match(/r\d+:/g)).toHaveLength(3)
  })
})

describe('NP-TYPE-06: add to collection', () => {
  test('adds every selected ref to the members, once, and the inverse restores them', () => {
    const picked = [entry('a', {}), entry('b', {})]
    const plan = planBulk(picked, {
      kind: 'collection',
      collection: {
        id: 'col1',
        members: ['record:book/a', 'x'],
        typeId: 'collection',
        label: 'Collection',
      },
    })
    expect(plan.calls).toHaveLength(1)
    expect(plan.calls[0]!.input).toEqual({
      id: 'col1',
      members: ['record:book/a', 'x', 'record:book/b'],
    })
    expect(plan.inverse![0]!.input).toEqual({
      id: 'col1',
      members: ['record:book/a', 'x'],
    })
  })
})

describe('NP-TYPE-06: change type', () => {
  test('keeps the id and the values the target declares, and the way back asks the target', () => {
    const picked = [entry('a', { title: 'A', status: 'Reading', extra: 1 })]
    const plan = planBulk(picked, {
      kind: 'type',
      to: { typeId: 'page', label: 'Page', fields: ['title', 'status'] },
    })
    expect(plan.calls[0]).toMatchObject({
      verb: 'change_class',
      typeId: 'book',
      input: {
        id: 'a',
        to_object_type_id: 'page',
        field_map: { title: 'title', status: 'status' },
      },
    })
    expect(plan.inverse![0]).toMatchObject({
      verb: 'change_class',
      typeId: 'page',
      label: 'Page',
      input: { id: 'a', to_object_type_id: 'book' },
    })
  })
})
