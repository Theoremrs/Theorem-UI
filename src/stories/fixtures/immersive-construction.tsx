// SOURCING: the presentation work's own Stage and canvas (`@/lib/blocks/ui`),
// its scene conventions (`MASS_SCENE`: how many pixels a metre is, where the
// origin is drawn, what a pointer over the surface means), and the SDK's one
// validated act path. Nothing here is a second shell or a second editor: a
// fixture that draws the construction in the workspace, drags it with
// `attachDrag`, reaches it with the keyboard, and says what changed through the
// projection `semantics.ts` derives.
//
// The scene is the workspace column; the story that mounts it puts the real
// composer over its foot, so the object is seen the way a person sees a focused
// artifact.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Stage, StageCanvas } from '@/lib/blocks/ui'
import type { StageSize } from '@/lib/blocks/ui'
import { Construction } from '@/lib/blocks/sdk/construction'
import {
  CONSTRUCTION_ACTS,
  defineConstructionOperations,
} from '@/lib/blocks/sdk/construction-ops'
import { attachDrag, attachNudge } from '@/lib/blocks/sdk/input'
import type { Drag, Keys } from '@/lib/blocks/sdk/input'
import { MASS_DEFINITION, MASS_MOVE, massMove } from '@/lib/blocks/sdk/mass'
import type { MassState, Point } from '@/lib/blocks/sdk/mass'
import type { SemanticRequest } from '@/lib/blocks/sdk/operations'
import {
  announcements,
  focusAfterLoss,
  projectSemantics,
} from '@/lib/blocks/sdk/semantics'
import type {
  AccessibilityProjection,
  SemanticNode,
} from '@/lib/blocks/sdk/semantics'
import type { ObjectRef } from '@/lib/blocks/sdk/types'
import { MASS_SCENE } from './immersive-artifact'

/** A construction to draw, its operations registered, and its first object. */
export interface RunningConstruction {
  construction: Construction
  /** The object a drag starts on: the first one the scene holds. */
  id: string
}

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

/** Starts the reference construction: two masses, every act they can be given. */
export function startConstruction(): RunningConstruction {
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source: {
      kind: 'document',
      documentId: 'immersive-construction',
      position: '1',
      contentDigest: 'sha256:immersive-construction',
    },
  })
  construction.define(massMove)
  defineConstructionOperations(construction)
  construction.instantiate({
    id: 'mass/a',
    definition: MASS,
    args: { x: -2, y: 0 },
  })
  construction.instantiate({
    id: 'mass/b',
    definition: MASS,
    args: { x: 2, y: 1 },
  })
  construction.relate({
    kind: 'signal-connection',
    id: 'wire/1',
    from: { object: { id: 'mass/a', definition: MASS }, port: 'position' },
    to: { object: { id: 'mass/b', definition: MASS }, port: 'target' },
  })
  return { construction, id: 'mass/a' }
}

/** A projection that follows the scene, and the announcement the last edit made. */
function useProjected(construction: Construction): {
  projection: AccessibilityProjection
  announcement: string
} {
  // Every accepted edit, undo and relationship change tells the scene's
  // subscribers; the projection is taken again from it, never built here.
  const [version, setVersion] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const last = useRef<AccessibilityProjection>(projectSemantics(construction))
  useEffect(() => {
    const stop = construction.subscribe(() => setVersion((held) => held + 1))
    return stop
  }, [construction])
  const projection = useMemo(() => {
    // `version` is what says the scene moved; the projection is taken again
    // from the construction, never patched here.
    void version
    return projectSemantics(construction, { label: 'Two masses' })
  }, [construction, version])
  useEffect(() => {
    const said = announcements(last.current, projection)
    if (said.length > 0) setAnnouncement(said.map((one) => one.text).join('. '))
    last.current = projection
  }, [projection])
  return { projection, announcement }
}

/** The reference to one object as the scene holds it. */
const refOf = (construction: Construction, id: string): ObjectRef => {
  const instance = construction.object(id)
  if (!instance) throw new Error(`there is no object ${id}`)
  return { id: instance.id, definition: instance.definition }
}

/** One call, from whichever surface asked for it. */
const call = <TArgs,>(
  target: ObjectRef,
  args: TArgs,
  entry: SemanticRequest<TArgs>['entry'],
): SemanticRequest<TArgs> => ({ target, args, entry })

export interface ConstructionSceneProps {
  scene: RunningConstruction
  className?: string
}

/**
 * The construction as the workspace draws it: the stage the mass is dragged on,
 * the accessible objects beside it, and the acts a person can reach without a
 * pointer.
 */
export function ConstructionScene({
  scene,
  className,
}: ConstructionSceneProps) {
  const { construction } = scene
  const { projection, announcement } = useProjected(construction)
  const [selected, setSelected] = useState<string>(scene.id)
  const [focused, setFocused] = useState<string | undefined>(undefined)
  // The surface the pointer is taken on is the canvas the Stage draws into; it
  // is found by its element, since the Stage owns the canvas it renders.
  const surface = useRef<HTMLDivElement>(null)
  const objects = construction.objects()

  const paint = useCallback(
    (context: CanvasRenderingContext2D, size: StageSize) => {
      context.clearRect(0, 0, size.width, size.height)
      const box = { width: size.width, height: size.height }
      for (const instance of construction.objects()) {
        const drawn = MASS_SCENE.drawn(instance.state as MassState, box)
        context.beginPath()
        context.arc(drawn.cx, drawn.cy, drawn.r, 0, Math.PI * 2)
        context.fillStyle =
          instance.id === selected ? 'var(--ink, #111)' : 'var(--ink-muted)'
        context.fill()
        context.fillStyle = 'currentColor'
        context.font = '12px system-ui'
        context.fillText(instance.id, drawn.cx + drawn.r + 6, drawn.cy + 4)
      }
    },
    // The picture is the objects as they stand, and which one is picked; the
    // Stage paints after every commit, so an edit is drawn at its boundary.
    [construction, selected],
  )

  // One drag per object, on the same surface: each starts only where its own
  // hit test passes, so a press on one mass never grabs another.
  useEffect(() => {
    const element = surface.current?.querySelector<HTMLElement>('canvas')
    if (!element) return
    const drags: Array<Drag> = construction.objects().map((instance) =>
      attachDrag<Point>({
        construction,
        operation: MASS_MOVE,
        target: instance.id,
        surface: element,
        toArgs: (pointer, where) => MASS_SCENE.toArgs(pointer, where.box),
        grab: (at, state) => MASS_SCENE.grab(state as MassState, at),
      }),
    )
    return () => {
      for (const drag of drags) drag.stop()
    }
  }, [construction, objects.length])

  // The arrow keys belong to whichever object has focus: they are bound while
  // it does, so nothing typed into the composer is ever a move.
  useEffect(() => {
    if (!focused || !construction.object(focused)) return
    const keys: Keys = attachNudge({
      construction,
      operation: MASS_MOVE,
      target: focused,
      step: MASS_SCENE.step,
      coarse: MASS_SCENE.coarse,
      argsFor: (state, delta) => {
        const position = (state as MassState).position
        return { x: position.x + delta.x, y: position.y + delta.y }
      },
    })
    return () => keys.stop()
  }, [construction, focused])

  const act = async (name: string, args: unknown) => {
    const target = refOf(construction, selected)
    await construction.dispatch(name, call(target, args, 'keyboard'))
  }

  const remove = async () => {
    await act(CONSTRUCTION_ACTS.delete, {})
    // Focus was on what is no longer there: it goes to what survives.
    const gone = projection.objects.find((node) => node.id === selected)
    const now = projectSemantics(construction, { label: 'Two masses' })
    const where = focusAfterLoss({
      was: projection,
      now,
      lost: [selected],
    })
    const next = now.objects.find(
      (node) => node.id !== selected && node.focus.tabIndex >= 0,
    )
    setSelected(next?.id ?? selected)
    setFocused(undefined)
    if (gone) document.getElementById(where.domId)?.focus()
  }

  return (
    <div
      data-construction=""
      className={className}
      // A scene covers the conversation it took the workspace from: the
      // surface is the page's own background, and what is drawn is on it.
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: 'var(--background, Canvas)',
      }}
    >
      <Stage aspect="16 / 9" style={{ width: '100%', height: '100%' }}>
        <div ref={surface} style={{ width: '100%', height: '100%' }}>
          <StageCanvas
            aria-hidden
            data-construction-surface=""
            paint={paint}
            style={{ display: 'block', width: '100%', height: '100%' }}
          />
        </div>
      </Stage>
      {/* What the scene is, to a person who cannot see the picture. It is the
          projection's own nodes, with the projection's own roles and words. */}
      <ul
        data-construction-objects=""
        aria-label={projection.root.label}
        style={{
          position: 'absolute',
          left: 12,
          bottom: 12,
          listStyle: 'none',
        }}
      >
        {projection.objects.map((node) => (
          <ObjectItem
            key={node.id}
            node={node}
            selected={node.id === selected}
            onPick={() => setSelected(node.id)}
            onFocus={() => setFocused(node.id)}
            onBlur={() => setFocused(undefined)}
          />
        ))}
      </ul>
      <div
        data-construction-acts=""
        style={{
          position: 'absolute',
          right: 12,
          top: 12,
          display: 'flex',
          gap: 6,
        }}
      >
        <button
          type="button"
          onClick={() =>
            void construction.dispatch(
              CONSTRUCTION_ACTS.create,
              call(
                { id: `mass/${objects.length + 1}`, definition: MASS },
                { x: 0, y: -3 },
                'keyboard',
              ),
            )
          }
        >
          Add a mass
        </button>
        <button
          type="button"
          onClick={() =>
            void construction.dispatch(
              CONSTRUCTION_ACTS.duplicate,
              call(
                { id: `mass/${objects.length + 1}`, definition: MASS },
                { from: refOf(construction, selected) },
                'keyboard',
              ),
            )
          }
        >
          Duplicate
        </button>
        <button type="button" onClick={() => void remove()}>
          Delete
        </button>
        <button type="button" onClick={() => construction.undo()}>
          Undo
        </button>
      </div>
      {/* The scene says what changed, once, at the edit boundary. */}
      <p
        data-construction-live=""
        role="status"
        aria-live="polite"
        style={{ position: 'absolute', left: 12, top: 12, margin: 0 }}
      >
        {announcement}
      </p>
    </div>
  )
}

/** One object, as the projection describes it and as a person reaches it. */
function ObjectItem({
  node,
  selected,
  onPick,
  onFocus,
  onBlur,
}: {
  node: SemanticNode
  selected: boolean
  onPick: () => void
  onFocus: () => void
  onBlur: () => void
}) {
  return (
    <li>
      <div
        id={node.focus.domId}
        data-object-id={node.id}
        data-motion={node.motion}
        role={node.role}
        aria-roledescription={node.roleDescription}
        aria-label={node.label}
        aria-valuetext={node.value}
        aria-pressed={selected}
        tabIndex={node.focus.tabIndex}
        onFocus={onFocus}
        onBlur={onBlur}
        onPointerDown={onPick}
        style={{ outline: selected ? '2px solid currentColor' : undefined }}
      >
        {node.label}: {node.value}
      </div>
    </li>
  )
}

/** The acts this fixture offers, for a test or a story to name. */
export const CONSTRUCTION_FIXTURE_ACTS = CONSTRUCTION_ACTS
