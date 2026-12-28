// SOURCING: bun:test over the document owner in test/studio/graphene.ts.
import { expect, test } from 'bun:test'
import type { Control } from './contract'
import { NativeRefused } from './graphene'
import { SHAPE, dune, owner, sha } from '../../../test/studio/graphene'
import { createNative, nativeDocuments, nativeValue } from './native'

const bound = (id: string, nodeId: string): Control => ({
  id, node: `${id}-layer`, kind: 'number', limits: { min: 0, max: 3000 },
  target: { kind: 'nativeInput', engine: 'graphene', documentId: 'graphene.dunes', nodeId, inputIndex: 2, schema: SHAPE },
})
const settled = () => Bun.sleep(230)

async function opened(controls = [bound('height', '18')]) {
  // Two dunes with one name: only its id tells the bound one from the other.
  const doc = owner([dune('17', 500), dune('18', 1744)])
  const native = createNative('graphene.dunes', () => controls, doc.port)
  await native.open()
  return { doc, native, state: () => native.store.getState() }
}

test('S09: a value is a look until it is applied, and changes one input of one document', async () => {
  const { doc, native, state } = await opened()
  expect(nativeValue(state(), 'height')).toBe(1744)
  const accepted = state().render
  native.set('height', 1600)
  native.set('height', 1564)
  await settled()
  // One look for one gesture, and nothing written.
  expect(doc.calls).toEqual(['inspect', 'render', 'preview'])
  expect(state().look!.changes).toEqual([{ nodeId: '18', inputIndex: 2, name: 'Y', before: 1744, after: 1564 }])
  expect(state().render).toBe(accepted)
  expect(doc.now().map(({ value }) => value)).toEqual([500, 1744])

  await native.apply()
  expect(doc.now().map(({ value }) => value)).toEqual([500, 1564])
  expect(state()).toMatchObject({ status: 'ready', drafts: {}, revision: doc.head(), saved: { height: 1564 } })
  expect(state().render).not.toEqual(accepted)

  await native.restore()
  expect(doc.now().map(({ value }) => value)).toEqual([500, 1744])
  expect(nativeValue(state(), 'height')).toBe(1744)
  expect(state().render).toEqual(accepted)
  expect(state().before).toBeUndefined()
})

test('S09: letting a look go writes nothing, and Theorem is told to let go of it too', async () => {
  const { doc, native, state } = await opened()
  native.set('height', 900)
  await settled()
  const [head, look] = [doc.head(), state().look!.candidate.archive]
  expect(doc.staged()).toEqual([look])
  const asked = doc.calls.length
  native.discard()
  // The screen does not wait for it.
  expect(state()).toMatchObject({ drafts: {}, look: undefined, status: 'ready', saved: { height: 1744 } })
  await settled()
  expect(doc.calls.slice(asked)).toEqual(['discard'])
  expect(doc.staged()).toEqual([])
  expect(doc.head()).toBe(head)
  await native.apply()
  native.discard()
  await settled()
  // With nothing looked at there is nothing to write, and nothing to let go of.
  expect(doc.calls.slice(asked)).toEqual(['discard'])
})

test('letting a look go is over for the person even when Theorem cannot be told', async () => {
  const { doc, native, state } = await opened()
  native.set('height', 900)
  await settled()
  doc.fail(new NativeRefused('', 404))
  native.discard()
  await settled()
  expect(state()).toMatchObject({ drafts: {}, look: undefined, status: 'ready', problem: undefined })
})

test('S09: a look Theorem no longer holds is made again, and applied if it is the same one', async () => {
  const { doc, native, state } = await opened()
  native.set('height', 900)
  await settled()
  doc.expire()
  const asked = doc.calls.length
  await native.apply()
  expect(doc.calls.slice(asked)).toEqual(['commit', 'preview', 'commit'])
  // It is one apply, however often it is sent.
  expect(new Set(doc.keys).size).toBe(1)
  expect(doc.now().map(({ value }) => value)).toEqual([500, 900])
  expect(state()).toMatchObject({ status: 'ready', drafts: {}, problem: undefined, saved: { height: 900 } })
})

test('S09: closed while a lost look is made again, nothing is written', async () => {
  const { doc, native } = await opened()
  native.set('height', 900)
  await settled()
  doc.expire()
  const { preview } = doc.port
  doc.port.preview = async (...args) => {
    native.stop()
    return preview(...args)
  }
  const head = doc.head()
  await native.apply()
  expect(doc.head()).toBe(head)
  expect(doc.calls.filter((one) => one === 'commit')).toHaveLength(1)
})

test('S09: one that comes out different is shown, and not written until it is applied', async () => {
  const { doc, native, state } = await opened()
  native.set('height', 900)
  await settled()
  doc.expire()
  const { preview } = doc.port
  doc.port.preview = async (...args) => {
    const seen = await preview(...args)
    return { ...seen, candidate: { ...seen.candidate, archive: sha('drawn by another engine') } }
  }
  const head = doc.head()
  await native.apply()
  expect(doc.head()).toBe(head)
  expect(state()).toMatchObject({ status: 'ready', drafts: { height: 900 }, problem: undefined })
  expect(state().look!.candidate.archive).toBe(sha('drawn by another engine'))
})

test('S10: a look that comes back late is not shown over a later value', async () => {
  const { doc, native, state } = await opened()
  const go = doc.pause()
  native.set('height', 900)
  await settled()
  native.set('height', 1200)
  // Nothing on screen says 900 now, and it cannot be applied.
  go()
  await Bun.sleep(5)
  expect(state().look).toBeUndefined()
  await native.apply()
  expect(doc.calls).not.toContain('commit')
  await settled()
  expect(state().look!.changes[0]!.after).toBe(1200)
})

test('S10: a document that moved is not written over, and no other input takes the place of one that went', async () => {
  const { doc, native, state } = await opened()
  native.set('height', 900)
  await settled()
  // Someone deletes the bound dune; one of the same name is left.
  const theirs = doc.move([dune('17', 500)])
  await native.apply()
  expect(state()).toMatchObject({ moved: theirs, look: undefined, drafts: { height: 900 } })
  expect(doc.now()).toEqual([dune('17', 500)])
  await native.look()
  expect(doc.calls.at(-1)).toBe('commit')

  await native.open()
  expect(state().broken).toEqual({ height: 'This input is no longer in the drawing.' })
  native.set('height', 10)
  await settled()
  expect(doc.calls.filter((one) => one === 'preview')).toHaveLength(1)
  expect(doc.now()).toEqual([dune('17', 500)])
})

test('S10: an input that changed shape is named and not set', async () => {
  const { doc, native, state } = await opened()
  doc.move([dune('17', 500), dune('18', [1, 2], { kind: 'dvec2', schema: sha('dvec2') })])
  native.follow(doc.head())
  await Bun.sleep(5)
  expect(state().broken).toEqual({ height: 'This input changed shape since it was bound.' })
})

test('S10: with the engine away the last picture stays and says so, and the same apply is sent again', async () => {
  const { doc, native, state } = await opened()
  native.set('height', 900)
  await settled()
  const shown = state().render
  doc.fail(new NativeRefused('graphene_worker_unavailable', 503))
  await native.apply()
  expect(state().render).toBe(shown)
  expect(state().stale).toBeDefined()
  expect(state().problem).toBe('The drawing engine is not running.')
  expect(state().drafts).toEqual({ height: 900 })
  doc.fail()
  await native.apply()
  expect(new Set(doc.keys).size).toBe(1)
  expect(state()).toMatchObject({ stale: undefined, problem: undefined, saved: { height: 900 } })
})

test('S10: opened with no engine, it shows the picture and the source Theorem keeps, and nothing can be set', async () => {
  const doc = owner([dune('17', 500), dune('18', 1744)])
  doc.fail(new NativeRefused('graphene_worker_unavailable', 503))
  const native = createNative('graphene.dunes', () => [bound('height', '18')], doc.port)
  await native.open()
  const { render, source, stale, problem, revision } = native.store.getState()
  expect(render).toBeDefined()
  expect(source).toMatch(/^sha256:/)
  expect({ stale, problem, revision }).toEqual({ stale: 'This is the last picture that could be drawn.', problem: 'The drawing engine is not running.', revision: undefined })
  native.set('height', 900)
  await settled()
  expect(doc.calls).toEqual(['inspect'])
  expect(native.store.getState().drafts).toEqual({})
  doc.fail()
  await native.retry()
  expect(doc.calls).toEqual(['inspect', 'inspect', 'render'])
  expect(native.store.getState().problem).toBeUndefined()
  expect(native.store.getState().stale).toBeUndefined()
  expect(native.store.getState().source).toBeUndefined()
})

test('S12: a drawing that is no longer theirs to see is put away, and what they were trying is not sent', async () => {
  const { doc, native, state } = await opened()
  expect(state().render).toBeDefined()
  doc.fail(new NativeRefused('forbidden', 403, undefined, 'You cannot open this.'))
  native.set('height', 900)
  await settled()
  expect(state()).toMatchObject({
    render: undefined,
    look: undefined,
    stale: undefined,
    source: undefined,
    saved: {},
    drafts: {},
    revision: undefined,
    before: undefined,
    moved: undefined,
    problem: 'You cannot open this.',
  })
  // forget() also clears all cached native state.
  const second = await opened()
  second.native.set('height', 1200)
  second.native.forget()
  expect(second.state()).toMatchObject({
    render: undefined,
    look: undefined,
    stale: undefined,
    source: undefined,
    saved: {},
    drafts: {},
    revision: undefined,
    before: undefined,
    moved: undefined,
  })
})

test('S10: someone else’s change is shown when nothing is being tried, and waits when something is', async () => {
  const { doc, native, state } = await opened()
  doc.move([dune('17', 500), dune('18', 2000)])
  native.follow(doc.head())
  await Bun.sleep(5)
  expect(nativeValue(state(), 'height')).toBe(2000)
  native.set('height', 900)
  await settled()
  doc.move([dune('17', 500), dune('18', 2100)])
  native.follow(doc.head())
  expect(state()).toMatchObject({ moved: doc.head(), saved: { height: 2000 }, drafts: { height: 900 } })
  // The person goes on from what is there: their value is looked at again, on it.
  await native.open()
  expect(state().look!.changes[0]).toMatchObject({ before: 2100, after: 900 })
})

test('a value out of its limits asks for nothing', async () => {
  const { doc, native } = await opened()
  native.set('height', 9000)
  await settled()
  expect(native.problems()).toEqual({ height: 'The largest value is 3000.' })
  expect(doc.calls).not.toContain('preview')
})

test('an interface’s documents are named once each', () => {
  expect(nativeDocuments([bound('a', '1'), bound('b', '2')])).toEqual(['graphene.dunes'])
})
