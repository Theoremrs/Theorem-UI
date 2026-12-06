// SOURCING: bun:test over TR-06/AC-06, the lifecycle half: what a renderer does
// when the page takes its context away, and what a page that creates and takes
// down an adapter a hundred times is left holding. The context is lost the way a
// browser loses one (`webglcontextlost` on the canvas, which is what Chrome fires
// for a driver reset or a GPU-reclaimed tab); the counts are the page's own —
// canvases, anchors, animation frames, timers, workers.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mockCanvas } from '../../../../../test/canvas'
import { Construction } from '../construction'
import { MASS_DEFINITION, massMove } from '../mass'
import type { Point } from '../mass'
import { modelView, objectAnchor } from './contract'
import type { GameBinding, GameRules } from './phaser-execution'
import { phaserExecution } from './phaser-execution'
import { phaserMass, phaserRenderer } from './phaser'
import { threeMass, threeRenderer } from './three'
import type { ThreeSurface } from './three'

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

let undoCanvas: () => void = () => {}
beforeAll(() => {
  undoCanvas = mockCanvas()
})
afterAll(() => undoCanvas())

function scene(places: Record<string, Point>) {
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source: {
      kind: 'document',
      documentId: 'lifecycle',
      position: '1',
      contentDigest: 'sha256:lifecycle',
    },
  })
  construction.define(massMove)
  for (const [id, args] of Object.entries(places))
    construction.instantiate({ id, definition: MASS, args })
  return construction
}

/** A surface three's own code draws through, with no GPU behind it. */
function plainSurface() {
  const canvas = document.createElement('canvas')
  const surface: ThreeSurface & { disposed: boolean } = {
    domElement: canvas,
    disposed: false,
    setSize: () => {},
    setPixelRatio: () => {},
    render: () => {},
    dispose: () => {
      surface.disposed = true
    },
  }
  return surface
}

/** Losing the context, as the browser reports it: the canvas says it went. */
const loseContext = (canvas: HTMLCanvasElement) => {
  canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
}

/** What a page holds, counted: frames outstanding, timers, workers. */
function counted() {
  const frames = new Set<number>()
  const intervals = new Set<unknown>()
  const workers = { made: 0 }
  const realRaf = globalThis.requestAnimationFrame.bind(globalThis)
  const realCancel = globalThis.cancelAnimationFrame.bind(globalThis)
  const realInterval = globalThis.setInterval.bind(globalThis)
  const realClear = globalThis.clearInterval.bind(globalThis)
  const realWorker = globalThis.Worker
  globalThis.requestAnimationFrame = (callback: FrameRequestCallback) => {
    const id = realRaf((time) => {
      frames.delete(id)
      callback(time)
    })
    frames.add(id)
    return id
  }
  globalThis.cancelAnimationFrame = (id: number) => {
    frames.delete(id)
    realCancel(id)
  }
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
    const id = realInterval(...args)
    intervals.add(id)
    return id
  }) as typeof setInterval
  globalThis.clearInterval = ((id: ReturnType<typeof setInterval>) => {
    intervals.delete(id)
    realClear(id)
  }) as typeof clearInterval
  // happy-dom has a Worker; one that is made here is counted, so "no worker was
  // left behind" is measured rather than assumed.
  globalThis.Worker = class extends realWorker {
    constructor(...args: ConstructorParameters<typeof Worker>) {
      super(...args)
      workers.made++
    }
  }
  return {
    frames,
    intervals,
    workers,
    stop: () => {
      globalThis.requestAnimationFrame = realRaf
      globalThis.cancelAnimationFrame = realCancel
      globalThis.setInterval = realInterval
      globalThis.clearInterval = realClear
      globalThis.Worker = realWorker
    },
  }
}

const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms))

describe('a renderer that lost its context (TR-06/AC-06)', () => {
  test('three: the surface goes, the scene is rebuilt from the model it is handed', async () => {
    const construction = scene({
      'mass/a': { x: 2, y: 0 },
      'mass/b': { x: -2, y: 0 },
    })
    const view = modelView(construction)
    const surfaces: Array<ReturnType<typeof plainSurface>> = []
    const adapter = threeRenderer({
      shapes: { [MASS_DEFINITION.id]: threeMass },
      surface: () => {
        const surface = plainSurface()
        surfaces.push(surface)
        return surface
      },
    })
    const host = document.createElement('div')
    adapter.mount(host)
    adapter.resize(300, 200)
    adapter.present(view)
    expect(adapter.health).toBe('live')
    // Nothing is wrong, so a rebuild is asked for and says it was not needed.
    expect(await adapter.rebuild(view)).toEqual({
      status: 'live',
      rebuilt: false,
    })
    expect(surfaces).toHaveLength(1)

    const first = surfaces[0]
    if (!first) throw new Error('three mounted no surface')
    loseContext(first.domElement)
    expect(adapter.health).toBe('lost')
    const recovered = await adapter.rebuild(view)
    expect(recovered).toEqual({ status: 'live', rebuilt: true })
    expect(adapter.health).toBe('live')
    // A new surface, drawing the same identities: the scene was rebuilt from the
    // model, not from the frame that was lost.
    expect(surfaces).toHaveLength(2)
    expect(surfaces[0]!.disposed).toBe(true)
    expect(host.querySelectorAll('canvas')).toHaveLength(1)
    expect(adapter.drawn().map((one) => one.id)).toEqual(['mass/a', 'mass/b'])
    expect(
      adapter.anchors.get(objectAnchor('mass/a'))?.box.width,
    ).toBeGreaterThan(0)
    adapter.dispose()
  })

  test('a rebuild that cannot be made says so, instead of starting over', async () => {
    const construction = scene({ 'mass/a': { x: 0, y: 0 } })
    const view = modelView(construction)
    let made = 0
    const adapter = threeRenderer({
      shapes: { [MASS_DEFINITION.id]: threeMass },
      surface: () => {
        made++
        if (made > 1) throw new Error('no GL context is available')
        return plainSurface()
      },
    })
    const host = document.createElement('div')
    adapter.mount(host)
    adapter.resize(300, 200)
    adapter.present(view)
    loseContext(host.querySelector('canvas')!)
    const failed = await adapter.rebuild(view)
    expect(failed.status).toBe('failed')
    if (failed.status === 'failed') {
      expect(failed.rebuilt).toBe(false)
      expect(failed.reason.message).toContain('no GL context')
    }
    // ...and it does not pretend a scene it could not build is drawn.
    expect(host.querySelectorAll('canvas')).toHaveLength(0)
    adapter.dispose()
  })

  test('Phaser: a lost context makes a new game in the same host, drawing the same identities', async () => {
    const construction = scene({ 'mass/a': { x: 1, y: 0 } })
    const view = modelView(construction)
    const adapter = await phaserRenderer({
      shapes: { [MASS_DEFINITION.id]: phaserMass },
      height: 24,
      renderer: 'HEADLESS',
    })
    const host = document.createElement('div')
    adapter.mount(host)
    adapter.resize(300, 200)
    adapter.present(view)
    const canvas = host.querySelector('canvas')!
    expect(adapter.health).toBe('live')
    loseContext(canvas)
    expect(adapter.health).toBe('lost')
    const recovered = await adapter.rebuild(view)
    expect(recovered).toEqual({ status: 'live', rebuilt: true })
    expect(adapter.health).toBe('live')
    expect(host.querySelectorAll('canvas')).toHaveLength(1)
    expect(host.querySelector('canvas')).not.toBe(canvas)
    expect(adapter.drawn().map((one) => one.id)).toEqual(['mass/a'])
    expect(adapter.anchors.get(objectAnchor('mass/a'))?.visible).toBe(true)
    adapter.dispose()
    // A renderer that was taken down is not one a page rebuilds: it mounts a new
    // one, and this one says why it cannot stand in.
    const after = await adapter.rebuild(view)
    expect(after.status).toBe('failed')
    if (after.status === 'failed') expect(after.reason.code).toBe('disposed')
  })
})

describe('a page that creates and takes down adapters (TR-06/AC-06)', () => {
  test('a hundred three renderers come and go, and the page is left as it was', async () => {
    const construction = scene({ 'mass/a': { x: 1, y: 1 } })
    const view = modelView(construction)
    const host = document.createElement('div')
    document.body.append(host)
    const held = counted()
    const bodies = document.body.children.length
    try {
      await settle(30)
      const framesAtBaseline = held.frames.size
      for (let cycle = 0; cycle < 100; cycle++) {
        const adapter = threeRenderer({
          shapes: { [MASS_DEFINITION.id]: threeMass },
          surface: plainSurface,
        })
        adapter.mount(host)
        adapter.resize(200, 150)
        adapter.present(view)
        expect(adapter.anchors.get(objectAnchor('mass/a'))?.visible).toBe(true)
        adapter.dispose()
      }
      await settle(30)
      expect(host.querySelectorAll('canvas')).toHaveLength(0)
      expect(host.children).toHaveLength(0)
      expect(document.body.children.length).toBe(bodies)
      expect(held.frames.size).toBeLessThanOrEqual(framesAtBaseline)
      expect({
        workers: held.workers.made,
        intervals: held.intervals.size,
      }).toEqual({
        workers: 0,
        intervals: 0,
      })
    } finally {
      held.stop()
      host.remove()
    }
  }, 120_000)

  test('a hundred Phaser renderers come and go, and no game is left holding a frame', async () => {
    const construction = scene({ 'mass/a': { x: 1, y: 1 } })
    const view = modelView(construction)
    const host = document.createElement('div')
    document.body.append(host)
    const held = counted()
    const bodies = document.body.children.length
    try {
      await settle(30)
      const framesAtBaseline = held.frames.size
      for (let cycle = 0; cycle < 100; cycle++) {
        const adapter = await phaserRenderer({
          shapes: { [MASS_DEFINITION.id]: phaserMass },
          renderer: 'HEADLESS',
        })
        adapter.mount(host)
        adapter.resize(200, 150)
        adapter.present(view)
        adapter.dispose()
      }
      await settle(60)
      expect(host.querySelectorAll('canvas')).toHaveLength(0)
      expect(host.children).toHaveLength(0)
      expect(document.body.children.length).toBe(bodies)
      // The engine's own clock is what a destroyed game must stop: a frame still
      // outstanding is a game still running after its page said it was gone.
      expect(held.frames.size).toBeLessThanOrEqual(framesAtBaseline)
      expect({
        workers: held.workers.made,
        intervals: held.intervals.size,
      }).toEqual({
        workers: 0,
        intervals: 0,
      })
    } finally {
      held.stop()
      host.remove()
    }
  }, 300_000)

  test('twenty game runtimes come and go, and nothing of them keeps ticking', async () => {
    const construction = scene({ 'mass/a': { x: 0, y: 0 } })
    const view = modelView(construction)
    const held = counted()
    const binding: GameBinding = {
      open: (state) => ({ ...(state as { position: Point }) }),
      state: ({ model, reading }) => ({
        ...(model as object),
        ...(reading as object),
      }),
      write: {
        operation: massMove.name,
        args: (reading) => (reading as { position: Point }).position,
      },
    }
    let ticks = 0
    const rules: GameRules = {
      tick: ({ entries }) => {
        ticks++
        return Object.fromEntries(
          entries.map((entry) => [entry.id, entry.reading]),
        )
      },
    }
    try {
      for (let cycle = 0; cycle < 20; cycle++) {
        const run = await phaserExecution({
          model: view,
          run: { id: `run/cycle/${cycle}` },
          bindings: { [MASS_DEFINITION.id]: binding },
          rules,
          seed: 3,
          renderer: 'HEADLESS',
          paused: false,
        })
        // It played on the engine's own clock while it was up.
        await settle(40)
        run.dispose()
      }
      const played = ticks
      const frames = held.frames.size
      await settle(150)
      // Nothing ticked after the last teardown, and no frame is still wanted.
      expect(ticks).toBe(played)
      expect(held.frames.size).toBeLessThanOrEqual(frames)
      expect({
        workers: held.workers.made,
        intervals: held.intervals.size,
      }).toEqual({
        workers: 0,
        intervals: 0,
      })
    } finally {
      held.stop()
    }
  }, 300_000)
})
