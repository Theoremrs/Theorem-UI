// SOURCING: the presentation work's Stage and canvas (`@/lib/blocks/ui`), its
// annotation layer (`@/lib/blocks/annotate`: a note follows an anchor with a
// leader), and the SDK's one validated act path. What this file adds is the
// SCENE: full-bleed, the landscape is the page, the iterate is a semantic node a
// pointer, a key and an agent all reach, and the few controls float over it in a
// dock. No card, no title bar, no second editor.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Annotation,
  AnnotationLayer,
  Label,
  anchorStore,
} from '@/lib/blocks/annotate'
import {
  Dock,
  Stage,
  StageCanvas,
  Slider,
  Button,
  useStageSize,
} from '@/lib/blocks/ui'
import type { StageSize } from '@/lib/blocks/ui'
import { attachDrag, attachNudge } from '@/lib/blocks/sdk/input'
import type { Keys } from '@/lib/blocks/sdk/input'
import type { SemanticNode } from '@/lib/blocks/sdk/semantics'
import { DESCENT_PLACE, DESCENT_STEPS } from './reference/descent-scene'
import type { PointState, RunningDescent } from './reference/descent-scene'
import { descentMapper, drawDescent } from './reference/descent-draw'
import type { DescentView } from './reference/descent-draw'
import { useProjection, useSceneTokens } from './reference/scene-tokens'

/** How often Play takes a step, in milliseconds. */
const STEP_MS = 260

/** How near the iterate a press has to be to take it, in landscape units. */
const GRAB = 0.14

const SCENE_LABEL = 'A loss landscape, and the path gradient descent takes'

/** The world point of a place on the stage. */
const worldAt = (
  size: { width: number; height: number },
  at: { x: number; y: number },
) => descentMapper(size.width, size.height).toWorld([at.x, at.y])

export interface GradientDescentSceneProps {
  scene: RunningDescent
  className?: string
}

/**
 * The gradient-descent reference construction: the loss landscape IS the page.
 * The iterate is the scene's one object, dragged with `attachDrag` (an
 * intervention, sampled into the run), nudged with the arrow keys while its node
 * has focus, and stepped by the dock's Play. Every annotation follows a place
 * the picture wrote into the anchor store.
 */
export function GradientDescentScene({
  scene,
  className,
}: GradientDescentSceneProps) {
  const { construction, run, id } = scene
  const { projection, announcement, revision } = useProjection(
    construction,
    SCENE_LABEL,
  )
  const tokens = useSceneTokens()
  const anchors = useMemo(() => anchorStore(), [])
  const surface = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [chart, setChart] = useState(false)
  const [focused, setFocused] = useState(false)
  const [problem, setProblem] = useState('')
  // The run's own moments: the picture is drawn from them, and a step, a drag
  // and a reset each make a new one.
  const [moments, setMoments] = useState(0)
  const observations = run.observations()
  const point = construction.state(id) as PointState

  const node = projection.objects.find((one) => one.id === id)

  const paint = useCallback(
    (context: CanvasRenderingContext2D, size: StageSize) => {
      const view: DescentView = {
        kappa: run.parameters.kappa,
        points: observations.map((one) => one.point),
        losses: observations.map((one) => one.loss),
        selection,
        tokens: {
          background: tokens.background,
          surface: tokens.surface,
          ink: tokens.ink,
          muted: tokens.muted,
          accent: tokens.accent,
          line: tokens.line,
          mono: tokens.mono,
        },
      }
      drawDescent(context, size, view, anchors)
    },
    [anchors, observations, run, selection, tokens],
  )

  // The scene's first moment, and the one a reset returns to.
  useEffect(() => {
    void run.reset().then(() => setMoments((held) => held + 1))
  }, [run])

  // The model moved outside the run — a drag, a key, a reset — so the run is
  // told what was applied and when. It keeps the input in order and the path
  // shows the jump it made. A step the run itself takes is not an input from
  // outside, so it is not recorded as one.
  const stepping = useRef(false)
  const seen = useRef<string>(construction.object(id)?.revision ?? '0')
  useEffect(() => {
    const stop = construction.subscribe(() => {
      if (stepping.current) return
      const instance = construction.object(id)
      if (!instance || instance.revision === seen.current) return
      seen.current = instance.revision
      const at = instance.state as PointState
      if (at.x === run.point[0] && at.y === run.point[1]) return
      void run.applied([at.x, at.y]).then(() => setMoments((held) => held + 1))
    })
    return stop
  }, [construction, id, run])

  // One drag on the surface, taken only where the iterate is: a press anywhere
  // else selects a step instead of moving the model.
  useEffect(() => {
    const element = surface.current?.querySelector<HTMLElement>('canvas')
    if (!element) return
    const drag = attachDrag<PointState>({
      construction,
      operation: DESCENT_PLACE,
      target: id,
      surface: element,
      toArgs: (pointer, where) => {
        const [x, y] = worldAt(
          { width: where.box.width, height: where.box.height },
          { x: pointer.x - where.box.left, y: pointer.y - where.box.top },
        )
        return { x, y }
      },
      grab: (at, state) => {
        const held = state as PointState
        return Math.hypot(at.x - held.x, at.y - held.y) <= GRAB
      },
    })
    return () => drag.stop()
  }, [construction, id])

  // A press that is not on the iterate picks the step nearest to it, so a note
  // can be about one step of the run.
  const pick = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const box = event.currentTarget.getBoundingClientRect()
      const at = worldAt(
        { width: box.width, height: box.height },
        { x: event.clientX - box.left, y: event.clientY - box.top },
      )
      let nearest: number | null = null
      let distance = Infinity
      observations.forEach((one, index) => {
        const reach = Math.hypot(at[0] - one.point[0], at[1] - one.point[1])
        if (reach < distance) {
          distance = reach
          nearest = index
        }
      })
      setSelection(distance <= GRAB * 1.6 ? nearest : null)
    },
    [observations],
  )

  // The arrow keys belong to the iterate while its node has focus, so nothing
  // typed into the composer is ever a move.
  useEffect(() => {
    if (!focused) return
    const keys: Keys = attachNudge({
      construction,
      operation: DESCENT_PLACE,
      target: id,
      step: 0.1,
      coarse: 0.5,
      argsFor: (state, delta) => {
        const held = state as PointState
        return { x: held.x + delta.x, y: held.y + delta.y }
      },
    })
    return () => keys.stop()
  }, [construction, focused, id])

  /** Runs one act, saying what went wrong instead of throwing it at the page. */
  const attempt = useCallback(async (act: () => Promise<unknown>) => {
    setProblem('')
    try {
      await act()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    }
  }, [])

  /** One step of the run: its own write, which is not an input from outside. */
  const advanceOnce = useCallback(async () => {
    stepping.current = true
    try {
      await run.advance(construction, { id })
    } finally {
      stepping.current = false
    }
    setMoments((held) => held + 1)
  }, [construction, id, run])

  const step = useCallback(() => attempt(advanceOnce), [advanceOnce, attempt])

  // Play is a run of steps, one moment at a time, until the person stops it or
  // the run has taken the steps it is declared for.
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      void advanceOnce()
        .then(() => {
          if (run.observations().length > DESCENT_STEPS) setPlaying(false)
        })
        .catch(() => setPlaying(false))
    }, STEP_MS)
    return () => clearInterval(timer)
  }, [advanceOnce, playing, run])

  const reset = useCallback(
    () =>
      attempt(async () => {
        const instance = construction.object(id)
        if (!instance) return
        const start = observations[0]?.point ?? [0, 0]
        await construction.dispatch(DESCENT_PLACE, {
          target: { id, definition: instance.definition },
          args: { x: start[0], y: start[1] },
          entry: 'precision',
        })
        await run.reset()
        setSelection(null)
        setMoments((held) => held + 1)
      }),
    [attempt, construction, id, observations, run],
  )

  const reconfigure = useCallback(
    (settings: { eta?: number; kappa?: number }) =>
      attempt(async () => {
        await run.reconfigure(settings)
        const instance = construction.object(id)
        const start = run.point
        if (instance)
          await construction.dispatch(DESCENT_PLACE, {
            target: { id, definition: instance.definition },
            args: { x: start[0], y: start[1] },
            entry: 'precision',
          })
        setSelection(null)
        setMoments((held) => held + 1)
      }),
    [attempt, construction, id, run],
  )

  const stepInHand = selection ?? observations.length - 1
  const lossInHand = observations[stepInHand]?.loss ?? run.loss
  const parameters = run.parameters

  return (
    <div
      data-reference="gradient-descent"
      data-revision={revision}
      data-moments={moments}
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
            data-descent-surface=""
            paint={paint}
            onPointerDown={pick}
            style={{
              display: 'block',
              width: '100%',
              height: '100%',
              cursor: 'crosshair',
              touchAction: 'manipulation',
            }}
          />
        </div>
        <AnnotationLayer anchors={anchors}>
          <Annotation anchor="start" connector="leader" gap={28} priority={6}>
            <Label
              name="Start"
              values={[`L ${format(observations[0]?.loss ?? run.loss)}`]}
              emphasis="quiet"
            />
          </Annotation>
          <Annotation anchor="steep" connector="leader" gap={28} priority={4}>
            <Label name="Steep axis" values={[`\u03bb 1`]} emphasis="quiet" />
          </Annotation>
          <Annotation anchor="flat" connector="leader" gap={28} priority={3}>
            <Label
              name="Flat axis"
              values={[`\u03bb ${(1 / parameters.kappa).toFixed(3)}`]}
              emphasis="quiet"
            />
          </Annotation>
          <Annotation anchor="minimum" connector="line" gap={20} priority={5}>
            <Label name="The minimum" values={['L 0']} emphasis="quiet" />
          </Annotation>
          <Annotation anchor="step" connector="leader" gap={30} priority={7}>
            <Label
              name={`Step ${stepInHand}`}
              values={[`L ${format(lossInHand)}`]}
            />
          </Annotation>
        </AnnotationLayer>
        {node && (
          <Iterate
            node={node}
            point={point}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
        )}
        {chart && <LossChart observations={observations} tokens={tokens} />}
        <Dock
          panel={
            <div style={{ display: 'grid', gap: 12, minWidth: 220 }}>
              <Slider
                label="Step size \u03b7"
                control="step-size"
                value={parameters.eta}
                min={0.05}
                max={2}
                step={0.05}
                onChange={(value) => reconfigure({ eta: value })}
              />
              <Slider
                label="Curvature \u03ba"
                control="curvature"
                value={parameters.kappa}
                min={2}
                max={16}
                step={1}
                onChange={(value) => reconfigure({ kappa: value })}
              />
              <p style={{ margin: 0, color: tokens.muted, fontSize: 12 }}>
                A step size is a parameter of the run, not an edit: changing one
                starts the run again from its start.
              </p>
            </div>
          }
          panelLabel="Parameters"
          corner="bottom-start"
        >
          <Button
            label={playing ? 'Pause' : 'Play'}
            variant="primary"
            size="sm"
            control="play"
            onClick={() => setPlaying(!playing)}
          />
          <Button
            label="Step"
            size="sm"
            control="step"
            onClick={() => void step()}
          />
          <Button
            label="Reset"
            size="sm"
            control="reset"
            onClick={() => void reset()}
          />
          <Button
            label="Loss chart"
            size="sm"
            control="loss-chart"
            onClick={() => setChart(!chart)}
          />
        </Dock>
      </Stage>
      {/* The scene says what changed, once, at the edit boundary. */}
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

/** A loss, to three significant places: the picture's own precision. */
const format = (loss: number): string =>
  !Number.isFinite(loss)
    ? '\u221e'
    : loss >= 100
      ? loss.toFixed(0)
      : loss >= 1
        ? loss.toFixed(1)
        : loss.toFixed(3)

/**
 * The iterate as the projection describes it, drawn where it stands: the node a
 * person tabs to, hears the state of, and nudges with the arrow keys. It is the
 * object itself, not a second description of it.
 */
function Iterate({
  node,
  point,
  onFocus,
  onBlur,
}: {
  node: SemanticNode
  point: PointState
  onFocus: () => void
  onBlur: () => void
}) {
  const size = useStageSize()
  const [x, y] = descentMapper(size.width, size.height).toScreen([
    point.x,
    point.y,
  ])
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

/** The loss at each step, as the dock's chart draws it. */
function LossChart({
  observations,
  tokens,
}: {
  observations: ReadonlyArray<{ loss: number }>
  tokens: ReturnType<typeof useSceneTokens>
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const width = 232
    const height = 108
    const dpr = window.devicePixelRatio || 1
    element.width = Math.round(width * dpr)
    element.height = Math.round(height * dpr)
    const context = element.getContext('2d')
    if (!context) return
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    context.clearRect(0, 0, width, height)
    context.fillStyle = tokens.surface
    context.fillRect(0, 0, width, height)
    const losses = observations.map((one) => one.loss)
    const high = Math.max(...losses, 1e-6)
    const low = Math.min(...losses, 0)
    context.strokeStyle = tokens.accent
    context.lineWidth = 1.6
    context.beginPath()
    losses.forEach((loss, index) => {
      const x = 10 + (index / Math.max(1, losses.length - 1)) * (width - 20)
      const y =
        10 + (1 - (loss - low) / Math.max(1e-6, high - low)) * (height - 20)
      if (index) context.lineTo(x, y)
      else context.moveTo(x, y)
    })
    context.stroke()
    context.fillStyle = tokens.muted
    context.font = `11px ${tokens.mono}`
    context.fillText(
      `loss \u2192 ${format(losses.at(-1) ?? 0)}`,
      10,
      height - 2,
    )
  }, [observations, tokens])
  return (
    <div
      data-descent-chart=""
      style={{
        position: 'absolute',
        right: 16,
        bottom: 16,
        padding: 6,
        borderRadius: 10,
        background: tokens.surface,
        border: `1px solid ${tokens.line}`,
        boxShadow: '0 8px 24px rgb(0 0 0 / 0.28)',
        backdropFilter: 'blur(8px)',
      }}
    >
      <canvas
        ref={canvas}
        style={{ display: 'block', width: 232, height: 108 }}
      />
    </div>
  )
}
