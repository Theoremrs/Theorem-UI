import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createCanvas } from '@napi-rs/canvas'
import type { Sample } from '@theorem/sdk'

let registeredDom = false
let origGetContext: typeof HTMLCanvasElement.prototype.getContext | undefined

beforeAll(() => {
  if (typeof document === 'undefined') {
    GlobalRegistrator.register()
    registeredDom = true
  }
  origGetContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (
    this: HTMLCanvasElement,
    type: string,
    opts?: unknown,
  ) {
    if (type === '2d') {
      const holder = this as unknown as { __napiCtx?: unknown }
      if (!holder.__napiCtx) {
        const c = createCanvas(
          Math.max(1, this.width || 300),
          Math.max(1, this.height || 150),
        )
        holder.__napiCtx = c.getContext('2d')
      }
      return holder.__napiCtx as ReturnType<
        typeof HTMLCanvasElement.prototype.getContext
      >
    }
    return origGetContext?.call(this, type as never, opts as never) ?? null
  } as typeof HTMLCanvasElement.prototype.getContext
})

afterAll(() => {
  if (origGetContext) {
    HTMLCanvasElement.prototype.getContext = origGetContext
  }
  if (registeredDom) {
    GlobalRegistrator.unregister()
  }
})

const TEST_SOURCE = {
  kind: 'document' as const,
  documentId: 'art:components-test',
  position: '1',
  contentDigest:
    'sha256:0000000000000000000000000000000000000000000000000000000000000000' as const,
}

describe('@theorem/scenery rendered interaction components (TR-26 / AC-26 / P-08)', () => {
  test('1. Grab & Vector Handle: constrained move, 1 undo unit on release, SharedControl lease, and SI-02 Escape/interrupt cancel fence', async () => {
    const { Bounds2, Vector2 } = await import('scenerystack/dot')
    const {
      Construction,
      MASS_DEFINITION,
      SharedControl,
      massMove,
    } = await import('@theorem/sdk')
    const { mountSceneryDisplay, createSceneryVectorHandle } = await import(
      './index'
    )

    const construction = new Construction({
      definitions: [MASS_DEFINITION],
      source: TEST_SOURCE,
    })
    construction.define(massMove)
    const massRef = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }
    const bob = construction.instantiate({
      id: 'obj:bob',
      definition: massRef,
      args: { x: 0, y: -2.5 },
    })
    const control = new SharedControl({ construction })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const surface = mountSceneryDisplay(container, {
      artifactId: 'art:grab-test',
      domainBounds: new Bounds2(-4, -4, 4, 4),
      initialWidth: 600,
      initialHeight: 600,
    })

    const radius = 2.5
    const handle = createSceneryVectorHandle<
      { position: { x: number; y: number } },
      { x: number; y: number }
    >({
      surface,
      construction,
      control,
      subjectId: bob.id,
      operation: massMove.name,
      origin: { x: 0, y: 0 },
      dragBounds: new Bounds2(-4, -4, 4, 4),
      mapPosition: (pt) => {
        const len = Math.hypot(pt.x, pt.y)
        if (len < 1e-6) return new Vector2(0, -radius)
        return new Vector2((pt.x / len) * radius, (pt.y / len) * radius)
      },
      readPosition: (s) => s.position,
      toArgs: (pt) => ({ x: pt.x, y: pt.y }),
    })

    // Arrow Path was rendered
    expect(handle.arrowNode.shape).not.toBeNull()

    // Keyboard / precision move obeys radial projection onto r = 2.5 & commits once
    const receipt = await handle.moveTo(3, 4, 'keyboard')
    expect(receipt?.outcome).toBe('accepted')
    const afterMove = construction.state(bob.id) as {
      position: { x: number; y: number }
    }
    expect(
      Math.abs(Math.hypot(afterMove.position.x, afterMove.position.y) - radius),
    ).toBeLessThan(1e-6)
    expect(Math.abs(afterMove.position.x - 1.5)).toBeLessThan(1e-6)
    expect(Math.abs(afterMove.position.y - 2.0)).toBeLessThan(1e-6)
    expect(construction.undoDepth).toBe(1)
    // SharedControl lease was released after commit
    expect(
      control.holding({ id: bob.id, definition: bob.definition }),
    ).toBeUndefined()

    // Drive REAL Scenery DOM PointerEvent drag -> Escape MUST cancel without committing!
    const beforeEscapeState = structuredClone(afterMove)
    const beforeEscapeDepth = construction.undoDepth
    const dom = surface.display.domElement
    const startView = surface.transform.modelToViewXY(
      afterMove.position.x,
      afterMove.position.y,
    )
    const dragView = surface.transform.modelToViewXY(-2.5, 0)

    dom.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        buttons: 1,
        clientX: startView.x,
        clientY: startView.y,
        bubbles: true,
      }),
    )
    expect(handle.listener.isPressed).toBe(true)
    expect(
      control.holding({ id: bob.id, definition: bob.definition })?.holder,
    ).toBe('human')

    dom.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        buttons: 1,
        clientX: dragView.x,
        clientY: dragView.y,
        bubbles: true,
      }),
    )
    // Transient preview moved on radial arc while canonical state is untouched
    expect(handle.positionProperty.value.x).toBeLessThan(0)
    expect(construction.undoDepth).toBe(beforeEscapeDepth)

    // Dispatch real Escape key on window -> SI-02 cancels gesture WITHOUT committing!
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    await handle.whenSettled()
    expect(handle.listener.isPressed).toBe(false)
    expect(construction.undoDepth).toBe(beforeEscapeDepth)
    expect(construction.state(bob.id)).toEqual(beforeEscapeState)
    expect(
      control.holding({ id: bob.id, definition: bob.definition }),
    ).toBeUndefined()
    expect(handle.look().phase).toBe('cancelled')
    expect(Math.abs(handle.positionProperty.value.x - 1.5)).toBeLessThan(1e-6)

    // Drive REAL Scenery pointer drag -> listener.interrupt() MUST cancel without committing!
    dom.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 2,
        pointerType: 'mouse',
        button: 0,
        buttons: 1,
        clientX: startView.x,
        clientY: startView.y,
        bubbles: true,
      }),
    )
    dom.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 2,
        pointerType: 'mouse',
        button: 0,
        buttons: 1,
        clientX: dragView.x,
        clientY: dragView.y,
        bubbles: true,
      }),
    )
    handle.listener.interrupt()
    await handle.whenSettled()
    expect(construction.undoDepth).toBe(beforeEscapeDepth)
    expect(construction.state(bob.id)).toEqual(beforeEscapeState)
    expect(
      control.holding({ id: bob.id, definition: bob.definition }),
    ).toBeUndefined()

    // Drive REAL Scenery pointerdown -> pointermove -> pointerup -> commits ONCE (1 undo unit) on radial arc!
    const beforeNormalDepth = construction.undoDepth
    const releaseView = surface.transform.modelToViewXY(0, 2.5)
    dom.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 3,
        pointerType: 'mouse',
        button: 0,
        buttons: 1,
        clientX: startView.x,
        clientY: startView.y,
        bubbles: true,
      }),
    )
    dom.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 3,
        pointerType: 'mouse',
        button: 0,
        buttons: 1,
        clientX: releaseView.x,
        clientY: releaseView.y,
        bubbles: true,
      }),
    )
    dom.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 3,
        pointerType: 'mouse',
        button: 0,
        buttons: 0,
        clientX: releaseView.x,
        clientY: releaseView.y,
        bubbles: true,
      }),
    )
    await handle.whenSettled()
    expect(construction.undoDepth).toBe(beforeNormalDepth + 1)
    const afterPointer = construction.state(bob.id) as {
      position: { x: number; y: number }
    }
    expect(
      Math.abs(
        Math.hypot(afterPointer.position.x, afterPointer.position.y) - radius,
      ),
    ).toBeLessThan(1e-5)
    expect(Math.abs(afterPointer.position.y - 2.5)).toBeLessThan(0.05)
    expect(
      control.holding({ id: bob.id, definition: bob.definition }),
    ).toBeUndefined()

    handle.dispose()
    surface.dispose()
    container.remove()
  })

  test('2. Paint (SceneryRegionBrush): stroke paints exact 5 cells and commits once; Escape cancel leaves cells untouched', async () => {
    const { Bounds2 } = await import('scenerystack/dot')
    const { Construction, SDK_SCHEMA } = await import('@theorem/sdk')
    const { mountSceneryDisplay, createSceneryRegionBrush } = await import(
      './index'
    )

    type GridState = { cells: Array<Array<number>> }
    const W = 6
    const H = 4
    const GRID_DEF = {
      id: 'field.grid',
      version: '1',
      state: {
        schema: 'test.grid/1',
        codec: {
          name: 'test.grid',
          version: '1',
          encode: (s: GridState) => s,
          decode: (raw: unknown) => raw as GridState,
        },
      },
      dependencies: { definitions: [] },
      initial: (): GridState => ({
        cells: Array.from({ length: H }, () => Array(W).fill(0)),
      }),
      ports: [],
      operations: ['grid.paint'],
      accessibility: {
        role: 'figure' as const,
        roleDescription: 'grid',
        label: 'Field Grid',
        summary: 'A 2D cell grid.',
        describe: (s: GridState) =>
          `${s.cells.flat().filter((v) => v > 0).length} painted`,
        motion: 'meaningful' as const,
        announce: 'polite' as const,
      },
    }
    const gridPaint = {
      name: 'grid.paint',
      version: '1',
      summary: 'Paint cells on the field grid',
      effect: 'construction' as const,
      scope: 'object' as const,
      target: GRID_DEF.id,
      representation: { schema: SDK_SCHEMA, version: '1' },
      reproducibility: 'deterministic' as const,
      recovery: ['rerun' as const, 'reopen' as const],
      input: { type: 'object' },
      output: { type: 'object' },
      accepts: (input: unknown): input is never =>
        typeof input === 'object' && input !== null && 'args' in input,
      run: (call: {
        state: GridState
        args: { cells: Array<{ col: number; row: number }>; value: number }
      }) => {
        const next = call.state.cells.map((r) => [...r])
        for (const c of call.args.cells) {
          if (c.row >= 0 && c.row < H && c.col >= 0 && c.col < W) {
            next[c.row]![c.col] = call.args.value
          }
        }
        return { state: { cells: next } }
      },
    }

    const construction = new Construction({
      definitions: [GRID_DEF],
      source: TEST_SOURCE,
    })
    construction.define(gridPaint as never)
    const grid = construction.instantiate({
      id: 'obj:grid',
      definition: { id: GRID_DEF.id, version: GRID_DEF.version },
      args: {},
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const surface = mountSceneryDisplay(container, {
      artifactId: 'art:paint-test',
      domainBounds: new Bounds2(0, 0, W, H),
      initialWidth: 600,
      initialHeight: 400,
    })

    const brush = createSceneryRegionBrush<
      GridState,
      number,
      { cells: ReadonlyArray<{ col: number; row: number }>; value: number }
    >({
      surface,
      construction,
      subjectId: grid.id,
      operation: 'grid.paint',
      width: W,
      height: H,
      gridBounds: new Bounds2(0, 0, W, H),
      radius: 0.45,
      brushValue: 1,
      readCell: (s, col, row) => s.cells[row]![col]!,
      toArgs: ({ cells, value }) => ({ cells, value }),
    })

    // 1. Begin stroke, extend across row 1 (5 cells), then press Escape -> MUST NOT commit!
    brush.beginStroke({ x: 0.5, y: 1.5 })
    brush.extendStroke({ x: 4.5, y: 1.5 })
    expect(brush.getPreviewCells().length).toBe(5)
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    expect(brush.getPreviewCells().length).toBe(0)
    expect(construction.undoDepth).toBe(0)
    const afterEscape = construction.state(grid.id) as GridState
    expect(afterEscape.cells.flat().filter((v) => v > 0).length).toBe(0)

    // 2. Real stroke across row 1 from col 0 center (0.5, 1.5) to col 4 center (4.5, 1.5) -> exact 5 cells, 1 commit!
    const receipt = await brush.stroke(
      [
        { x: 0.5, y: 1.5 },
        { x: 4.5, y: 1.5 },
      ],
      'pointer',
    )
    expect(receipt?.outcome).toBe('accepted')
    expect(construction.undoDepth).toBe(1)
    const painted = construction.state(grid.id) as GridState
    expect(painted.cells[1]).toEqual([1, 1, 1, 1, 1, 0])
    expect(painted.cells[0]).toEqual([0, 0, 0, 0, 0, 0])
    expect(painted.cells[2]).toEqual([0, 0, 0, 0, 0, 0])

    // 3. Keyboard cursor move + paint paints exact single cell
    brush.moveCursor(5, 2)
    const kbReceipt = await brush.paintFocusedCell('keyboard')
    expect(kbReceipt?.outcome).toBe('accepted')
    const afterKb = construction.state(grid.id) as GridState
    expect(afterKb.cells[2]![5]).toBe(1)

    brush.dispose()
    surface.dispose()
    container.remove()
  })

  test('3. Connect (SceneryConnection): valid connect commits, incompatible shows named refusal and changes nothing, disconnect removes edge', async () => {
    const { Bounds2 } = await import('scenerystack/dot')
    const { Construction, defineConstructionOperations } = await import(
      '@theorem/sdk'
    )
    const { mountSceneryDisplay, createSceneryConnection } = await import(
      './index'
    )

    const makeDef = (
      id: string,
      ports: Array<{
        id: string
        direction: 'in' | 'out'
        shapeId: string
        unit: string
      }>,
    ) => ({
      id,
      version: '1',
      state: {
        schema: `test.${id}/1`,
        codec: {
          name: `test.${id}`,
          version: '1',
          encode: (s: { v: number }) => s,
          decode: (raw: unknown) => raw as { v: number },
        },
      },
      dependencies: { definitions: [] },
      initial: () => ({ v: 0 }),
      ports: ports.map((p) => ({
        id: p.id,
        shapeId: p.shapeId,
        scalar: {
          valueType: 'number' as const,
          unit: p.unit,
          clock: 'settlement' as const,
          rate: { kind: 'event-driven' as const },
        },
        direction: p.direction,
        carries: 'value' as const,
        frame: 'workspace',
        sampling: 'hold' as const,
        writer:
          p.direction === 'out'
            ? ({ kind: 'owner' } as const)
            : ({ kind: 'connection' } as const),
      })),
      operations: [],
      accessibility: {
        role: 'figure' as const,
        roleDescription: id,
        label: id,
        summary: id,
        describe: () => id,
        motion: 'meaningful' as const,
        announce: 'polite' as const,
      },
    })

    const SRC_DEF = makeDef('sig.source', [
      { id: 'out', direction: 'out', shapeId: 'theorem.scalar@1', unit: 'V' },
    ])
    const GOOD_DEF = makeDef('sig.meter', [
      { id: 'in', direction: 'in', shapeId: 'theorem.scalar@1', unit: 'V' },
    ])
    const BAD_DEF = makeDef('sig.scale', [
      { id: 'massIn', direction: 'in', shapeId: 'theorem.scalar@1', unit: 'kg' },
    ])

    const construction = new Construction({
      definitions: [SRC_DEF, GOOD_DEF, BAD_DEF],
      source: TEST_SOURCE,
    })
    defineConstructionOperations(construction)

    const src = construction.instantiate({
      id: 'obj:src',
      definition: { id: SRC_DEF.id, version: '1' },
      args: {},
    })
    const good = construction.instantiate({
      id: 'obj:meter',
      definition: { id: GOOD_DEF.id, version: '1' },
      args: {},
    })
    const bad = construction.instantiate({
      id: 'obj:scale',
      definition: { id: BAD_DEF.id, version: '1' },
      args: {},
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const surface = mountSceneryDisplay(container, {
      artifactId: 'art:connect-test',
      domainBounds: new Bounds2(-5, -3, 5, 3),
      initialWidth: 600,
      initialHeight: 400,
    })

    const positions: Record<string, { x: number; y: number }> = {
      'obj:src': { x: -3, y: 0 },
      'obj:meter': { x: 3, y: 1.5 },
      'obj:scale': { x: 3, y: -1.5 },
    }

    const conn = createSceneryConnection({
      surface,
      construction,
      from: { id: src.id, definition: src.definition },
      fromPort: 'out',
      kind: 'signal-connection',
      points: () => [
        { object: { id: good.id, definition: good.definition }, port: 'in' },
        { object: { id: bad.id, definition: bad.definition }, port: 'massIn' },
      ],
      name: (pt) => `wire:${src.id}->${pt.object.id}:${pt.port}`,
      portPosition: (id) => positions[id] ?? { x: 0, y: 0 },
    })

    // 1. Incompatible connection shows named refusal and changes nothing
    const badRes = await conn.connectTo({
      object: { id: bad.id, definition: bad.definition },
      port: 'massIn',
    })
    expect(badRes.committed).toBe(false)
    expect(badRes.refusal).toBeDefined()
    expect(conn.refusalTextProperty.value.length).toBeGreaterThan(0)
    expect(construction.connections().length).toBe(0)

    // 2. Compatible connection commits and updates Construction graph
    const goodRes = await conn.connectTo({
      object: { id: good.id, definition: good.definition },
      port: 'in',
    })
    expect(goodRes.committed).toBe(true)
    expect(conn.refusalTextProperty.value).toBe('')
    expect(construction.connections().length).toBe(1)
    expect(conn.existingRelationships().length).toBe(1)

    // 3. Disconnect removes the relationship cleanly
    const discRes = await conn.disconnectRelationship(goodRes.relationship!)
    expect(discRes.committed).toBe(true)
    expect(construction.connections().length).toBe(0)

    conn.dispose()
    surface.dispose()
    container.remove()
  })

  test('4. Probe (SceneryProbeGate): reads live canonical MeasurementInstrument with unit & assumption; stop freezes; arm resumes', async () => {
    const { Bounds2 } = await import('scenerystack/dot')
    const { Construction, MASS_DEFINITION, instrument } = await import(
      '@theorem/sdk'
    )
    const { mountSceneryDisplay, createSceneryProbeGate } = await import(
      './index'
    )

    const construction = new Construction({
      definitions: [MASS_DEFINITION],
      source: TEST_SOURCE,
    })
    const bob = construction.instantiate({
      id: 'obj:bob',
      definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version },
      args: { x: 1, y: 0 },
    })

    const samples: Array<Sample> = [
      {
        at: {
          schema: 'theorem.artifact-runtime/1' as const,
          runId: 'run:1',
          index: '1',
          domain: 'physical-time' as const,
          time: '0.1',
          stateDigest: 'sha256:s1',
        },
        state: { objects: [{ id: bob.id, definition: bob.definition, state: { position: { x: 1.25, y: 0 } } }] },
      },
    ]
    const site = { run: { observations: () => samples }, construction }
    const xProbe = instrument({
      id: 'x-pos',
      name: 'Horizontal displacement',
      unit: 'm',
      subject: { id: bob.id, definition: bob.definition },
      assumes: 'small angle approximation',
      read: ({ state }) =>
        (state as { position: { x: number } }).position.x,
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const surface = mountSceneryDisplay(container, {
      artifactId: 'art:probe-test',
      domainBounds: new Bounds2(-4, -4, 4, 4),
      initialWidth: 600,
      initialHeight: 400,
    })

    const gate = createSceneryProbeGate({
      surface,
      instrument: xProbe,
      site,
      initialPosition: { x: 1, y: 0 },
    })

    // Live canonical reading with unit & explicit assumption
    expect(gate.look().latest?.value).toBe(1.25)
    expect(gate.look().unit).toBe('m')
    expect(gate.look().assumes).toBe('small angle approximation')
    expect(gate.samplingStateProperty.value).toBe('reading')
    expect(gate.readoutProperty.value).toContain('1.25 m')

    // Click real Scenery FireListener to freeze/stop
    gate.toggleListener.fire(null)
    expect(gate.samplingStateProperty.value).toBe('stopped')

    // New sample arrives while stopped -> frozen reading stays 1.25!
    samples.push({
      at: {
        schema: 'theorem.artifact-runtime/1' as const,
        runId: 'run:1',
        index: '2',
        domain: 'physical-time' as const,
        time: '0.2',
        stateDigest: 'sha256:s2',
      },
      state: { objects: [{ id: bob.id, definition: bob.definition, state: { position: { x: 3.75, y: 0 } } }] },
    })
    gate.sync()
    expect(gate.look().latest?.value).toBe(1.25)

    // Click real FireListener again to arm -> resumes reading newest canonical sample 3.75!
    gate.toggleListener.fire(null)
    expect(gate.samplingStateProperty.value).toBe('reading')
    expect(gate.look().latest?.value).toBe(3.75)

    // Historical moment inspection reads moment 0 without mutating run
    expect(gate.inspectMoment(0)?.value).toBe(1.25)
    expect(gate.inspectLatest()?.value).toBe(3.75)

    gate.dispose()
    surface.dispose()
    container.remove()
  })

  test('5. Compare (SceneryCompareKeep): keeps outcome with construction/run identity and computes signed delta', async () => {
    const { Bounds2 } = await import('scenerystack/dot')
    const {
      Construction,
      MASS_DEFINITION,
      massMove,
      instrument,
    } = await import('@theorem/sdk')
    const { mountSceneryDisplay, createSceneryCompareKeep } = await import(
      './index'
    )

    const construction = new Construction({
      definitions: [MASS_DEFINITION],
      source: TEST_SOURCE,
    })
    construction.define(massMove)
    const bob = construction.instantiate({
      id: 'obj:bob',
      definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version },
      args: { x: 2, y: 0 },
    })

    let activeSamples: Array<Sample> = [
      {
        at: {
          schema: 'theorem.artifact-runtime/1' as const,
          runId: 'run:baseline',
          index: '1',
          domain: 'physical-time' as const,
          time: '1.0',
          stateDigest: 'sha256:r1',
        },
        state: { objects: [{ id: bob.id, definition: bob.definition, state: { position: { x: 2, y: 0 } } }] },
      },
    ]
    const inst = instrument({
      id: 'period',
      name: 'Period',
      unit: 's',
      subject: { id: bob.id, definition: bob.definition },
      read: ({ state }) =>
        (state as { position: { x: number } }).position.x,
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const surface = mountSceneryDisplay(container, {
      artifactId: 'art:compare-test',
      domainBounds: new Bounds2(-4, -4, 4, 4),
      initialWidth: 600,
      initialHeight: 400,
    })

    const panel = createSceneryCompareKeep({
      surface,
      subjectId: bob.id,
      readCurrentMeasurements: () =>
        inst.observe({
          run: { observations: () => activeSamples },
          construction,
        }),
    })

    const rev1 = construction.revision
    // Keep baseline via real FireListener
    panel.keepListener.fire(null)
    expect(panel.look().kept).toBe('left')
    expect(panel.look().sides.left?.construction.revision).toBe(rev1)
    expect(panel.look().sides.left?.runs[0]?.id).toBe('run:baseline')

    // Person edits construction & runs a second experiment
    await construction.dispatch(massMove.name, {
      target: { id: bob.id, definition: bob.definition },
      args: { x: 3.5, y: 0 },
      entry: 'pointer',
    })
    const rev2 = construction.revision
    expect(rev2).not.toBe(rev1)
    activeSamples = [
      {
        at: {
          schema: 'theorem.artifact-runtime/1' as const,
          runId: 'run:trial-2',
          index: '1',
          domain: 'physical-time' as const,
          time: '1.0',
          stateDigest: 'sha256:r2' as const,
        },
        state: { objects: [{ id: bob.id, definition: bob.definition, state: { position: { x: 3.5, y: 0 } } }] },
      },
    ]

    // Compare via real FireListener
    panel.compareListener.fire(null)
    const look = panel.look()
    expect(look.sides.left?.construction.revision).toBe(rev1)
    expect(look.sides.right?.construction.revision).toBe(rev2)
    expect(look.sides.right?.runs[0]?.id).toBe('run:trial-2')
    expect(look.differences.length).toBe(1)
    expect(look.differences[0]!.delta).toBeCloseTo(1.5, 6)
    expect(look.differences[0]!.share).toBeCloseTo(0.75, 6)

    // Clear releases unkept right side while keeping baseline left intact
    panel.clearListener.fire(null)
    expect(panel.look().sides.right).toBeUndefined()
    expect(panel.look().sides.left?.construction.revision).toBe(rev1)

    panel.dispose()
    surface.dispose()
    container.remove()
  })

  test('6. Edit (SceneryStructuralEdit): previews, creates/reconciles, refuses stale revision, deletes & undoes cleanly', async () => {
    const { Bounds2 } = await import('scenerystack/dot')
    const { Circle } = await import('scenerystack/scenery')
    const {
      Construction,
      MASS_DEFINITION,
      defineConstructionOperations,
      massMove,
    } = await import('@theorem/sdk')
    const {
      mountSceneryDisplay,
      reconcileScenerySubjects,
      createSceneryStructuralEdit,
    } = await import('./index')

    const construction = new Construction({
      definitions: [MASS_DEFINITION],
      source: TEST_SOURCE,
    })
    construction.define(massMove)
    defineConstructionOperations(construction)
    const massRef = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }
    const initialObj = construction.instantiate({
      id: 'obj:m1',
      definition: massRef,
      args: { x: -1, y: 0 },
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const surface = mountSceneryDisplay(container, {
      artifactId: 'art:edit-test',
      domainBounds: new Bounds2(-4, -4, 4, 4),
      initialWidth: 600,
      initialHeight: 400,
    })

    const reconciler = reconcileScenerySubjects({
      surface,
      construction,
      mount: () => {
        const dot = new Circle(8, { fill: '#0284c7' })
        surface.root.addChild(dot)
        return () => {
          if (surface.root.hasChild(dot)) surface.root.removeChild(dot)
          dot.dispose()
        }
      },
    })

    let seq = 1
    const edit = createSceneryStructuralEdit({
      surface,
      construction,
      initialSelectedId: initialObj.id,
      nextCreateSpec: () => ({
        id: `obj:m${++seq}`,
        definition: massRef,
        args: { x: 1.5, y: 0.5 },
        previewPosition: { x: 1.5, y: 0.5 },
      }),
    })

    // 1. Preview create displays live ghost node without mutating Construction
    const preview = await edit.previewCreate({
      id: 'obj:m2',
      definition: massRef,
      args: { x: 1.5, y: 0.5 },
      previewPosition: { x: 1.5, y: 0.5 },
    })
    expect(preview.accepted).toBe(true)
    expect(edit.ghostNode.visible).toBe(true)
    expect(construction.objects().length).toBe(1)

    // 2. Fire Add Subject button -> creates obj:m2 & reconciler binds it automatically
    edit.addListener.fire(null)
    await edit.whenSettled()
    expect(edit.ghostNode.visible).toBe(false)
    expect(reconciler.boundIds()).toContain('obj:m2')

    // 3. Stale revision protection refuses edit/delete with outdated revision
    const staleRev = construction.object('obj:m2')!.revision
    await construction.dispatch(massMove.name, {
      target: { id: 'obj:m2', definition: massRef },
      args: { x: 2, y: 1 },
      entry: 'agent',
    })
    const staleDel = await edit.deleteSubject('obj:m2', {
      expectedRevision: staleRev,
    })
    expect(staleDel?.outcome).not.toBe('accepted')
    expect(construction.object('obj:m2')).toBeDefined()

    // 4. Fresh revision delete succeeds, then Undo button restores obj:m2 cleanly
    const freshDel = await edit.deleteSubject('obj:m2')
    expect(freshDel?.outcome).toBe('accepted')
    expect(construction.object('obj:m2')).toBeUndefined()
    expect(reconciler.boundIds()).not.toContain('obj:m2')

    edit.undoListener.fire(null)
    expect(construction.object('obj:m2')).toBeDefined()
    expect(reconciler.boundIds()).toContain('obj:m2')
    expect(edit.statusWordsProperty.value).toContain('undone')

    edit.dispose()
    reconciler.dispose()
    surface.dispose()
    container.remove()
  })

  test('7. Provenance & Disposal: all 6 roles reported live on Display, zero sliders, and disposal returns resources to exact baseline', async () => {
    const { Bounds2 } = await import('scenerystack/dot')
    const {
      Construction,
      MASS_DEFINITION,
      SDK_SCHEMA,
      defineConstructionOperations,
      instrument,
      massMove,
    } = await import('@theorem/sdk')
    const {
      mountSceneryDisplay,
      createSceneryGrabHandle,
      createSceneryRegionBrush,
      createSceneryConnection,
      createSceneryProbeGate,
      createSceneryCompareKeep,
      createSceneryStructuralEdit,
      readSceneryIntegration,
      readSceneryResources,
      readUiTimerStats,
      SCENERY_RECIPES,
    } = await import('./index')

    const activeCounts = () =>
      readSceneryResources()
        .resources.filter((r) => !r.disposed)
        .reduce<Record<string, number>>((acc, r) => {
          acc[r.type] = (acc[r.type] ?? 0) + 1
          return acc
        }, {})

    const baseline = activeCounts()

    type GridState = { cells: Array<Array<number>> }
    const GRID_DEF = {
      id: 'prov.grid',
      version: '1',
      state: {
        schema: 'prov.grid/1',
        codec: {
          name: 'prov.grid',
          version: '1',
          encode: (s: GridState) => s,
          decode: (raw: unknown) => raw as GridState,
        },
      },
      dependencies: { definitions: [] },
      initial: (): GridState => ({ cells: [[0, 0], [0, 0]] }),
      ports: [],
      operations: ['prov.paint'],
      accessibility: {
        role: 'figure' as const,
        roleDescription: 'grid',
        label: 'Grid',
        summary: 'Grid',
        describe: () => 'grid',
        motion: 'meaningful' as const,
        announce: 'polite' as const,
      },
    }
    const provPaint = {
      name: 'prov.paint',
      version: '1',
      summary: 'Paint',
      effect: 'construction' as const,
      scope: 'object' as const,
      target: GRID_DEF.id,
      representation: { schema: SDK_SCHEMA, version: '1' },
      reproducibility: 'deterministic' as const,
      recovery: ['rerun' as const],
      input: { type: 'object' },
      output: { type: 'object' },
      accepts: (input: unknown): input is never =>
        typeof input === 'object' && input !== null && 'args' in input,
      run: (call: { state: GridState }) => ({ state: call.state }),
    }

    const construction = new Construction({
      definitions: [MASS_DEFINITION, GRID_DEF],
      source: TEST_SOURCE,
    })
    construction.define(massMove)
    construction.define(provPaint as never)
    defineConstructionOperations(construction)

    const massRef = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }
    const m1 = construction.instantiate({
      id: 'obj:p1',
      definition: massRef,
      args: { x: 0, y: 0 },
    })
    const m2 = construction.instantiate({
      id: 'obj:p2',
      definition: massRef,
      args: { x: 2, y: 0 },
    })
    const g1 = construction.instantiate({
      id: 'obj:g1',
      definition: { id: GRID_DEF.id, version: '1' },
      args: {},
    })

    const samples: Array<Sample> = [
      {
        at: {
          schema: 'theorem.artifact-runtime/1' as const,
          runId: 'run:prov',
          index: '1',
          domain: 'physical-time' as const,
          time: '0.5',
          stateDigest: 'sha256:p1',
        },
        state: { objects: [{ id: m1.id, definition: m1.definition, state: { position: { x: 0, y: 0 } } }] },
      },
    ]
    const probeInst = instrument({
      id: 'pos-x',
      name: 'Position X',
      unit: 'm',
      subject: { id: m1.id, definition: m1.definition },
      assumes: 'planar motion',
      read: ({ state }) =>
        (state as { position: { x: number } }).position.x,
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const artifactId = 'art:all-6-roles'
    const surface = mountSceneryDisplay(container, {
      artifactId,
      domainBounds: new Bounds2(-4, -4, 4, 4),
      initialWidth: 800,
      initialHeight: 600,
    })

    const grab = createSceneryGrabHandle<
      { position: { x: number; y: number } },
      { x: number; y: number }
    >({
      surface,
      construction,
      subjectId: m1.id,
      operation: massMove.name,
      readPosition: (s) => s.position,
      toArgs: (pt) => ({ x: pt.x, y: pt.y }),
    })
    const paint = createSceneryRegionBrush<GridState, number, unknown>({
      surface,
      construction,
      subjectId: g1.id,
      operation: 'prov.paint',
      width: 2,
      height: 2,
      readCell: (s, c, r) => s.cells[r]![c]!,
      toArgs: ({ cells }) => ({ cells }),
    })
    const connect = createSceneryConnection({
      surface,
      construction,
      from: { id: m1.id, definition: m1.definition },
      kind: 'physical-constraint',
      points: () => [
        { object: { id: m2.id, definition: m2.definition }, port: 'anchor' },
      ],
      name: (pt) => `rod:${m1.id}-${pt.object.id}`,
      portPosition: (id) => (id === m1.id ? { x: 0, y: 0 } : { x: 2, y: 0 }),
    })
    const probe = createSceneryProbeGate({
      surface,
      instrument: probeInst,
      site: { run: { observations: () => samples }, construction },
    })
    const compare = createSceneryCompareKeep({
      surface,
      subjectId: m1.id,
      readCurrentMeasurements: () =>
        probeInst.observe({
          run: { observations: () => samples },
          construction,
        }),
    })
    const edit = createSceneryStructuralEdit({
      surface,
      construction,
      nextCreateSpec: () => ({
        id: 'obj:p3',
        definition: massRef,
        args: { x: 1, y: 1 },
      }),
    })

    // Zero slider widgets anywhere in the DOM
    expect(document.querySelectorAll('input[type="range"]').length).toBe(0)
    expect(SCENERY_RECIPES.length).toBeGreaterThanOrEqual(6)

    // Provenance reports all 6 roles with live Scenery Nodes attached to Display & live InputListeners
    const integration = readSceneryIntegration(artifactId)
    const display = integration.instances.find(
      (i) => i.category === 'display' && !i.disposed,
    )!
    expect(display).toBeDefined()

    const expectedRoles = [
      'grab',
      'paint',
      'connect',
      'probe',
      'compare',
      'edit',
    ] as const
    for (const role of expectedRoles) {
      const roleBindings = integration.bindings.filter((b) => b.role === role)
      expect(roleBindings.length).toBeGreaterThan(0)
      const hasLiveNodeAndListener = roleBindings.some((b) => {
        const nodeInst = integration.instances.find(
          (i) =>
            i.instanceId === b.sceneNodeInstanceId &&
            i.category === 'node' &&
            !i.disposed,
        )
        const listenerInst = integration.instances.find(
          (i) =>
            i.instanceId === b.inputListenerInstanceId &&
            i.category === 'input-listener' &&
            !i.disposed,
        )
        const attached = display.renderedNodeInstanceIds?.includes(
          b.sceneNodeInstanceId,
        )
        return Boolean(nodeInst && listenerInst && attached)
      })
      expect(hasLiveNodeAndListener).toBe(true)
    }

    // Dispose all 6 components + surface -> active resource counts return to EXACT baseline!
    grab.dispose()
    paint.dispose()
    connect.dispose()
    probe.dispose()
    compare.dispose()
    edit.dispose()
    surface.dispose()
    container.remove()

    expect(readUiTimerStats().activeSubscribers).toBe(0)
    expect(activeCounts()).toEqual(baseline)
  })

  test('8. Shared Controls (ActionButton & ActionBar): RectangularPushButton screen-size heights, contextual disclosure, focus recovery, and exact disposal', async () => {
    const { Bounds2 } = await import('scenerystack/dot')
    const {
      mountSceneryDisplay,
      createSceneryActionButton,
      createSceneryActionBar,
      readSceneryResources,
      rectOverlapArea,
    } = await import('./index')

    const activeCounts = () =>
      readSceneryResources()
        .resources.filter((r) => !r.disposed)
        .reduce<Record<string, number>>((acc, r) => {
          acc[r.type] = (acc[r.type] ?? 0) + 1
          return acc
        }, {})

    const baseline = activeCounts()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const surface = mountSceneryDisplay(container, {
      artifactId: 'art:controls-test',
      domainBounds: new Bounds2(-4, -4, 4, 4),
      initialWidth: 1024,
      initialHeight: 768,
    })

    // 1. ActionButton uses real RectangularPushButton, fires cleanly, respects screen-sized height
    let buttonClicks = 0
    const standalone = createSceneryActionButton({
      surface,
      parent: surface.root,
      label: 'Retrieve',
      emphasis: 'primary',
      icon: 'play',
      onPress: () => {
        buttonClicks += 1
      },
    })
    expect(standalone.node.constructor.name).toBe('RectangularPushButton')
    expect(standalone.fontSize).toBe(14)
    expect(standalone.node.height).toBeGreaterThanOrEqual(38)
    standalone.fire()
    expect(buttonClicks).toBe(1)
    standalone.setDisabled(true)
    standalone.fire()
    expect(buttonClicks).toBe(1)
    standalone.dispose()

    // 2. ActionBar places clear of composer & subject, toggles disclosure cleanly, and grows touch height on phone without scale shrink
    const composer = { x: 212, y: 676, width: 600, height: 76 }
    const subject = { x: 312, y: 180, width: 400, height: 360 }
    surface.setExclusionsOverride([composer])

    let primaryRuns = 0
    let undoRuns = 0
    let presetRuns = 0
    const bar = createSceneryActionBar({
      surface,
      primary: {
        id: 'run',
        label: 'Run',
        icon: 'play',
        onPress: () => {
          primaryRuns += 1
        },
      },
      secondary: [
        {
          id: 'step',
          label: 'Step',
          icon: 'step',
          onPress: () => {},
        },
      ],
      undo: {
        enabled: true,
        count: 2,
        onUndo: () => {
          undoRuns += 1
        },
      },
      disclosure: {
        label: 'Presets',
        items: [
          {
            id: 'small-step',
            label: 'Small Step (0.05)',
            onPress: () => {
              presetRuns += 1
            },
          },
        ],
      },
      preferredAnchor: 'subject-below',
      subjectRect: () => subject,
      avoidRects: () => [subject],
    })

    const desktopRect = bar.boundsRect()
    expect(rectOverlapArea(desktopRect, composer)).toBe(0)
    expect(rectOverlapArea(desktopRect, subject)).toBe(0)
    expect(bar.primaryButton.node.height).toBeGreaterThanOrEqual(38)

    bar.primaryButton.fire()
    expect(primaryRuns).toBe(1)

    // Open & close disclosure via trigger button & API
    expect(bar.disclosureOpenProperty.value).toBe(false)
    bar.disclosureButton!.fire()
    expect(bar.disclosureOpenProperty.value).toBe(true)
    bar.setDisclosureOpen(false)
    expect(bar.disclosureOpenProperty.value).toBe(false)

    // Resize to phone viewport (390×844): touch height >= 44px and NEVER scale-shrunk
    const phoneComposer = { x: 12, y: 748, width: 366, height: 80 }
    surface.transform.setViewport(390, 844)
    surface.setExclusionsOverride([phoneComposer])
    expect(bar.primaryButton.node.height).toBeGreaterThanOrEqual(44)
    expect(bar.node.getScaleVector().x).toBe(1)
    expect(bar.node.getScaleVector().y).toBe(1)
    const phoneRect = bar.boundsRect()
    expect(phoneRect.x + phoneRect.width).toBeLessThanOrEqual(390)
    expect(rectOverlapArea(phoneRect, phoneComposer)).toBe(0)

    // Suppress unused counter warning while confirming state
    expect(undoRuns).toBe(0)
    expect(presetRuns).toBe(0)

    bar.dispose()
    surface.dispose()
    container.remove()
    expect(activeCounts()).toEqual(baseline)
  })

  test('9. Progressive Disclosure & Exclusion Avoidance: Probe compact->expand and Compare keep-first->delta preserve canonical state', async () => {
    const { Bounds2 } = await import('scenerystack/dot')
    const { Construction, MASS_DEFINITION, massMove, instrument } =
      await import('@theorem/sdk')
    const {
      mountSceneryDisplay,
      createSceneryProbeGate,
      createSceneryCompareKeep,
      rectOverlapArea,
    } = await import('./index')

    const construction = new Construction({
      definitions: [MASS_DEFINITION],
      source: TEST_SOURCE,
    })
    construction.define(massMove)
    const bob = construction.instantiate({
      id: 'obj:bob',
      definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version },
      args: { x: 1, y: 0 },
    })

    let samples: Array<Sample> = [
      {
        at: {
          schema: 'theorem.artifact-runtime/1' as const,
          runId: 'run:pd-1',
          index: '1',
          domain: 'physical-time' as const,
          time: '0.1',
          stateDigest: 'sha256:pd1',
        },
        state: { objects: [{ id: bob.id, definition: bob.definition, state: { position: { x: 1.5, y: 0 } } }] },
      },
    ]
    const probeInst = instrument({
      id: 'energy',
      name: 'System Energy',
      unit: 'J',
      subject: { id: bob.id, definition: bob.definition },
      assumes: 'symmetric zero-diagonal Hopfield coupling weights',
      read: ({ state }) => (state as { position: { x: number } }).position.x,
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const surface = mountSceneryDisplay(container, {
      artifactId: 'art:progressive-disclosure',
      domainBounds: new Bounds2(-4, -4, 4, 4),
      initialWidth: 390,
      initialHeight: 844,
    })

    const phoneComposer = { x: 12, y: 748, width: 366, height: 80 }
    const subjectObstacle = { x: 45, y: 180, width: 300, height: 300 }
    surface.setExclusionsOverride([phoneComposer])

    const gate = createSceneryProbeGate({
      surface,
      instrument: probeInst,
      site: { run: { observations: () => samples }, construction },
      initialPosition: { x: 0, y: 0 },
      avoidRects: () => [subjectObstacle],
    })

    // Probe starts compact (pill) with height >= 44 on phone, never covering composer or subject
    expect(gate.expandedProperty.value).toBe(false)
    const compactBounds = gate.boundsRect()
    expect(compactBounds.height).toBeGreaterThanOrEqual(44)
    expect(compactBounds.height).toBeLessThan(64)
    expect(rectOverlapArea(compactBounds, phoneComposer)).toBe(0)

    const revBefore = construction.revision
    const readingBefore = gate.look().latest?.value

    // Expanding & collapsing probe never mutates construction or readings and stays within viewport
    gate.setExpanded(true)
    expect(gate.expandedProperty.value).toBe(true)
    const expandedBounds = gate.boundsRect()
    expect(expandedBounds.height).toBeGreaterThan(compactBounds.height)
    expect(expandedBounds.x + expandedBounds.width).toBeLessThanOrEqual(390)
    expect(rectOverlapArea(expandedBounds, phoneComposer)).toBe(0)
    expect(construction.revision).toBe(revBefore)
    expect(gate.look().latest?.value).toBe(readingBefore)

    gate.setExpanded(false)
    expect(gate.expandedProperty.value).toBe(false)
    expect(construction.revision).toBe(revBefore)

    // Compare starts Keep-first (compact single Keep Outcome button, not expanded)
    const compare = createSceneryCompareKeep({
      surface,
      subjectId: bob.id,
      readCurrentMeasurements: () =>
        probeInst.observe({
          run: { observations: () => samples },
          construction,
        }),
      avoidRects: () => [subjectObstacle],
    })

    expect(compare.expandedProperty.value).toBe(false)
    const initialCompareBounds = compare.boundsRect()
    expect(initialCompareBounds.height).toBeLessThan(70)
    expect(rectOverlapArea(initialCompareBounds, phoneComposer)).toBe(0)

    // Keep baseline -> update sample -> Compare -> expands delta rows cleanly inside 390px viewport
    compare.keepBaseline()
    expect(compare.look().kept).toBe('left')
    const keptRev = compare.look().sides.left?.construction.revision

    samples = [
      {
        at: {
          schema: 'theorem.artifact-runtime/1' as const,
          runId: 'run:pd-2',
          index: '1',
          domain: 'physical-time' as const,
          time: '0.2',
          stateDigest: 'sha256:pd2',
        },
        state: { objects: [{ id: bob.id, definition: bob.definition, state: { position: { x: 2.75, y: 0 } } }] },
      },
    ]
    compare.compareCurrent()
    expect(compare.expandedProperty.value).toBe(true)
    const expandedCompareBounds = compare.boundsRect()
    expect(
      expandedCompareBounds.x + expandedCompareBounds.width,
    ).toBeLessThanOrEqual(390)
    expect(rectOverlapArea(expandedCompareBounds, phoneComposer)).toBe(0)

    // Collapsing delta rows preserves kept outcomes and provenance intact!
    compare.setExpanded(false)
    expect(compare.expandedProperty.value).toBe(false)
    expect(compare.look().kept).toBe('left')
    expect(compare.look().sides.left?.construction.revision).toBe(keptRev)
    expect(compare.look().sides.left?.runs[0]?.id).toBe('run:pd-1')
    expect(compare.look().sides.right?.runs[0]?.id).toBe('run:pd-2')
    expect(compare.look().differences[0]?.delta).toBeCloseTo(1.25, 6)

    compare.dispose()
    gate.dispose()
    surface.dispose()
    container.remove()
  })

  test('action bar undo button tracks Construction edits and resets when subscribed', async () => {
    const { Bounds2 } = await import('scenerystack/dot')
    const { Construction, MASS_DEFINITION, massMove } = await import(
      '@theorem/sdk'
    )
    const {
      mountSceneryDisplay,
      createSceneryActionBar,
      createSceneryGrabHandle,
    } = await import('./index')

    const construction = new Construction({
      definitions: [MASS_DEFINITION],
      source: TEST_SOURCE,
    })
    construction.define(massMove)
    construction.instantiate({
      id: 'point:1',
      definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version },
      args: { x: 0, y: 0 },
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const surface = mountSceneryDisplay(container, {
      artifactId: 'art:action-undo-sync',
      domainBounds: new Bounds2(-4, -4, 4, 4),
      initialWidth: 640,
      initialHeight: 480,
    })

    const handle = createSceneryGrabHandle({
      surface,
      construction,
      subjectId: 'point:1',
      operation: massMove.name,
      readPosition: (s) =>
        (s as { position: { x: number; y: number } }).position,
      toArgs: (p) => ({ x: p.x, y: p.y }),
      label: 'Draggable subject point',
    })

    const undoState = () => ({
      enabled: construction.canUndo,
      count: construction.undoDepth,
      onUndo: () => construction.undo(),
    })
    let pendingReset: Promise<unknown> | undefined
    const actions = createSceneryActionBar({
      surface,
      primary: {
        id: 'reset',
        label: 'Reset',
        icon: 'reset',
        onPress: () => {
          pendingReset = handle.moveTo(0, 0)
        },
      },
      undo: undoState(),
      preferredAnchor: 'composer-above',
    })
    const unsubUndo = construction.subscribe(() =>
      actions.update({ undo: undoState() }),
    )

    const findUndo = (
      node: typeof actions.node,
    ): typeof actions.node | undefined =>
      node.accessibleName === 'Undo last change'
        ? node
        : node.children.map(findUndo).find(Boolean)
    const pos = () =>
      (
        construction.state('point:1') as {
          position: { x: number; y: number }
        }
      ).position

    expect(findUndo(actions.node)?.enabled).toBe(false)

    await handle.moveTo(1.5, 0.75)
    expect(pos()).toEqual({ x: 1.5, y: 0.75 })
    expect(construction.undoDepth).toBe(1)
    expect(findUndo(actions.node)?.enabled).toBe(true)

    construction.undo()
    expect(pos()).toEqual({ x: 0, y: 0 })
    expect(construction.undoDepth).toBe(0)
    expect(findUndo(actions.node)?.enabled).toBe(false)

    await handle.moveTo(-1, -0.5)
    actions.primaryButton.fire()
    await pendingReset
    expect(pos()).toEqual({ x: 0, y: 0 })
    expect(findUndo(actions.node)?.enabled).toBe(true)

    construction.undo()
    expect(pos()).toEqual({ x: -1, y: -0.5 })

    unsubUndo()
    actions.dispose()
    handle.dispose()
    surface.dispose()
    container.remove()
  })
})
