// SOURCING: three@0.187.0 and @dimforge/rapier2d-compat@0.21.0 — the two
// libraries the adapters confine — driven by the layer's own construction: a
// Rapier world steps the masses, a three scene and a Phaser scene draw the same
// model beside each other, and the semantic anchors each renderer projects are
// drawn as markers so a browser can be measured against them. Nothing here is
// new state: the construction is the only model, the surfaces read it, and the
// run reaches it by `Construction.dispatch` alone (the Keep button).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Construction } from '@/lib/blocks/sdk/construction'
import { MASS_DEFINITION, massMove } from '@/lib/blocks/sdk/mass'
import type { MassState } from '@/lib/blocks/sdk/mass'
import { modelView, objectAnchor } from '@/lib/blocks/sdk/adapters/contract'
import type {
  Checkpoint,
  ExecutionAdapter,
  Intervention,
  RendererAdapter,
  Sample,
} from '@/lib/blocks/sdk/adapters/contract'
import { rapierExecution, rapierMass } from '@/lib/blocks/sdk/adapters/rapier'
import { phaserDisc, phaserRenderer } from '@/lib/blocks/sdk/adapters/phaser'
import { threeDisc, threeRenderer } from '@/lib/blocks/sdk/adapters/three'

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

const source = {
  kind: 'document' as const,
  documentId: 'immersive-adapters',
  position: '1',
  contentDigest: 'sha256:immersive-adapters',
}

/** Where the two scenes are drawn, in metres: tall enough to hold both masses. */
const FRAME = 12

/** The colour both renderers draw a mass in: the anchors' own, so a ring and a disc read as one thing. */
const INK = 0xf59e0b

interface Marker {
  id: string
  x: number
  y: number
  width: number
  height: number
  visible: boolean
}

/** The markers one renderer's anchors project, read after each frame it draws. */
const markersOf = (adapter: RendererAdapter, ids: ReadonlyArray<string>) =>
  ids.map((id) => {
    const anchor = adapter.anchors.get(objectAnchor(id))
    return {
      id,
      x: anchor?.box.x ?? 0,
      y: anchor?.box.y ?? 0,
      width: anchor?.box.width ?? 0,
      height: anchor?.box.height ?? 0,
      visible: anchor?.visible ?? false,
    }
  })

/** One renderer's pane: its surface, and the anchors it projected onto it. */
function ScenePane({
  title,
  id,
  markers,
  host,
  note,
}: {
  title: string
  id: string
  markers: ReadonlyArray<Marker>
  host: React.RefObject<HTMLDivElement | null>
  note: string
}) {
  return (
    <figure
      className="relative m-0 h-full min-w-0 flex-1 overflow-hidden border border-border bg-background"
      data-adapter-scene={id}
    >
      <div ref={host} className="absolute inset-0" />
      {markers.map((marker) => (
        <div
          key={marker.id}
          data-anchor={objectAnchor(marker.id)}
          data-visible={marker.visible ? 'true' : 'false'}
          className="pointer-events-none absolute rounded-full border border-amber-400/80"
          style={{
            left: marker.x,
            top: marker.y,
            width: marker.width,
            height: marker.height,
          }}
        />
      ))}
      <figcaption className="absolute left-2 top-2 text-xs text-muted-foreground">
        {title} — {note}
      </figcaption>
    </figure>
  )
}

/**
 * The adapters' story: one construction, a Rapier world stepping it, and the
 * same model drawn by three and by Phaser at once.
 */
export function ImmersiveAdaptersStory() {
  const construction = useMemo(() => {
    const built = new Construction({ definitions: [MASS_DEFINITION], source })
    built.define(massMove)
    built.instantiate({ id: 'mass/a', definition: MASS, args: { x: -3, y: 4 } })
    built.instantiate({ id: 'mass/b', definition: MASS, args: { x: 3, y: 4 } })
    return built
  }, [])
  const view = useMemo(() => modelView(construction), [construction])
  const ids = useMemo(() => view.objects().map((one) => one.id), [view])

  const threeHost = useRef<HTMLDivElement | null>(null)
  const phaserHost = useRef<HTMLDivElement | null>(null)
  const world = useRef<ExecutionAdapter | null>(null)

  const [three, setThree] = useState<{
    id: string
    kind: string
    markers: Array<Marker>
  }>({ id: '', kind: '', markers: [] })
  const [phaser, setPhaser] = useState<{
    id: string
    kind: string
    markers: Array<Marker>
  }>({ id: '', kind: '', markers: [] })
  const [revision, setRevision] = useState(construction.revision)
  const [sample, setSample] = useState<Sample | null>(null)
  const [applied, setApplied] = useState<Intervention | null>(null)
  const [checkpoint, setCheckpoint] = useState<Checkpoint | null>(null)
  const [kept, setKept] = useState<string>('')
  const [problem, setProblem] = useState<string>('')

  // The surfaces: mounted once, resized with their pane, drawn from the model
  // whenever the model changes. Neither holds state of its own.
  useEffect(() => {
    const threeElement = threeHost.current
    const phaserElement = phaserHost.current
    if (!threeElement || !phaserElement) return
    let disposed = false
    const cleanUp: Array<() => void> = []
    const wire = (
      adapter: RendererAdapter,
      element: HTMLElement,
      publish: (state: {
        id: string
        kind: string
        markers: Array<Marker>
      }) => void,
    ) => {
      adapter.mount(element)
      const fit = () => {
        if (element.clientWidth > 0 && element.clientHeight > 0)
          adapter.resize(element.clientWidth, element.clientHeight)
      }
      const observer = new ResizeObserver(fit)
      observer.observe(element)
      fit()
      const snapshot = () =>
        publish({
          id: adapter.id,
          kind: adapter.engine.kind,
          markers: markersOf(adapter, ids),
        })
      const stopAnchors = adapter.anchors.subscribe(snapshot)
      const stopModel = view.subscribe(() => {
        adapter.present(view)
        snapshot()
        setRevision(view.revision)
      })
      adapter.present(view)
      snapshot()
      cleanUp.push(() => {
        stopAnchors()
        stopModel()
        observer.disconnect()
        adapter.dispose()
      })
    }

    wire(
      threeRenderer({
        shapes: { [MASS_DEFINITION.id]: threeDisc(INK) },
        height: FRAME,
      }),
      threeElement,
      setThree,
    )
    void phaserRenderer({
      shapes: { [MASS_DEFINITION.id]: phaserDisc(INK) },
      height: FRAME,
    }).then((adapter) => {
      if (disposed) {
        adapter.dispose()
        return
      }
      wire(adapter, phaserElement, setPhaser)
    })

    return () => {
      disposed = true
      for (const stop of cleanUp) stop()
    }
  }, [ids, view])

  // The world: opened once, stepped by the buttons below, and disposed with the
  // page. It reads the model at bind time and writes it only through `Keep`.
  useEffect(() => {
    let disposed = false
    void rapierExecution({
      model: view,
      run: { id: 'run/adapters-story' },
      bindings: { [MASS_DEFINITION.id]: rapierMass },
      // The workspace's floor, a metre below the lowest bound, so a mass comes
      // to rest inside the state the construction accepts.
      scene: { ground: { at: -9 } },
    }).then((opened) => {
      if (disposed) {
        opened.dispose()
        return
      }
      world.current = opened
      setSample(opened.observations().at(-1) ?? null)
    })
    return () => {
      disposed = true
      world.current?.dispose()
      world.current = null
    }
  }, [view])

  /** Runs one act on the world, saying what went wrong instead of throwing it at the page. */
  const attempt = useCallback(async (act: () => Promise<void>) => {
    setProblem('')
    try {
      await act()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    }
  }, [])

  const step = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (opened) setSample(await opened.advance('60'))
      }),
    [attempt],
  )

  const intervene = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (!opened) return
        // An input inside the run: it moves the body, in the run, and the model
        // does not move until someone keeps it.
        setApplied(
          await opened.intervene(
            { id: 'mass/a', definition: MASS },
            { x: 0, y: 6 },
          ),
        )
        setSample(opened.observations().at(-1) ?? null)
      }),
    [attempt],
  )

  const capture = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (opened) setCheckpoint(await opened.capture(view))
      }),
    [attempt, view],
  )

  const restore = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (opened && checkpoint) setSample(await opened.restore(checkpoint))
      }),
    [attempt, checkpoint],
  )

  const keep = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (!opened) return
        const receipt = await opened.commit(construction, {
          id: 'mass/a',
          definition: MASS,
        })
        setKept(
          receipt.outcome === 'accepted'
            ? `kept at revision ${receipt.revision}`
            : (receipt.refusal?.message ?? receipt.outcome),
        )
      }),
    [attempt, construction],
  )

  const placeOf = (id: string) => (view.state(id) as MassState).position

  return (
    <div
      className="flex h-screen w-full flex-col gap-3 bg-background p-3 text-foreground"
      data-adapters-story
      data-revision={revision}
      data-run-index={sample?.at.index ?? ''}
      data-run-time={sample?.at.time ?? ''}
      data-run-digest={sample?.at.stateDigest ?? ''}
      data-checkpoint={checkpoint?.ref.blob ?? ''}
      data-intervention-index={applied?.at.index ?? ''}
      data-kept={kept}
      data-problem={problem}
    >
      <div className="flex min-h-0 flex-1 gap-3">
        <ScenePane
          title="three"
          id={three.id}
          markers={three.markers}
          host={threeHost}
          note={three.kind}
        />
        <ScenePane
          title="Phaser"
          id={phaser.id}
          markers={phaser.markers}
          host={phaserHost}
          note={phaser.kind}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          data-adapter-step
          className="rounded border border-border px-2 py-1"
          onClick={() => void step()}
        >
          Step 60
        </button>
        <button
          type="button"
          data-adapter-intervene
          className="rounded border border-border px-2 py-1"
          onClick={() => void intervene()}
        >
          Push mass/a up
        </button>
        <button
          type="button"
          data-adapter-keep
          className="rounded border border-border px-2 py-1"
          onClick={() => void keep()}
        >
          Keep what the run shows
        </button>
        <button
          type="button"
          data-adapter-checkpoint
          className="rounded border border-border px-2 py-1"
          onClick={() => void capture()}
        >
          Checkpoint
        </button>
        <button
          type="button"
          data-adapter-restore
          className="rounded border border-border px-2 py-1"
          onClick={() => void restore()}
        >
          Restore
        </button>
        <span data-adapter-readout className="text-muted-foreground">
          revision {revision} · run {sample?.at.index ?? '—'} at{' '}
          {sample?.at.time ?? '—'} ticks · mass/a at {placeOf('mass/a').x} m,{' '}
          {placeOf('mass/a').y} m
          {checkpoint
            ? ` · checkpoint ${String(checkpoint.bytes.length)} bytes`
            : ''}
          {kept ? ` · ${kept}` : ''}
        </span>
      </div>
    </div>
  )
}
