// SOURCING: the 3D model stand (model-stand.tsx) for the solid's place on the ground,
// the part's dossier (part-dossier.tsx) for its parameters, lib/patch/part and
// part-run for the script and its solid, and React's portal for the handles. A part
// on the canvas is an input like any other: at rest its solid stands on the ground and
// nothing else; chosen, its dossier opens flat on the ground under it with its first few
// parameters, and the faces its lengths move carry a handle to drag. Double-clicking a face
// of the solid brings that face's parameters onto the dossier. Nothing here knows a shape.
import { useStoreApi } from '@xyflow/react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { openInCadrs, useCadrsSaves } from '@/lib/patch/cadrs-session'
import { itemName } from '@/lib/patch/kinds'
import { pickPart, useModelSpots } from '@/lib/patch/models'
import { usePatch } from '@/lib/patch/store'
import type { ModelMark, ShownMark } from '@/lib/patch/models'
import { humanName, parameterLabel, partWithValue, unitOf, withPart } from '@/lib/patch/part'
import type { Part } from '@/lib/patch/part'
import { faceKey } from '@/lib/patch/part-compute'
import type { PartHandle } from '@/lib/patch/part-compute'
import type { FeatureList as Features } from '@/lib/patch/part-features'
import { withNewSketch, withSketch } from '@/lib/patch/part-sketch'
import { usePartSolid } from '@/lib/patch/part-run'
import type { Item, JsonValue, Node } from '@/lib/patch/types'
import { cn } from '@/lib/utils'
import { ModelStand } from './model-stand'
import { PartDossier } from './part-dossier'
import type { Live, Panel } from './part-dossier'
import { FeatureList } from './part-feature-list'
import { PartScript } from './part-script'
import { PartSketchEditor } from './part-sketch-editor'

/** The parameters a part's dossier opens with: the first ones its script names. */
const FIRST_SHOWN = 3
/** How long a row brought in by a double-click stays lit with its handle, ms. */
const PICK_LIT = 1200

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

/** The square a solid stands in: a radius that holds still while the part changes a little. */
function useFrame(solid: { bodies: Array<{ min: number[]; max: number[] }> } | undefined) {
  const frame = useRef<number | undefined>(undefined)
  const span = solid ? spanOf(solid) : 0
  if (span > 0) {
    const kept = frame.current
    if (!kept || span > kept * REFRAME_ABOVE || span < kept * REFRAME_BELOW)
      frame.current = span * 1.08
  }
  return frame.current
}

/** What went wrong making the part, where the script says. */
function problemOf(run: ReturnType<typeof usePartSolid>): string | undefined {
  const solid = run.solid
  return run.state === 'failed'
    ? run.message
    : solid?.problem
      ? solid.problem.line
        ? `Line ${solid.problem.line}: ${solid.problem.message}`
        : solid.problem.message
      : undefined
}

/**
 * A part a transformer made, on its result card: its solid stands on the ground as an
 * input's does. Its parameters belong to what it was made from, so it has no dossier.
 */
export function MadePart({
  owner,
  flowId,
  item,
  part,
}: {
  owner: Node
  flowId: string
  item: Item
  part: Part
}) {
  const spotKey = useId()
  const run = usePartSolid(part, flowId)
  const solid = run.solid
  const frame = useFrame(solid)
  const problem = problemOf(run)
  const nothingMade = solid !== undefined && solid.bodies.length === 0
  return (
    <ModelStand
      node={owner}
      flowId={flowId}
      item={item}
      model={{ url: solid?.key ?? '', format: 'part' }}
      items={[item]}
      spotKey={spotKey}
      frame={frame}
      problem={
        nothingMade || (run.state === 'failed' && !solid)
          ? (problem ?? 'The script made nothing')
          : undefined
      }
    />
  )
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
  // Closed by Escape; chosen again, it opens again.
  const [closed, setClosed] = useState(false)
  // The parameters the face last double-clicked answers to, and whether every row shows.
  const [picked, setPicked] = useState<Array<string>>([])
  const [expanded, setExpanded] = useState(false)
  // The features or the script, opened below the rows, and the feature whose form is open.
  const [panel, setPanel] = useState<Panel>(null)
  const [openFeature, setOpenFeature] = useState<number | null>(null)
  // While a feature's value is dragged or the script is being typed, the part follows it.
  const [liveScript, setLiveScript] = useState<string | null>(null)
  // The drawn sketch open in the dossier, and the sketch while a point of it is dragged.
  const [sketchName, setSketchName] = useState<string | null>(null)
  const [liveSketch, setLiveSketch] = useState<JsonValue | null>(null)
  useEffect(() => {
    if (selected) return
    setClosed(false)
    setPicked([])
    setExpanded(false)
    setPanel(null)
    setOpenFeature(null)
    setLiveScript(null)
    setSketchName(null)
    setLiveSketch(null)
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
  const shownPart = useMemo(() => {
    const drawn =
      liveSketch !== null && sketchName ? withSketch(part, sketchName, liveSketch) : part
    const scripted = liveScript === null ? drawn : { ...drawn, script: liveScript }
    return live ? partWithValue(scripted, live.name, live.value) : scripted
  }, [part, live, liveScript, liveSketch, sketchName])
  const run = usePartSolid(shownPart, node.id)
  const solid = run.solid
  // The features read from the part's own script: a form writes into that text, so it
  // keeps them while a value it sets is being dragged.
  const features = useRef<{ script: string; list: Features } | undefined>(undefined)
  if (solid?.features && liveScript === null) features.current = { script: part.script, list: solid.features }
  const readFeatures = features.current?.script === part.script ? features.current.list : undefined

  // The square stands for a radius that holds still while the part changes a little,
  // so a part made larger is drawn larger.
  const frame = useFrame(solid)

  // Double-clicking a face of the solid, anywhere it is drawn on this canvas, chooses the
  // part and brings that face's parameters onto its dossier.
  const flow = useStoreApi()
  const firstShown = part.parameters.slice(0, FIRST_SHOWN).map((p) => p.name)
  const latest = useRef({ solid, selected, firstShown })
  latest.current = { solid, selected, firstShown }
  useEffect(() => {
    let unlight: ReturnType<typeof setTimeout> | undefined
    const pick = (event: MouseEvent) => {
      const { solid: now, selected: chosen } = latest.current
      const target = event.target as Element | null
      const canvas = flow.getState().domNode
      if (!now?.bodies.length || !target || !canvas?.contains(target)) return
      if (target.closest('input, textarea, button, [contenteditable], .td-part')) return
      const hit = pickPart(spotKey, event.clientX, event.clientY)
      const face = hit && now.bodies[hit.body]?.triangleFaces[hit.triangle]
      if (!hit || face === undefined) return
      // The canvas would zoom on a double-click; this one was for the part.
      event.preventDefault()
      event.stopPropagation()
      const names = now.owners[faceKey(hit.body, face)] ?? []
      setPicked(names)
      setExpanded(false)
      setClosed(false)
      if (!chosen) flow.getState().addSelectedNodes([node.id])
      // Light the row the pick brought in, or the first it names when all were there.
      const first = latest.current.firstShown
      const lit = names.find((name) => !first.includes(name)) ?? names[0] ?? null
      clearTimeout(unlight)
      setHot(lit)
      unlight = setTimeout(() => setHot((was) => (was === lit ? null : was)), PICK_LIT)
    }
    document.addEventListener('dblclick', pick, true)
    return () => {
      document.removeEventListener('dblclick', pick, true)
      clearTimeout(unlight)
    }
  }, [flow, node.id, spotKey])

  const everyRow = expanded || part.parameters.length <= FIRST_SHOWN + 1
  const shown = part.parameters.filter(
    (p, index) =>
      everyRow || index < FIRST_SHOWN || picked.includes(p.name) || live?.name === p.name,
  )

  const handles = solid?.handles
  const bodies = solid?.bodies
  const marks = useMemo<ReadonlyArray<ModelMark> | undefined>(() => {
    if (!selected || !bodies?.length) return undefined
    return (handles ?? []).map((handle) => ({
      id: handle.name,
      at: handle.at,
      dir: handle.dir,
    }))
  }, [bodies, handles, selected])

  const commit = (name: string, value: JsonValue) => {
    if (typeof value !== 'number' && typeof value !== 'boolean') return
    const next = withPart(item, partWithValue(part, name, value))
    onChange(items.map((held) => (held === item ? next : held)))
  }
  const commitScript = (script: string) => {
    setLiveScript(null)
    if (script === part.script) return
    const next = withPart(item, { ...part, script })
    onChange(items.map((held) => (held === item ? next : held)))
  }
  const commitPart = (next: Part) => {
    const held = withPart(item, next)
    onChange(items.map((was) => (was === item ? held : was)))
  }
  // The CADrs app's saves land on the part as the canvas holds it when they arrive.
  const held = useRef({ item, items, part, onChange })
  useEffect(() => {
    held.current = { item, items, part, onChange }
  })
  // A canvas's node ids are its own: the CADrs window belongs to this canvas's node.
  const patchId = usePatch((state) => state.patchId)
  const cadrsKey = `${patchId ?? ''}/${node.id}`
  useCadrsSaves(cadrsKey, part, (cadrs) => {
    const now = held.current
    const next = withPart(now.item, { ...now.part, cadrs })
    now.onChange(now.items.map((was) => (was === now.item ? next : was)))
  })
  const commitSketch = (name: string, sketch: JsonValue) => {
    setLiveSketch(null)
    commitPart(withSketch(part, name, sketch))
  }
  const addSketch = () => {
    const next = withNewSketch(part)
    const made = next.sketches![next.sketches!.length - 1]!.name
    commitPart(next)
    setSketchName(made)
    setPanel('sketch')
  }
  // A parameter named in a feature's form, brought onto the dossier and lit.
  const bring = (name: string) => {
    setPicked((was) => (was.includes(name) ? was : [...was, name]))
    setHot(name)
    setTimeout(() => setHot((was) => (was === name ? null : was)), PICK_LIT)
  }
  const labelOf = (name: string) => {
    const parameter = part.parameters.find((p) => p.name === name)
    return parameter?.label ?? humanName(name)
  }

  const problem = problemOf(run)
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
        frame={frame}
        marks={marks}
        problem={
          nothingMade || (run.state === 'failed' && !solid)
            ? (problem ?? 'The script made nothing')
            : undefined
        }
      />
      {selected && !closed && (
        <PartDossier
          shown={shown}
          more={part.parameters.length - shown.length}
          expanded={expanded}
          onExpand={setExpanded}
          solid={solid}
          problem={nothingMade ? undefined : problem}
          live={live}
          hot={hot}
          onHot={setHot}
          onLive={setLive}
          onCommit={(name, value) => commit(name, value)}
          onClose={() => setClosed(true)}
          panel={panel}
          onPanel={setPanel}
          onCadrs={() =>
            openInCadrs(
              cadrsKey,
              part,
              typeof item.meta?.name === 'string' || !node.label ? itemName(item) : node.label,
            )
          }
        >
          {panel === 'features' && readFeatures && (
            <FeatureList
              features={readFeatures.features}
              script={part.script}
              labelOf={labelOf}
              open={openFeature}
              onOpen={setOpenFeature}
              onLive={setLiveScript}
              onCommit={commitScript}
              onBring={bring}
              sketches={(part.sketches ?? []).map((s) => s.name)}
              onEditSketch={(name) => {
                setSketchName(name)
                setPanel('sketch')
              }}
              onAddSketch={addSketch}
            />
          )}
          {panel === 'sketch' && sketchName && (
            <PartSketchEditor
              key={sketchName}
              part={part}
              name={sketchName}
              onLive={setLiveSketch}
              onCommit={(sketch) => commitSketch(sketchName, sketch)}
            />
          )}
          {panel === 'script' && (
            <PartScript
              script={part.script}
              line={solid?.problem?.line ?? undefined}
              onLive={setLiveScript}
              onCommit={commitScript}
            />
          )}
        </PartDossier>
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
