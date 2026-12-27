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
import '@astryxdesign/core/astryx.css'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { Switch } from '@astryxdesign/core/Switch'
import { Text } from '@astryxdesign/core/Text'
import { useEffect, useRef } from 'react'
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react'
import { humanName, stepOf, unitOf } from '@/lib/patch/part'
import type { PartParameter } from '@/lib/patch/part'
import type { PartSolid } from '@/lib/patch/part-compute'

/** Pixels of drag per step when scrubbing a value by its name. */
const PIXELS_PER_STEP = 3

export type Live = { name: string; value: number } | null

/** What opens below the rows: the part's features, the script, or a drawn sketch. */
export type Panel = 'features' | 'script' | 'sketch' | null

/** Edit commit scope distinguishing local override, branch fork, and published motif revision (SD-03 / AT-09). */
export type PartEditScope = 'instance_override' | 'new_branch' | 'motif_revision'

/** Pre-commit impact summary shown before committing a parameter change. */
export type PartImpactSummary = {
  affectedClaims: ReadonlyArray<string>
  validCachedViews: number
  staleRenders: ReadonlyArray<string>
  estimatedCostLabel?: string
}

const EDIT_SCOPES: ReadonlyArray<{ id: PartEditScope; label: string }> = [
  { id: 'instance_override', label: 'Instance override' },
  { id: 'new_branch', label: 'New branch' },
  { id: 'motif_revision', label: 'Published motif revision' },
]

const PANELS: Array<[Exclude<Panel, null>, string]> = [
  ['features', 'Features'],
  ['script', 'Script'],
]

const quiet =
  'rounded-sm px-1 text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus aria-pressed:text-ink'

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
  panel,
  onPanel,
  impactSummary,
  editScope = 'instance_override',
  onEditScopeChange,
  children,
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
  panel: Panel
  onPanel: (next: Panel) => void
  /** Optional pre-commit impact summary (affected claims, valid cached views, stale renders). */
  impactSummary?: PartImpactSummary
  /** Selected commit scope: instance override, new branch, or published motif revision. */
  editScope?: PartEditScope
  onEditScopeChange?: (scope: PartEditScope) => void
  /** The open panel. */
  children?: ReactNode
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
      // The script and a sketch are worked at a code editor's width, wider than the solid's.
      data-wide={panel === 'script' || panel === 'sketch' || undefined}
      className="td-part nodrag nopan grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5 data-[wide]:relative data-[wide]:z-10 data-[wide]:w-[34rem]"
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
      <div className="col-span-2 -mx-1 flex items-center gap-1">
        {(more > 0 || expanded) && (
          <button
            type="button"
            data-slot="part-more"
            aria-expanded={expanded}
            className={quiet}
            onClick={() => onExpand(!expanded)}
          >
            <Text size="xsm" color="inherit">{expanded ? 'Fewer' : `${more} more`}</Text>
          </button>
        )}
        <span className="ms-auto flex gap-1">
          {PANELS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-slot={`part-${id}`}
              aria-pressed={panel === id || (id === 'features' && panel === 'sketch')}
              className={quiet}
              onClick={() => onPanel(panel === id ? null : id)}
            >
              <Text size="xsm" color="inherit">{label}</Text>
            </button>
          ))}
        </span>
      </div>
      {children}
      {(impactSummary || onEditScopeChange) && (
        <div
          data-slot="part-impact-summary"
          className="col-span-2 mt-1.5 flex flex-col gap-1.5 border-t border-separator pt-2 text-xs"
        >
          {onEditScopeChange && (
            <div className="flex flex-col gap-1">
              <span className="font-medium text-ink-muted">Commit scope</span>
              <div
                role="radiogroup"
                aria-label="Parameter edit scope"
                className="flex flex-wrap gap-1"
              >
                {EDIT_SCOPES.map((scope) => {
                  const checked = editScope === scope.id
                  return (
                    <button
                      key={scope.id}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      onClick={() => onEditScopeChange(scope.id)}
                      className={
                        checked
                          ? 'min-h-9 rounded-md border border-focus bg-raised px-2 py-1 text-xs font-medium text-ink focus-visible:outline-2 focus-visible:outline-focus'
                          : 'min-h-9 rounded-md border border-separator bg-sheet px-2 py-1 text-xs text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus'
                      }
                    >
                      {scope.label}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          {impactSummary && (
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 tabular-nums">
              <dt className="text-ink-muted">Affected claims</dt>
              <dd className="m-0 text-end font-mono text-ink">
                {impactSummary.affectedClaims.length > 0
                  ? impactSummary.affectedClaims.join(', ')
                  : 'None'}
              </dd>
              <dt className="text-ink-muted">Valid cached views</dt>
              <dd className="m-0 text-end font-mono text-ink">
                {impactSummary.validCachedViews}
              </dd>
              <dt className="text-ink-muted">Stale renders</dt>
              <dd className="m-0 text-end font-mono text-ink">
                {impactSummary.staleRenders.length > 0
                  ? `${impactSummary.staleRenders.length} (${impactSummary.staleRenders.join(', ')})`
                  : '0'}
              </dd>
              {impactSummary.estimatedCostLabel && (
                <>
                  <dt className="text-ink-muted">Refresh estimate</dt>
                  <dd className="m-0 text-end font-mono text-ink">
                    {impactSummary.estimatedCostLabel}
                  </dd>
                </>
              )}
            </dl>
          )}
        </div>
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

/**
 * Dragging a value's name sideways sets it, a step every few pixels, ten with Shift: the
 * value follows the hand through `onLive` and is set once, when let go.
 */
export function useScrub({
  value,
  step,
  bounded,
  onLive,
  onCommit,
}: {
  value: number
  step: number
  bounded: (next: number) => number
  onLive: (next: number | null) => void
  onCommit: (next: number) => void
}) {
  const held = useRef<{ x: number; from: number; to: number } | null>(null)
  const drop = (event: PointerEvent<HTMLSpanElement>) => {
    const was = held.current
    if (!was) return
    held.current = null
    event.currentTarget.releasePointerCapture(event.pointerId)
    if (was.to !== was.from) onCommit(was.to)
    onLive(null)
  }
  return {
    onPointerDown: (event: PointerEvent<HTMLSpanElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      held.current = { x: event.clientX, from: value, to: value }
    },
    onPointerMove: (event: PointerEvent<HTMLSpanElement>) => {
      const was = held.current
      if (!was) return
      const steps = Math.round((event.clientX - was.x) / PIXELS_PER_STEP)
      const next = Number(bounded(was.from + steps * step * (event.shiftKey ? 10 : 1)).toFixed(6))
      if (next === was.to) return
      was.to = next
      onLive(next)
    },
    onPointerUp: drop,
    onPointerCancel: drop,
  }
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
  const bounded = (next: number) =>
    Math.min(parameter.max ?? Infinity, Math.max(parameter.min ?? -Infinity, next))
  const scrub = useScrub({
    value: typeof value === 'number' ? value : 0,
    step,
    bounded,
    onLive: (next) => onLive(next === null ? null : { name: parameter.name, value: next }),
    onCommit: (next) => onCommit(parameter.name, next),
  })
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


  return (
    <div className="contents" {...point}>
      <span
        data-slot="part-scrub"
        data-hot={hot || undefined}
        aria-hidden
        className="cursor-ew-resize select-none rounded-sm px-1 -mx-1 data-[hot]:bg-focus/15"
        style={{ touchAction: 'none' }}
        {...scrub}
      >
        <span data-cdf-role="body" className={hot ? 'text-md text-ink' : 'text-md text-ink-muted'}>
          {name}
        </span>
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
