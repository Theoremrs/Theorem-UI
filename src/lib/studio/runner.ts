// SOURCING: zustand/vanilla (one store per placed interface); the engine's run
// options and receipts (lib/program/contracts.ts). Starting, following and
// reading a run are lib/program/run.ts and api.ts, handed in, so an interface
// runs a graph exactly as the graph's own surface does.
//
// A value typed here is a draft until the person asks for a run. Nothing starts
// by itself: not a drag, a hover, a mount, a design change or a restore.
import { createStore } from 'zustand/vanilla'
import type { ProgramRunReceipt, ProgramValueRef } from '@/lib/program/contracts'
import { mediaValue, mixedValue, publishedValue } from '@/lib/program/media-contracts'
import type { Control } from './contract'
import { isNative, takesValue, valueProblem } from './contract'

export type Values = Readonly<Record<string, unknown>>

export interface RunOptions {
  invocation_id: string
  inputs: Record<string, Record<string, unknown>>
  tweaks: Record<string, Record<string, unknown>>
}

export interface RunPort {
  /** Starts the run `options` names and answers its id. The same options again answer the same run. */
  start: (options: RunOptions) => Promise<string>
  /** Resolves when the run has settled; `failure` is why it did not finish. */
  settled: (runId: string, signal: AbortSignal) => Promise<{ failure?: string }>
  receipt: (runId: string) => Promise<ProgramRunReceipt>
}

/** What a run left, and the values it was given. A receipt's own `receipt_id` is the program's, so the run's id names it. */
export interface RunResult {
  runId: string
  values: Values
  receipt: ProgramRunReceipt
}

export interface RunnerState {
  values: Values
  status: 'idle' | 'running'
  /** The last run that finished. A failure keeps it on screen, marked out of date. */
  result?: RunResult
  failure?: string
  /** The start got no answer: the run may have begun, so only the same request is sent again. */
  uncertain?: RunOptions
  /** Runs asked for since this was placed. */
  starts: number
}

/** A run is given these; a native document's values are its own. */
const given = (one: Control) => takesValue(one) && !isNative(one)

export const initialValues = (controls: ReadonlyArray<Control>): Values =>
  Object.fromEntries(
    controls.filter(given).map((one) => [
      one.id,
      one.initial ?? (one.kind === 'number' ? (one.limits?.min ?? 0) : one.kind === 'boolean' ? false : (one.limits?.options?.[0] ?? '')),
    ]),
  )

/** Why the values on screen cannot be run, by control. */
export const valueProblems = (
  controls: ReadonlyArray<Control>,
  values: Values,
): Record<string, string> =>
  Object.fromEntries(
    controls.filter(given).flatMap((one) => {
      const problem = valueProblem(one, values[one.id])
      return problem ? [[one.id, problem]] : []
    }),
  )

/** The values as the engine takes them, by node and field. */
export function runOptions(
  controls: ReadonlyArray<Control>,
  values: Values,
  invocation: string,
): RunOptions {
  const options: RunOptions = { invocation_id: invocation, inputs: {}, tweaks: {} }
  for (const { id, target } of controls) {
    if (target.kind === 'runInput')
      (options.inputs[target.nodeId] ??= {})[target.field] = values[id]
    if (target.kind === 'runTweak')
      (options.tweaks[target.nodeId] ??= {})[target.field] = values[id]
  }
  return options
}

/** What an output control shows of a receipt. */
export type Shown =
  | { kind: 'none' }
  | { kind: 'value'; value: unknown }
  /** Too large to be in the receipt: what the engine says of it. */
  | { kind: 'summary'; summary: unknown }
  | { kind: 'missing' }

const at = (value: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>(
    (held, key) =>
      typeof held === 'object' && held !== null && Object.hasOwn(held, key)
        ? (held as Record<string, unknown>)[key]
        : undefined,
    value,
  )

export function shownOutput(control: Control, result: RunResult | undefined): Shown {
  const { target } = control
  if (!result || target.kind !== 'runOutput') return { kind: 'none' }
  const outputs: ProgramValueRef | null | undefined =
    result.receipt.inspections[target.nodeId]?.outputs
  if (!outputs) return { kind: 'missing' }
  if (outputs.storage === 'spilled') return { kind: 'summary', summary: outputs.summary }
  const direct =
    mediaValue(outputs.value) || mixedValue(outputs.value) || publishedValue(outputs.value)
      ? outputs.value
      : undefined
  const value = at(outputs.value, target.port) ?? direct
  const picked = target.pick === undefined ? value : at(value, target.pick)
  return picked === undefined ? { kind: 'missing' } : { kind: 'value', value: picked }
}

const same = (a: Values, b: Values) => {
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]))
  )
}

/** Whether what is shown was made from other values than those on screen. */
export const isStale = ({ result, values, failure }: RunnerState) =>
  result !== undefined && (failure !== undefined || !same(result.values, values))

const words = (error: unknown) => (error instanceof Error ? error.message : String(error))

const statusOf = (error: unknown) => {
  const { statusCode, status } = Object(error) as { statusCode?: number; status?: number }
  return statusCode ?? status
}
/** An answer that never came says nothing about the run; a refusal does. */
const unanswered = (error: unknown) => statusOf(error) === undefined

/** Whether Theorem says this person may not see or do this, now: what was shown of it is put away too. */
export const isShut = (error: unknown) => [401, 403].includes(statusOf(error) ?? 0)

export function createRunner(
  controls: () => ReadonlyArray<Control>,
  port: RunPort,
  held: Values = {},
) {
  const store = createStore<RunnerState>(() => ({
    values: { ...initialValues(controls()), ...held },
    status: 'idle',
    starts: 0,
  }))
  let watching: AbortController | undefined
  let latest = 0

  const run = async (options: RunOptions, values: Values, counts: boolean) => {
    watching?.abort()
    const controller = new AbortController()
    watching = controller
    const mine = ++latest
    const current = () => mine === latest && !controller.signal.aborted
    store.setState((s) => ({
      status: 'running',
      failure: undefined,
      uncertain: undefined,
      starts: s.starts + (counts ? 1 : 0),
    }))
    let runId: string
    try {
      runId = await port.start(options)
    } catch (error) {
      if (!current()) return
      store.setState({
        status: 'idle',
        failure: words(error),
        uncertain: unanswered(error) ? options : undefined,
        ...(isShut(error) && { result: undefined }),
      })
      return
    }
    try {
      const { failure } = await port.settled(runId, controller.signal)
      if (!current()) return
      if (failure) {
        store.setState({ status: 'idle', failure })
        return
      }
      const receipt = await port.receipt(runId)
      // An older run that answers late never takes the place of a newer one.
      if (!current()) return
      store.setState({ status: 'idle', result: { runId, values, receipt } })
    } catch (error) {
      if (!current()) return
      if (isShut(error)) store.setState({ status: 'idle', failure: words(error), result: undefined })
      else store.setState({ status: 'idle', failure: `Lost contact with the run. ${words(error)}` })
    }
  }

  return {
    store,
    set: (id: string, value: unknown) =>
      store.setState((s) => ({ values: { ...s.values, [id]: value } })),
    /** One run of the values on screen, under an invocation of its own. Refused while a value is wrong. */
    async start(): Promise<void> {
      const { values, status, uncertain } = store.getState()
      if (Object.keys(valueProblems(controls(), values)).length) return
      // A second press while it runs is the same request, not another run.
      if (status === 'running') return
      // What may already have begun is asked for again as it was, before anything new.
      if (uncertain && same(valuesOf(uncertain), valuesOf(runOptions(controls(), values, ''))))
        return run(uncertain, values, false)
      await run(runOptions(controls(), values, crypto.randomUUID()), values, true)
    },
    /** Stops watching. The run belongs to Theorem and goes on. */
    stop: () => {
      watching?.abort()
      store.setState((s) => (s.status === 'running' ? { status: 'idle' } : s))
    },
    /** Puts away what was shown of a graph this person may no longer see. A run in progress stays its owner's. */
    forget: () => {
      watching?.abort()
      store.setState({ status: 'idle', result: undefined, failure: undefined, uncertain: undefined })
    },
    /** Values for controls that came since; what the person set stays. */
    adopt: () =>
      store.setState((s) => ({ values: { ...initialValues(controls()), ...s.values } })),
  }
}

const valuesOf = ({ inputs, tweaks }: RunOptions): Values => ({ inputs, tweaks })

export type Runner = ReturnType<typeof createRunner>
