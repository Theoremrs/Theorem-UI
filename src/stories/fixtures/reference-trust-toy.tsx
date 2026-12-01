// SOURCING: the presentation work's Stage, canvas and Dock, its annotation
// layer, and the SDK's four construction acts (create, duplicate, delete,
// extract) reached through `Construction.dispatch`. The scene is full-bleed: a
// network a person builds on, with the acts floating over its foot and the real
// composer over the page's.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Annotation,
  AnnotationLayer,
  Label,
  anchorStore,
} from '@/lib/blocks/annotate'
import { Button, Dock, Stage, StageCanvas, useStageSize } from '@/lib/blocks/ui'
import type { StageSize } from '@/lib/blocks/ui'
import { CONSTRUCTION_ACTS } from '@/lib/blocks/sdk/construction-ops'
import { attachDrag, attachNudge } from '@/lib/blocks/sdk/input'
import type { Keys } from '@/lib/blocks/sdk/input'
import type { SemanticNode } from '@/lib/blocks/sdk/semantics'
import type { ObjectRef } from '@/lib/blocks/sdk/types'
import {
  KNOT,
  KNOT_MOVE,
  springsOf,
  startTrustToy,
} from './reference/trust-scene'
import type { KnotState, RunningTrustToy } from './reference/trust-scene'
import { KNOT_REACH, drawTrust, trustMapper } from './reference/trust-draw'
import type { TrustView } from './reference/trust-draw'
import { useProjection, useSceneTokens } from './reference/scene-tokens'

const SCENE_LABEL = 'A spring network of knots, and the springs between them'

const KNOT_REF = { id: KNOT, version: '1' }

export interface TrustToySceneProps {
  scene: RunningTrustToy
  className?: string
}

/**
 * The trust toy: a network of knots joined by springs, built with the four acts
 * the framework declares. Create and duplicate bring identities into being,
 * delete takes one out for good, and extract saves a selection as a definition —
 * all of them through the construction's one validated path.
 */
export function TrustToyScene({ scene, className }: TrustToySceneProps) {
  const { construction } = scene
  const { projection, announcement, revision } = useProjection(
    construction,
    SCENE_LABEL,
  )
  const tokens = useSceneTokens()
  const anchors = useMemo(() => anchorStore(), [])
  const surface = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<Array<string>>([scene.id])
  const [focused, setFocused] = useState<string | undefined>(undefined)
  const [problem, setProblem] = useState('')
  const [count, setCount] = useState(0)

  const objects = construction.objects()
  const springs = springsOf(scene)
  const selected = selection.find((id) => construction.object(id)) ?? undefined

  const paint = useCallback(
    (context: CanvasRenderingContext2D, size: StageSize) => {
      const view: TrustView = {
        knots: objects.map((one) => ({
          id: one.id,
          at: (one.state as KnotState).position,
          selected: selection.includes(one.id),
        })),
        springs,
        tokens,
      }
      drawTrust(context, size, view, anchors)
    },
    // The picture is the objects and the springs as they stand, and which are
    // picked; the Stage paints after every commit, so an edit is drawn at its
    // boundary.
    [anchors, objects, selection, springs, tokens],
  )

  // One drag per knot on the same surface: each starts only where its own hit
  // test passes, so a press on one knot never grabs another.
  useEffect(() => {
    const element = surface.current?.querySelector<HTMLElement>('canvas')
    if (!element) return
    const drags = construction.objects().map((instance) =>
      attachDrag<{ x: number; y: number }>({
        construction,
        operation: KNOT_MOVE,
        target: instance.id,
        surface: element,
        toArgs: (pointer, where) => {
          const mapper = trustMapper(where.box.width, where.box.height)
          const at = mapper.toWorld({
            x: pointer.x - where.box.left,
            y: pointer.y - where.box.top,
          })
          return { x: at.x, y: at.y }
        },
        grab: (at, state) => {
          const held = state as KnotState
          return (
            Math.hypot(at.x - held.position.x, at.y - held.position.y) <=
            KNOT_REACH
          )
        },
      }),
    )
    return () => {
      for (const drag of drags) drag.stop()
    }
  }, [construction, count, objects.length])

  // The arrow keys belong to whichever knot has focus.
  useEffect(() => {
    if (!focused || !construction.object(focused)) return
    const keys: Keys = attachNudge({
      construction,
      operation: KNOT_MOVE,
      target: focused,
      step: 0.1,
      coarse: 0.5,
      argsFor: (state, delta) => {
        const held = state as KnotState
        return { x: held.position.x + delta.x, y: held.position.y + delta.y }
      },
    })
    return () => keys.stop()
  }, [construction, focused])

  /** A press picks a knot; shift adds it to the selection, so a set can be cut. */
  const pick = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const box = event.currentTarget.getBoundingClientRect()
      const mapper = trustMapper(box.width, box.height)
      const at = mapper.toWorld({
        x: event.clientX - box.left,
        y: event.clientY - box.top,
      })
      const hit = construction.objects().find((instance) => {
        const held = instance.state as KnotState
        return (
          Math.hypot(at.x - held.position.x, at.y - held.position.y) <=
          KNOT_REACH
        )
      })
      if (!hit) return
      setSelection((held) =>
        event.shiftKey
          ? held.includes(hit.id)
            ? held.filter((one) => one !== hit.id)
            : [...held, hit.id]
          : [hit.id],
      )
    },
    [construction],
  )

  const attempt = useCallback(async (act: () => Promise<unknown>) => {
    setProblem('')
    try {
      await act()
      setCount((held) => held + 1)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    }
  }, [])

  const refOf = useCallback(
    (id: string): ObjectRef => {
      const instance = construction.object(id)
      if (!instance) throw new Error(`there is no object ${id}`)
      return { id: instance.id, definition: instance.definition }
    },
    [construction],
  )

  const create = useCallback(
    () =>
      attempt(async () => {
        const id = `knot/${String(construction.objects().length + 1)}`
        const receipt = await construction.dispatch(CONSTRUCTION_ACTS.create, {
          target: { id, definition: KNOT_REF },
          args: { x: 0, y: -2 },
          entry: 'keyboard',
        })
        if (receipt.outcome === 'accepted') setSelection([id])
      }),
    [attempt, construction],
  )

  const duplicate = useCallback(
    () =>
      attempt(async () => {
        if (!selected) return
        const id = `knot/${String(construction.objects().length + 1)}`
        const receipt = await construction.dispatch(
          CONSTRUCTION_ACTS.duplicate,
          {
            target: { id, definition: KNOT_REF },
            args: { from: refOf(selected) },
            entry: 'keyboard',
          },
        )
        if (receipt.outcome === 'accepted') setSelection([id])
      }),
    [attempt, construction, refOf, selected],
  )

  const remove = useCallback(
    () =>
      attempt(async () => {
        if (!selected) return
        await construction.dispatch(CONSTRUCTION_ACTS.delete, {
          target: refOf(selected),
          args: {},
          entry: 'keyboard',
        })
        // Focus was on what is no longer there: it goes to what survives.
        setSelection((held) => held.filter((one) => construction.object(one)))
        setFocused(undefined)
      }),
    [attempt, construction, refOf, selected],
  )

  const extract = useCallback(
    () =>
      attempt(async () => {
        const members = selection.filter((id) => construction.object(id))
        if (members.length === 0) return
        const id = `assembly/${String(construction.extracted().length + 1)}`
        await construction.dispatch(CONSTRUCTION_ACTS.extract, {
          target: refOf(members[0]!),
          args: {
            definition: { id, version: '1' },
            members: members.map((one) => refOf(one)),
          },
          entry: 'keyboard',
        })
      }),
    [attempt, construction, refOf, selection],
  )

  const undo = useCallback(
    () => attempt(async () => construction.undo()),
    [attempt, construction],
  )

  const nodes = projection.objects

  return (
    <div
      data-reference="trust-toy"
      data-revision={revision}
      data-selection={selection.join(',')}
      data-springs={springs.length}
      data-extracted={construction.extracted().length}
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
            data-trust-surface=""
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
          {springs.map((spring) => (
            <Annotation
              key={spring.id}
              anchor={`wire:${spring.id}`}
              connector="line"
              gap={16}
              priority={2}
            >
              <Label
                name="Spring"
                values={[`${(spring.stretch * 100).toFixed(0)}%`]}
                emphasis="quiet"
              />
            </Annotation>
          ))}
          {selected && (
            <Annotation
              anchor={`knot:${selected}`}
              connector="leader"
              gap={26}
              priority={6}
            >
              <Label
                name={nodes.find((one) => one.id === selected)?.label ?? 'Knot'}
                values={[
                  `${springs.filter((one) => one.from === selected || one.to === selected).length} springs`,
                ]}
              />
            </Annotation>
          )}
        </AnnotationLayer>
        {nodes.map((node) => (
          <Knot
            key={node.id}
            node={node}
            at={(construction.state(node.id) as KnotState).position}
            selected={selection.includes(node.id)}
            onFocus={() => setFocused(node.id)}
            onBlur={() => setFocused(undefined)}
          />
        ))}
        <Dock
          panel={
            <div style={{ display: 'grid', gap: 10, minWidth: 240 }}>
              <p style={{ margin: 0, color: tokens.muted, fontSize: 12 }}>
                {objects.length} knots, {springs.length} springs. Shift-click a
                knot to add it to the selection, then Extract saves it as a
                definition.
              </p>
              <ul
                data-extracted-list=""
                aria-label="Definitions saved from this scene"
                style={{ margin: 0, paddingLeft: 16, fontSize: 12 }}
              >
                {construction.extracted().map((saved) => (
                  <li key={saved.id}>
                    {saved.id} — {saved.members.length} member(s),{' '}
                    {saved.external.length} declared
                  </li>
                ))}
              </ul>
            </div>
          }
          panelLabel="Network"
          corner="bottom-start"
        >
          <Button
            label="Add"
            variant="primary"
            size="sm"
            control="add"
            onClick={() => void create()}
          />
          <Button
            label="Duplicate"
            size="sm"
            control="duplicate"
            onClick={() => void duplicate()}
          />
          <Button
            label="Delete"
            size="sm"
            control="delete"
            onClick={() => void remove()}
          />
          <Button
            label="Extract"
            size="sm"
            control="extract"
            onClick={() => void extract()}
          />
          <Button
            label="Undo"
            size="sm"
            control="undo"
            onClick={() => void undo()}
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

/** One knot as the projection describes it, drawn where the model puts it. */
function Knot({
  node,
  at,
  selected,
  onFocus,
  onBlur,
}: {
  node: SemanticNode
  at: { x: number; y: number }
  selected: boolean
  onFocus: () => void
  onBlur: () => void
}) {
  const size = useStageSize()
  const screen = trustMapper(size.width, size.height).toScreen(at)
  return (
    <div
      id={node.focus.domId}
      data-object-id={node.id}
      data-motion={node.motion}
      data-selected={selected ? '' : undefined}
      role={node.role}
      aria-roledescription={node.roleDescription}
      aria-label={node.label}
      aria-valuetext={node.value}
      aria-pressed={selected}
      tabIndex={node.focus.tabIndex}
      onFocus={onFocus}
      onBlur={onBlur}
      style={{
        position: 'absolute',
        left: screen.x - 18,
        top: screen.y - 18,
        width: 36,
        height: 36,
        borderRadius: '50%',
        outline: 'none',
        pointerEvents: 'none',
      }}
    />
  )
}

/** What the reference scene is called, for a story that says so. */
export const TRUST_TOY_SCENE = () => startTrustToy()
