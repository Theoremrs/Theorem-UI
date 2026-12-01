// SOURCING: Theorem's computation interface and the page's own Python — never a
// shell. A computation is `theorem-compute`'s own call
// (`rustyredcore_THG/crates/theorem-compute/{ops,env,job}.rs`), reached the way
// an App reaches it: `theorem/app-compute.ts`'s `/api/compute/v1/calls`, the
// same route the agent's `compute` operation takes. A run that needs no host is
// the page's Python worker (`python/runner.ts`'s `runInBrowser`). The pinned
// environment is the backend's: a request names an `EnvironmentSpec` (env.rs)
// and the receipt names the `lock_digest` the numbers came from.
//
// What this module adds is the piece neither interface has a field for: the
// BINDING between artifact state and a computation. An analysis is submitted
// about one object, at the revision it was read at, in the run it was read in;
// its result keeps that binding, its inputs and its outputs by reference, so a
// result that arrives after the model moved on belongs to what it was asked
// about and never overwrites what the model became. Nothing here schedules
// anything: an analysis is submitted at a declared boundary, never per frame.
import { digestOf } from '@theorem/runtime'
import type {
  Digest,
  IntegerText,
  ObservationRef,
  RunRef,
} from '@theorem/runtime'
import type { PythonRequest } from '@/lib/python/runtime'
import type { BrowserPythonOutcome } from '@/lib/python/runner'
import type { AppCompute, ComputeOutput } from '@/lib/theorem/app-compute'
import type { ModelView } from './adapters/contract'
import { refuse } from './refusal'
import type { ObjectRef } from './types'
import { objectRef, sameObject } from './types'

/** The version every record of this module is written in. */
export const SCIENCE_SCHEMA = 'theorem.science/1'

/**
 * `env.rs`'s `EnvironmentSpec`, as a request names it: an environment id, and
 * what derives one from the standard set. The identity a RESULT names is the
 * receipt's (id, lock digest, interpreter), never a guess from this.
 */
export interface EnvironmentSpec {
  id?: string
  python?: string
  requirements?: ReadonlyArray<string>
  extras?: ReadonlyArray<string>
}

/** What an environment receipt pins: the same packages, on the same interpreter. */
export interface EnvironmentIdentity {
  id: string
  /** `lock_digest`: the packages byte for byte. Absent when nothing was pinned. */
  lock?: string
  python?: string
  requirements?: ReadonlyArray<string>
  extras?: ReadonlyArray<string>
}

/** `job.rs`'s `JobState`, as a caller sees it. */
export type ScienceState =
  | 'queued'
  | 'provisioning'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'interrupted'

/** Where an analysis runs: the page's worker, or the computation interface. */
export type ScienceTarget = 'browser' | 'compute'

/**
 * What a target can actually keep, said rather than inferred (the adapter
 * contract's capability honesty, applied to analysis).
 */
export interface ScienceLimits {
  /** What survives the page: the page's process, or the store's job record. */
  durability: 'page' | 'job'
  /** How a run in flight is stopped, and what stopping it costs. */
  cancellation: string
  /** What an interruption leaves behind. */
  interruption: string
  /** How often an analysis may be submitted: at a declared boundary, never per frame. */
  cadence: 'boundary'
}

export const SCIENCE_LIMITS: Readonly<Record<ScienceTarget, ScienceLimits>> = {
  browser: {
    durability: 'page',
    cancellation:
      'The worker is ended, and with it the Python heap: variables, figures and files that were not acknowledged are gone.',
    interruption:
      'A worker that fails takes its heap with it. What remains is the acknowledgement and the recipe: the source, the inputs and the environment, re-run where the page’s Python is available.',
    cadence: 'boundary',
  },
  compute: {
    durability: 'job',
    cancellation:
      'The job’s process tree is stopped and the job ends cancelled; its record, its spec and the outputs already written stay readable by id.',
    interruption:
      'A job outlives the page: its state is read by id after a reconnect, and a job whose server stopped reads interrupted, with rerun named as the way on.',
    cadence: 'boundary',
  },
}

/** One named input: artifact state, as the source reads it. */
export interface ScienceInput {
  name: string
  value: unknown
}

/**
 * What a result is bound to: one object, at the revision it was read at, in the
 * run and moment it was read in, with the inputs it was asked about by digest.
 */
export interface ScienceBinding {
  run: RunRef
  object: ObjectRef
  /** The object's own revision: what a conditional write checks. */
  revision: IntegerText
  /** The moment of the run the state was sampled at, when there is one. */
  at?: ObservationRef
  inputs: ReadonlyArray<ScienceInput>
  /** The digest of the named inputs, so a result says exactly what it was for. */
  digest: Digest
}

/**
 * A request to analyse artifact state. Every field is one `job.rs` parses; the
 * binding is this layer's, and travels beside the request rather than inside it
 * (a binding in `params` would change the result it describes).
 */
export interface AnalysisRequest {
  binding: ScienceBinding
  /** The Python, as the interface runs it: `theorem.input(name)`, `theorem.result(value)`. */
  source: string
  entry?: string
  params?: Record<string, unknown>
  seed?: number
  /** The environment spec to run in; the receipt names what it pinned. */
  environment: EnvironmentSpec
  /** Output names the analysis is expected to save. */
  outputs?: ReadonlyArray<string>
  /** The interface's own target word: local, a pod, the tenant's sprite. */
  target?: 'auto' | 'local' | 'runpod' | 'runpod_pod' | 'sprite'
  label?: string
  /** The page's own time limit, in milliseconds; the interface's is the job's. */
  timeoutMs?: number
}

/**
 * `job.rs`'s `ComputeRequest`, as this layer writes it. Every key is one the
 * backend parses with `deny_unknown_fields`; nothing rides along unread.
 */
export interface ComputeRequestRecord {
  source: string
  entry?: string
  environment: EnvironmentSpec
  /** `InputRef` with the `value` origin: artifact state is a JSON value. */
  inputs: Record<string, { value: unknown }>
  params?: Record<string, unknown>
  seed?: number
  outputs?: Array<string>
  target?: string
  label?: string
}

/** An output of a job, by reference: how it is read again from any page. */
export interface OutputRef {
  job: string
  output: string
  url?: string
  digest?: string
  bytes?: number
  mediaType?: string
}

/** The output entry `job_view` writes for each saved output. */
interface RawOutput {
  name?: string
  bytes?: number
  media_type?: string
  digest?: string
  url?: string
  ref?: { job?: string; output?: string }
}

/** The job view `ops.rs`'s `job_view` answers with, as this layer reads it. */
export interface JobView {
  id: string
  state: string
  label?: string | null
  target?: string
  result?: unknown
  python_error?: { code?: string; message?: string }
  outputs?: Array<RawOutput>
  stderr_tail?: string
  next?: string
}

/** What a computation's own receipt says about the environment it ran in. */
export interface ComputeReceiptView {
  job?: string
  environment?: {
    id?: string
    python_version?: string
    lock_digest?: string
    extras?: Array<string>
    requirements?: Array<string>
  }
  source_digest?: string
  inputs?: Array<{ name?: string; digest?: string }>
}

/**
 * A computation, from the moment it is submitted to the moment its result is
 * read. `job` is the store's id for a computation and the page's own name for a
 * browser run, which nothing durable keeps.
 */
export interface Submission {
  target: ScienceTarget
  job: string
  binding: ScienceBinding
}

/**
 * A result, with what it was computed from and what reproduces it: the record a
 * run keeps, and what a later page reopens.
 */
export interface AnalysisReceipt {
  schema: typeof SCIENCE_SCHEMA
  target: ScienceTarget
  job: string
  state: ScienceState
  binding: ScienceBinding
  environment: EnvironmentIdentity
  limits: ScienceLimits
  /** The value the analysis produced, when it produced one. */
  result?: unknown
  /** Every saved output, by reference. */
  outputs: ReadonlyArray<OutputRef>
  logs?: { stdout?: string; stderr?: string }
  error?: { code: string; message: string }
  /** What reproduces this value from the artifact alone. */
  recipe: {
    source: string
    entry?: string
    params?: Record<string, unknown>
    seed?: number
    environment: EnvironmentSpec
  }
}

/** The page's Python, as this layer submits to it. */
export interface BrowserPython {
  run: (
    request: PythonRequest,
    timeoutMs: number,
  ) => Promise<BrowserPythonOutcome>
  /** Ends the run in flight, and the worker with it. */
  stop?: () => void
}

export interface ScienceOptions {
  /** Theorem's computations; absent where no backend is reached. */
  compute?: AppCompute
  /** The page's Python worker; absent where the page runs none. */
  browser?: BrowserPython
  /** How long a page run may take, in milliseconds. */
  timeoutMs?: number
}

/** The longest a page run may take, by default: the interface's own single-minute rule. */
export const DEFAULT_TIMEOUT_MS = 55_000

/**
 * The binding of one object's state, read now: its identity and definition, the
 * revision it is at, the run and moment it belongs to, and the inputs the
 * source will read.
 */
export async function bindingOf(
  view: ModelView,
  given: { object: string; run: RunRef; at?: ObservationRef },
): Promise<ScienceBinding> {
  const instance = view.object(given.object)
  if (!instance)
    throw refuse(
      'object-unknown',
      `There is no object ${given.object} to analyse: the model does not hold it.`,
      { object: given.object },
    )
  const reference = objectRef(instance)
  const inputs: Array<ScienceInput> = [
    { name: 'state', value: structuredClone(instance.state) },
  ]
  return {
    run: given.run,
    object: reference,
    revision: instance.revision,
    ...(given.at && { at: given.at }),
    inputs,
    digest: await digestOf({ object: reference, inputs }),
  }
}

/**
 * Whether a binding still names what the model shows: the same object, the same
 * definition version, the same revision. A late or cancelled result whose
 * binding no longer holds is retained under its own run and changes nothing.
 */
export function stillBinds(binding: ScienceBinding, view: ModelView): boolean {
  const instance = view.object(binding.object.id)
  return (
    !!instance &&
    sameObject(objectRef(instance), binding.object) &&
    instance.revision === binding.revision
  )
}

/** The request the computation interface runs, as `job.rs` parses it. */
export function computeRequestOf(
  request: AnalysisRequest,
): ComputeRequestRecord {
  if (!request.source.trim())
    throw refuse('source-missing', 'An analysis needs the Python it runs.')
  const inputs: Record<string, { value: unknown }> = {}
  for (const input of request.binding.inputs)
    inputs[input.name] = { value: input.value }
  return {
    source: request.source,
    ...(request.entry && { entry: request.entry }),
    environment: { ...request.environment },
    inputs,
    ...(request.params && { params: request.params }),
    ...(request.seed !== undefined && { seed: request.seed }),
    ...(request.outputs && { outputs: [...request.outputs] }),
    ...(request.target && { target: request.target }),
    ...(request.label && { label: request.label }),
  }
}

/** `job.rs`'s states; anything else is drift, refused rather than guessed. */
const STATES: ReadonlyArray<ScienceState> = [
  'queued',
  'provisioning',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'interrupted',
]

function stateOf(view: JobView): ScienceState {
  const state = STATES.find((known) => known === view.state)
  if (!state)
    throw refuse(
      'state-unknown',
      `The computation interface answered a state this layer does not know: ${view.state}.`,
      { job: view.id, state: view.state },
    )
  return state
}

/** What a target holds of one submission, so a receipt can be read again. */
interface Held {
  request: AnalysisRequest
  submission: Submission
  /** The browser run in flight, and what it answered once it settled. */
  run?: Promise<void>
  outcome?: BrowserPythonOutcome
  failure?: { code: string; message: string }
  cancelled?: boolean
}

/**
 * The scientific-Python binding: analyses submitted about artifact state, and
 * the receipts they leave. It holds no result of its own — a settled analysis's
 * value is the target's, read by id — and it never writes the model: a caller
 * applies a reading through `Construction.dispatch`, guarded by the binding.
 */
export class Science {
  private readonly compute?: AppCompute
  private readonly browser?: BrowserPython
  private readonly timeoutMs: number
  private readonly held = new Map<string, Held>()
  private pages = 0

  constructor(options: ScienceOptions = {}) {
    this.compute = options.compute
    this.browser = options.browser
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  /** Which targets this page can reach, and what each keeps. */
  targets(): ReadonlyArray<{ target: ScienceTarget; limits: ScienceLimits }> {
    return [
      ...(this.compute
        ? [{ target: 'compute' as const, limits: SCIENCE_LIMITS.compute }]
        : []),
      ...(this.browser
        ? [{ target: 'browser' as const, limits: SCIENCE_LIMITS.browser }]
        : []),
    ]
  }

  /**
   * Submits an analysis and answers its handle. A computation is started by id
   * and read afterwards; a page run starts inside this page and answers when
   * `receipt` is asked for it.
   */
  async submit(
    request: AnalysisRequest,
    target: ScienceTarget = this.compute ? 'compute' : 'browser',
  ): Promise<Submission> {
    if (!request.source.trim())
      throw refuse('source-missing', 'An analysis needs the Python it runs.')
    if (target === 'compute') {
      const compute = this.compute
      if (!compute)
        throw refuse(
          'target-unavailable',
          'This page reaches no computation interface, so an analysis cannot run on a host; the page\u2019s own Python is the only target, and it is not the place for a run that must outlive the page.',
          { target },
        )
      const view = (await compute.call({
        action: 'submit',
        request: computeRequestOf(request),
      })) as JobView | undefined
      if (typeof view?.id !== 'string' || !view.id)
        throw refuse(
          'submission-refused',
          'The computation interface answered no job id, so nothing can be read afterwards.',
          { answer: view },
        )
      const submission: Submission = {
        target,
        job: view.id,
        binding: request.binding,
      }
      this.held.set(view.id, { request, submission })
      return submission
    }
    const browser = this.browser
    if (!browser)
      throw refuse(
        'target-unavailable',
        'This page runs no Python in its own process, so an analysis cannot run here.',
        { target },
      )
    const job = `page-${++this.pages}`
    const submission: Submission = { target, job, binding: request.binding }
    const held: Held = { request, submission }
    held.run = Promise.resolve()
      .then(() =>
        browser.run(
          browserRequestOf(request),
          request.timeoutMs ?? this.timeoutMs,
        ),
      )
      .then(
        (outcome) => {
          held.outcome = outcome
        },
        (error: unknown) => {
          held.failure = {
            code: 'interrupted',
            message: error instanceof Error ? error.message : String(error),
          }
        },
      )
    this.held.set(job, held)
    return submission
  }

  /** Where a submission is now, read from the target that holds it. */
  async state(submission: Submission): Promise<ScienceState> {
    if (submission.target === 'browser') {
      const held = this.held.get(submission.job)
      if (!held) throw unknown(submission)
      if (held.cancelled) return 'cancelled'
      if (held.failure) return 'interrupted'
      if (held.outcome?.timedOut) return 'cancelled'
      if (held.outcome) return held.outcome.error ? 'failed' : 'succeeded'
      return 'running'
    }
    const compute = this.compute
    if (!compute) throw unknown(submission)
    const view = (await compute.call({
      action: 'status',
      job: submission.job,
    })) as JobView
    return stateOf(view)
  }

  /**
   * Stops a submission. A job is asked to stop and answers its own state; a page
   * run is ended with its worker, and the heap goes with it.
   */
  async cancel(submission: Submission): Promise<AnalysisReceipt> {
    if (submission.target === 'browser') {
      const held = this.held.get(submission.job)
      if (!held) throw unknown(submission)
      this.browser?.stop?.()
      held.cancelled = true
      return this.browserReceipt(held)
    }
    const compute = this.compute
    if (!compute) throw unknown(submission)
    const view = (await compute.call({
      action: 'cancel',
      job: submission.job,
    })) as JobView
    const held = this.held.get(submission.job)
    if (held) held.cancelled = stateOf(view) === 'cancelled'
    return this.computeReceipt(submission, view, held?.request)
  }

  /** The result of a submission, with its binding, its outputs and its recipe. */
  async receipt(submission: Submission): Promise<AnalysisReceipt> {
    const held = this.held.get(submission.job)
    if (submission.target === 'browser') {
      if (!held) throw unknown(submission)
      // A page run answers once: either it settled, or it was stopped.
      if (!held.cancelled && held.run) await held.run
      return this.browserReceipt(held)
    }
    const compute = this.compute
    if (!compute) throw unknown(submission)
    const view = (await compute.call({
      action: 'result',
      job: submission.job,
    })) as JobView
    return this.computeReceipt(submission, view, held?.request)
  }

  /**
   * One output, by its reference. Only a computation keeps outputs a page can
   * read back later; a page run's figures live in its heap.
   */
  async output(submission: Submission, name: string): Promise<ComputeOutput> {
    if (submission.target !== 'compute')
      throw refuse(
        'output-unknown',
        `${submission.job} is a page run: its heap kept no output to read back. Its figures travel in the result that answered, and the recipe re-runs the source.`,
        { job: submission.job, output: name },
      )
    const compute = this.compute
    if (!compute) throw unknown(submission)
    return compute.output(submission.job, name)
  }

  private async computeReceipt(
    submission: Submission,
    view: JobView,
    request?: AnalysisRequest,
  ): Promise<AnalysisReceipt> {
    const state = stateOf(view)
    const held = request ?? this.held.get(submission.job)?.request
    const spec = held?.environment ?? { id: 'scientific' }
    const settled = state === 'succeeded'
    const receipt: AnalysisReceipt = {
      schema: SCIENCE_SCHEMA,
      target: 'compute',
      job: submission.job,
      state,
      binding: submission.binding,
      environment: await this.environmentOf(submission.job, spec),
      limits: SCIENCE_LIMITS.compute,
      ...(settled && view.result !== undefined && { result: view.result }),
      outputs: (view.outputs ?? []).flatMap((output) =>
        output.name
          ? [
              {
                job: output.ref?.job ?? submission.job,
                output: output.ref?.output ?? output.name,
                ...(output.url && { url: output.url }),
                ...(output.digest && { digest: output.digest }),
                ...(output.bytes !== undefined && { bytes: output.bytes }),
                ...(output.media_type && { mediaType: output.media_type }),
              },
            ]
          : [],
      ),
      ...(view.python_error && {
        error: {
          code: view.python_error.code ?? 'python_error',
          message: view.python_error.message ?? 'the analysis raised',
        },
      }),
      ...(!view.python_error &&
        view.stderr_tail && { logs: { stderr: view.stderr_tail } }),
      recipe: recipeOf(held, spec),
    }
    return receipt
  }

  private browserReceipt(held: Held): AnalysisReceipt {
    const outcome = held.outcome
    const state: ScienceState = held.cancelled
      ? 'cancelled'
      : held.failure
        ? 'interrupted'
        : outcome?.timedOut
          ? 'cancelled'
          : outcome?.error
            ? 'failed'
            : 'succeeded'
    const error =
      held.failure ??
      (outcome?.error
        ? { code: 'python_error', message: outcome.error }
        : undefined)
    return {
      schema: SCIENCE_SCHEMA,
      target: 'browser',
      job: held.submission.job,
      state,
      binding: held.submission.binding,
      environment: {
        id: 'pyodide',
        // The run itself names the pin: a Pyodide build and its Python.
        ...(outcome?.pyodide && { lock: `pyodide@${outcome.pyodide}` }),
        ...(outcome?.python && { python: outcome.python }),
        requirements: [...(held.request.environment.requirements ?? [])],
      },
      limits: SCIENCE_LIMITS.browser,
      ...(state === 'succeeded' && outcome?.value !== undefined
        ? { result: valueOf(outcome.value) }
        : {}),
      // A figure the run drew travels in its answer; nothing here is a job output.
      outputs: [],
      ...((outcome?.stdout || outcome?.stderr) && {
        logs: {
          ...(outcome.stdout && { stdout: outcome.stdout }),
          ...(outcome.stderr && { stderr: outcome.stderr }),
        },
      }),
      ...(error && { error }),
      recipe: recipeOf(held.request, held.request.environment),
    }
  }

  /**
   * The environment a result is pinned to, from the job's own receipt. A job
   * that ended before anything was pinned keeps the spec, and says it pinned
   * nothing.
   */
  private async environmentOf(
    job: string,
    spec: EnvironmentSpec,
  ): Promise<EnvironmentIdentity> {
    const compute = this.compute
    let receipt: ComputeReceiptView | undefined
    try {
      receipt = (await compute?.call({ action: 'receipt', job })) as
        ComputeReceiptView | undefined
    } catch {
      // A job cancelled before it started has no receipt yet: the spec is what
      // was asked for, not what was pinned.
      receipt = undefined
    }
    const environment = receipt?.environment
    return {
      id: environment?.id ?? spec.id ?? 'scientific',
      ...(environment?.lock_digest && { lock: environment.lock_digest }),
      ...(environment?.python_version && {
        python: environment.python_version,
      }),
      ...(environment?.requirements && {
        requirements: [...environment.requirements],
      }),
      ...(environment?.extras && { extras: [...environment.extras] }),
    }
  }
}

/** A submission this page never made: its job id is not one it can read. */
const unknown = (submission: Submission) =>
  refuse(
    'submission-unknown',
    `${submission.job} was not submitted from this page, and this page keeps no handle of it; ask the target for it by id instead.`,
    { job: submission.job },
  )

/** What reproduces a result: the source, the inputs it read and the environment. */
const recipeOf = (
  request: AnalysisRequest | undefined,
  environment: EnvironmentSpec,
): AnalysisReceipt['recipe'] => ({
  source: request?.source ?? '',
  ...(request?.entry && { entry: request.entry }),
  ...(request?.params && { params: { ...request.params } }),
  ...(request?.seed !== undefined && { seed: request.seed }),
  environment: { ...environment },
})

/** The page's own request: the code, and what it needs installed first. */
const browserRequestOf = (request: AnalysisRequest): PythonRequest => ({
  code: request.source,
  ...(request.environment.requirements?.length && {
    packages: [...request.environment.requirements],
  }),
})

/** A browser value, as the worker answers it: JSON, or a repr it could not make JSON. */
const valueOf = (value: { json?: unknown; repr?: string }) =>
  'json' in value ? value.json : value.repr

/**
 * Reopens a stored receipt from a computation alone: the job's own record is
 * re-read by id, every output by reference, and the environment is required to
 * be the lock the numbers were produced under. Nothing of the page that made it
 * is consulted, and nothing is replayed from the receipt's memory.
 */
export async function reopenAnalysis(
  receipt: AnalysisReceipt,
  compute: AppCompute,
): Promise<{
  result?: unknown
  outputs: Array<{ name: string; bytes: Uint8Array; mediaType: string }>
}> {
  if (receipt.target !== 'compute')
    throw refuse(
      'reopen-unavailable',
      `${receipt.job} ran in a page\u2019s own Python, which keeps nothing: reopen it by re-running its recipe.`,
      { job: receipt.job },
    )
  const view = (await readOrRefuse(() =>
    compute.call({ action: 'result', job: receipt.job }),
  )) as JobView
  const state = stateOf(view)
  if (state !== 'succeeded')
    throw refuse(
      'reopen-unavailable',
      `${receipt.job} is ${state}, so it left no result to reopen.`,
      { job: receipt.job, state },
    )
  const pinned = (await readOrRefuse(() =>
    compute.call({ action: 'receipt', job: receipt.job }),
  )) as ComputeReceiptView
  const lock = pinned.environment?.lock_digest
  if (receipt.environment.lock && lock !== receipt.environment.lock)
    throw refuse(
      'environment-moved',
      `${receipt.job} was produced with ${receipt.environment.lock} and this host has ${lock ?? 'no lock'}: the same environment id is not the same packages.`,
      { job: receipt.job, lock, pinned: receipt.environment.lock },
    )
  const outputs: Array<{ name: string; bytes: Uint8Array; mediaType: string }> =
    []
  for (const output of receipt.outputs) {
    const stored = await readOrRefuse(() =>
      compute.output(receipt.job, output.output),
    )
    outputs.push({
      name: output.output,
      bytes: stored.bytes,
      mediaType: stored.mediaType,
    })
  }
  return { ...(view.result !== undefined && { result: view.result }), outputs }
}

/** A read the target refused, in this layer's one refusal vocabulary. */
async function readOrRefuse<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    const refusal = error as { code?: string; message?: string }
    throw refuse(
      refusal.code ?? 'target-failed',
      `The computation interface could not be read: ${refusal.message ?? String(error)}`,
      { cause: refusal.code },
    )
  }
}
