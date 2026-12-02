// SOURCING: the presentation work's Stage and canvas, its annotation layer, and
// the SDK's `ExecutionAdapter` contract, which the pendulum's world implements
// (`reference/pendulum-scene.ts`). The scene is full-bleed: the pendulum hangs in
// the page, its few controls float over the foot, and the bob is a semantic node
// a pointer, a key and an agent all reach.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Annotation,
  AnnotationLayer,
  Label,
  anchorStore,
} from '@/lib/blocks/annotate'
import {
  Button,
  Dock,
  Slider,
  Stage,
  StageCanvas,
  useStageSize,
} from '@/lib/blocks/ui'
import type { StageSize } from '@/lib/blocks/ui'
import { attachDrag, attachNudge } from '@/lib/blocks/sdk/input'
import type { Keys } from '@/lib/blocks/sdk/input'
import type { SemanticNode } from '@/lib/blocks/sdk/semantics'
import { modelView } from '@/lib/blocks/sdk/adapters/contract'
import type {
  Checkpoint,
  ExecutionAdapter,
} from '@/lib/blocks/sdk/adapters/contract'
import {
  BOB_PLACE,
  PIVOT,
  ROD_LENGTH,
  angleOf,
  periodOf,
  readyToSwing,
  releasedOn,
} from './reference/pendulum-scene'
import { CONSTRUCTION_ACTS } from '@/lib/blocks/sdk/construction-ops'
import type { BobState, RunningPendulum } from './reference/pendulum-scene'
import { drawPendulum, pendulumMapper } from './reference/pendulum-draw'
import type { PendulumView } from './reference/pendulum-draw'
import { useProjection, useSceneTokens } from './reference/scene-tokens'

/** Steps one animation frame advances the world by: 60 Hz, three at a time. */
const STEPS_PER_FRAME = '3'

/** How often the world is advanced, in milliseconds. */
const FRAME_MS = 50

/** How near the bob a press has to be to take it, in metres. */
const GRAB = 0.22

const SCENE_LABEL = 'A pendulum, swinging from its pivot'

/** The bob's definition id, as the acts name it. */
const BOB_DEFINITION_ID = 'theorem.example/pendulum-bob'

export interface PendulumSceneProps {
  scene: RunningPendulum
  className?: string
}

/**
 * The pendulum reference construction: a Rapier world behind the picture, a
 * draggable bob, a rod length a person sets, and a checkpoint that puts the
 * world back where it was.
 */
export function PendulumScene({ scene, className }: PendulumSceneProps) {
  const { construction, id, rod } = scene
  const { projection, announcement, revision } = useProjection(
    construction,
    SCENE_LABEL,
  )
  const tokens = useSceneTokens()
  const anchors = useMemo(() => anchorStore(), [])
  const surface = useRef<HTMLDivElement>(null)
  const world = useRef<ExecutionAdapter | null>(null)
  const [playing, setPlaying] = useState(false)
  const [focused, setFocused] = useState(false)
  const [moments, setMoments] = useState(0)
  const [checkpoint, setCheckpoint] = useState<Checkpoint | null>(null)
  /** The moment the world shows now: what a checkpoint and a restore are about. */
  const [sample, setSample] = useState('')
  const [problem, setProblem] = useState('')
  const [kept, setKept] = useState('')
  // A keep writes the model; that is the run's own write, not an input from
  // outside, so it is not recorded as one.
  const keeping = useRef(false)

  /** Where the world shows the first bob: drawn from this, not from a ref. */
  const [bob, setBob] = useState<{ x: number; y: number } | undefined>()

  const rodState = construction.object(rod)?.state as { length: number } | undefined
  const length = rodState?.length ?? scene.length
  const bobs = construction
    .objects()
    .filter((one) => one.definition.id === 'theorem.example/pendulum-bob')
    .sort((a, b) => a.id.localeCompare(b.id))
  const picked = bobs[0]?.id ?? id
  const node = projection.objects.find((one) => one.id === picked)
  const rodNode = projection.objects.find((one) => one.id === rod)
  // The objects the world was built for: a scene that gains or loses one is a
  // new world, and a scene with no bob yet has none to open.
  const objectKey = construction
    .objects()
    .map((one) => one.id)
    .sort()
    .join(',')

  /** The world moved: the moment it shows, and the picture that follows it. */
  const refresh = useCallback(() => {
    const latest = world.current?.observations().at(-1)
    setSample(latest?.at.stateDigest ?? '')
    const held = latest?.state.objects.find((one) => one.id === picked)
    const at = (held?.state as BobState | undefined)?.position
    if (at) setBob(at)
    setMoments((count) => count + 1)
  }, [picked])

  // The world: opened when the scene has a rod and a bob, bound to its objects,
  // and disposed with the page. It reads the model at bind time and writes it
  // only through `keep`.
  useEffect(() => {
    let disposed = false
    setBob(undefined)
    if (!readyToSwing(construction)) {
      world.current?.dispose()
      world.current = null
      setSample('')
      return
    }
    void scene.open().then((opened) => {
      if (disposed) {
        opened.dispose()
        return
      }
      world.current?.dispose()
      world.current = opened
      refresh()
    })
    return () => {
      disposed = true
      world.current?.dispose()
      world.current = null
    }
  }, [construction, objectKey, refresh, scene])

  const paint = useCallback(
    (context: CanvasRenderingContext2D, size: StageSize) => {
      const drawn = world.current?.observations() ?? []
      const trail = drawn
        .map((one) => one.state.objects.find((held) => held.id === id)?.state)
        .filter((state): state is unknown => state !== undefined)
        .map((state) => (state as BobState).position)
      const view: PendulumView = {
        bob,
        length,
        trail,
        tokens,
      }
      drawPendulum(context, size, view, anchors)
    },
    [anchors, bob, id, length, tokens],
  )

  // The model moved outside the run — a drag, a key — so the world is told what
  // was applied, in order, and the run keeps it.
  const seen = useRef<string>(construction.object(picked)?.revision ?? '0')
  useEffect(() => {
    const stop = construction.subscribe(() => {
      if (keeping.current) return
      const instance = construction.object(picked)
      if (!instance || instance.revision === seen.current) return
      seen.current = instance.revision
      const opened = world.current
      if (!opened) return
      void opened
        .intervene(
          { id: picked, definition: instance.definition },
          (instance.state as BobState).position,
        )
        .then(() => refresh())
        .catch((error: unknown) =>
          setProblem(error instanceof Error ? error.message : String(error)),
        )
    })
    return stop
  }, [construction, picked, refresh])

  // One drag on the surface, taken only where the bob is: a press anywhere else
  // is the page's.
  useEffect(() => {
    const element = surface.current?.querySelector<HTMLElement>('canvas')
    // A bench with no bob yet has nothing to take a drag: the effect waits for
    // the object the person (or the agent) creates.
    if (!element || !construction.object(picked)) return
    const drag = attachDrag<{ x: number; y: number }>({
      construction,
      operation: BOB_PLACE,
      target: picked,
      surface: element,
      toArgs: (pointer, where) => {
        const mapper = pendulumMapper(where.box.width, where.box.height)
        const at = mapper.toWorld({
          x: pointer.x - where.box.left,
          y: pointer.y - where.box.top,
        })
        const x = at.x
        const y = at.y
        // A drag swings the bob: the rod keeps its length, so the place it is
        // put at is the rod's reach in that direction.
        const across = x - PIVOT.x
        const down = PIVOT.y - y
        const reach = Math.hypot(across, down) || 1
        const held = construction.state(picked) as BobState
        const current = Math.hypot(
          held.position.x - PIVOT.x,
          held.position.y - PIVOT.y,
        )
        return {
          x: PIVOT.x + (across / reach) * current,
          y: PIVOT.y - (down / reach) * current,
        }
      },
      grab: (at, state) => {
        const held = state as BobState
        return (
          Math.hypot(at.x - held.position.x, at.y - held.position.y) <= GRAB
        )
      },
    })
    return () => drag.stop()
  }, [construction, picked])

  // The arrow keys swing the bob while its node has focus.
  useEffect(() => {
    if (!focused || !construction.object(picked)) return
    const keys: Keys = attachNudge({
      construction,
      operation: BOB_PLACE,
      target: picked,
      step: 0.1,
      coarse: 0.4,
      argsFor: (state, delta) => {
        const held = state as BobState
        return { x: held.position.x + delta.x, y: held.position.y + delta.y }
      },
    })
    return () => keys.stop()
  }, [construction, focused, picked])

  const attempt = useCallback(async (act: () => Promise<unknown>) => {
    setProblem('')
    try {
      await act()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    }
  }, [])

  // Play is the world's own time: one frame is a few fixed steps.
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      void world.current
        ?.advance(STEPS_PER_FRAME)
        .then(() => refresh())
        .catch(() => setPlaying(false))
    }, FRAME_MS)
    return () => clearInterval(timer)
  }, [playing, refresh])

  /** Keeps what the world shows: the model is written through the one path. */
  const keep = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (!opened) return
        keeping.current = true
        try {
          const source = construction.object(picked)
          if (!source) return
          const receipt = await opened.commit(construction, {
            id: picked,
            definition: source.definition,
          })
          setKept(
            receipt.outcome === 'accepted'
              ? `kept at revision ${receipt.revision}`
              : (receipt.refusal?.message ?? receipt.outcome),
          )
        } finally {
          keeping.current = false
          seen.current = construction.object(picked)?.revision ?? seen.current
        }
        refresh()
      }),
    [attempt, construction, id, refresh],
  )

  const reset = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (!opened) return
        keeping.current = true
        try {
          await opened.reset()
          setCheckpoint(null)
          setKept('')
        } finally {
          keeping.current = false
        }
        refresh()
      }),
    [attempt, refresh],
  )

  const capture = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (!opened) return
        // A checkpoint is coherent with the model it was taken against, so what
        // the world shows is kept first.
        await keep()
        setCheckpoint(await opened.capture(modelView(construction)))
      }),
    [attempt, construction, keep],
  )

  const restore = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (!opened || !checkpoint) return
        await opened.restore(checkpoint)
        refresh()
      }),
    [attempt, checkpoint, refresh],
  )

  const setLength = useCallback(
    (next: number) =>
      attempt(async () => {
        const instance = construction.object(rod)
        if (!instance) return
        const receipt = await construction.dispatch(ROD_LENGTH, {
          target: { id: rod, definition: instance.definition },
          args: { length: next },
          entry: 'precision',
        })
        if (receipt.outcome !== 'accepted') return
        // A rod is a different world: the run starts again at the new length.
        const opened = world.current
        if (opened) {
          opened.dispose()
          world.current = await scene.open()
        }
        setCheckpoint(null)
        refresh()
      }),
    [attempt, construction, refresh, rod, scene],
  )

  /** A bob released from a fresh angle: a create act, through the one path. */
  const addBob = useCallback(
    () =>
      attempt(async () => {
        const id = `pendulum/bob/${String(bobs.length + 1)}`
        const at = releasedOn(length, 0.6 + 0.2 * bobs.length)
        await construction.dispatch(CONSTRUCTION_ACTS.create, {
          target: { id, definition: { id: BOB_DEFINITION_ID, version: '1' } },
          args: { x: at.x, y: at.y },
          entry: 'keyboard',
        })
        setMoments((count) => count + 1)
      }),
    [attempt, bobs.length, construction, length],
  )

  /** A copy of the picked bob: the same release, a new identity. */
  const duplicateBob = useCallback(
    () =>
      attempt(async () => {
        const source = construction.object(picked)
        if (!source) return
        const id = `pendulum/bob/${String(bobs.length + 1)}`
        await construction.dispatch(CONSTRUCTION_ACTS.duplicate, {
          target: { id, definition: { id: BOB_DEFINITION_ID, version: '1' } },
          args: { from: { id: source.id, definition: source.definition } },
          entry: 'keyboard',
        })
        setMoments((count) => count + 1)
      }),
    [attempt, bobs.length, construction, picked],
  )

  const angle = bob ? angleOf(bob, length) : 0

  return (
    <div
      data-reference="pendulum"
      data-revision={revision}
      data-moments={moments}
      data-sample={sample}
      data-objects={construction.objects().length}
      data-length={length}
      data-bob={bob ? `${bob.x.toFixed(3)},${bob.y.toFixed(3)}` : ''}
      data-checkpoint={checkpoint?.ref.blob ?? ''}
      data-kept={kept}
      data-problem={problem}
      className={className}
      style={{ position: 'relative', width: '100%', height: '100%' }}
    >
      <Stage
        aspect="1 / 1"
        style={{
          width: '100%',
          height: '100%',
          borderRadius: 0,
          background: tokens.background,
        }}
      >
        <div ref={surface} style={{ position: 'absolute', inset: 0 }}>
          <StageCanvas
            data-pendulum-surface=""
            paint={paint}
            style={{
              display: 'block',
              width: '100%',
              height: '100%',
              cursor: 'grab',
              touchAction: 'manipulation',
            }}
          />
        </div>
        <AnnotationLayer anchors={anchors}>
          <Annotation anchor="bob" connector="leader" gap={26} priority={6}>
            <Label
              name="Bob"
              values={[`${((angle * 180) / Math.PI).toFixed(0)}\u00b0`]}
            />
          </Annotation>
          <Annotation anchor="pivot" connector="leader" gap={26} priority={4}>
            <Label
              name="Period"
              values={[`${periodOf(length).toFixed(2)} s`]}
              emphasis="quiet"
            />
          </Annotation>
          <Annotation anchor="rod" connector="line" gap={18} priority={3}>
            <Label
              name="Rod"
              values={[`${length.toFixed(2)} m`]}
              emphasis="quiet"
            />
          </Annotation>
        </AnnotationLayer>
        {node && bob && (
          <Bob
            node={node}
            at={bob}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
        )}
        {rodNode && <RodNode node={rodNode} />}
        <Dock
          panel={
            <div style={{ display: 'grid', gap: 12, minWidth: 220 }}>
              <Slider
                label="Rod length (m)"
                control="rod-length"
                value={length}
                min={0.6}
                max={2.4}
                step={0.1}
                onChange={(value) => void setLength(value)}
              />
              <p style={{ margin: 0, color: tokens.muted, fontSize: 12 }}>
                T = 2\u03c0\u221a(L/g) = {periodOf(length).toFixed(2)} s. A new
                length starts the world again.
              </p>
            </div>
          }
          panelLabel="Parameters"
          corner="top-end"
        >
          <Button
            label={playing ? 'Pause' : 'Play'}
            variant="primary"
            size="sm"
            control="play"
            onClick={() => setPlaying(!playing)}
          />
          <Button
            label="Keep"
            size="sm"
            control="keep"
            onClick={() => void keep()}
          />
          <Button
            label="Reset"
            size="sm"
            control="reset"
            onClick={() => void reset()}
          />
          <Button
            label="Add a bob"
            size="sm"
            control="add-bob"
            onClick={() => void addBob()}
          />
          <Button
            label="Duplicate"
            size="sm"
            control="duplicate-bob"
            onClick={() => void duplicateBob()}
          />
          <Button
            label="Checkpoint"
            size="sm"
            control="checkpoint"
            onClick={() => void capture()}
          />
          <Button
            label="Restore"
            size="sm"
            control="restore"
            isDisabled={!checkpoint}
            onClick={() => void restore()}
          />
        </Dock>
      </Stage>
      <p
        data-reference-live=""
        role="status"
        aria-live="polite"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          margin: -1,
          padding: 0,
          overflow: 'hidden',
          clipPath: 'inset(50%)',
          whiteSpace: 'nowrap',
        }}
      >
        {announcement}
      </p>
    </div>
  )
}

/** The bob as the projection describes it, drawn where the world shows it. */
function Bob({
  node,
  at,
  onFocus,
  onBlur,
}: {
  node: SemanticNode
  at: { x: number; y: number }
  onFocus: () => void
  onBlur: () => void
}) {
  const size = useStageSize()
  const screen = pendulumMapper(size.width, size.height).toScreen(at)
  const x = screen.x
  const y = screen.y
  return (
    <div
      id={node.focus.domId}
      data-object-id={node.id}
      data-motion={node.motion}
      role={node.role}
      aria-roledescription={node.roleDescription}
      aria-label={node.label}
      aria-valuetext={node.value}
      tabIndex={node.focus.tabIndex}
      onFocus={onFocus}
      onBlur={onBlur}
      style={{
        position: 'absolute',
        left: x - 18,
        top: y - 18,
        width: 36,
        height: 36,
        borderRadius: '50%',
        outline: 'none',
        pointerEvents: 'none',
      }}
    />
  )
}

/** The rod as the projection describes it: the length a person sets. */
function RodNode({ node }: { node: SemanticNode }) {
  return (
    <div
      id={node.focus.domId}
      data-object-id={node.id}
      data-motion={node.motion}
      role={node.role}
      aria-roledescription={node.roleDescription}
      aria-label={node.label}
      aria-valuetext={node.value}
      tabIndex={node.focus.tabIndex}
      style={{
        position: 'absolute',
        left: 16,
        top: 16,
        width: 1,
        height: 1,
        overflow: 'hidden',
        clipPath: 'inset(50%)',
        whiteSpace: 'nowrap',
      }}
    />
  )
}
