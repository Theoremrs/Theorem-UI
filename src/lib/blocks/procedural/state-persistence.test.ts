import { describe, expect, test } from 'bun:test'
import { ProceduralWorld } from './world'
import {
  ProceduralStatePersistenceCoordinator,
  buildFreshSelectionBinding,
  computeProceduralPersistKey,
} from './state-persistence'
import type {
  PersistedUiStateRead,
  ProceduralStateStore,
} from './state-persistence'

function makeTestWorld(): ProceduralWorld {
  const world = new ProceduralWorld({
    id: 'persist-test-world',
    title: 'Persistence Integrity World',
    outputNodeId: 'render',
    timeline: { duration: 10, fps: 30, currentTime: 0, playing: false, continuous: false },
  })
  world.addNode({
    id: 'box',
    opType: 'geom.box',
    family: 'GEOMETRY',
    label: 'Subject Box',
    params: { width: 2, height: 2, depth: 2, center: [0, 1, 0] },
  })
  world.addNode({
    id: 'camera',
    opType: 'camera.orbit',
    family: 'CAMERA',
    label: 'Camera',
    params: { radius: 14, elevation: 6, startAngleDeg: 30, angularSpeedDeg: 0, target: [0, 1, 0] },
  })
  world.addNode({
    id: 'render',
    opType: 'render.lineScene',
    family: 'RENDER',
    label: 'Render',
    params: {},
  })
  world.connect({ id: 'e1', fromNode: 'box', fromPort: 'geometry', toNode: 'render', toPort: 'geometry' })
  world.connect({ id: 'e2', fromNode: 'camera', fromPort: 'camera', toNode: 'render', toPort: 'camera' })
  world.setSemanticGraph({
    nodes: [
      {
        id: 'zone:alpha',
        label: 'Zone Alpha',
        value: 410,
        unit: 'W/m²',
        provenance: 'Illustrative model (assumed)',
        uncertainty: 'uncalibrated',
      },
    ],
    edges: [],
  })
  return world
}

describe('ProceduralStatePersistenceCoordinator — persistence, races, conflict fencing & fresh frame selection', () => {
  test('unmodified world does not trigger a spurious write on initial open', async () => {
    const world = makeTestWorld()
    let writes = 0
    const store: ProceduralStateStore = {
      get: () => undefined,
      set: async () => {
        writes += 1
      },
    }
    const ui: PersistedUiStateRead = {
      presentationMode: 'shaded',
      selection: null,
      timelinePlaying: false,
      timelineTimeSec: 0,
    }
    const coord = new ProceduralStatePersistenceCoordinator(world, store, () => ui, {
      debounceMs: 10,
    })
    coord.hydrate()
    coord.schedulePersist()
    await new Promise((r) => setTimeout(r, 30))
    expect(writes).toBe(0)
    expect(coord.getStatus().dirty).toBe(false)
    await coord.dispose()
  })

  test('failed save does NOT advance lastDurableKey and retries cleanly with zero lost draft', async () => {
    const world = makeTestWorld()
    const storage = new Map<string, unknown>()
    let shouldFail = true
    let writeAttempts = 0
    const commits: Array<number> = []

    const store: ProceduralStateStore = {
      get: (k) => storage.get(k),
      set: async (k, v) => {
        writeAttempts += 1
        if (shouldFail) throw new Error('network timeout 503')
        storage.set(k, v)
      },
    }
    const ui: PersistedUiStateRead = {
      presentationMode: 'shaded',
      selection: { id: 'zone:alpha', label: 'Zone Alpha' },
      timelinePlaying: false,
      timelineTimeSec: 0,
    }
    const coord = new ProceduralStatePersistenceCoordinator(world, store, () => ui, {
      debounceMs: 10,
      onDurableCommit: ({ snapshotSeq }) => commits.push(snapshotSeq),
    })
    coord.hydrate()
    const baselineKey = coord.getStatus().lastDurableKey

    // Edit parameter -> first save attempt fails
    world.setNodeParams('box', { width: 5 }, 'Widen box')
    const failedOutcome = await coord.flushNow()
    expect(failedOutcome.status).toBe('failed')
    expect(writeAttempts).toBe(1)
    expect(commits).toEqual([])
    // CRITICAL: lastDurableKey must remain at baselineKey (dirty=true, error surfaced)
    expect(coord.getStatus().lastDurableKey).toBe(baselineKey)
    expect(coord.getStatus().dirty).toBe(true)
    expect(coord.getStatus().lastError).toContain('network timeout 503')
    expect(storage.has('snapshotJson')).toBe(false)

    // Retry succeeds -> commits the preserved draft and clears dirty/error
    shouldFail = false
    const retried = await coord.retryPersist()
    expect(retried.status).toBe('committed')
    expect(writeAttempts).toBe(2)
    expect(commits).toEqual([1])
    expect(coord.getStatus().dirty).toBe(false)
    expect(coord.getStatus().lastError).toBeNull()
    expect(coord.getStatus().lastDurableKey).toBe(computeProceduralPersistKey(world, ui))
    expect(storage.has('snapshotJson')).toBe(true)

    await coord.dispose()
  })

  test('delayed out-of-order writes (A finishes AFTER B) cannot clobber newer durable key or mark stale success', async () => {
    const world = makeTestWorld()
    const storage = new Map<string, unknown>()
    const resolvers: Array<() => void> = []
    const committedKeys: Array<string> = []

    const store: ProceduralStateStore = {
      get: (k) => storage.get(k),
      set: (k, v) =>
        new Promise<void>((resolve) => {
          resolvers.push(() => {
            storage.set(k, v)
            resolve()
          })
        }),
    }
    const ui: PersistedUiStateRead = {
      presentationMode: 'shaded',
      selection: null,
      timelinePlaying: false,
      timelineTimeSec: 0,
    }
    const coord = new ProceduralStatePersistenceCoordinator(world, store, () => ui, {
      onDurableCommit: ({ key }) => committedKeys.push(key),
    })
    coord.hydrate()

    // Dispatch write A (width=4)
    world.setNodeParams('box', { width: 4 }, 'Edit A')
    const keyA = computeProceduralPersistKey(world, ui)
    const writeA = coord.flushNow()

    // Before A resolves, user makes Edit B (width=7) and dispatches write B
    world.setNodeParams('box', { width: 7 }, 'Edit B')
    const keyB = computeProceduralPersistKey(world, ui)
    const writeB = coord.flushNow()

    expect(resolvers.length).toBe(2)
    // Resolve B FIRST, then resolve delayed A SECOND
    resolvers[1]!()
    const resB = await writeB
    expect(resB.status).toBe('committed')
    expect(coord.getStatus().lastDurableKey).toBe(keyB)
    expect(committedKeys).toEqual([keyB])

    resolvers[0]!()
    const resA = await writeA
    expect(resA.status).toBe('superseded')
    // A MUST NOT revert lastDurableKey back to keyA or emit a second commit
    expect(coord.getStatus().lastDurableKey).toBe(keyB)
    expect(coord.getStatus().lastDurableKey).not.toBe(keyA)
    expect(committedKeys).toEqual([keyB])

    await coord.dispose()
  })

  test('owner epoch supersession ignores in-flight completion from superseded epoch', async () => {
    const world = makeTestWorld()
    let resolveInFlight: (() => void) | null = null
    const commits: Array<number> = []
    const store: ProceduralStateStore = {
      get: () => undefined,
      set: () =>
        new Promise<void>((resolve) => {
          resolveInFlight = resolve
        }),
    }
    const ui: PersistedUiStateRead = {
      presentationMode: 'shaded',
      selection: null,
      timelinePlaying: false,
      timelineTimeSec: 0,
    }
    const coord = new ProceduralStatePersistenceCoordinator(world, store, () => ui, {
      onDurableCommit: ({ seq }) => commits.push(seq),
    })
    coord.hydrate()

    world.setNodeParams('box', { width: 9 }, 'Before epoch switch')
    const pending = coord.flushNow()
    // Owner switches epoch while write is in flight
    const nextEpoch = coord.supersedeEpoch()
    expect(nextEpoch).toBe(2)

    resolveInFlight!()
    const res = await pending
    expect(res.status).toBe('superseded')
    expect(commits).toEqual([])
    await coord.dispose()
  })

  test('unmount-before-debounce flushes pending edit instead of dropping it silently', async () => {
    const world = makeTestWorld()
    const storage = new Map<string, unknown>()
    let statusAfterDispose = 0
    const store: ProceduralStateStore = {
      get: (k) => storage.get(k),
      set: async (k, v) => {
        storage.set(k, v)
      },
    }
    const ui: PersistedUiStateRead = {
      presentationMode: 'raster-ascii',
      selection: { id: 'zone:alpha', label: 'Zone Alpha' },
      timelinePlaying: false,
      timelineTimeSec: 3.5,
    }
    let disposed = false
    const coord = new ProceduralStatePersistenceCoordinator(world, store, () => ui, {
      debounceMs: 500,
      onStatusChange: () => {
        if (disposed) statusAfterDispose += 1
      },
    })
    coord.hydrate()

    // Schedule debounced save, then immediately unmount before 500ms fires
    world.setNodeParams('box', { width: 6.5 }, 'Quick edit before close')
    coord.schedulePersist()
    expect(storage.has('snapshotJson')).toBe(false)

    disposed = true
    const disposeOutcome = await coord.dispose()
    expect(disposeOutcome.status).toBe('committed')
    expect(storage.has('snapshotJson')).toBe(true)
    expect(statusAfterDispose).toBe(0)
  })

  test('concurrent external snapshot conflict is fenced and refused instead of silently clobbered', async () => {
    const worldA = makeTestWorld()
    const worldB = makeTestWorld()
    const sharedStorage = new Map<string, unknown>()
    const store: ProceduralStateStore = {
      get: (k) => sharedStorage.get(k),
      set: async (k, v) => {
        sharedStorage.set(k, v)
      },
    }
    const ui: PersistedUiStateRead = {
      presentationMode: 'shaded',
      selection: null,
      timelinePlaying: false,
      timelineTimeSec: 0,
    }
    const coordA = new ProceduralStatePersistenceCoordinator(worldA, store, () => ui)
    const coordB = new ProceduralStatePersistenceCoordinator(worldB, store, () => ui)
    coordA.hydrate()
    coordB.hydrate()

    // Tab B writes first (snapshotSeq=1)
    worldB.setNodeParams('box', { width: 11 }, 'Tab B edit')
    expect((await coordB.flushNow()).status).toBe('committed')

    // Tab A still has stale base snapshotSeq=0 and tries to overwrite whole JSON snapshot
    worldA.setNodeParams('box', { width: 3 }, 'Tab A conflicting edit')
    const conflict = await coordA.flushNow()
    expect(conflict.status).toBe('conflict')
    if (conflict.status === 'conflict') {
      expect(conflict.remoteSnapshotSeq).toBe(1)
      expect(conflict.expectedSnapshotSeq).toBe(0)
    }
    expect(coordA.getStatus().conflict).not.toBeNull()
    // Tab B's durable snapshot remains intact (not clobbered!)
    const stored = JSON.parse(String(sharedStorage.get('snapshotJson')))
    const boxNode = (stored.package.nodes as Array<{ id: string; params: Record<string, unknown> }>).find(
      (n) => n.id === 'box',
    )
    expect(boxNode?.params.width).toBe(11)
  })

  test('full reopen restores camera, selection identity, presentation mode, and single-clock timeline; fresh selection binds to new presented frame token', async () => {
    const world1 = makeTestWorld()
    const storage = new Map<string, unknown>()
    const store: ProceduralStateStore = {
      get: (k) => storage.get(k),
      set: async (k, v) => {
        storage.set(k, v)
      },
    }
    let ui1: PersistedUiStateRead = {
      presentationMode: 'shaded',
      selection: null,
      timelinePlaying: false,
      timelineTimeSec: 0,
    }
    const coord1 = new ProceduralStatePersistenceCoordinator(world1, store, () => ui1)
    coord1.hydrate()

    // Mutate camera, pause & seek timeline, change presentation mode, and select entity
    world1.setNodeParams('camera', { radius: 29, elevation: 19.5, startAngleDeg: 55 }, 'Adjust camera')
    world1.setPlaying(false)
    world1.seek(4.25)
    world1.setSemanticGraph({
      nodes: [
        {
          id: 'zone:alpha',
          label: 'Zone Alpha',
          value: 612,
          unit: 'W/m²',
          provenance: 'Illustrative model (assumed)',
          uncertainty: 'uncalibrated',
        },
      ],
      edges: [],
    })
    ui1 = {
      presentationMode: 'semantic-glyphs',
      selection: { id: 'zone:alpha', label: 'Zone Alpha', selectedHandleId: 'solarAltitudeDeg' },
      timelinePlaying: false,
      timelineTimeSec: 4.25,
    }
    expect((await coord1.flushNow()).status).toBe('committed')

    // Reopen in a brand-new world instance from the same store
    const world2 = makeTestWorld()
    const ui2: PersistedUiStateRead = {
      presentationMode: 'shaded',
      selection: null,
      timelinePlaying: true,
      timelineTimeSec: 0,
    }
    const coord2 = new ProceduralStatePersistenceCoordinator(world2, store, () => ui2)
    const hydrated = coord2.hydrate()
    expect(hydrated.adopted).toBe(true)
    expect(hydrated.presentationMode).toBe('semantic-glyphs')
    expect(hydrated.selection).toEqual({
      id: 'zone:alpha',
      label: 'Zone Alpha',
      selectedHandleId: 'solarAltitudeDeg',
    })
    expect(hydrated.timeline?.playing).toBe(false)
    expect(hydrated.timeline?.currentTime).toBeCloseTo(4.25, 2)
    expect(world2.getTimeline().currentTime).toBeCloseTo(4.25, 2)
    expect(world2.getTimeline().playing).toBe(false)
    expect(world2.getNode('camera')?.params.radius).toBe(29)
    expect(world2.getNode('camera')?.params.elevation).toBe(19.5)
    expect(world2.getNode('camera')?.params.startAngleDeg).toBe(55)

    // Verify fresh frame binding NEVER carries stale pre-edit sourceFrameToken
    const oldToken = 'pc-frame:rev1:seq1'
    const newReceipt = { sourceFrameToken: 'pc-frame:rev5:seq42', sceneRevision: world2.revision }
    const freshSelection = buildFreshSelectionBinding(
      world2,
      hydrated.selection!.id,
      hydrated.selection!.label,
      newReceipt,
    )
    expect(freshSelection).not.toBeNull()
    expect(freshSelection!.sourceFrameToken).toBe('pc-frame:rev5:seq42')
    expect(freshSelection!.sourceFrameToken).not.toBe(oldToken)
    expect(freshSelection!.sceneRevision).toBe(world2.revision)
    expect(freshSelection!.value).toBe(612)
  })
})
