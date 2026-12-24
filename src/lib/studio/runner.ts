// SOURCING: zustand/vanilla (one store per placed interface); the engine's run
// options and receipts (lib/program/contracts.ts). Starting, following and
// reading a run are lib/program/run.ts and api.ts, handed in, so an interface
// runs a graph exactly as the graph's own surface does.
//
// A value typed here is a draft until the person asks for a run. Nothing starts
// by itself: not a drag, a hover, a mount, a design change or a restore.
import { TheoremError } from '@theoremharness/sdk'
import { createStore } from 'zustand/vanilla'
import type { AgencyProposalRow, ProgramAuthorization } from '@/lib/program/api'
import type {
  ProgramDefinition,
  ProgramRunReceipt,
  ProgramValueRef,
} from '@/lib/program/contracts'
import {
  hasUnsettledOutcome,
  mediaValue,
  mixedValue,
  publishedValue,
} from '@/lib/program/media-contracts'
import type { RunResult as MediaRunResult } from '@/lib/program/media-contracts'
import type { Control } from './contract'
import { isNative, takesValue, valueProblem } from './contract'

export type Values = Readonly<Record<string, unknown>>

export interface RunOptions {
  invocation_id: string
  inputs: Record<string, Record<string, unknown>>
  tweaks: Record<string, Record<string, unknown>>
}

/** The option-scoped inputs and tweaks that an approval quote covers. */
export type RunInputs = Pick<RunOptions, 'inputs' | 'tweaks'>

export type AuthorizationDecision =
  | { kind: 'admitted'; authorization?: ProgramAuthorization }
  | {
      kind: 'approval'
      proposal: AgencyProposalRow
      program?: ProgramDefinition
    }

export interface PendingApproval {
  proposal: AgencyProposalRow
  values: Values
  options: RunInputs
  program?: ProgramDefinition
  approving?: boolean
}

export const UNSETTLED_RUN_MESSAGE =
  'Settle the unfinished provider request before starting another run.'
export const STALE_QUOTE_MESSAGE =
  'The inputs changed since this quote. Ask for a new quote to run.'

export interface RunPort {
  /** Checks whether `options` is already authorized or files a quote awaiting human approval. */
  authorize?: (options: RunInputs) => Promise<AuthorizationDecision>
  /** Always files a fresh option-scoped quote (used when an earlier approval no longer covers `options`). */
  requestQuote?: (options: RunInputs) => Promise<AuthorizationDecision>
  /** Signs a human-only approval receipt for the exact quoted proposal. */
  approve?: (proposal: AgencyProposalRow) => Promise<ProgramAuthorization>
  /** Dismisses an unwanted approval proposal. */
  decline?: (proposal: AgencyProposalRow) => Promise<unknown>
  /** Starts the run `options` names and answers its id. The same options again answer the same run. */
  start: (
    options: RunOptions,
    authorization?: ProgramAuthorization,
  ) => Promise<string>
  /** Resolves when the run has settled; `failure` is why it did not finish. */
  settled: (
    runId: string,
    signal: AbortSignal,
  ) => Promise<{ failure?: string; code?: string }>
  receipt: (runId: string) => Promise<ProgramRunReceipt>
  /** Reads the durable run settlement record (status + external effect states). */
  settlement?: (runId: string) => Promise<MediaRunResult | undefined>
  /** Resumes an interrupted run under the same run id. */
  resume?: (runId: string) => Promise<unknown>
  /** Called whenever Theorem refuses a request with 401/403 so the session can evict cached private state. */
  onShut?: (error: unknown) => void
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
  /** A quote waiting for the person to approve before anything is sent. */
  approval?: PendingApproval
  /** The durable settlement record of the last run with external effects. */
  settlement?: MediaRunResult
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

/** Whether inputs on screen changed after the pending quote was produced. */
export const isApprovalStale = (
  controls: ReadonlyArray<Control>,
  { approval, values }: Pick<RunnerState, 'approval' | 'values'>,
) =>
  approval !== undefined &&
  !same(valuesOf(runOptions(controls, values, '')), approval.options)

/** Extracts Theorem's machine-readable refusal code from an SDK or plain error. */
export function theoremErrorCode(error: unknown): string | undefined {
  if (error instanceof TheoremError) {
    const body = (error.body ?? {}) as {
      code?: unknown
      data?: { code?: unknown }
    }
    if (typeof body.code === 'string') return body.code
    if (typeof body.data?.code === 'string') return body.data.code
    return undefined
  }
  const obj = error as {
    code?: unknown
    body?: { code?: unknown; data?: { code?: unknown } }
  } | null
  if (typeof obj?.code === 'string') return obj.code
  if (typeof obj?.body?.code === 'string') return obj.body.code
  if (typeof obj?.body?.data?.code === 'string') return obj.body.data.code
  return undefined
}

const REQUOTE_CODES = new Set([
  'approval_does_not_cover_request',
  'approval_required',
])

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
  let localOverrides: Values = held
  const touched = new Set<string>()
  const store = createStore<RunnerState>(() => ({
    values: { ...initialValues(controls()), ...localOverrides },
    status: 'idle',
    starts: 0,
  }))
  let watching: AbortController | undefined
  let latest = 0

  const beginWatch = () => {
    watching?.abort()
    const controller = new AbortController()
    watching = controller
    const mine = ++latest
    return {
      controller,
      current: () => mine === latest && !controller.signal.aborted,
    }
  }

  const handleShut = (error: unknown) => {
    watching?.abort()
    touched.clear()
    localOverrides = {}
    store.setState({
      status: 'idle',
      failure: words(error),
      values: initialValues(controls()),
      result: undefined,
      approval: undefined,
      settlement: undefined,
      uncertain: undefined,
    })
    port.onShut?.(error)
  }

  const settleRun = async (
    runId: string,
    values: Values,
    controller: AbortController,
    current: () => boolean,
    requote?: { options: RunOptions; counts: boolean },
  ) => {
    try {
      const { failure, code } = await port.settled(runId, controller.signal)
      if (!current()) return
      if (
        failure &&
        requote &&
        code &&
        REQUOTE_CODES.has(code) &&
        port.requestQuote
      ) {
        store.setState((s) => ({
          starts: Math.max(0, s.starts - (requote.counts ? 1 : 0)),
        }))
        const fresh = await port.requestQuote(valuesOf(requote.options))
        if (!current()) return
        if (fresh.kind === 'approval') {
          store.setState({
            status: 'idle',
            failure: undefined,
            approval: {
              proposal: fresh.proposal,
              values,
              options: valuesOf(requote.options),
              program: fresh.program,
            },
          })
          return
        }
        await run(requote.options, values, requote.counts, fresh.authorization, false)
        return
      }
      const settledRecord = port.settlement
        ? await port.settlement(runId).catch(() => undefined)
        : undefined
      if (!current()) return
      if (failure) {
        const resolved = settledRecord?.settlement?.code === 'effect_resolved'
        store.setState({
          status: 'idle',
          failure: resolved ? undefined : failure,
          ...(port.settlement && { settlement: settledRecord }),
        })
        return
      }
      const receipt = await port.receipt(runId)
      // An older run that answers late never takes the place of a newer one.
      if (!current()) return
      store.setState({
        status: 'idle',
        result: { runId, values, receipt },
        ...(port.settlement && { settlement: settledRecord }),
      })
    } catch (error) {
      if (!current()) return
      if (isShut(error)) handleShut(error)
      else
        store.setState({
          status: 'idle',
          failure: `Lost contact with the run. ${words(error)}`,
        })
    }
  }

  const run = async (
    options: RunOptions,
    values: Values,
    counts: boolean,
    authorization?: ProgramAuthorization,
    allowRequote = false,
  ): Promise<void> => {
    const { controller, current } = beginWatch()
    store.setState((s) => ({
      status: 'running',
      failure: undefined,
      uncertain: undefined,
      ...(s.approval !== undefined && { approval: undefined }),
      starts: s.starts + (counts ? 1 : 0),
    }))
    let runId: string
    try {
      runId = await port.start(options, authorization)
    } catch (error) {
      if (!current()) return
      const code = theoremErrorCode(error)
      if (allowRequote && code && REQUOTE_CODES.has(code) && port.requestQuote) {
        store.setState((s) => ({
          starts: Math.max(0, s.starts - (counts ? 1 : 0)),
        }))
        try {
          const fresh = await port.requestQuote(valuesOf(options))
          if (!current()) return
          if (fresh.kind === 'approval') {
            store.setState({
              status: 'idle',
              failure: undefined,
              approval: {
                proposal: fresh.proposal,
                values,
                options: valuesOf(options),
                program: fresh.program,
              },
            })
            return
          }
          return run(options, values, counts, fresh.authorization, false)
        } catch (quoteError) {
          if (!current()) return
          if (isShut(quoteError)) handleShut(quoteError)
          else store.setState({ status: 'idle', failure: words(quoteError) })
          return
        }
      }
      if (isShut(error)) {
        handleShut(error)
        return
      }
      store.setState({
        status: 'idle',
        failure: words(error),
        uncertain: unanswered(error) ? options : undefined,
      })
      return
    }
    await settleRun(
      runId,
      values,
      controller,
      current,
      allowRequote ? { options, counts } : undefined,
    )
  }

  return {
    store,
    set: (id: string, value: unknown) => {
      touched.add(id)
      store.setState((s) => ({ values: { ...s.values, [id]: value } }))
    },
    /** One run of the values on screen, under an invocation of its own. Refused while a value is wrong or an effect is unsettled. */
    async start(): Promise<void> {
      const { values, status, uncertain, settlement } = store.getState()
      if (hasUnsettledOutcome(settlement)) {
        store.setState({ failure: UNSETTLED_RUN_MESSAGE })
        return
      }
      if (Object.keys(valueProblems(controls(), values)).length) return
      // A second press while it runs is the same request, not another run.
      if (status === 'running') return
      const currentOptions = runOptions(controls(), values, '')
      // What may already have begun is asked for again as it was, before anything new.
      if (uncertain && same(valuesOf(uncertain), valuesOf(currentOptions)))
        return run(uncertain, values, false)
      const options = runOptions(controls(), values, crypto.randomUUID())
      if (!port.authorize) return run(options, values, true)
      const { current } = beginWatch()
      store.setState((s) => ({
        status: 'running',
        failure: undefined,
        ...(s.approval !== undefined && { approval: undefined }),
      }))
      try {
        const decision = await port.authorize(valuesOf(options))
        if (!current()) return
        if (decision.kind === 'approval') {
          store.setState({
            status: 'idle',
            approval: {
              proposal: decision.proposal,
              values,
              options: valuesOf(options),
              program: decision.program,
            },
          })
          return
        }
        await run(options, values, true, decision.authorization, true)
      } catch (error) {
        if (!current()) return
        if (isShut(error)) handleShut(error)
        else
          store.setState({
            status: 'idle',
            failure: words(error),
          })
      }
    },
    /** Human-only approval of the pending quote; refuses if inputs changed since quoting. */
    async approve(): Promise<void> {
      const state = store.getState()
      const { approval, values, status, settlement } = state
      if (!approval || approval.approving || status === 'running') return
      if (hasUnsettledOutcome(settlement)) {
        store.setState({ failure: UNSETTLED_RUN_MESSAGE })
        return
      }
      if (Object.keys(valueProblems(controls(), values)).length) return
      if (isApprovalStale(controls(), state)) {
        store.setState({ failure: STALE_QUOTE_MESSAGE })
        return
      }
      if (!port.approve) return
      const { current } = beginWatch()
      store.setState({
        failure: undefined,
        approval: { ...approval, approving: true },
      })
      let authorization: ProgramAuthorization
      try {
        authorization = await port.approve(approval.proposal)
      } catch (error) {
        if (!current()) return
        if (isShut(error)) {
          handleShut(error)
          return
        }
        store.setState((s) => ({
          failure: words(error),
          ...(s.approval && { approval: { ...s.approval, approving: false } }),
        }))
        return
      }
      if (!current()) return
      // Re-verify inputs did not change while waiting on approval signing.
      if (isApprovalStale(controls(), store.getState())) {
        store.setState((s) => ({
          failure: STALE_QUOTE_MESSAGE,
          ...(s.approval && { approval: { ...s.approval, approving: false } }),
        }))
        return
      }
      const options: RunOptions = {
        ...approval.options,
        invocation_id: crypto.randomUUID(),
      }
      await run(options, approval.values, true, authorization, true)
    },
    /** Dismisses the pending quote without running. */
    async decline(): Promise<void> {
      const { approval } = store.getState()
      if (!approval || approval.approving) return
      store.setState({ approval: undefined, failure: undefined })
      try {
        await port.decline?.(approval.proposal)
      } catch {
        // Proposal may already have been approved, dismissed, or expired elsewhere.
      }
    },
    /** Re-reads the durable settlement record after a person resolves an uncertain effect. */
    async refreshSettlement(): Promise<void> {
      const { settlement } = store.getState()
      if (!port.settlement || !settlement) return
      try {
        const next = await port.settlement(settlement.run_id)
        store.setState((s) => ({
          settlement: next,
          ...(next?.settlement?.code === 'effect_resolved' && {
            failure: undefined,
          }),
          ...(s.failure === UNSETTLED_RUN_MESSAGE &&
            !hasUnsettledOutcome(next) && { failure: undefined }),
        }))
      } catch (error) {
        if (isShut(error)) handleShut(error)
        else store.setState({ failure: words(error) })
      }
    },
    /** Resumes an interrupted run under Theorem's existing run id, never starting a second run. */
    async resume(): Promise<void> {
      const { settlement, values, status } = store.getState()
      if (!port.resume || !settlement || status === 'running') return
      const { controller, current } = beginWatch()
      store.setState({ status: 'running', failure: undefined })
      try {
        await port.resume(settlement.run_id)
      } catch (error) {
        if (!current()) return
        if (isShut(error)) handleShut(error)
        else store.setState({ status: 'idle', failure: words(error) })
        throw error
      }
      if (!current()) return
      await settleRun(settlement.run_id, values, controller, current)
    },
    /** Checks a saved graph's latest run on mount so unsettled effects block retry across reloads. */
    async syncLatest(runId: string): Promise<void> {
      if (!port.settlement) return
      const current = store.getState()
      if (current.settlement?.run_id === runId || current.status === 'running')
        return
      const found = await port.settlement(runId).catch(() => undefined)
      if (found && hasUnsettledOutcome(found))
        store.setState((s) =>
          s.settlement ? s : { settlement: found },
        )
    },
    /** Stops watching. The run belongs to Theorem and goes on. */
    stop: () => {
      watching?.abort()
      store.setState((s) => (s.status === 'running' ? { status: 'idle' } : s))
    },
    /** Puts away what was shown of a graph this person may no longer see. A run in progress stays its owner's. */
    forget: () => {
      watching?.abort()
      touched.clear()
      localOverrides = {}
      store.setState({
        status: 'idle',
        values: initialValues(controls()),
        result: undefined,
        failure: undefined,
        uncertain: undefined,
        approval: undefined,
        settlement: undefined,
      })
    },
    /** Values for controls that came since; live edits and placement overrides stay while untouched controls adopt new defaults. */
    adopt: (nextHeld?: Values) => {
      if (nextHeld !== undefined) localOverrides = nextHeld
      const defaults = initialValues(controls())
      store.setState((s) => {
        const values: Record<string, unknown> = { ...defaults }
        for (const key of Object.keys(defaults)) {
          if (touched.has(key) && Object.hasOwn(s.values, key)) {
            values[key] = s.values[key]
          } else if (Object.hasOwn(localOverrides, key)) {
            values[key] = localOverrides[key]
          }
        }
        return { values }
      })
    },
  }
}

const valuesOf = ({ inputs, tweaks }: RunOptions): RunInputs => ({ inputs, tweaks })

export type Runner = ReturnType<typeof createRunner>
