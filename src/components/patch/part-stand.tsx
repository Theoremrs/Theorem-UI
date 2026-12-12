// SOURCING: the 3D model stand (model-stand.tsx) for the solid's place on the ground,
// the part's dossier (part-dossier.tsx) for its parameters, lib/patch/part and
// part-run for the script and its solid, and React's portal for the handles. A part
// on the canvas is an input like any other: at rest its solid stands on the ground and
// nothing else; chosen, its dossier opens beside it and the faces its lengths move
// carry a handle to drag. Nothing here knows a shape.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useModelSpots } from '@/lib/patch/models'
import type { ModelMark, ShownMark } from '@/lib/patch/models'
import { parameterLabel, partWithValue, unitOf, withPart } from '@/lib/patch/part'
import type { Part } from '@/lib/patch/part'
import { outlineOf, type PartHandle } from '@/lib/patch/part-compute'
import { usePartSolid } from '@/lib/patch/part-run'
import type { Item, JsonValue, Node } from '@/lib/patch/types'
import { cn } from '@/lib/utils'
import { ModelStand } from './model-stand'
import { OUTLINE_MARK, PartDossier } from './part-dossier'
import type { Live } from './part-dossier'

/** How far a part may grow or shrink before its square is fitted to it again. */
const REFRAME_ABOVE = 1.15
const REFRAME_BELOW = 0.45

/** The radius a solid spans, mm, from its bounds. */
function spanOf(solid: { bodies: Array<{ min: number[]; max: number[] }> }): number {
  let span = 0
  for (const body of solid.bodies)
    span = Math.max(
      span,
      Math.hypot(
        body.max[0]! - body.min[0]!,
        body.max[1]! - body.min[1]!,
        body.max[2]! - body.min[2]!,
      ) / 2,
    )
  return span
}

const roundTo = (value: number, places: number) => {
  const scale = 10 ** places
  return Math.round(value * scale) / scale
}

export function PartStand({
  node,
  item,
  part,
  items,
  selected,
  onChange,
}: {
  node: Node
  item: Item
  part: Part
  items: Array<Item>
  selected: boolean
  onChange: (next: Array<Item>) => void
}) {
  const spotKey = useId()
  // While a handle is held, the part follows the hand; the canvas hears once, at the end.
  const [live, setLive] = useState<Live>(null)
  // The row or handle pointed at, so the other of the two lights up.
  const [hot, setHot] = useState<string | null>(null)
  // Closed by its own button; chosen again, it opens again.
  const [closed, setClosed] = useState(false)
  useEffect(() => {
    if (!selected) setClosed(false)
  }, [selected])
  // Pressed anywhere on its node while the dossier is closed, the part opens it again.
  useEffect(() => {
    if (!selected || !closed) return
    const reopen = (event: globalThis.PointerEvent) => {
      const on = (event.target as Element | null)?.closest('.react-flow__node')
      if (on?.getAttribute('data-id') === node.id) setClosed(false)
    }
    document.addEventListener('pointerdown', reopen, true)
    return () => document.removeEventListener('pointerdown', reopen, true)
  }, [closed, node.id, selected])
  const shownPart = useMemo(
    () => (live ? partWithValue(part, live.name, live.value) : part),
    [part, live],
  )
  const run = usePartSolid(shownPart, node.id)
  const solid = run.solid

  // The square stands for a radius that holds still while the part changes a little,
  // so a part made larger is drawn larger.
  const frame = useRef<number | undefined>(undefined)
  const span = solid ? spanOf(solid) : 0
  if (span > 0) {
    const kept = frame.current
    if (!kept || span > kept * REFRAME_ABOVE || span < kept * REFRAME_BELOW)
      frame.current = span * 1.08
  }

  const handles = solid?.handles
  const bodies = solid?.bodies
  const marks = useMemo<ReadonlyArray<ModelMark> | undefined>(() => {
    if (!selected || !bodies?.length) return undefined
    // The solid's outermost points, for the dossier's bracket and leader.
    const corners: Array<ModelMark> = outlineOf(bodies).map((at, index) => ({
      id: `${OUTLINE_MARK}${index}`,
      at,
      dir: [0, 0, 0],
    }))
    return [
      ...corners,
      ...(handles ?? []).map((handle) => ({
        id: handle.name,
        at: handle.at,
        dir: handle.dir,
      })),
    ]
  }, [bodies, handles, selected])

  const commit = (name: string, value: JsonValue) => {
    if (typeof value !== 'number' && typeof value !== 'boolean') return
    const next = withPart(item, partWithValue(part, name, value))
    onChange(items.map((held) => (held === item ? next : held)))
  }

  const problem =
    run.state === 'failed'
      ? run.message
      : solid?.problem
        ? solid.problem.line
          ? `Line ${solid.problem.line}: ${solid.problem.message}`
          : solid.problem.message
        : undefined
  const nothingMade = solid !== undefined && solid.bodies.length === 0

  return (
    <>
      <ModelStand
        node={node}
        item={item}
        model={{ url: solid?.key ?? '', format: 'part' }}
        items={items}
        onChange={onChange}
        spotKey={spotKey}
        frame={frame.current}
        marks={marks}
        problem={
          nothingMade || (run.state === 'failed' && !solid)
            ? (problem ?? 'The script made nothing')
            : undefined
        }
      />
      {selected && !closed && (
        <PartDossier
          spotKey={spotKey}
          title={node.label ?? 'Part'}
          part={part}
          solid={solid}
          problem={nothingMade ? undefined : problem}
          live={live}
          hot={hot}
          onHot={setHot}
          onLive={setLive}
          onCommit={(name, value) => commit(name, value)}
          onClose={() => setClosed(true)}
        />
      )}
      {marks && handles && (
        <PartHandles
          spotKey={spotKey}
          part={part}
          handles={handles}
          live={live}
          hot={hot}
          onHot={setHot}
          onLive={setLive}
          onCommit={(name, value) => commit(name, value)}
        />
      )}
    </>
  )
}

/** A handle is hidden when its face points at the eye: there is no way to drag it. */
const LEAST_PIXELS_PER_MM = 0.15

function PartHandles({
  spotKey,
  part,
  handles,
  live,
  hot,
  onHot,
  onLive,
  onCommit,
}: {
  spotKey: string
  part: Part
  handles: Array<PartHandle>
  live: Live
  hot: string | null
  onHot: (name: string | null) => void
  onLive: (next: Live) => void
  onCommit: (name: string, value: number) => void
}) {
  const shown = useModelSpots((state) => state.marks[spotKey])
  const held = useRef<{
    name: string
    from: number
    x: number
    y: number
    mark: ShownMark
    rate: number
  } | null>(null)
  if (!shown?.length) return null

  const valueOf = (name: string) => {
    const found = part.parameters.find((p) => p.name === name)?.value
    return typeof found === 'number' ? found : 0
  }
  const follow = (event: PointerEvent<HTMLElement>) => {
    const hold = held.current
    if (!hold) return
    const { dx, dy } = hold.mark
    const along =
      ((event.clientX - hold.x) * dx + (event.clientY - hold.y) * dy) /
      (dx * dx + dy * dy)
    onLive({ name: hold.name, value: hold.from + along / hold.rate })
  }
  const end = (event: PointerEvent<HTMLElement>) => {
    const hold = held.current
    if (!hold) return
    held.current = null
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    if (live && live.name === hold.name && live.value !== hold.from)
      onCommit(hold.name, roundTo(live.value, 2))
    onLive(null)
  }

  return createPortal(
    <div data-slot="part-handles" className="pointer-events-none fixed inset-0 z-50">
      {shown.map((mark) => {
        const handle = handles.find((h) => h.name === mark.id)
        const parameter = part.parameters.find((p) => p.name === mark.id)
        if (!handle || !parameter) return null
        if (Math.hypot(mark.dx, mark.dy) < LEAST_PIXELS_PER_MM) return null
        const label = parameterLabel(parameter)
        const now = live?.name === mark.id ? live.value : valueOf(mark.id)
        const step = (event: KeyboardEvent<HTMLButtonElement>) => {
          const by: Record<string, number> = {
            ArrowUp: 1,
            ArrowRight: 1,
            ArrowDown: -1,
            ArrowLeft: -1,
          }
          const sign = by[event.key]
          if (sign === undefined) return
          event.preventDefault()
          event.stopPropagation()
          onCommit(mark.id, roundTo(now + sign * (event.shiftKey ? 10 : 1), 2))
        }
        const unit = unitOf(parameter)
        return (
          <span
            key={mark.id}
            className="absolute"
            style={{ left: mark.x, top: mark.y }}
          >
            <button
              type="button"
              data-slot="part-handle"
              data-hot={hot === mark.id || undefined}
              aria-label={`${label}: ${roundTo(now, 2)}`}
              onPointerEnter={() => onHot(mark.id)}
              onPointerLeave={() => onHot(null)}
              className={cn(
                'pointer-events-auto absolute size-3 -translate-1/2 cursor-grab rounded-full border-2 border-focus bg-raised shadow-sm transition-transform active:cursor-grabbing data-[hot]:scale-150 data-[hot]:bg-focus',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
              )}
              style={{ touchAction: 'none' }}
              onPointerDown={(event) => {
                if (event.button !== 0) return
                event.stopPropagation()
                event.currentTarget.setPointerCapture(event.pointerId)
                held.current = {
                  name: mark.id,
                  from: valueOf(mark.id),
                  x: event.clientX,
                  y: event.clientY,
                  mark,
                  rate: handle.rate,
                }
              }}
              onPointerMove={follow}
              onPointerUp={end}
              onPointerCancel={end}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && held.current) {
                  held.current = null
                  onLive(null)
                  return
                }
                step(event)
              }}
            />
            {live?.name === mark.id && (
              <span className="td-value pointer-events-none absolute start-3 top-2 whitespace-nowrap rounded-md border border-separator bg-raised px-1.5 py-0.5 text-[11px] text-ink tabular-nums shadow-sm">
                {parameter.label ?? label.replace(/ \(.*\)$/, '')} {roundTo(live.value, 1)}
                {unit === '°' ? '°' : unit ? ` ${unit}` : ''}
              </span>
            )}
          </span>
        )
      })}
    </div>,
    document.body,
  )
}
