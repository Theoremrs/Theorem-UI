// SOURCING: none — bun:test over ./port with a stand-in for the host's `studio.run.*` and `studio.transformation.*` operations, the environment's stub host and its fake live stream
import { describe, expect, test } from 'bun:test'
import {
  FakeLive,
  HttpError,
  op,
  stubHost,
  testEnvironment,
} from '../environment/test-host'
import type { HostMessage, ResourceRef, StudioNews, StudioRun } from '../wire'
import { createStudioRunsPort, goneOn } from './port'

const NAMES = ['open', 'read', 'list', 'control', 'branch', 'end']
const SAVED = ['list', 'save', 'preview', 'apply', 'remove']
const ALL = [
  ...NAMES.map((name) => op(`studio.run.${name}`)),
  ...SAVED.map((name) => op(`studio.transformation.${name}`)),
]
const resourceOf = (view: string): ResourceRef => ({
  type: 'studio',
  workspace: 'w1',
  view,
})

/** A host that keeps runs the way the real owner does, as far as this port can tell. */
function hostOfRuns() {
  const runs = new Map<string, StudioRun>()
  const fresh = (id: string): StudioRun => ({
    id,
    title: 'Five orbits',
    revision: 0,
    solver: 'kepler/1',
    toleranceAu: 1e-9,
    stepDays: 0.25,
    stepsPerSecond: 100,
    step: 0,
    playing: false,
    lifetime: 'kept',
    cases: [],
  })
  const calls: { operation: string; key?: string; body?: unknown }[] = []
  const rounder = {
    id: 't1',
    name: 'Rounder',
    changes: [{ case: 'O-04', what: 'eccentricity', from: 0.54, to: 0.6 }],
    fallback: "Changes O-04's eccentricity from 0.54 to 0.6.",
    unfit: [],
  }
  const state = {
    away: false,
    open: true,
    lateBy: 0,
  }
  const find = (id: string) => {
    const run = runs.get(id)
    if (!run) throw new HttpError(404, { code: 'run_missing' })
    return run
  }
  const call = async (
    path: string,
    body: unknown,
    headers: Record<string, string>,
  ) => {
    const operation = path.split('/').at(-1)!
    calls.push({ operation, key: headers['Idempotency-Key'], body })
    if (state.lateBy) await new Promise((r) => setTimeout(r, state.lateBy))
    if (state.away) throw new HttpError()
    if (!state.open) throw new HttpError(404, { code: 'workspace_not_open' })
    const { run: id, change } = body as { run: string; change?: string }
    switch (operation) {
      case 'studio.run.open':
        if (id === 'orbits' && !runs.has(id)) runs.set(id, fresh(id))
        return { run: { ...find(id) } }
      case 'studio.run.read':
        return { run: { ...find(id) } }
      case 'studio.run.control': {
        const run = find(id)
        run.revision += 1
        run.playing = change === 'play'
        if (change === 'step') run.step += 1
        return { run: { ...run } }
      }
      case 'studio.run.end':
        runs.delete(id)
        return { runs: [...runs.values()], unreadable: [] }
      case 'studio.transformation.preview':
        return {
          transformation: rounder,
          run: { ...find(id), id: 'preview' },
          unmet: ['It was 0.54 where this was saved.'],
        }
      case 'studio.transformation.apply':
        runs.set('r8', { ...find(id), id: 'r8' })
        return { run: { ...find('r8') } }
      case 'studio.transformation.list':
      case 'studio.transformation.save':
      case 'studio.transformation.remove':
        return { transformations: [rounder], unreadable: ['t0'] }
      default:
        return { runs: [...runs.values()], unreadable: ['torn'] }
    }
  }
  return { runs, fresh, calls, state, call }
}

async function setup(operations = ALL) {
  const stub = stubHost(operations)
  const live = new FakeLive()
  const { environment } = testEnvironment(stub, live)
  await environment.settled()
  const host = hostOfRuns()
  const clock = { now: 0 }
  const port = createStudioRunsPort(environment, {
    call: host.call,
    now: () => clock.now,
    pictureMs: 5,
    checkMs: 100_000,
    lookMs: 20,
  })
  const said: { resource: unknown; news: StudioNews }[] = []
  const stop = port.subscribe!((message: HostMessage) => {
    if (message.type === 'studioRun') said.push(message)
  })
  let id = 0
  const perform = (kind: string, payload?: unknown, view = 'orbit') =>
    port.perform(
      { id: ++id, resource: resourceOf(view), kind, payload } as never,
      `r${id}`,
    )
  const reads = () =>
    host.calls.filter(({ operation }) => operation === 'studio.run.read').length
  /** The stream opens, as it does once something holds it; what was asked before is not counted. */
  const online = async () => {
    live.state('open')
    await pause(2)
    host.calls.length = 0
    said.length = 0
  }
  return {
    stub,
    live,
    environment,
    host,
    clock,
    said,
    stop,
    perform,
    reads,
    online,
  }
}

const pause = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))
const kinds = (said: { news: StudioNews }[]) =>
  said.map(({ news }) => news.kind)

test('a playing run is counted on from the last word of the host, at its own rate', () => {
  const run = { ...hostOfRuns().fresh('orbits'), step: 7, stepsPerSecond: 120 }
  expect(goneOn(run, 5_000).step).toBe(7)
  const playing = { ...run, playing: true }
  expect(goneOn(playing, 1_000).step).toBe(127)
  expect(goneOn(playing, -5).step).toBe(7)
})

describe('a run that a pane shows', () => {
  test('is answered as the host has it, and followed between its words', async () => {
    const t = await setup()
    expect(await t.perform('studioRunOpen', { run: 'orbits' })).toMatchObject({
      outcome: 'accepted',
      value: { type: 'studioRun', id: 'orbits', step: 0, playing: false },
    })
    await t.online()
    await pause(30)
    expect(t.said).toEqual([])

    await t.perform('studioRunControl', { run: 'orbits', change: 'play' })
    t.clock.now = 500
    await pause(20)
    expect(t.said.at(-1)!.news).toMatchObject({
      kind: 'now',
      run: { step: 50, revision: 1, playing: true },
    })
    // The stream would tell of a change, so nothing is asked over and over.
    expect(t.reads()).toBe(0)
    t.stop()
  })

  test('is read again when another program changed it, and not after its own change', async () => {
    const t = await setup()
    await t.perform('studioRunOpen', { run: 'orbits' })
    await t.online()
    await t.perform('studioRunControl', { run: 'orbits', change: 'step' })
    t.live.emit('studio.run', { run: 'orbits', revision: 1 })
    t.live.emit('studio.run', { run: 'another', revision: 9 })
    await pause(5)
    expect(t.reads()).toBe(0)

    const run = t.host.runs.get('orbits')!
    run.revision = 2
    run.step = 2
    t.live.emit('studio.run', { run: 'orbits', revision: 2 })
    await pause(5)
    expect(t.reads()).toBe(1)
    expect(t.said.at(-1)!.news).toMatchObject({ kind: 'now', run: { step: 2 } })
    t.stop()
  })

  test('hears nothing of another run, and nothing at all once it left', async () => {
    const t = await setup()
    t.host.runs.set('r1', t.host.fresh('r1'))
    await t.perform('studioRunOpen', { run: 'orbits' }, 'orbit')
    await t.perform('studioRunOpen', { run: 'r1' }, 'orbit/r1')
    await t.online()
    await t.perform('studioRunControl', { run: 'r1', change: 'step' }, 'orbit')
    expect(t.said.map(({ resource }) => resource)).toEqual([
      resourceOf('orbit/r1'),
    ])
    await t.perform('studioRunLeave', { run: 'r1' }, 'orbit/r1')
    t.said.length = 0
    await t.perform('studioRunControl', { run: 'r1', change: 'step' }, 'orbit')
    expect(t.said).toEqual([])
    // Leaving touched nothing: the run is where it was.
    expect(t.host.runs.get('r1')!.step).toBe(2)
    t.stop()
  })

  test('is said to be lost when the host does not answer, once, and found again', async () => {
    const t = await setup()
    await t.perform('studioRunOpen', { run: 'orbits' })
    await t.online()
    await t.perform('studioRunControl', { run: 'orbits', change: 'play' })
    t.said.length = 0
    t.host.state.away = true
    t.live.state('reconnecting')
    await pause(60)
    expect(kinds(t.said).filter((kind) => kind === 'lost')).toHaveLength(1)
    // While nothing is known of it, no step is made up.
    expect(t.said.at(-1)!.news.kind).toBe('lost')

    t.host.state.away = false
    await pause(60)
    expect(t.said.at(-1)!.news).toMatchObject({ kind: 'now' })
    t.stop()
  })

  test('that was ended is told so, and one made again under its name is not an older state', async () => {
    const t = await setup()
    await t.perform('studioRunOpen', { run: 'orbits' })
    await t.online()
    await t.perform('studioRunControl', { run: 'orbits', change: 'step' })
    t.said.length = 0
    t.host.runs.set('orbits', t.host.fresh('orbits'))
    t.live.emit('studio.run', { run: 'orbits', revision: 0 })
    await pause(5)
    expect(kinds(t.said)).toEqual(['ended', 'now'])

    t.said.length = 0
    expect(await t.perform('studioRunEnd', { run: 'orbits' })).toMatchObject({
      value: { type: 'studioRuns', runs: [], unreadable: [] },
    })
    await pause(5)
    expect(kinds(t.said)).toEqual(['ended'])
    await pause(40)
    const before = t.reads()
    await pause(40)
    expect(t.reads()).toBe(before)
    t.stop()
  })
})

describe('a saved transformation', () => {
  test('is listed, saved, forgotten, previewed and done as the host says', async () => {
    const t = await setup()
    await t.perform('studioRunOpen', { run: 'orbits' })
    t.host.calls.length = 0
    const save = { from: 'r1', to: 'orbits', name: 'Rounder' }
    for (const [kind, payload] of [
      ['studioTransformationList', { run: 'orbits' }],
      ['studioTransformationSave', save],
      ['studioTransformationRemove', { transformation: 't1' }],
    ] as const)
      expect(await t.perform(kind, payload)).toMatchObject({
        outcome: 'accepted',
        value: {
          type: 'studioTransformations',
          transformations: [{ id: 't1', name: 'Rounder', unfit: [] }],
          unreadable: ['t0'],
        },
      })
    const on = { transformation: 't1', run: 'orbits' }
    expect(await t.perform('studioTransformationPreview', on)).toMatchObject({
      outcome: 'accepted',
      value: {
        type: 'studioPreview',
        run: { id: 'preview' },
        unmet: ['It was 0.54 where this was saved.'],
      },
    })
    expect(
      await t.perform('studioTransformationApply', { ...on, anyway: true }),
    ).toMatchObject({ value: { type: 'studioRun', id: 'r8' } })
    expect(
      t.host.calls.map(({ operation, body }) => [operation, body]),
    ).toEqual([
      ['studio.transformation.list', { run: 'orbits' }],
      ['studio.transformation.save', save],
      ['studio.transformation.remove', { transformation: 't1' }],
      ['studio.transformation.preview', on],
      ['studio.transformation.apply', { ...on, anyway: true }],
    ])
    // The run it was made from is where it was.
    expect(t.said).toEqual([])
    t.stop()
  })

  test('is uncertain only where something may have been made', async () => {
    const t = await setup()
    await t.perform('studioRunOpen', { run: 'orbits' })
    t.host.state.away = true
    const on = { transformation: 't1', run: 'orbits' }
    const preview = await t.perform('studioTransformationPreview', on)
    expect(preview.outcome).toBe('failed')
    expect(
      await t.perform('studioTransformationApply', { ...on, anyway: false }),
    ).toMatchObject({ outcome: 'uncertain' })
    t.stop()
  })
})

describe('what can go wrong', () => {
  test('a pane that left while its run was being opened is not followed', async () => {
    const t = await setup()
    t.host.state.lateBy = 10
    const opening = t.perform('studioRunOpen', { run: 'orbits' })
    await t.perform('studioRunLeave', { run: 'orbits' })
    expect(await opening).toMatchObject({ outcome: 'accepted' })
    await pause(50)
    expect(t.reads()).toBe(0)
    expect(t.said).toEqual([])
    t.stop()
  })

  test('a workspace the host had let go of is opened and asked once more, under the same key', async () => {
    const t = await setup()
    t.host.state.open = false
    t.stub.on('open', () => {
      t.host.state.open = true
      return { workspace_id: 'w1', active: true, durable: true }
    })
    expect(await t.perform('studioRunOpen', { run: 'orbits' })).toMatchObject({
      outcome: 'accepted',
    })
    const opened = t.host.calls.filter(
      ({ operation }) => operation === 'studio.run.open',
    )
    expect(opened).toHaveLength(2)
    expect(opened[0]!.key).toBe(opened[1]!.key)
    t.stop()
  })

  test('a change whose answer was lost is uncertain, and is not sent again', async () => {
    const t = await setup()
    await t.perform('studioRunOpen', { run: 'orbits' })
    t.host.state.away = true
    expect(
      await t.perform('studioRunControl', { run: 'orbits', change: 'step' }),
    ).toMatchObject({ outcome: 'uncertain' })
    const sent = t.host.calls.filter(
      ({ operation }) => operation === 'studio.run.control',
    )
    expect(sent).toHaveLength(1)
    t.stop()
  })

  test('a host that keeps no runs is asked nothing', async () => {
    const t = await setup([op('run.start')])
    expect(await t.perform('studioRunOpen', { run: 'orbits' })).toMatchObject({
      outcome: 'refused',
      code: 'missing_capability',
    })
    expect(t.host.calls).toEqual([])
    t.stop()
  })

  test('the runs that cannot be read are named', async () => {
    const t = await setup()
    expect(await t.perform('studioRunList')).toMatchObject({
      value: { type: 'studioRuns', unreadable: ['torn'] },
    })
    t.stop()
  })
})
