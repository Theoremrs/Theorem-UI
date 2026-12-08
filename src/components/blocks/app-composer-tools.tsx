// SOURCING: the App's own control registry (sandbox/controls.ts), read through
// the running frame's `controls.list` and operated through `controls.act`: the
// one owner the agent's `app.control` reaches too ("One owner",
// docs/plans/chromeless-artifacts.md). Drawn in the composer's tool row through
// useArtifactComposerSlot, the form the PlayCanvas workbench gives its stage
// controls (stories/fixtures/playcanvas-pipeline-workbench.tsx); the popover is
// the platform's `popover` attribute, as that workbench's overflow is.
import { useCallback, useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { runningApp } from '@/lib/blocks/running-apps'
import { call } from '@/lib/blocks/sandbox/protocol'
import type { ControlAct, ControlState, SandboxMethods } from '@/lib/blocks/sandbox/protocol'
import { cn } from '@/lib/utils'

/** How often an expanded App's controls are read again: values move as it runs. */
const READ_EVERY_MS = 400

const NONE: ReadonlyArray<ControlState> = []

/**
 * The controls a running App names, kept current while `active`, and the
 * function that operates one. An App that names none yields an empty list.
 */
export function useAppControls(documentId: string, active: boolean) {
  const [controls, setControls] = useState<ReadonlyArray<ControlState>>([])
  // A read that fails (the frame between revisions) keeps the last list.
  const read = useCallback(async (): Promise<ReadonlyArray<ControlState> | null> => {
    const rpc = runningApp(documentId)
    if (!rpc) return []
    try {
      return await call<SandboxMethods, 'controls.list'>(rpc, 'controls.list', {})
    } catch {
      return null
    }
  }, [documentId])
  useEffect(() => {
    if (!active) return
    let alive = true
    let last = ''
    const refresh = async () => {
      const next = await read()
      if (!alive || next === null) return
      const key = JSON.stringify(next)
      if (key === last) return
      last = key
      setControls(next)
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), READ_EVERY_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [active, read])
  const act = useCallback(
    async (request: ControlAct) => {
      const rpc = runningApp(documentId)
      if (!rpc) return
      const state = await call<SandboxMethods, 'controls.act'>(rpc, 'controls.act', request)
      setControls((current) => current.map((each) => (each.name === state.name ? state : each)))
    },
    [documentId],
  )
  return { controls: active ? controls : NONE, act }
}

/** A control the row shows itself; the rest wait behind the overflow. */
const inline = (control: ControlState) =>
  control.kind === 'boolean' ||
  control.kind === 'action' ||
  (control.kind === 'choice' && (control.options?.length ?? 0) <= 3)

/** What a press asks of the App; failures are the caller's to say. */
type Operate = (request: ControlAct) => void

const TOOL =
  'min-w-0! min-h-8 shrink-0 whitespace-nowrap rounded-lg px-2 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-45 pointer-coarse:min-h-11'

/**
 * Semantic roles only. Over a dark stage the composer's host carries
 * `data-stage-tone="dark"`, which points these same roles at the obsidian
 * palette (styles.css), so the tools need no palette of their own.
 */
const TONE = {
  rest: 'text-ink-muted hover:bg-hover hover:text-ink',
  on: 'bg-selected text-ink ring-1 ring-control',
  rule: 'bg-separator',
  field: 'border-control bg-raised text-ink',
  sheet: 'border-separator bg-raised text-ink',
}

/**
 * A number the person types into. While they type, the field keeps their text:
 * an empty or half-written number is a step on the way, not a value, and the
 * App's reply to the previous keystroke must not overwrite the next one. Each
 * whole number is sent as it is typed; leaving the field shows the App's value.
 */
function NumberField({
  control,
  set,
  disabled,
}: {
  control: ControlState
  set: (value: number) => void
  disabled: boolean
}) {
  const value = typeof control.value === 'number' ? control.value : 0
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      type="number"
      inputMode="decimal"
      aria-label={control.label}
      disabled={disabled}
      data-app-control={control.name}
      value={draft ?? String(value)}
      min={control.min}
      max={control.max}
      step={control.step ?? 1}
      onChange={(event) => {
        const text = event.target.value
        setDraft(text)
        const next = text.trim() === '' ? Number.NaN : Number(text)
        if (Number.isFinite(next)) set(next)
      }}
      onBlur={() => setDraft(null)}
      // The field sits in the composer's form: Enter would send the person's
      // message. Each whole number has already gone to the App as it was typed.
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.preventDefault()
      }}
      className={cn(
        'min-h-8 w-20 min-w-0 rounded-lg border px-1.5 text-center font-mono text-xs tabular-nums pointer-coarse:min-h-11',
        TONE.field,
      )}
    />
  )
}

function ControlTool({
  control,
  operate,
  wide = false,
}: {
  control: ControlState
  operate: Operate
  /** In the overflow sheet: a labelled row rather than a compact tool. */
  wide?: boolean
}) {
  const tone = TONE
  const disabled = Boolean(control.disabled)
  const set = (value: unknown) => operate({ name: control.name, action: 'set', value })
  if (control.kind === 'action')
    return (
      <button
        type="button"
        disabled={disabled}
        data-app-control={control.name}
        onClick={() => operate({ name: control.name, action: 'invoke' })}
        className={cn(TOOL, tone.rest)}
      >
        {control.label}
      </button>
    )
  if (control.kind === 'boolean')
    return (
      <button
        type="button"
        disabled={disabled}
        data-app-control={control.name}
        aria-pressed={control.value === true}
        onClick={() => set(control.value !== true)}
        className={cn(TOOL, control.value === true ? tone.on : tone.rest)}
      >
        {control.label}
      </button>
    )
  if (control.kind === 'choice' && !wide && (control.options?.length ?? 0) <= 3)
    return (
      <span role="group" aria-label={control.label} className="flex shrink-0 items-center gap-0.5">
        {(control.options ?? []).map((option) => (
          <button
            key={option}
            type="button"
            disabled={disabled}
            data-app-control={control.name}
            aria-pressed={control.value === option}
            onClick={() => set(option)}
            className={cn(TOOL, control.value === option ? tone.on : tone.rest)}
          >
            {option}
          </button>
        ))}
      </span>
    )
  const field = (() => {
    if (control.kind === 'choice')
      return (
        <select
          aria-label={control.label}
          disabled={disabled}
          data-app-control={control.name}
          value={String(control.value ?? '')}
          onChange={(event) => set(event.target.value)}
          className={cn('min-h-8 min-w-0 rounded-lg border px-1.5 text-xs pointer-coarse:min-h-11', tone.field)}
        >
          {(control.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      )
    if (control.kind === 'number') {
      const value = typeof control.value === 'number' ? control.value : 0
      const step = control.step ?? 1
      return (
        <span className="flex min-w-0 items-center gap-1">
          <button
            type="button"
            disabled={disabled}
            aria-label={`Decrease ${control.label}`}
            onClick={() => set(value - step)}
            className={cn(TOOL, 'min-w-8 justify-center', tone.rest)}
          >
            −
          </button>
          <NumberField control={control} set={set} disabled={disabled} />
          <button
            type="button"
            disabled={disabled}
            aria-label={`Increase ${control.label}`}
            onClick={() => set(value + step)}
            className={cn(TOOL, 'min-w-8 justify-center', tone.rest)}
          >
            +
          </button>
        </span>
      )
    }
    return (
      <input
        type="text"
        aria-label={control.label}
        disabled={disabled}
        data-app-control={control.name}
        defaultValue={String(control.value ?? '')}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          // Enter commits this field to the App; it does not send the message.
          event.preventDefault()
          set(event.currentTarget.value)
        }}
        className={cn('min-h-8 min-w-0 flex-1 rounded-lg border px-1.5 text-xs pointer-coarse:min-h-11', tone.field)}
      />
    )
  })()
  return (
    <label className="flex min-w-0 items-center justify-between gap-2 text-xs">
      <span className="min-w-0 truncate">{control.label}</span>
      {field}
    </label>
  )
}

/**
 * An expanded App's controls as the composer's tools: presses, toggles and
 * short choices in the row, everything else (and, on a narrow screen, all of
 * it) in one overflow sheet. Operating one goes through the App's registry,
 * exactly as the agent's `app.control` does.
 */
export function AppComposerTools({
  controls,
  act,
}: {
  controls: ReadonlyArray<ControlState>
  act: (request: ControlAct) => Promise<void>
}) {
  const sheet = useId().replace(/:/g, '')
  const tone = TONE
  // The last press the App refused, said where the person pressed it.
  const [failure, setFailure] = useState<string | null>(null)
  const operate = useCallback<Operate>(
    (request) => {
      act(request).then(
        () => setFailure(null),
        (error: unknown) => {
          const label = controls.find((each) => each.name === request.name)?.label ?? request.name
          setFailure(`${label}: ${error instanceof Error ? error.message : String(error)}`)
        },
      )
    },
    [act, controls],
  )
  if (!controls.length) return null
  const said: ReactNode = failure ? (
    <span role="status" data-app-controls-failure="" className="min-w-0 truncate text-xs text-error-ink" title={failure}>
      {failure}
    </span>
  ) : null
  const row = controls.filter(inline)
  return (
    <div
      role="toolbar"
      aria-label="App controls"
      data-app-composer-tools=""
      className="flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden pl-0.5"
    >
      <span aria-hidden="true" className={cn('mx-0.5 h-4 w-px shrink-0', tone.rule)} />
      <span className="hidden min-w-0 items-center gap-1 overflow-hidden sm:flex">
        {row.map((control) => (
          <ControlTool key={control.name} control={control} operate={operate} />
        ))}
      </span>
      <button
        type="button"
        aria-label="All App controls"
        title="All App controls"
        popoverTarget={sheet}
        data-app-controls-more=""
        className={cn(TOOL, 'inline-flex min-w-8 items-center justify-center', tone.rest)}
      >
        ⋯
      </button>
      {said}
      <div
        id={sheet}
        popover="auto"
        role="dialog"
        aria-label="App controls"
        className={cn(
          'fixed inset-auto bottom-28 left-1/2 m-0 w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border p-3 shadow-[0_8px_24px_-10px_rgba(0,0,0,0.62)] backdrop-blur-md',
          tone.sheet,
        )}
      >
        <div className="flex max-h-[50vh] flex-col gap-2 overflow-y-auto">
          {controls.map((control) => (
            <ControlTool key={control.name} control={control} operate={operate} wide />
          ))}
        </div>
      </div>
    </div>
  )
}
