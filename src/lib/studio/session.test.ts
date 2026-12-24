import { afterEach, describe, expect, test } from 'bun:test'
import { backend } from '../../../test/blocks/artifact-backend'
import type { Change } from './compare'
import { changesFrom, conflictsIn } from './compare'
import { editLayer, findLayer, removeLayers, shiftLayer, textOf } from './design'
import { addControl, bindingsOf, newInterface } from './interface'
import type { StudioInterface } from './interface'
import { createSession } from './session'
import { interfaceStore } from './store'

const PROGRAM = { record: 'program-draft:a', content: 'program:sha256:a' }
const held = () => {
  const number = (label: string, field: string) => ({
    label,
    kind: 'number' as const,
    limits: { min: 0, max: 10, step: 1 },
    target: { kind: 'runTweak' as const, nodeId: 'quick', field },
  })
  return addControl(addControl(newInterface('Print', PROGRAM), number('Increment', 'increment')), number('Rate', 'rate'))
}
const set = (id: string, patch: Record<string, unknown>) => (one: StudioInterface) => ({
  ...one,
  design: editLayer(one.design, id, patch),
})
const layer = (one: StudioInterface, id: string) => findLayer(one.design, id)!.layer
const of = (changes: ReadonlyArray<Change>, ...groups: Array<string>) =>
  changes.filter(({ group }) => groups.includes(group))

const newWindow = () => sessionStorage.clear()

afterEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})

describe('editing', () => {
  test('a drag is one step, and undo and redo walk the design alone', () => {
    const session = createSession('one', { held: held() }, interfaceStore(backend().store))
    for (const width of [300, 320, 340]) session.apply(set('interface', { width }), 'drag-1')
    session.settle()
    session.apply(set('interface', { gap: 24 }), 'drag-1')
    const { store } = session
    expect(store.getState().past).toHaveLength(2)
    session.undo()
    expect(layer(store.getState().held, 'interface')).toMatchObject({ width: 340, gap: 16 })
    session.undo()
    expect(layer(store.getState().held, 'interface')).toMatchObject({ width: 360 })
    session.redo()
    expect(layer(store.getState().held, 'interface')).toMatchObject({ width: 340 })
    // What it is bound to was never touched.
    expect(bindingsOf(store.getState().held, 'x').controls).toEqual(held().controls)
  })

  test('a layer that is gone is refused in words and nothing changes', () => {
    const session = createSession('one', { held: held() }, interfaceStore(backend().store))
    const before = session.store.getState().held
    expect(session.apply(set('not-there', { width: 1 }))).toBe(false)
    expect(session.store.getState()).toMatchObject({ held: before, problem: 'The design has no layer "not-there".', past: [] })
  })

  test('a session that ends without saving is picked up where it was', async () => {
    const interfaces = interfaceStore(backend().store)
    const first = createSession('one', { held: held() }, interfaces)
    const base = (await first.save())!
    first.apply(set('interface', { gap: 30 }))
    // The page is gone; another opens the saved one.
    const again = createSession('one', { held: held(), base }, interfaces)
    expect(layer(again.store.getState().held, 'interface').gap).toBe(30)
    expect(again.store.getState()).toMatchObject({ dirty: true, base })
    expect(await again.save()).toBeDefined()
    expect(createSession('one', { held: held(), base }, interfaces).store.getState().dirty).toBe(false)
  })
})

describe('S05: two windows', () => {
  async function two() {
    const interfaces = interfaceStore(backend().store)
    localStorage.clear()
    const mine = createSession('one', { held: held() }, interfaces)
    const base = (await mine.save())!
    newWindow()
    const theirs = createSession('one', { held: held(), base }, interfaces)
    return { mine, theirs }
  }

  test('separate edits are both kept, by rebasing the refused one', async () => {
    const { mine, theirs } = await two()
    theirs.apply(set('interface-title', { content: 'Theirs' }))
    await theirs.save()
    mine.apply(set('interface', { gap: 40 }))
    expect(await mine.save()).toBeUndefined()
    expect(mine.store.getState().problem).toContain('changed somewhere else')
    expect(layer(mine.store.getState().held, 'interface').gap).toBe(40)
    expect(await mine.rebase()).toEqual([])
    expect(textOf(layer(mine.store.getState().held, 'interface-title'))).toBe('Theirs')
    expect(layer(mine.store.getState().held, 'interface').gap).toBe(40)
    expect(await mine.save()).toBeDefined()
  })

  test('one thing changed twice, or a layer they deleted, is named and never overwritten', async () => {
    const same = await two()
    same.theirs.apply(set('interface', { gap: 8 }))
    await same.theirs.save()
    same.mine.apply(set('interface', { gap: 40 }))
    await same.mine.save()
    expect(await same.mine.rebase()).toEqual(['Print'])
    expect(same.mine.store.getState().conflict).toBeDefined()

    const gone = await two()
    gone.theirs.apply((one) => ({ ...one, design: removeLayers(one.design, new Set(['rate-layer'])) }))
    await gone.theirs.save()
    gone.mine.apply(set('rate-layer', { height: 60 }))
    await gone.mine.save()
    expect(await gone.mine.rebase()).toEqual(['Rate'])
    expect(layer(gone.mine.store.getState().held, 'rate-layer').height).toBe(60)
  })
})

describe('S20: comparing', () => {
  const start = () => {
    const session = createSession('one', { held: held() }, interfaceStore(backend().store))
    const a = session.propose('Quiet', (one) =>
      set('interface', { gap: 8 })(set('increment-label', { fontSize: 11, fontWeight: 400 })(one)),
    )
    const b = session.propose('Roomy', (one) => ({
      ...set('interface', { gap: 32, padding: 24 })(one),
      design: shiftLayer(set('interface', { gap: 32, padding: 24 })(one).design, 'rate-field', -1),
    }))
    return { session, a, b, now: () => session.store.getState() }
  }

  test('candidates change nothing on screen, and the type of one goes with the layout of the other', () => {
    const { session, a, b, now } = start()
    const before = now().held
    expect(now().past).toEqual([])
    expect(session.accept([...of(a.changes, 'type'), ...of(b.changes, 'layout')])).toBe(true)
    expect(layer(now().held, 'increment-label').fontSize).toBe(11)
    expect(layer(now().held, 'interface')).toMatchObject({ gap: 32, padding: 24 })
    expect(layer(now().held, 'interface').children!.map(({ id }) => id)).toEqual(['interface-title', 'rate-field', 'increment-field'])
    // One step, one acceptance, and the sibling is as it was.
    expect(now().past).toEqual([before])
    expect(now().review).toBeUndefined()
    expect(layer(now().held, 'rate-label')).toEqual(layer(before, 'rate-label'))
  })

  test('taking both of two that disagree is refused, and says where', () => {
    const { session, a, b, now } = start()
    const both = [...a.changes, ...b.changes]
    expect(conflictsIn(both)).toEqual([expect.objectContaining({ key: 'interface.gap', name: 'Print', why: 'both' })])
    expect(session.accept(both)).toBe(false)
    expect(now().past).toEqual([])
    expect(now().review).toBeDefined()
  })

  test('restoring takes back what was accepted and leaves later work', () => {
    const { session, a, now } = start()
    session.accept(a.changes)
    session.apply(set('rate-label', { content: 'Speed' }))
    session.apply(set('interface', { gap: 20 }))
    expect(session.restore()).toEqual(['Print'])
    expect(layer(now().held, 'increment-label').fontSize).toBe(13)
    expect(textOf(layer(now().held, 'rate-label'))).toBe('Speed')
    expect(layer(now().held, 'interface').gap).toBe(20)
  })

  test('a change is found by the layer’s id, whatever it is called', () => {
    const one = held()
    const renamed = set('increment-label', { name: 'Rate', content: 'Rate' })(one)
    expect(changesFrom(one, renamed).map(({ key }) => key)).toEqual(['increment-label.name', 'increment-label.content'])
    expect(changesFrom(one, one)).toEqual([])
  })
})
