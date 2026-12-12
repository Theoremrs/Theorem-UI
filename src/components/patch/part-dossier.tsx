// SOURCING: Astryx's NumberInput types, steps (arrows, wheel) and bounds each value,
// Switch holds a yes/no, Text sets the type. The tile is the canvas's own (.td-part, in
// network.css): the dossier lies flat on the ground under the solid, as the node does.
// Hand-rolled: scrubbing a value by dragging its name, which NumberInput does not do;
// it is the field gesture of 3D and CAD tools.
//
// A part chosen on the canvas opens its dossier under the solid: its first few parameters
// as rows, the ones a face double-clicked on the solid answers to, the rest on asking,
// then what the solid measures. Rows and the handles on the solid answer each other:
// pointing at one lights the other.
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { Switch } from '@astryxdesign/core/Switch'
import { Text } from '@astryxdesign/core/Text'
import { useEffect, useRef } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { humanName, stepOf, unitOf } from '@/lib/patch/part'
import type { PartParameter } from '@/lib/patch/part'
import type { PartSolid } from '@/lib/patch/part-compute'

/** Pixels of drag per step when scrubbing a value by its name. */
const PIXELS_PER_STEP = 3

export type Live = { name: string; value: number } | null

const formatted = (value: number) =>
  Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100)

/** What the solid measures: its volume, and its size along each axis. */
function measures(solid: PartSolid | undefined) {
  if (!solid?.bodies.length) return undefined
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  let volume = 0
  for (const body of solid.bodies) {
    volume += body.volume
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis]!, body.min[axis]!)
      max[axis] = Math.max(max[axis]!, body.max[axis]!)
    }
  }
  const size = min.map((low, axis) => formatted(max[axis]! - low)).join(' × ')
  const shown =
    volume >= 1000
      ? `${(volume / 1000).toFixed(1)} cm³`
      : `${formatted(volume)} mm³`
  return { volume: shown, size: `${size} mm` }
}

export function PartDossier({
  shown,
  more,
  expanded,
  onExpand,
  solid,
  problem,
  live,
  hot,
  onHot,
  onLive,
  onCommit,
  onClose,
}: {
  /** The parameters given a row, in the part's order. */
  shown: Array<PartParameter>
  /** How many more the part has. */
  more: number
  expanded: boolean
  onExpand: (next: boolean) => void
  solid: PartSolid | undefined
  problem: string | undefined
  live: Live
  hot: string | null
  onHot: (name: string | null) => void
  onLive: (next: Live) => void
  onCommit: (name: string, value: number | boolean) => void
  onClose: () => void
}) {
  // Closed under the pointer, a row never hears it leave: let its handle go dark too.
  useEffect(() => () => onHot(null), [onHot])
  const readout = measures(solid)
  return (
    <div
      data-slot="part-dossier"
      role="group"
      aria-label="Parameters"
      // The canvas leaves presses inside alone: no node drag, no pan.
      className="td-part nodrag nopan grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.stopPropagation()
        onClose()
      }}
    >
      {problem && (
        <p role="alert" className="col-span-2 m-0" style={{ color: 'var(--color-error-ink)' }}>
          <Text size="sm" color="inherit">{problem}</Text>
        </p>
      )}
      {shown.map((parameter) => (
        <Row
          key={parameter.name}
          parameter={parameter}
          value={live?.name === parameter.name ? live.value : parameter.value}
          hot={hot === parameter.name}
          onHot={onHot}
          onLive={onLive}
          onCommit={onCommit}
        />
      ))}
      {(more > 0 || expanded) && (
        <button
          type="button"
          data-slot="part-more"
          aria-expanded={expanded}
          className="col-span-2 -mx-1 justify-self-start rounded-sm px-1 text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
          onClick={() => onExpand(!expanded)}
        >
          <Text size="xsm" color="inherit">{expanded ? 'Fewer' : `${more} more`}</Text>
        </button>
      )}
      {readout && (
        <dl className="col-span-2 m-0 mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 border-t border-separator pt-1.5">
          <dt><Text size="xsm" color="secondary">Volume</Text></dt>
          <dd className="m-0 text-end"><Text size="xsm" hasTabularNumbers>{readout.volume}</Text></dd>
          <dt><Text size="xsm" color="secondary">Size</Text></dt>
          <dd className="m-0 text-end"><Text size="xsm" hasTabularNumbers>{readout.size}</Text></dd>
        </dl>
      )}
    </div>
  )
}

function Row({
  parameter,
  value,
  hot,
  onHot,
  onLive,
  onCommit,
}: {
  parameter: PartParameter
  value: number | boolean
  hot: boolean
  onHot: (name: string | null) => void
  onLive: (next: Live) => void
  onCommit: (name: string, value: number | boolean) => void
}) {
  const name = parameter.label ?? humanName(parameter.name)
  const unit = unitOf(parameter)
  const step = stepOf(parameter) ?? 1
  const scrub = useRef<{ x: number; from: number; to: number } | null>(null)
  const point = {
    onPointerEnter: () => onHot(parameter.name),
    onPointerLeave: () => onHot(null),
  }

  if (parameter.kind === 'boolean' || typeof value === 'boolean')
    return (
      <div className="col-span-2 flex items-center justify-between" {...point}>
        <Text size="sm" color="secondary">{name}</Text>
        <Switch
          label={name}
          isLabelHidden
          value={value === true}
          onChange={(next: boolean) => onCommit(parameter.name, next)}
        />
      </div>
    )

  const bounded = (next: number) =>
    Math.min(parameter.max ?? Infinity, Math.max(parameter.min ?? -Infinity, next))
  const grab = (event: PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    scrub.current = { x: event.clientX, from: value, to: value }
  }
  const drag = (event: PointerEvent<HTMLSpanElement>) => {
    const held = scrub.current
    if (!held) return
    const steps = Math.round((event.clientX - held.x) / PIXELS_PER_STEP)
    held.to = bounded(held.from + steps * step * (event.shiftKey ? 10 : 1))
    onLive({ name: parameter.name, value: held.to })
  }
  const drop = (event: PointerEvent<HTMLSpanElement>) => {
    const held = scrub.current
    if (!held) return
    scrub.current = null
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    if (held.to !== held.from) onCommit(parameter.name, held.to)
    onLive(null)
  }

  return (
    <div className="contents" {...point}>
      <span
        data-slot="part-scrub"
        data-hot={hot || undefined}
        aria-hidden
        className="cursor-ew-resize select-none rounded-sm px-1 -mx-1 data-[hot]:bg-focus/15"
        style={{ touchAction: 'none' }}
        onPointerDown={grab}
        onPointerMove={drag}
        onPointerUp={drop}
        onPointerCancel={drop}
      >
        <Text size="sm" color={hot ? 'primary' : 'secondary'}>{name}</Text>
      </span>
      <NumberInput
        label={name}
        isLabelHidden
        size="sm"
        width={104}
        value={value}
        min={parameter.min}
        max={parameter.max}
        step={step}
        units={unit === '°' ? '°' : unit}
        // Shift with an arrow takes ten steps, as Shift does while scrubbing.
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (!event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
          if (event.altKey || event.ctrlKey || event.metaKey || typeof value !== 'number') return
          event.preventDefault()
          const next = bounded(value + (event.key === 'ArrowUp' ? 10 : -10) * step)
          if (next !== value) onCommit(parameter.name, next)
        }}
        onChange={(next: number | null) => {
          if (typeof next === 'number' && next !== parameter.value)
            onCommit(parameter.name, next)
        }}
      />
    </div>
  )
}
