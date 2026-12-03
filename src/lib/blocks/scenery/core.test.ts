import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createCanvas } from '@napi-rs/canvas'

let registeredDom = false
let origGetContext: typeof HTMLCanvasElement.prototype.getContext | undefined

beforeAll(() => {
  if (typeof document === 'undefined') {
    GlobalRegistrator.register()
    registeredDom = true
  }
  origGetContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (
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

describe('@theorem/scenery core (Display, Transform, Timer, Binding, Disposal)', () => {
  test('mounts real Scenery Display, converts coordinates accurately across camera rotation, and returns resources to baseline on dispose', async () => {
    const { Bounds2, Vector2 } = await import('scenerystack/dot')
    const { Circle } = await import('scenerystack/scenery')
    const { mountSceneryDisplay } = await import('./surface')
    const { readSceneryResources, readSceneryIntegration } = await import('./registry')
    const { readUiTimerStats, tickUiTimerForTest } = await import('./timer')

    const activeCounts = () =>
      readSceneryResources().resources
        .filter((r) => !r.disposed)
        .reduce<Record<string, number>>((acc, r) => {
          acc[r.type] = (acc[r.type] ?? 0) + 1
          return acc
        }, {})

    const baseline = activeCounts()
    const container = document.createElement('div')
    document.body.appendChild(container)

    for (let cycle = 0; cycle < 3; cycle++) {
      const surface = mountSceneryDisplay(container, {
        artifactId: `art:cycle-${cycle}`,
        domainBounds: new Bounds2(-4, -4, 4, 4),
        initialWidth: 600,
        initialHeight: 600,
        cameraRotationRadians: 0.47,
      })

      // Coordinate round-trip including presentation camera rotation
      const p = new Vector2(2, -1.5)
      const viewPt = surface.transform.modelToView(p)
      const back = surface.transform.viewToModel(viewPt)
      expect(Math.abs(back.x - p.x)).toBeLessThan(1e-8)
      expect(Math.abs(back.y - p.y)).toBeLessThan(1e-8)

      // screenToWorldMatrix matches viewToModel exactly
      const m = surface.transform.screenToWorldMatrix({ left: 100, top: 50 })
      const clientX = 100 + viewPt.x
      const clientY = 50 + viewPt.y
      const wx = m[0] * clientX + m[2] * clientY + m[4]
      const wy = m[1] * clientX + m[3] * clientY + m[5]
      expect(Math.abs(wx - p.x)).toBeLessThan(1e-8)
      expect(Math.abs(wy - p.y)).toBeLessThan(1e-8)

      // Live Display + Node registered in provenance registry
      const integration = readSceneryIntegration(`art:cycle-${cycle}`)
      expect(integration.instances.some((i) => i.category === 'display' && i.constructorName === 'Display' && !i.disposed)).toBe(true)
      expect(integration.instances.some((i) => i.category === 'node' && !i.disposed)).toBe(true)

      const dot = new Circle(12, { fill: '#3b82f6' })
      surface.root.addChild(dot)
      tickUiTimerForTest(1 / 60)
      expect(readUiTimerStats().activeSubscribers).toBe(1)

      surface.dispose()
      expect(surface.disposed).toBe(true)
      // Idempotent second dispose
      surface.dispose()
    }

    expect(readUiTimerStats().activeSubscribers).toBe(0)
    expect(activeCounts()).toEqual(baseline)
    container.remove()
  })

  test('bindScenerySubject & reconcileScenerySubjects bind canonical subjects across entry paths without cancelling siblings', async () => {
    const { Circle } = await import('scenerystack/scenery')
    const { Construction, MASS_DEFINITION, massMove, defineConstructionOperations, CONSTRUCTION_ACTS } =
      await import('@theorem/sdk')
    const { mountSceneryDisplay } = await import('./surface')
    const { bindScenerySubject, reconcileScenerySubjects } = await import('./binding')
    const { readSceneryIntegration } = await import('./registry')

    const source = {
      schema: 'theorem.artifact-runtime/1' as const,
      artifactId: 'art:reconcile',
      revision: '1',
      digest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
    }
    const construction = new Construction({ definitions: [MASS_DEFINITION], source })
    construction.define(massMove)
    defineConstructionOperations(construction)

    const ref = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }
    const a = construction.instantiate({ id: 'obj:a', definition: ref, args: { x: 1, y: 2 } })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const surface = mountSceneryDisplay(container, { artifactId: 'art:reconcile', initialWidth: 400, initialHeight: 400 })

    const mountCount = new Map<string, number>()
    const nodes = new Map<string, InstanceType<typeof Circle>>()

    const reconciler = reconcileScenerySubjects({
      surface,
      construction,
      mount: (inst) => {
        mountCount.set(inst.id, (mountCount.get(inst.id) ?? 0) + 1)
        const node = new Circle(10, { fill: '#f59e0b' })
        surface.root.addChild(node)
        nodes.set(inst.id, node)
        const binding = bindScenerySubject<{ position: { x: number; y: number } }>({
          surface,
          construction,
          subjectId: inst.id,
          node,
          project: (state, target) => {
            const v = surface.transform.modelToViewXY(state.position.x, state.position.y)
            target.setTranslation(v.x, v.y)
          },
        })
        return () => {
          binding.dispose()
          if (surface.root.hasChild(node)) surface.root.removeChild(node)
          node.dispose()
          nodes.delete(inst.id)
        }
      },
    })

    expect(reconciler.boundIds()).toEqual(['obj:a'])
    expect(mountCount.get('obj:a')).toBe(1)

    // Add second object via agent semantic act (entry-independent)
    const created = await construction.dispatch(CONSTRUCTION_ACTS.create, {
      target: { id: 'obj:b', definition: ref },
      args: { x: -2, y: 1 },
      entry: 'agent',
    })
    expect(created.outcome).toBe('accepted')
    expect(reconciler.boundIds()).toEqual(['obj:a', 'obj:b'])
    // Sibling obj:a was NOT torn down and remounted!
    expect(mountCount.get('obj:a')).toBe(1)
    expect(mountCount.get('obj:b')).toBe(1)

    // Moving obj:a updates its Scenery Node translation from canonical readback
    const beforeX = nodes.get('obj:a')!.x
    await construction.dispatch(massMove.name, {
      target: { id: a.id, definition: a.definition },
      args: { x: -3, y: 2 },
      entry: 'agent',
    })
    expect(nodes.get('obj:a')!.x).not.toBe(beforeX)

    // Provenance records both live subject-bound Nodes attached to Display
    const integration = readSceneryIntegration('art:reconcile')
    const displayRec = integration.instances.find((i) => i.category === 'display')!
    const nodeA = integration.instances.find((i) => i.subjectId === 'obj:a')!
    const nodeB = integration.instances.find((i) => i.subjectId === 'obj:b')!
    expect(displayRec.renderedNodeInstanceIds).toContain(nodeA.instanceId)
    expect(displayRec.renderedNodeInstanceIds).toContain(nodeB.instanceId)

    reconciler.dispose()
    surface.dispose()
    container.remove()
  })

  test('Escape inside external shell composer does not cancel active Scenery gesture', async () => {
    const { mountSceneryDisplay } = await import('./surface')

    const composer = document.createElement('textarea')
    document.body.appendChild(composer)
    const stageHost = document.createElement('div')
    document.body.appendChild(stageHost)

    const surface = mountSceneryDisplay(stageHost, { artifactId: 'art:composer-safe' })
    let cancelled = 0
    surface.registerActiveGesture(() => {
      cancelled += 1
    })

    // Focus composer and press Escape -> must NOT cancel Scenery gesture
    composer.focus()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(cancelled).toBe(0)

    // Blur composer and press Escape -> cancels Scenery gesture
    composer.blur()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(cancelled).toBe(1)

    surface.dispose()
    stageHost.remove()
    composer.remove()
  })
})
