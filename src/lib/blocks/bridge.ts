// SOURCING: zod (every parameter a sandbox sends is parsed before use),
// picomatch (a path is allowed when one of the declared globs matches it),
// d3-dsv (CSV rows, with autoType for numbers and dates). The checks are this
// app's capability model (plan D9): a block reaches exactly what it declared.
import { autoType, csvParse } from 'd3-dsv'
import picomatch from 'picomatch'
import { z } from 'zod'
import type { AppCompute } from '@/lib/theorem/app-compute'
import type { WorkspaceClient } from '@/lib/workspace/types'
import type { Capabilities } from './declarations'
import {
  DB_READS,
  EXPERIMENT_EXECUTOR_KINDS,
  HYPOTHESIS_STANCES,
  MAX_CELL_ERROR,
  MAX_CELL_SHOWS,
  MAX_OBSERVATION_COALESCING_KEY,
  MAX_OBSERVATION_EVIDENCE,
  MAX_OBSERVATION_STATE,
  MAX_OBSERVATION_SUMMARY,
  MAX_OUTLINE,
  MAX_SNAPSHOT,
  OBSERVATION_DELIVERIES,
  OBSERVATION_KINDS,
  OBSERVATION_STRATA,
  call,
  isComputeReadOnly,
  serve,
} from './sandbox/protocol'
import type {
  ArtifactObservation,
  ArtifactResolution,
  CapabilityFailure,
  CapabilityInvokeParams,
  CapabilityMethod,
  CapabilityOutcome,
  CapabilityQueryParams,
  CellStatus,
  DbFailure,
  DbMethod,
  DbOutcome,
  DbRead,
  DossierContext,
  DossierState,
  EnvironmentObservationDelivery,
  FileFormat,
  FrameError,
  FrameInteractionState,
  FrameReadinessPolicy,
  FrameReadySignal,
  ListedFile,
  ModelTrace,
  PageMethods,
  ReopenedRun,
  Rpc,
  RunRequestResult,
  SandboxExperimentInput,
  SandboxExperimentRecord,
  SandboxMethods,
  SandboxObservation,
  AppSelection,
} from './sandbox/protocol'

/** Shared state collections, as the page keeps them for a workspace. */
export interface StateCollections {
  /** Shared across replicas of one live document. */
  owner?: object
  /** Only an active frame may finish already queued saves on unmount. */
  drainTarget?: () => StateCollections | undefined
  snapshot: (name: string) => Record<string, unknown>
  set: (name: string, key: string, value: unknown) => void | Promise<void>
  delete: (name: string, key: string) => void | Promise<void>
  subscribe: (
    name: string,
    listener: (value: Record<string, unknown>) => void,
  ) => () => void
}

/**
 * The graph databases the page keeps for one App, by declared name. The page
 * holds them because a frame on an origin of its own has no storage.
 */
export interface AppDatabases {
  call: (name: string, method: DbMethod, args: unknown) => Promise<unknown>
  /** Keeps a read current. Returns the function that stops it. */
  subscribe: (
    name: string,
    read: { method: DbRead; args: unknown },
    next: (value: unknown) => void,
    error: (failure: DbFailure) => void,
  ) => () => void
}

/** A database failure as the frame is told of it. */
export function dbFailure(error: unknown): DbFailure {
  const code = (error as { code?: unknown } | null)?.code
  return {
    code: typeof code === 'string' ? code : 'database_failure',
    message: error instanceof Error ? error.message : String(error),
  }
}

/** A capability instance a frame may reach, and what it may do there. */
export interface CapabilityScope {
  instanceId: string
  methods: ReadonlyArray<CapabilityMethod>
  /** The action keys `invoke` may name. */
  actions: ReadonlyArray<string>
}

/**
 * Capability calls the host makes for a frame with its own session: the frame
 * names an instance and an action, never a credential.
 */
export interface AppCapabilities {
  /** What the module declared and the person allowed; anything else is denied. */
  scope: ReadonlyArray<CapabilityScope>
  describe: (instanceId: string) => Promise<unknown>
  query: (request: CapabilityQueryParams) => Promise<unknown>
  invoke: (request: CapabilityInvokeParams) => Promise<unknown>
}

/** A capability's refusal as the frame is told of it: a problem's code and detail. */
export function capabilityFailure(error: unknown): CapabilityFailure {
  const body = (error as { body?: unknown } | null)?.body
  const problem =
    body !== null && typeof body === 'object'
      ? (body as Record<string, unknown>)
      : {}
  return {
    code:
      typeof problem.code === 'string' ? problem.code : 'capability_failure',
    message:
      typeof problem.detail === 'string'
        ? problem.detail
        : error instanceof Error
          ? error.message
          : String(error),
  }
}

/** What the page lends one block. */
export interface BridgeHost {
  client: Pick<WorkspaceClient, 'read' | 'tree' | 'write'>
  /**
   * A limit the person set (a sandboxed module): only the files, state,
   * databases and runs it names. Absent, the block may use them all.
   */
  capabilities?: Capabilities
  state: StateCollections
  /** Absent where a block has no databases: a declared `db` is then refused. */
  db?: AppDatabases
  /** Starts an agent block; the bridge has already checked any limit. */
  run: (target: string) => Promise<RunRequestResult>
  /** `fills`: the page is laid out by its viewport, so the page chooses its height. */
  onResize?: (height: number, fills?: boolean) => void
  onSelection?: (selection: AppSelection) => void
  /** Only the host can authorize automatic discussion for this App. */
  isProactiveWatchEnabled?: () => boolean
  /** The frame emitted an environment observation (parameter change, finding, constraint violation). */
  onObservation?: (
    observation: SandboxObservation,
  ) => boolean | void | Promise<boolean | void>
  /** The frame appended one or more entries to the durable experiment ledger. */
  onRecordExperiments?: (
    entries: Array<SandboxExperimentInput>,
  ) => number | Promise<number>
  /** The frame queried recorded experiments for this instrument. */
  onListExperiments?: () =>
    | Array<SandboxExperimentRecord>
    | Promise<Array<SandboxExperimentRecord>>
  /** The App asked where it is shown (`theorem.presentation`). */
  onPresentationRead?: () => void
  /** The frame's code threw and nothing caught it. */
  onError?: (error: FrameError) => void
  /** A notebook cell first showed its value or its failure. */
  onStatus?: (status: CellStatus) => void
  /** The frame explicitly signalled that state is hydrated and interaction is ready. */
  onReady?: (signal: FrameReadySignal) => void
  /** The frame declared whether layout-resize fallback readiness is disallowed. */
  onReadinessPolicy?: (policy: FrameReadinessPolicy) => void
  /** The frame reported in-iframe pointer drag or IME composition begin/end. */
  onInteractionState?: (state: FrameInteractionState) => void
  /** A static copy of the frame, unsanitized: snapshots.ts cleans it before showing it. */
  onSnapshot?: (html: string, outline?: string) => void
  /** The page's conversation, where questions asked from inside the App go. */
  dossier?: AppDossier
  /** Writes a model trace as a Rerun recording. Absent where no Theorem backend is reached. */
  recording?: (trace: ModelTrace) => Promise<Uint8Array>
  /** Keeps the App's runs and results durably. Absent where no Theorem backend is reached. */
  artifacts?: AppArtifacts
  /** Capability instances a sandboxed module was allowed. Absent: every capability call is denied. */
  capability?: AppCapabilities
  /** Theorem's computations (theorem/app-compute.ts). Absent where no Theorem backend is reached. */
  compute?: AppCompute
}

/**
 * The durable store an App's runs and results reach (theorem/app-artifacts.ts):
 * the host names the revision running as the source of a run that names none.
 */
export interface AppArtifacts {
  record: (
    run: Record<string, unknown>,
    domain: string,
    observations: Array<ArtifactObservation>,
  ) => Promise<{ through: string | null; source: unknown }>
  result: (
    result: Record<string, unknown>,
    bytes: Uint8Array,
  ) => Promise<{ id: string }>
  resolve: (subject: Record<string, unknown>) => Promise<ArtifactResolution>
  /** The revision running, as a result computed now names its source. */
  source: () => unknown
  /** A kept result and its bytes, checked against their digests. */
  open: (id: string) => Promise<{ result: unknown; bytes: Uint8Array }>
  /** A kept run with every moment it holds, checked against its chunks and digests. */
  run: (id: string) => Promise<ReopenedRun>
}

/** The most bytes one App result carries across the bridge; the store's blob bound. */
export const MAX_ARTIFACT_BYTES = 1024 * 1024

/** The page's one conversation, as an App's questions and their replies reach it. */
export interface AppDossier {
  ask: (text: string, context: DossierContext) => Promise<void>
  /** The App's part of the conversation now. */
  state: () => DossierState
  subscribe: (listener: (state: DossierState) => void) => () => void
  /** Opens the App's source where `name` is written; false when it is not. */
  source: (name: string) => boolean
}

/** The longest question an App may put to the conversation, in characters. */
export const MAX_DOSSIER_QUESTION = 4000

/** A call a block made that its declarations do not allow. */
export class BridgeDenied extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BridgeDenied'
  }
}

/**
 * A workspace path a block may name: relative, forward slashes, no `.` or
 * `..` segments, nothing hidden (the folder's `.theorem` and dotfiles).
 */
export function checkPath(path: string): string {
  const segments = path.split('/')
  if (
    !path ||
    path.includes('\\') ||
    path.includes('\0') ||
    segments.some((segment) => !segment || segment.startsWith('.'))
  )
    throw new BridgeDenied(`"${path}" is not a path inside the folder`)
  return path
}

const name = z.string().min(1).max(200)
/** The most a view's selection state may be, as JSON, so a reference to it stays small. */
const MAX_SELECTION_STATE = 4096

const params = {
  read: z.object({
    path: z.string(),
    as: z.enum(['text', 'json', 'csv', 'bytes']),
  }),
  list: z.object({ glob: z.string().min(1) }),
  write: z.object({ path: z.string(), text: z.string() }),
  open: z.object({ name }),
  set: z.object({ name, key: z.string().min(1), value: z.json() }),
  remove: z.object({ name, key: z.string().min(1) }),
  run: z.object({ target: z.string() }),
  db: z.object({
    name,
    method: z.enum([...DB_READS, 'mutate']),
    args: z.json().optional(),
  }),
  subscribe: z.object({
    name,
    id: z.number().int().nonnegative(),
    method: z.enum(DB_READS),
    args: z.json().optional(),
  }),
  unsubscribe: z.object({ id: z.number().int().nonnegative() }),
  error: z.object({
    message: z.string().max(2000),
    name: z.string().max(200).optional(),
    line: z.number().int().nonnegative().optional(),
    column: z.number().int().nonnegative().optional(),
    stack: z.string().max(8000).optional(),
  }),
  status: z.object({
    cell: z.string().max(200),
    stage: z.enum(['ready', 'failed']),
    error: z.string().max(MAX_CELL_ERROR).optional(),
    shows: z.string().max(MAX_CELL_SHOWS).optional(),
  }),
  ready: z.object({
    kind: z.enum(['app', 'procedural', 'scene', '3d']).optional(),
    hydrated: z.boolean().optional(),
    stateRestored: z.boolean().optional(),
    subjectRendered: z.boolean().optional(),
    firstSubjectRendered: z.boolean().optional(),
    shadersReady: z.boolean().optional(),
    assetsReady: z.boolean().optional(),
    drawnPrimitives: z.number().int().nonnegative().optional(),
    interactionReady: z.boolean().optional(),
    stateSchemaVersion: z.string().max(120).optional(),
    constructionRevision: z.number().int().nonnegative().optional(),
    packageDigest: z.string().max(200).optional(),
  }),
  readinessPolicy: z.object({
    explicitOnly: z.boolean(),
    kind: z.enum(['app', 'procedural', 'scene', '3d']).optional(),
    requireSceneEvidence: z.boolean().optional(),
  }),
  interactionState: z.object({
    kind: z.enum(['pointer', 'composition', 'editing']),
    active: z.boolean(),
  }),
  resize: z.object({
    height: z.number().finite().nonnegative(),
    fills: z.boolean().optional(),
  }),
  selection: z.object({
    text: z.string().max(4096),
    rowId: z.string().max(200).optional(),
    field: z.string().max(200).optional(),
    entityId: z.string().max(200).optional(),
    entityLabel: z.string().max(200).optional(),
    cellId: z.string().max(200).optional(),
    source: z.string().max(300).optional(),
    ids: z.array(z.string().max(200)).max(200).optional(),
    state: z
      .record(z.string(), z.json())
      .refine((state) => JSON.stringify(state).length <= MAX_SELECTION_STATE, {
        message: `A view's state is at most ${MAX_SELECTION_STATE} characters`,
      })
      .optional(),
  }),
  observation: z.object({
    kind: z.enum(OBSERVATION_KINDS),
    summary: z.string().trim().min(1).max(MAX_OBSERVATION_SUMMARY),
    state: z
      .record(z.string(), z.json())
      .refine((state) => JSON.stringify(state).length <= MAX_OBSERVATION_STATE, {
        message: `An observation's state is at most ${MAX_OBSERVATION_STATE} characters`,
      })
      .optional(),
    coalescingKey: z
      .string()
      .trim()
      .min(1)
      .max(MAX_OBSERVATION_COALESCING_KEY)
      .optional(),
    delivery: z.enum(OBSERVATION_DELIVERIES).optional(),
    anchorId: z.string().trim().min(1).max(200).optional(),
    stratum: z.enum(OBSERVATION_STRATA).optional(),
    evidence: z
      .object({
        inputSnapshot: z.record(z.string(), z.json()).optional(),
        units: z.record(z.string().max(120), z.string().max(64)).optional(),
        assumptions: z
          .array(z.string().trim().min(1).max(300))
          .max(32)
          .optional(),
        result: z.json().optional(),
        hypothesisId: z.string().trim().min(1).max(200).optional(),
        stance: z.enum(HYPOTHESIS_STANCES).optional(),
        note: z.string().trim().max(500).optional(),
        runReference: z.string().trim().min(1).max(200).optional(),
      })
      .refine(
        (evidence) =>
          JSON.stringify(evidence).length <= MAX_OBSERVATION_EVIDENCE,
        {
          message: `An observation's evidence is at most ${MAX_OBSERVATION_EVIDENCE} characters`,
        },
      )
      .optional(),
  }),
  experimentsRecord: z.strictObject({
    entries: z
      .array(
        z.strictObject({
          label: z.string().trim().min(1).max(200).optional(),
          inputs: z.record(z.string(), z.json()),
          outputs: z.record(z.string(), z.json()),
          units: z.record(z.string().max(120), z.string().max(64)).optional(),
          assumptions: z
            .array(z.string().trim().min(1).max(300))
            .max(32)
            .optional(),
          constraintViolated: z.string().trim().min(1).max(300).optional(),
          hypothesisId: z.string().trim().min(1).max(200).optional(),
          executorKind: z.enum(EXPERIMENT_EXECUTOR_KINDS).optional(),
        }),
      )
      .min(1)
      .max(200),
  }),
  ask: z.object({
    text: z.string().trim().min(1).max(MAX_DOSSIER_QUESTION),
    context: z.record(z.string(), z.json()),
  }),
  source: z.object({ name: z.string().min(1).max(200) }),
  record: z.strictObject({
    run: z.record(z.string(), z.json()),
    domain: z.string().trim().min(1).max(200),
    observations: z
      .array(
        z.strictObject({
          index: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
          time: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
          stateDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
          state: z.string().max(MAX_ARTIFACT_BYTES).optional(),
        }),
      )
      .min(1)
      .max(4096),
  }),
  result: z.strictObject({
    result: z.record(z.string(), z.json()),
    bytes: z
      .instanceof(Uint8Array)
      .refine(
        (bytes) => bytes.length > 0 && bytes.length <= MAX_ARTIFACT_BYTES,
        {
          message: `A result's bytes are 1 to ${MAX_ARTIFACT_BYTES} bytes.`,
        },
      ),
  }),
  resolve: z.strictObject({ subject: z.record(z.string(), z.json()) }),
  openResult: z.strictObject({ id: z.string().regex(/^sha256:[0-9a-f]{64}$/) }),
  openRun: z.strictObject({ id: z.string().min(1).max(256) }),
  computeCall: z.strictObject({
    request: z
      .record(z.string(), z.json())
      .refine((request) => typeof request.action === 'string', {
        message: 'A computation call names its `action`.',
      }),
  }),
  computeOutput: z.strictObject({
    job: z.string().min(1).max(200),
    name: z.string().min(1).max(200),
  }),
  trace: z.strictObject({
    recordingId: z.string().trim().min(1).max(200),
    frames: z.array(
      z.strictObject({
        cycle: z.number().int(),
        cause: z.string().max(2000),
        values: z.record(
          z.string().max(400),
          z.record(
            z.string().max(200),
            z.union([z.number().finite(), z.string().max(4000)]),
          ),
        ),
      }),
    ),
    layout: z
      .strictObject({
        plots: z
          .array(
            z.strictObject({
              title: z.string().max(200),
              ports: z
                .array(
                  z.strictObject({
                    part: z.string().max(400),
                    port: z.string().max(200),
                  }),
                )
                .max(64),
            }),
          )
          .max(24)
          .optional(),
      })
      .optional(),
  }),
  capabilityDescribe: z.strictObject({ instanceId: name }),
  capabilityQuery: z.strictObject({
    instanceId: name,
    viewKey: name.optional(),
    query: z.record(z.string(), z.json()).optional(),
    cursor: z.string().min(1).max(4096).optional(),
    limit: z.number().int().positive().optional(),
  }),
  capabilityInvoke: z.strictObject({
    instanceId: name,
    actionKey: name,
    inputs: z.record(z.string(), z.json()),
    recordId: name.optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
    invocationKey: name.optional(),
  }),
  snapshot: z.object({
    html: z.string().max(MAX_SNAPSHOT),
    // What is on the page by role and name. Longer than the limit is dropped,
    // not refused: the copy is still good.
    outline: z.string().optional(),
  }),
}

/** The most reads one frame may keep subscribed. */
const MAX_DB_SUBSCRIPTIONS = 64

/** The tallest a block frame may ask to be, in CSS pixels. */
const MAX_HEIGHT = 20_000

function matcher(globs: Array<string>): (path: string) => boolean {
  if (!globs.length) return () => false
  const test = picomatch(globs, { dot: false })
  return (path) => test(path)
}

/** A file's bytes as a block asked for them: text, JSON, CSV rows or bytes. */
export function decodeFile(bytes: Uint8Array, as: FileFormat): unknown {
  if (as === 'bytes') return bytes
  const text = new TextDecoder().decode(bytes)
  if (as === 'text') return text
  if (as === 'json') return JSON.parse(text) as unknown
  // A plain array: d3-dsv's `columns` property does not survive cloning.
  return [...csvParse(text, autoType)]
}

/**
 * The capabilities the host lends, for one call. A module reaches a capability
 * only through the host, and only where its manifest declared the instance
 * (and the action) and the person allowed it; any other call is refused.
 */
function lentCapability(
  host: BridgeHost,
  instanceId: string,
  method: CapabilityMethod,
  actionKey?: string,
) {
  const lent = host.capability
  const scope = lent?.scope.find((one) => one.instanceId === instanceId)
  if (!lent || !scope)
    throw new BridgeDenied(
      `capability("${instanceId}") is not among the capability instances this module was allowed`,
    )
  if (!scope.methods.includes(method))
    throw new BridgeDenied(
      `capability.${method} on "${instanceId}" was not allowed`,
    )
  if (actionKey !== undefined && !scope.actions.includes(actionKey))
    throw new BridgeDenied(
      `the action "${actionKey}" of "${instanceId}" is not among the actions this module was allowed`,
    )
  return lent
}

/** A capability call as the frame is answered: its value, or the refusal it met. */
async function capabilityOutcome(
  reach: () => Promise<unknown>,
): Promise<CapabilityOutcome> {
  try {
    return { ok: true, value: await reach() }
  } catch (error) {
    return { ok: false, error: capabilityFailure(error) }
  }
}

// Keep only the keys touched during overlapping drains. A later frame's
// edit takes precedence even if the previous port delivers its save last.
// Number drains in closing order so a write checks one key regardless of
// how many recently removed frames have yet to finish.
const drains = new WeakMap<
  object,
  { next: number; count: number; latest: Map<string, number> }
>()

export function frameWrites(state: StateCollections) {
  const owner = state.owner ?? state
  let order: number | undefined
  let target = state
  const saving = new Set<Promise<void>>()
  function track(saved: void | Promise<void>) {
    if (saved) {
      saving.add(saved)
      const done = () => saving.delete(saved)
      void saved.then(done, done)
    }
    return saved
  }
  return {
    startDrain() {
      const allowed = state.drainTarget ? state.drainTarget() : state
      if (!allowed) return false
      target = allowed
      const pending = drains.get(owner) ?? {
        next: 0,
        count: 0,
        latest: new Map<string, number>(),
      }
      order = pending.next++
      pending.count++
      drains.set(owner, pending)
      return true
    },
    finished: () => Promise.allSettled(saving),
    stopDrain() {
      const pending = drains.get(owner)
      if (order === undefined || !pending) return
      order = undefined
      if (--pending.count === 0) drains.delete(owner)
    },
    write(
      collectionName: string,
      key: string,
      apply: (to: StateCollections) => void | Promise<void>,
    ) {
      const pending = drains.get(owner)
      if (!pending) return track(apply(target))
      const path = JSON.stringify([collectionName, key])
      const writer = order ?? pending.next
      if ((pending.latest.get(path) ?? -1) > writer)
        throw new BridgeDenied('A newer frame already edited this entry.')
      // The authority check and the replica change are synchronous. A
      // refused operation must not invalidate an earlier authorised save.
      const saved = track(apply(target))
      pending.latest.set(path, writer)
      return saved
    },
  }
}

/**
 * Serves the page side of one block's bridge. Every call is parsed, and
 * checked against the person's limit when they set one, before it touches
 * the folder.
 * Returns a function that stops the state subscriptions it opened.
 */
export function serveBridge(
  rpc: Rpc,
  host: BridgeHost,
  writes = frameWrites(host.state),
): () => void {
  serve<PageMethods, 'frame.selection'>(rpc, 'frame.selection', (raw) => {
    host.onSelection?.(params.selection.parse(raw))
    return null
  })
  serve<PageMethods, 'frame.observe'>(rpc, 'frame.observe', async (raw) => {
    const parsed = params.observation.parse(raw)
    if (!host.onObservation) return { accepted: false }
    // Proactive-turn authority fence (Spec §2.2): an untrusted sandbox iframe
    // MUST NOT self-authorize LLM inference spend via `proactive_turn`.
    const clampedDelivery: EnvironmentObservationDelivery | undefined =
      parsed.delivery === 'proactive_turn' && !host.isProactiveWatchEnabled?.()
        ? 'safe_checkpoint'
        : parsed.delivery
    const fenced: SandboxObservation = {
      ...parsed,
      ...(clampedDelivery !== undefined ? { delivery: clampedDelivery } : {}),
      fromSandbox: true,
    }
    const result = await host.onObservation(fenced)
    return { accepted: result !== false }
  })
  serve<PageMethods, 'experiments.record'>(
    rpc,
    'experiments.record',
    async (raw) => {
      const { entries } = params.experimentsRecord.parse(raw)
      if (!host.onRecordExperiments) return { recorded: 0 }
      const recorded = await host.onRecordExperiments(entries)
      return { recorded }
    },
  )
  serve<PageMethods, 'experiments.list'>(rpc, 'experiments.list', async () => {
    if (!host.onListExperiments) return { experiments: [] }
    const experiments = await host.onListExperiments()
    return { experiments }
  })
  serve<PageMethods, 'presentation.read'>(rpc, 'presentation.read', () => {
    host.onPresentationRead?.()
    return null
  })
  const { capabilities } = host
  const any = () => true
  const mayRead = capabilities ? matcher(capabilities.read) : any
  const mayWrite = capabilities ? matcher(capabilities.write) : any
  const subscriptions = new Map<string, () => void>()

  const collection = (value: string) => {
    if (capabilities && !capabilities.state.includes(value))
      throw new BridgeDenied(
        `state("${value}") is not among the collections this module was allowed`,
      )
    return value
  }

  serve<PageMethods, 'files.read'>(rpc, 'files.read', async (raw) => {
    const { path, as } = params.read.parse(raw)
    if (!mayRead(checkPath(path)))
      throw new BridgeDenied(
        `files.read("${path}") is not among the files this module was allowed`,
      )
    const { bytes } = await host.client.read(path)
    return decodeFile(bytes, as)
  })

  serve<PageMethods, 'files.list'>(rpc, 'files.list', async (raw) => {
    const { glob } = params.list.parse(raw)
    const requested = picomatch(glob, { dot: false })
    const entries = await host.client.tree()
    return entries
      .filter(
        (entry) =>
          entry.kind === 'file' && requested(entry.path) && mayRead(entry.path),
      )
      .map(({ path, size, mtimeMs }): ListedFile => ({ path, size, mtimeMs }))
  })

  serve<PageMethods, 'files.write'>(rpc, 'files.write', async (raw) => {
    const { path, text } = params.write.parse(raw)
    if (!mayWrite(checkPath(path)))
      throw new BridgeDenied(
        `files.write("${path}") is not among the files this module was allowed`,
      )
    return host.client.write(path, text)
  })

  serve<PageMethods, 'state.open'>(rpc, 'state.open', (raw) => {
    const value = collection(params.open.parse(raw).name)
    if (!subscriptions.has(value))
      subscriptions.set(
        value,
        host.state.subscribe(value, (snapshot) => {
          void call<SandboxMethods, 'state.changed'>(rpc, 'state.changed', {
            name: value,
            value: snapshot,
          }).catch(() => {})
        }),
      )
    return host.state.snapshot(value)
  })

  serve<PageMethods, 'state.set'>(rpc, 'state.set', async (raw) => {
    const { name: value, key, value: item } = params.set.parse(raw)
    await writes.write(collection(value), key, (state) =>
      state.set(value, key, item),
    )
    return null
  })

  serve<PageMethods, 'state.delete'>(rpc, 'state.delete', async (raw) => {
    const { name: value, key } = params.remove.parse(raw)
    await writes.write(collection(value), key, (state) =>
      state.delete(value, key),
    )
    return null
  })

  const reads = new Map<number, () => void>()
  const database = (value: string): AppDatabases => {
    if (capabilities && !capabilities.db.includes(value))
      throw new BridgeDenied(
        `db("${value}") is not among the databases this module was allowed`,
      )
    if (!host.db)
      throw new BridgeDenied('Databases are not available to this block.')
    return host.db
  }

  serve<PageMethods, 'db.call'>(rpc, 'db.call', async (raw) => {
    const { name: value, method, args } = params.db.parse(raw)
    const databases = database(value)
    try {
      const result = await databases.call(value, method, args ?? null)
      return { ok: true, value: result } satisfies DbOutcome
    } catch (error) {
      return { ok: false, error: dbFailure(error) } satisfies DbOutcome
    }
  })

  serve<PageMethods, 'db.subscribe'>(rpc, 'db.subscribe', (raw) => {
    const { name: value, id, method, args } = params.subscribe.parse(raw)
    const databases = database(value)
    if (reads.has(id)) throw new BridgeDenied(`subscription ${id} is in use`)
    if (reads.size >= MAX_DB_SUBSCRIPTIONS)
      throw new BridgeDenied(
        `A block keeps at most ${MAX_DB_SUBSCRIPTIONS} reads subscribed.`,
      )
    const tell = (outcome: DbOutcome) => {
      void call<SandboxMethods, 'db.changed'>(rpc, 'db.changed', {
        id,
        outcome,
      }).catch(() => {})
    }
    reads.set(
      id,
      databases.subscribe(
        value,
        { method, args: args ?? null },
        (result) => tell({ ok: true, value: result }),
        (failure) => tell({ ok: false, error: failure }),
      ),
    )
    return null
  })

  serve<PageMethods, 'db.unsubscribe'>(rpc, 'db.unsubscribe', (raw) => {
    const { id } = params.unsubscribe.parse(raw)
    reads.get(id)?.()
    reads.delete(id)
    return null
  })

  serve<PageMethods, 'run.request'>(rpc, 'run.request', (raw) => {
    const { target } = params.run.parse(raw)
    if (capabilities && !capabilities.run.includes(target))
      throw new BridgeDenied(
        `run("${target}") is not among the runs this module was allowed`,
      )
    return host.run(target)
  })

  serve<PageMethods, 'frame.error'>(rpc, 'frame.error', (raw) => {
    host.onError?.(params.error.parse(raw))
    return null
  })

  serve<PageMethods, 'frame.status'>(rpc, 'frame.status', (raw) => {
    host.onStatus?.(params.status.parse(raw))
    return null
  })

  serve<PageMethods, 'frame.ready'>(rpc, 'frame.ready', (raw) => {
    host.onReady?.(params.ready.parse(raw))
    return null
  })

  serve<PageMethods, 'frame.readiness_policy'>(
    rpc,
    'frame.readiness_policy',
    (raw) => {
      host.onReadinessPolicy?.(params.readinessPolicy.parse(raw))
      return null
    },
  )

  serve<PageMethods, 'frame.interaction_state'>(
    rpc,
    'frame.interaction_state',
    (raw) => {
      host.onInteractionState?.(params.interactionState.parse(raw))
      return null
    },
  )

  serve<PageMethods, 'frame.resize'>(rpc, 'frame.resize', (raw) => {
    const { height, fills } = params.resize.parse(raw)
    host.onResize?.(Math.min(height, MAX_HEIGHT), fills)
    return null
  })

  serve<PageMethods, 'frame.snapshot'>(rpc, 'frame.snapshot', (raw) => {
    const { html, outline } = params.snapshot.parse(raw)
    host.onSnapshot?.(
      html,
      outline !== undefined && outline.length <= MAX_OUTLINE
        ? outline
        : undefined,
    )
    return null
  })

  const dossier = () => {
    if (!host.dossier)
      throw new BridgeDenied('This App is not shown in a conversation.')
    return host.dossier
  }
  let watching: (() => void) | undefined
  serve<PageMethods, 'dossier.ask'>(rpc, 'dossier.ask', async (raw) => {
    const { text, context } = params.ask.parse(raw)
    await dossier().ask(text, context)
    return null
  })
  serve<PageMethods, 'dossier.watch'>(rpc, 'dossier.watch', () => {
    if (!host.dossier)
      return {
        available: false,
        running: false,
        messages: [],
      } satisfies DossierState
    watching ??= host.dossier.subscribe((state) => {
      void call<SandboxMethods, 'dossier.changed'>(
        rpc,
        'dossier.changed',
        state,
      ).catch(() => {})
    })
    return host.dossier.state()
  })
  serve<PageMethods, 'dossier.source'>(rpc, 'dossier.source', (raw) => ({
    found: dossier().source(params.source.parse(raw).name),
  }))

  const artifacts = () => {
    if (!host.artifacts)
      throw new BridgeDenied(
        'This App is shown where no Theorem backend keeps runs or results.',
      )
    return host.artifacts
  }
  serve<PageMethods, 'artifacts.record'>(
    rpc,
    'artifacts.record',
    async (raw) => {
      const { run, domain, observations } = params.record.parse(raw)
      return artifacts().record(run, domain, observations)
    },
  )
  serve<PageMethods, 'artifacts.result'>(
    rpc,
    'artifacts.result',
    async (raw) => {
      const { result, bytes } = params.result.parse(raw)
      return artifacts().result(result, bytes)
    },
  )
  serve<PageMethods, 'artifacts.resolve'>(
    rpc,
    'artifacts.resolve',
    async (raw) => artifacts().resolve(params.resolve.parse(raw).subject),
  )
  serve<PageMethods, 'artifacts.source'>(rpc, 'artifacts.source', () =>
    artifacts().source(),
  )
  serve<PageMethods, 'artifacts.open'>(rpc, 'artifacts.open', async (raw) =>
    artifacts().open(params.openResult.parse(raw).id),
  )
  serve<PageMethods, 'artifacts.run'>(rpc, 'artifacts.run', async (raw) =>
    artifacts().run(params.openRun.parse(raw).id),
  )

  serve<PageMethods, 'capability.describe'>(
    rpc,
    'capability.describe',
    (raw) => {
      const { instanceId } = params.capabilityDescribe.parse(raw)
      const lent = lentCapability(host, instanceId, 'describe')
      return capabilityOutcome(() => lent.describe(instanceId))
    },
  )
  serve<PageMethods, 'capability.query'>(rpc, 'capability.query', (raw) => {
    const request = params.capabilityQuery.parse(raw)
    const lent = lentCapability(host, request.instanceId, 'query')
    return capabilityOutcome(() => lent.query(request))
  })
  serve<PageMethods, 'capability.invoke'>(rpc, 'capability.invoke', (raw) => {
    const request = params.capabilityInvoke.parse(raw)
    const lent = lentCapability(
      host,
      request.instanceId,
      'invoke',
      request.actionKey,
    )
    return capabilityOutcome(() => lent.invoke(request))
  })

  const compute = () => {
    if (!host.compute)
      throw new BridgeDenied(
        'This App is shown where no Theorem backend runs computations.',
      )
    return host.compute
  }
  serve<PageMethods, 'compute.call'>(rpc, 'compute.call', async (raw) =>
    compute().call(params.computeCall.parse(raw).request),
  )
  serve<PageMethods, 'compute.output'>(rpc, 'compute.output', async (raw) => {
    const { job, name: output } = params.computeOutput.parse(raw)
    return compute().output(job, output)
  })

  serve<PageMethods, 'trace.recording'>(rpc, 'trace.recording', async (raw) => {
    if (!host.recording)
      throw new BridgeDenied(
        'This App is shown where no Theorem backend writes recordings.',
      )
    return host.recording(params.trace.parse(raw))
  })

  return () => {
    watching?.()
    for (const unsubscribe of subscriptions.values()) unsubscribe()
    subscriptions.clear()
    for (const stop of reads.values()) stop()
    reads.clear()
  }
}

/**
 * Single-owner authority gate for a live frame bridge.
 *
 * Putting `inert` on a standby iframe prevents focus, pointer, and
 * accessibility leaks, but does NOT stop standby JavaScript from writing shared
 * state or invoking external host effects. Wrapping `BridgeHost` with
 * `createAuthoritativeHost` enforces host-side write/effect fencing while a
 * standby candidate prepares AND immediately revokes the outgoing revision's
 * write authority at atomic swap or cancellation time.
 */
export interface AuthorityGate {
  isAuthoritative: () => boolean
  reason?: () => string
}

export function createAuthoritativeHost(
  host: BridgeHost,
  gate: AuthorityGate,
): BridgeHost {
  const requireAuthority = (operation: string) => {
    if (!gate.isAuthoritative()) {
      const why =
        gate.reason?.() ??
        'This frame is not the active authoritative owner for this artifact.'
      throw new BridgeDenied(`${operation} fenced: ${why}`)
    }
  }

  return {
    ...host,
    client: {
      read: (path) => host.client.read(path),
      tree: () => host.client.tree(),
      write: (path, text) => {
        requireAuthority('files.write')
        return host.client.write(path, text)
      },
    },
    state: {
      owner: host.state.owner ?? host.state,
      drainTarget: () => (gate.isAuthoritative() ? host.state : undefined),
      snapshot: (collectionName) => host.state.snapshot(collectionName),
      subscribe: (collectionName, listener) =>
        host.state.subscribe(collectionName, listener),
      set: (collectionName, key, value) => {
        requireAuthority('state.set')
        return host.state.set(collectionName, key, value)
      },
      delete: (collectionName, key) => {
        requireAuthority('state.delete')
        return host.state.delete(collectionName, key)
      },
    },
    ...(host.db && {
      db: {
        call: (dbName, method, args) => {
          if (method === 'mutate') requireAuthority('db.mutate')
          return host.db!.call(dbName, method, args)
        },
        subscribe: (dbName, read, next, error) =>
          host.db!.subscribe(dbName, read, next, error),
      },
    }),
    run: (target) => {
      requireAuthority('run.request')
      return host.run(target)
    },
    ...(host.dossier && {
      dossier: {
        state: () => host.dossier!.state(),
        subscribe: (listener) => host.dossier!.subscribe(listener),
        source: (sourceName) => host.dossier!.source(sourceName),
        ask: (text, context) => {
          requireAuthority('dossier.ask')
          return host.dossier!.ask(text, context)
        },
      },
    }),
    ...(host.recording && {
      recording: (trace) => {
        requireAuthority('trace.recording')
        return host.recording!(trace)
      },
    }),
    ...(host.artifacts && {
      artifacts: {
        source: () => host.artifacts!.source(),
        open: (id) => host.artifacts!.open(id),
        run: (id) => host.artifacts!.run(id),
        resolve: (subject) => host.artifacts!.resolve(subject),
        record: (run, domain, observations) => {
          requireAuthority('artifacts.record')
          return host.artifacts!.record(run, domain, observations)
        },
        result: (result, bytes) => {
          requireAuthority('artifacts.result')
          return host.artifacts!.result(result, bytes)
        },
      },
    }),
    ...(host.capability && {
      capability: {
        scope: host.capability.scope,
        describe: (instanceId) => host.capability!.describe(instanceId),
        query: (request) => host.capability!.query(request),
        invoke: (request) => {
          requireAuthority('capability.invoke')
          return host.capability!.invoke(request)
        },
      },
    }),
    ...(host.compute && {
      compute: {
        ...host.compute,
        call: (request) => {
          if (!isComputeReadOnly(request)) requireAuthority('compute.call')
          return host.compute!.call(request)
        },
        output: (job, outputName) => host.compute!.output(job, outputName),
      },
    }),
    onSelection: (selection) => {
      if (!gate.isAuthoritative()) return
      host.onSelection?.(selection)
    },
    onObservation: (observation) => {
      if (!gate.isAuthoritative()) return false
      return host.onObservation?.(observation)
    },
    ...(host.onRecordExperiments && {
      onRecordExperiments: (entries) => {
        requireAuthority('experiments.record')
        return host.onRecordExperiments!(entries)
      },
    }),
    ...(host.onListExperiments && {
      onListExperiments: () => host.onListExperiments!(),
    }),
    onInteractionState: (state) => {
      if (!gate.isAuthoritative()) return
      host.onInteractionState?.(state)
    },
    onSnapshot: (html, outline) => {
      if (!gate.isAuthoritative()) return
      host.onSnapshot?.(html, outline)
    },
  }
}
