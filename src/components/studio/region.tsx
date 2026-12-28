// SOURCING: the app's own controls (ui/slider, ui/button, coss number-field,
// input, select, switch) for every part a person uses, and CSS flexbox for the
// layout a plan carries (lib/studio/plan.ts). Nothing of the OP editor is
// imported: a page runs an interface without it.
import { useId, useMemo, useRef } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useStore } from 'zustand'
import { FramePanel } from '@/components/coss/frame'
import { Input } from '@/components/coss/input'
import { EffectQuotes } from '@/components/program/effect-quotes'
import { MediaImage, PrintImages } from '@/components/program/media-image'
import { RunSettlement } from '@/components/program/run-settlement'
import type { JsonValue } from '@/lib/program/contracts'
import {
  hasUnsettledOutcome,
  mediaValue,
  mixedValue,
} from '@/lib/program/media-contracts'
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from '@/components/coss/number-field'
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from '@/components/coss/select'
import { Switch } from '@/components/coss/switch'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { isNative } from '@/lib/studio/contract'
import type { Control, HostRegion } from '@/lib/studio/contract'
import { nativeValue } from '@/lib/studio/native'
import type { Native } from '@/lib/studio/native'
import type { Paint, PlanNode, RenderPlan, Size, TextStyle } from '@/lib/studio/plan'
import {
  STALE_QUOTE_MESSAGE,
  isApprovalStale,
  isStale,
  shownOutput,
  valueProblems,
} from '@/lib/studio/runner'
import type { Runner, RunnerState } from '@/lib/studio/runner'
import { cn } from '@/lib/utils'
import { Artwork, DRAWINGS_OFF, NativeBar } from './native'

/** What stands on a layer so pointing can find it. It is the design's own id. */
export const LAYER_ATTRIBUTE = 'data-studio-layer'

const paintStyle = ({ fill, stroke, radius, opacity }: Paint): CSSProperties => ({
  ...(fill && { backgroundColor: fill }),
  ...(stroke && { border: `${stroke.width}px solid ${stroke.color}` }),
  ...(radius !== undefined && { borderRadius: radius }),
  ...(opacity !== undefined && { opacity }),
})

const textStyle = ({ size, weight, lineHeight, color, align }: TextStyle): CSSProperties => ({
  // In rem, so a person's own text size still counts.
  ...(size && { fontSize: `${size / 16}rem` }),
  ...(weight && { fontWeight: weight }),
  ...(lineHeight && { lineHeight }),
  ...(color && { color }),
  ...(align && { textAlign: align }),
})

/** `along` is the direction the layer's own parent lays it out in. */
function sizeStyle(
  width: Size,
  height: Size,
  along: 'row' | 'column' | 'placed' | undefined,
): CSSProperties {
  return {
    ...(typeof width === 'number'
      ? { width, maxWidth: '100%' }
      : width === 'fill'
        ? along === 'row'
          ? { flex: '1 1 0', minWidth: 0 }
          : { width: '100%' }
        : { maxWidth: '100%' }),
    ...(typeof height === 'number'
      ? // Words that need more room take it, rather than being cut.
        { minHeight: height }
      : height === 'fill' && along === 'column'
        ? { flex: '1 1 auto' }
        : {}),
  }
}

/** A value as a person reads it. */
function Value({ value, label }: { value: unknown; label?: string }) {
  const mixed = mixedValue(value)
  if (mixed)
    return (
      <div className="flex w-full min-w-0 flex-col gap-1">
        {mixed.title && (
          <span className="truncate text-xs text-ink">
            {mixed.title}
            {mixed.revision !== undefined && `, revision ${mixed.revision}`}
          </span>
        )}
        <PrintImages artifactId={mixed.artifactId} />
      </div>
    )
  const media = mediaValue(value)
  if (media)
    return <MediaImage assetId={media.assetId} alt={media.prompt ?? label ?? 'Generated image'} />
  if (typeof value === 'number')
    return <>{Number.isInteger(value) ? value : Number(value.toPrecision(8))}</>
  if (typeof value === 'string') return <>{value}</>
  if (typeof value === 'boolean') return <>{value ? 'Yes' : 'No'}</>
  return (
    <pre className="max-h-64 overflow-auto font-mono text-xs whitespace-pre-wrap">
      {JSON.stringify(value, null, 2)}
    </pre>
  )
}

function Output({
  control,
  state,
  label,
  style,
}: {
  control: Control
  state: RunnerState
  label: string
  style: CSSProperties
}) {
  const shown = shownOutput(control, state.result)
  const stale = isStale(state)
  return (
    <output
      aria-label={label}
      data-stale={stale || undefined}
      className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 break-words tabular-nums"
      style={style}
    >
      {shown.kind === 'none' && <span className="text-ink-muted">Not run yet</span>}
      {shown.kind === 'missing' && (
        <span className="text-ink-muted">The run left nothing here.</span>
      )}
      {shown.kind === 'summary' && <Value value={shown.summary} label={label} />}
      {shown.kind === 'value' && (
        <span className={cn('min-w-0', (mediaValue(shown.value) || mixedValue(shown.value)) && 'w-full', stale && 'text-ink-muted')}>
          <Value value={shown.value} label={label} />
          {control.unit && ` ${control.unit}`}
        </span>
      )}
      {stale && <span className="text-xs text-ink-muted">From earlier values</span>}
    </output>
  )
}

interface Field {
  control: Control
  id: string
  labelId?: string
  label: string
  value: unknown
  problem?: string
  disabled: boolean
  set: (value: unknown) => void
}

/**
 * How wide a number has to be to be read whole, with its buttons: its widest of
 * now, the least and the most, as the field writes it. A cut number is another number.
 */
const numberWidth = (values: ReadonlyArray<number | null | undefined>) => {
  const widest = Math.max(3, ...values.map((one) => (typeof one === 'number' ? one.toLocaleString().length : 0)))
  return `calc(${Math.min(widest, 14)}ch + 5.75rem)`
}

/** The control for a value: a slider with its number where both ends are known. */
function ValueControl({ control, id, labelId, label, value, problem, disabled, set }: Field) {
  const { kind, limits } = control
  const named = {
    ...(labelId ? { 'aria-labelledby': labelId } : { 'aria-label': label }),
    'aria-invalid': problem ? true : undefined,
    'aria-describedby': problem ? `${id}-problem` : undefined,
  }
  if (kind === 'number') {
    const ranged = limits?.min !== undefined && limits.max !== undefined
    const number = typeof value === 'number' ? value : null
    return (
      <span className="flex min-w-0 flex-1 items-center gap-3">
        {ranged && (
          <Slider
            aria-label={labelId ? undefined : label}
            aria-labelledby={labelId}
            className="flex min-h-7 min-w-16 flex-1 items-center pointer-coarse:min-h-11 [&_[data-slot=slider-thumb]]:size-7"
            value={[number ?? limits.min!]}
            min={limits.min}
            max={limits.max}
            step={limits.step ?? (limits.max! - limits.min! <= 1 ? 0.01 : 1)}
            disabled={disabled}
            onValueChange={(next) => set(Array.isArray(next) ? next[0] : next)}
          />
        )}
        <NumberField
          id={id}
          size="sm"
          className={ranged ? 'w-auto max-w-full shrink-0' : 'min-w-0 flex-1'}
          value={number}
          min={limits?.min}
          max={limits?.max}
          step={limits?.step}
          disabled={disabled}
          onValueChange={set}
        >
          <NumberFieldGroup
            className="pointer-coarse:min-w-36"
            style={ranged ? { width: numberWidth([number, limits.min, limits.max]) } : undefined}
          >
            <NumberFieldDecrement
              aria-label={`Lower ${label}`}
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            />
            <NumberFieldInput
              {...named}
              className="tabular-nums pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            />
            <NumberFieldIncrement
              aria-label={`Raise ${label}`}
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            />
          </NumberFieldGroup>
        </NumberField>
        {control.unit && <span className="shrink-0 text-xs text-ink-muted">{control.unit}</span>}
      </span>
    )
  }
  if (kind === 'boolean')
    return (
      <Switch id={id} {...named} checked={value === true} disabled={disabled} onCheckedChange={set} />
    )
  if (kind === 'point') {
    const [x, y] = Array.isArray(value) ? (value as Array<unknown>) : []
    const at = [x, y].map((one) => (typeof one === 'number' ? one : null))
    return (
      <span role="group" {...named} aria-invalid={undefined} className="flex min-w-0 flex-1 gap-2">
        {(['X', 'Y'] as const).map((axis, i) => (
          <NumberField
            key={axis}
            id={i === 0 ? id : undefined}
            size="sm"
            className="min-w-0 flex-1"
            value={at[i]}
            step={limits?.step}
            disabled={disabled}
            onValueChange={(next) => set(at.map((one, n) => (n === i ? next : one)))}
          >
            <NumberFieldGroup>
              <NumberFieldInput aria-label={`${label} ${axis}`} aria-invalid={problem ? true : undefined} className="tabular-nums pointer-coarse:min-h-11 pointer-coarse:min-w-11" />
            </NumberFieldGroup>
          </NumberField>
        ))}
      </span>
    )
  }
  if (kind === 'choice')
    return (
      <Select
        value={typeof value === 'string' ? value : null}
        disabled={disabled}
        onValueChange={(next) => next !== null && set(next)}
      >
        <SelectTrigger id={id} size="sm" className="w-full pointer-coarse:min-h-11" {...named}>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {limits?.options?.map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    )
  return (
    <Input
      id={id}
      size="sm"
      className="[&_[data-slot=input]]:pointer-coarse:min-h-11"
      {...named}
      value={typeof value === 'string' ? value : ''}
      disabled={disabled}
      onChange={(event) => set(event.currentTarget.value)}
    />
  )
}

/** A value of a native document: what it holds, or what is being tried on it. */
function NativeField({ native, ...field }: Omit<Field, 'value' | 'set' | 'problem'> & { native?: Native }) {
  if (!native) return <p className="text-xs text-ink-muted">{DRAWINGS_OFF}</p>
  return <OpenNativeField native={native} {...field} />
}

function OpenNativeField({ native, control, ...field }: Omit<Field, 'value' | 'set' | 'problem'> & { native: Native }) {
  const state = useStore(native.store)
  const gone = state.broken[control.id]
  const problem = native.problems()[control.id]
  if (gone)
    return (
      <p role="note" className="text-xs text-ink-muted">
        {gone} Bind it again to use it.
      </p>
    )
  return (
    <>
      <ValueControl
        {...field}
        control={control}
        value={nativeValue(state, control.id)}
        problem={problem}
        disabled={field.disabled || !(control.id in state.saved) || state.status === 'applying' || state.status === 'restoring'}
        set={(value) => native.set(control.id, value)}
      />
      {problem && (
        <p id={`${field.id}-problem`} className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </>
  )
}

export interface RegionProps {
  title: string
  plan: RenderPlan
  controls: ReadonlyArray<Control>
  runner: Runner
  /** The native documents its controls read and set, by id. */
  natives?: ReadonlyMap<string, Native>
  /** The app's own parts a design may give a place to, where there are any. */
  regions?: Partial<Record<HostRegion, ReactNode>>
  /** Drawn to be compared: nothing in it can be set, run or applied. */
  still?: boolean
  /** Why each control cannot be used, by its id: a node or field the graph no longer has. */
  broken?: Readonly<Record<string, string>>
  /** Why nothing here runs, when it does not: a comparison, a graph that changed. */
  held?: string
  /** The page is being arranged: the controls are drawn and take nothing. */
  arranging?: boolean
  className?: string
  children?: ReactNode
}

/** An interface as a page draws it: the plan's layout, with this app's controls. */
export function StudioRegion({
  title,
  plan,
  controls,
  runner,
  natives,
  regions,
  still = false,
  broken = {},
  held,
  arranging = false,
  className,
  children,
}: RegionProps) {
  const base = useId()
  const runButton = useRef<HTMLButtonElement>(null)
  const state = useStore(runner.store)
  const byId = useMemo(() => new Map(controls.map((one) => [one.id, one])), [controls])
  const problems = valueProblems(controls, state.values)
  const running = state.status === 'running'
  const unsettled = hasUnsettledOutcome(state.settlement)
  const approvalStale = isApprovalStale(controls, state)
  const labels = useMemo(() => {
    const found = new Map<string, string>()
    const walk = (node: PlanNode) => {
      if (node.kind === 'text' && node.labels) found.set(node.labels, node.text)
      if (node.kind === 'stack') node.children.forEach(walk)
    }
    walk(plan.root)
    return found
  }, [plan])

  const draw = (node: PlanNode, along?: 'row' | 'column' | 'placed'): ReactNode => {
    const style: CSSProperties = {
      ...sizeStyle(node.width, node.height, along),
      ...paintStyle(node.paint),
      ...(node.at && { position: 'absolute', left: node.at.x, top: node.at.y }),
    }
    const layer = { [LAYER_ATTRIBUTE]: node.id }
    switch (node.kind) {
      case 'stack': {
        const [top, right, bottom, left] = node.padding
        return (
          <div
            key={node.id}
            {...layer}
            className={cn(
              'min-w-0',
              node.direction === 'placed' ? 'relative' : 'flex',
              node.direction === 'column' && 'flex-col',
              node.reflows && '@max-md:flex-col @max-md:[&>*]:w-full @max-md:[&>*]:flex-none',
            )}
            style={{
              ...style,
              gap: node.gap,
              padding: `${top}px ${right}px ${bottom}px ${left}px`,
              justifyContent: node.justify,
              alignItems: node.align,
              ...(node.minWidth && { minWidth: `min(${node.minWidth}px, 100%)` }),
              ...(node.maxWidth && { maxWidth: node.maxWidth }),
            }}
          >
            {node.children.map((one) => draw(one, node.direction))}
          </div>
        )
      }
      case 'shape':
        return (
          <div
            key={node.id}
            {...layer}
            aria-hidden
            style={{
              ...style,
              ...(typeof node.height === 'number' && { height: node.height }),
              ...(node.round && { borderRadius: '50%' }),
            }}
          />
        )
      case 'text': {
        const words = { ...style, ...textStyle(node.style) }
        const own = 'text-sm break-words whitespace-pre-wrap text-ink'
        return node.labels ? (
          <label
            key={node.id}
            {...layer}
            id={`${base}-${node.labels}-label`}
            htmlFor={`${base}-${node.labels}`}
            className={own}
            style={words}
          >
            {node.text}
          </label>
        ) : (
          <p key={node.id} {...layer} className={own} style={words}>
            {node.text}
          </p>
        )
      }
      case 'control': {
        const control = byId.get(node.control)
        if (!control) return null
        const id = `${base}-${control.id}`
        const label = labels.get(control.id) ?? (node.text || control.id)
        const gone = broken[control.id]
        const box = {
          ...layer,
          'data-studio-control': control.id,
        }
        if (gone)
          return (
            <p key={node.id} {...box} role="note" className="text-xs text-ink-muted" style={sizeStyle(node.width, 'fit', along)}>
              {gone} Bind it again to use it.
            </p>
          )
        if (control.kind === 'action')
          return (
            <div key={node.id} {...box} className="flex min-w-0" style={sizeStyle(node.width, 'fit', along)}>
              <Button
                ref={runButton}
                // A run holds it for a moment; the keyboard's place is not lost to that.
                focusableWhenDisabled
                className="h-auto min-h-9 w-full wrap-anywhere whitespace-normal data-disabled:pointer-events-none data-disabled:opacity-50 pointer-coarse:min-h-11"
                style={{ ...paintStyle(node.paint), ...textStyle(node.style) }}
                disabled={arranging || held !== undefined || running || unsettled || Object.keys(problems).length > 0}
                onClick={() => void runner.start()}
              >
                {running ? 'Running…' : node.text || 'Run'}
              </Button>
            </div>
          )
        if (control.kind === 'output')
          return (
            <div key={node.id} {...box} className="flex min-w-0 items-center px-2.5 py-1.5 text-sm text-ink" style={style}>
              <Output control={control} state={state} label={label} style={textStyle(node.style)} />
            </div>
          )
        const native = 'documentId' in control.target ? natives?.get(control.target.documentId) : undefined
        if (control.target.kind === 'hostRegion')
          return (
            <div
              key={node.id}
              {...box}
              data-studio-region={control.target.region}
              className="flex w-full min-w-0 flex-col"
              // The layer's own ground stands for the part in the canvas. The app paints it here.
              style={sizeStyle(node.width, 'fit', along)}
            >
              {regions?.[control.target.region] ?? (
                <p className="p-3 text-xs text-ink-muted">{node.text || 'This part'} is not here.</p>
              )}
            </div>
          )
        if (control.kind === 'artwork')
          return (
            <div key={node.id} {...box} className="flex min-w-0" style={{ ...sizeStyle(node.width, 'fit', along), ...paintStyle(node.paint) }}>
              <Artwork native={native} label={label} />
            </div>
          )
        if (isNative(control))
          return (
            <div
              key={node.id}
              {...box}
              className="flex min-h-9 min-w-0 flex-col justify-center gap-1 pointer-coarse:min-h-11"
              style={sizeStyle(node.width, 'fit', along)}
            >
              <NativeField
                native={native}
                control={control}
                id={id}
                labelId={labels.has(control.id) ? `${id}-label` : undefined}
                label={label}
                disabled={arranging || still}
              />
            </div>
          )
        const problem = problems[control.id]
        return (
          <div
            key={node.id}
            {...box}
            className="flex min-h-9 min-w-0 flex-col justify-center gap-1 pointer-coarse:min-h-11"
            style={sizeStyle(node.width, 'fit', along)}
          >
            <ValueControl
              control={control}
              id={id}
              labelId={labels.has(control.id) ? `${id}-label` : undefined}
              label={label}
              value={state.values[control.id]}
              problem={problem}
              disabled={arranging}
              set={(value) => runner.set(control.id, value)}
            />
            {problem && (
              <p id={`${id}-problem`} className="text-xs text-destructive">
                {problem}
              </p>
            )}
          </div>
        )
      }
    }
  }

  return (
    <section
      aria-label={title}
      data-slot="studio-region"
      data-starts={state.starts}
      data-run={state.result?.runId}
      className={cn('@container relative w-full min-w-0', className)}
    >
      {draw({ ...plan.root, width: 'fill' })}
      {/* Said once to a screen reader; the results are outputs of their own. */}
      <div role="status" className="sr-only">
        {running ? 'Running' : state.result && !state.failure ? 'Finished' : ''}
      </div>
      {!still && state.approval && (
        <FramePanel
          data-slot="studio-approval"
          className="mx-4 mb-4 flex flex-col gap-2 border-separator bg-raised p-3 text-xs"
        >
          <p className="text-ink">{state.approval.proposal.what_changed}</p>
          <EffectQuotes
            quotes={state.approval.proposal.effects ?? []}
            quoted={
              state.approval.program
                ? {
                    program: state.approval.program,
                    tweaks: state.approval.options.tweaks as Record<string, JsonValue>,
                  }
                : undefined
            }
          />
          {state.approval.proposal.disclosures.map((disclosure) => (
            <p key={disclosure.id}>{disclosure.text}</p>
          ))}
          <p className="text-ink-muted">Nothing has been sent.</p>
          {approvalStale && (
            <p role="status" className="text-ink">
              {STALE_QUOTE_MESSAGE}
            </p>
          )}
          <div className="flex flex-wrap gap-1">
            {approvalStale ? (
              <Button
                size="xs"
                className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                disabled={
                  arranging ||
                  held !== undefined ||
                  running ||
                  unsettled ||
                  Object.keys(problems).length > 0
                }
                onClick={() => void runner.start()}
              >
                Get new quote
              </Button>
            ) : (
              <Button
                size="xs"
                className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                disabled={
                  arranging ||
                  held !== undefined ||
                  running ||
                  unsettled ||
                  state.approval.approving ||
                  Object.keys(problems).length > 0
                }
                onClick={() => void runner.approve()}
              >
                {state.approval.approving ? 'Approving…' : 'Approve and run'}
              </Button>
            )}
            <Button
              size="xs"
              variant="outline"
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              disabled={state.approval.approving}
              onClick={() => void runner.decline()}
            >
              Decline
            </Button>
          </div>
        </FramePanel>
      )}
      {!still && state.settlement && (
        <div className="mx-4 mb-4 text-xs">
          <RunSettlement
            result={state.settlement}
            onResume={() => runner.resume()}
            onResolved={() => void runner.refreshSettlement()}
          />
        </div>
      )}
      {state.failure && (
        <div role="alert" className="mx-4 mb-4 flex flex-wrap items-center gap-2 text-xs text-ink">
          <span className="min-w-0 flex-1 break-words">
            {state.failure}
            {state.uncertain && ' It may have started. Trying again asks for the same run.'}
          </span>
          {!unsettled && (
            <Button
              size="sm"
              variant="outline"
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              disabled={arranging || held !== undefined}
              onClick={() => {
                // This goes as the run starts.
                runButton.current?.focus()
                void runner.start()
              }}
            >
              Try again
            </Button>
          )}
        </div>
      )}
      {!still &&
        [...(natives ?? [])].map(([name, native]) => (
          <NativeBar
            key={name}
            native={native}
            controls={controls}
            labelOf={(control) => labels.get(control) ?? control}
            disabled={arranging}
          />
        ))}
      {held && <p className="mx-4 mb-4 text-xs text-ink-muted">{held}</p>}
      {children}
    </section>
  )
}
