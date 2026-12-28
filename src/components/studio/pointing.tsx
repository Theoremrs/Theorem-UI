// SOURCING: the platform's pointer events over an overlay. The view under it is
// `inert` while pointing, so a pick can never press, focus or type into what is
// picked, and the layers are found by where they are rather than by hit testing.
// The list beside it is the same choice for a keyboard and a screen reader.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { usePicks } from '@/lib/studio/picks'
import type { Pick, PickPlace } from '@/lib/studio/picks'
import type { PlanNode, RenderPlan } from '@/lib/studio/plan'
import { cn } from '@/lib/utils'
import { LAYER_ATTRIBUTE } from './region'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** A drag shorter than this is a click that moved a little. */
const DRAG = 6

const layersIn = (view: HTMLElement) =>
  [...view.querySelectorAll<HTMLElement>(`[${LAYER_ATTRIBUTE}]`)].map((element) => ({
    id: element.getAttribute(LAYER_ATTRIBUTE)!,
    rect: element.getBoundingClientRect(),
  }))

/** Where each layer is in the view, in the view's own pixels. Zoom and scroll cancel out. */
function measure(view: HTMLElement): Map<string, Box> {
  const from = view.getBoundingClientRect()
  const scale = view.offsetWidth ? from.width / view.offsetWidth : 1
  return new Map(
    layersIn(view).map(({ id, rect }) => [
      id,
      {
        x: (rect.left - from.left) / scale,
        y: (rect.top - from.top) / scale,
        width: rect.width / scale,
        height: rect.height / scale,
      },
    ]),
  )
}

const holds = (box: Box, x: number, y: number) =>
  x >= box.x && y >= box.y && x <= box.x + box.width && y <= box.y + box.height

const meets = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** The pixels between two boxes along each axis; 0 where they overlap. */
export function distance(a: Box, b: Box) {
  const gap = (from: number, size: number, to: number, other: number) =>
    Math.max(0, Math.round(Math.max(to - (from + size), from - (to + other))))
  return { across: gap(a.x, a.width, b.x, b.width), down: gap(a.y, a.height, b.y, b.height) }
}

/** The things a person can point at in a plan, in reading order, under the names on screen. */
export function pointable(plan: RenderPlan) {
  const labels = new Map<string, string>()
  const found: Array<{ layer: string; control?: string; label: string }> = []
  const name = (node: PlanNode) => {
    if (node.kind === 'text' && node.labels) labels.set(node.labels, node.text)
    if (node.kind === 'stack') node.children.forEach(name)
  }
  const walk = (node: PlanNode) => {
    if (node.kind === 'control')
      found.push({
        layer: node.id,
        control: node.control,
        label: labels.get(node.control) ?? (node.text || node.control),
      })
    // A control and the words beside it are two things; they are not called one.
    if (node.kind === 'text')
      found.push({
        layer: node.id,
        label: node.labels ? `${node.text || node.labels} label` : node.text || 'Text',
      })
    if (node.kind === 'stack') node.children.forEach(walk)
  }
  name(plan.root)
  walk(plan.root)
  return found
}

const layerOf = (place: PickPlace, plan: RenderPlan): string | undefined =>
  place.kind === 'layer'
    ? place.layer
    : place.kind === 'control'
      ? pointable(plan).find(({ control }) => control === place.control)?.layer
      : undefined

/** Watches a view's layout. A scroll moves the overlay with it, so only size matters. */
function useBoxes(view: RefObject<HTMLElement | null>, active: boolean, plan: RenderPlan) {
  const [seen, setSeen] = useState({ boxes: new Map<string, Box>(), width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = view.current
    if (!element || !active) return
    const read = () =>
      setSeen({
        boxes: measure(element),
        width: element.offsetWidth,
        height: element.offsetHeight,
      })
    read()
    const observer = new ResizeObserver(read)
    observer.observe(element)
    for (const layer of element.querySelectorAll(`[${LAYER_ATTRIBUTE}]`)) observer.observe(layer)
    return () => observer.disconnect()
  }, [view, active, plan])
  return seen
}

export interface PointingProps {
  view: RefObject<HTMLElement | null>
  plan: RenderPlan
  /** Pointing is on: the overlay takes the pointer and the view is inert. */
  active: boolean
  /** The picks of this view that the message names, to mark. */
  picks: ReadonlyArray<Pick>
  onPick: (place: PickPlace, label: string) => void
  onDone: () => void
}

/** The marks over a view, and, while pointing, the surface that takes the pointer. */
export function Pointing({ view, plan, active, picks, onPick, onDone }: PointingProps) {
  const named = usePicks((s) => s.named)
  const lit = usePicks((s) => s.lit)
  const { boxes, ...size } = useBoxes(view, active || picks.length > 0, plan)
  const [over, setOver] = useState<string>()
  const [drag, setDrag] = useState<Box>()
  const from = useRef<{ x: number; y: number } | undefined>(undefined)
  const surface = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!active) return
    const leave = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onDone()
    }
    // Ahead of the page's own Escape, which would close what is under this.
    window.addEventListener('keydown', leave, true)
    return () => window.removeEventListener('keydown', leave, true)
  }, [active, onDone])

  const things = pointable(plan)
  /** The smallest thing under a point: what a person means by pointing at it. */
  const at = useCallback(
    (x: number, y: number) =>
      things
        .flatMap((thing) => {
          const box = boxes.get(thing.layer)
          return box && holds(box, x, y) ? [{ thing, size: box.width * box.height }] : []
        })
        .toSorted((a, b) => a.size - b.size)[0]?.thing,
    [things, boxes],
  )
  const spot = (event: ReactPointerEvent) => {
    const rect = surface.current!.getBoundingClientRect()
    const scale = surface.current!.offsetWidth ? rect.width / surface.current!.offsetWidth : 1
    return { x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale }
  }

  const finish = (event: ReactPointerEvent) => {
    const start = from.current
    from.current = undefined
    setDrag(undefined)
    if (!start) return
    const end = spot(event)
    const box = {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.abs(end.x - start.x),
      height: Math.abs(end.y - start.y),
    }
    if (Math.max(box.width, box.height) < DRAG) {
      const thing = at(end.x, end.y)
      if (thing)
        onPick(
          thing.control ? { kind: 'control', control: thing.control } : { kind: 'layer', layer: thing.layer },
          thing.label,
        )
      return
    }
    const { offsetWidth: width, offsetHeight: height } = surface.current!
    onPick(
      {
        kind: 'area',
        box: { x: box.x / width, y: box.y / height, width: box.width / width, height: box.height / height },
        view: { width, height },
        layers: [...boxes].filter(([, one]) => meets(one, box)).map(([id]) => id).slice(0, 40),
      },
      'Area',
    )
  }

  const last = picks.at(-1)
  const lastBox = last && boxes.get(layerOf(last.place, plan) ?? '')
  const overBox = over === undefined ? undefined : boxes.get(over)
  const apart = active && lastBox && overBox && lastBox !== overBox ? distance(lastBox, overBox) : undefined

  // Nothing to take the pointer and nothing to mark: no box over the view, which a scrolled panel would cut off.
  if (!active && picks.length === 0) return null

  return (
    <div
      ref={surface}
      data-slot="studio-pointing"
      data-active={active || undefined}
      className={cn('absolute inset-0 z-10', active ? 'cursor-crosshair touch-none' : 'pointer-events-none')}
      onPointerDown={(event) => {
        if (!active || event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        from.current = spot(event)
      }}
      onPointerMove={(event) => {
        if (!active) return
        const { x, y } = spot(event)
        setOver(at(x, y)?.layer)
        const start = from.current
        if (start)
          setDrag({
            x: Math.min(start.x, x),
            y: Math.min(start.y, y),
            width: Math.abs(x - start.x),
            height: Math.abs(y - start.y),
          })
      }}
      onPointerLeave={() => setOver(undefined)}
      onPointerCancel={() => {
        from.current = undefined
        setDrag(undefined)
      }}
      onPointerUp={finish}
    >
      {overBox && active && (
        <span aria-hidden className="pointer-events-none absolute rounded-sm outline-2 outline-focus" style={place(overBox)} />
      )}
      {drag && Math.max(drag.width, drag.height) >= DRAG && (
        <span aria-hidden className="pointer-events-none absolute border border-dashed border-focus bg-focus/10" style={place(drag)} />
      )}
      {apart && (
        <span role="status" className="pointer-events-none absolute start-1 bottom-1 rounded-sm bg-ink px-1.5 py-0.5 text-xs text-artifact tabular-nums">
          {apart.across || apart.down ? `${apart.across} px across, ${apart.down} px down` : 'They overlap'}
        </span>
      )}
      {picks.map((pick) => {
        const box =
          pick.place.kind === 'area'
            ? {
                x: pick.place.box.x * size.width,
                y: pick.place.box.y * size.height,
                width: pick.place.box.width * size.width,
                height: pick.place.box.height * size.height,
              }
            : boxes.get(layerOf(pick.place, plan) ?? '')
        if (!box) return null
        return (
          <span
            key={pick.id}
            data-slot="studio-mark"
            data-pick={pick.id}
            className={cn(
              'pointer-events-none absolute rounded-sm outline-2 outline-teal',
              lit === pick.id && 'bg-teal/15 outline-4',
            )}
            style={place(box)}
          >
            <span className="absolute -end-1 -top-3 flex h-5 min-w-5 items-center justify-center rounded-full bg-teal px-1 text-xs font-medium text-artifact tabular-nums">
              {named.indexOf(pick.id) + 1}
            </span>
          </span>
        )
      })}
    </div>
  )
}

const place = ({ x, y, width, height }: Box) => ({ left: x, top: y, width, height })

/** Everything in a view that can be pointed at, as buttons: the same picks without a pointer. */
export function PointList({
  plan,
  nodes = [],
  onPick,
}: {
  plan: RenderPlan
  /** The nodes of the graph beside it, where there is one. */
  nodes?: ReadonlyArray<{ id: string; label: string }>
  onPick: PointingProps['onPick']
}) {
  return (
    <ul aria-label="Point at" className="flex flex-wrap gap-1.5">
      {pointable(plan).map((thing) => (
        <li key={thing.layer}>
          <Button
            size="sm"
            variant="outline"
            className="h-auto min-h-7 max-w-56 pointer-coarse:min-h-11"
            onClick={() =>
              onPick(
                thing.control
                  ? { kind: 'control', control: thing.control }
                  : { kind: 'layer', layer: thing.layer },
                thing.label,
              )
            }
          >
            <span className="truncate">{thing.label}</span>
          </Button>
        </li>
      ))}
      {nodes.map(({ id, label }) => (
        <li key={`node/${id}`}>
          <Button
            size="sm"
            variant="outline"
            className="h-auto min-h-7 max-w-56 pointer-coarse:min-h-11"
            onClick={() => onPick({ kind: 'node', node: id }, label)}
          >
            <span className="truncate">{label} node</span>
          </Button>
        </li>
      ))}
    </ul>
  )
}

