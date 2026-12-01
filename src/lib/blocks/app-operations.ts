// SOURCING: Theorem's client operations (theorem-surface-contracts
// client_operation: a page declares operations in `clientOperations` on its
// send, each becomes a tool of the turn, a call streams a `client_operation`
// part in state `pending`, and the page answers with a
// `client-operation-receipt` command through @theoremharness/sdk's
// chat.runs.command), as Kit's operations use them (lib/kit/operations.ts);
// @tanstack/react-query's MutationObserver retries a receipt that failed to
// post. What the operations are is this app's: the agent asks the page to
// check an App, because the compiler and the sandbox are in the page.
//
// Where they run, and whether the run was told what came of the work, are
// kept apart from the work itself (UI-10, APP-05, APP-09): the executor an
// operation needs and the host that is live (theorem-capability-registry
// client_executor.rs declares the same requirement as `client.operation/app.check`
// and `/app.control`), the delivery of a receipt under the identity the owner
// answers a request by (theorem rustyred-thg-server client_operations.rs
// `answer`: `client-operation-receipt:{requestRef}`), and the effect outcome.
// `Shelf` is the localStorage-shaped store the face keeps its book on.
import type { ThreadMessage } from '@assistant-ui/react'
import { MutationObserver, QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { Shelf } from '@/lib/face/book'
import { ObservableForm } from '@/lib/notebooks/forms'
import type { ObservableNotebook } from '@/lib/notebooks/forms'
import { appDocumentFor } from '@/lib/theorem/apps'
import type { AppSnapshot } from '@/lib/theorem/apps'
import { hasStatus, mutate, theorem } from '@/lib/theorem/client'
import { MAX_RUN_MS, inspectApp } from './app-inspect'
import type { AppInspection } from './app-inspect'
import { canonicalJson, digestBytes } from './artifact-runtime'
import {
  libraryDeclarations,
  theoremAppDeclarations,
} from './check/theorem-app.generated'
import { runningApp, runningApps } from './running-apps'
import { call } from './sandbox/protocol'
import type { ControlState, Rpc, SandboxMethods } from './sandbox/protocol'

/** The operation that checks an App, as the turn's tool `app__check`. */
export const APP_CHECK = 'app.check'
/** The operation that reads and changes a running App's named controls, as `app__control`. */
export const APP_CONTROL = 'app.control'
/** What `app.check` with `library` calls the declarations of `window.theorem` itself. */
export const BRIDGE_LIBRARY = 'window.theorem'

/** The largest App a check is given, as the server allows one to be. */
const MAX_HTML = 1024 * 1024

/**
 * The operations every turn declares so the agent can reach the page's
 * compiler: what each does, and the schema of its arguments.
 */
export const APP_OPERATIONS = [
  {
    name: APP_CHECK,
    // One operation for both, since a send admits sixteen and Kit, the face,
    // the workbench and the present one take the rest (client-surface.ts).
    description:
      "Builds and checks an App in the person's browser. Pass `html` (a complete App document as it would be published) or `artifact` (another form as write_app takes it) to check a draft, or `documentId` to check one as saved. Returns whether it built, build, type and runtime problems by file, line and column, its text, and `outline`: each thing on the page by role, name, state and the source that made it. `design: true` adds measurements of the page as drawn, in light and dark: text contrast on its real background, overflowing text, an item alone on a wrapped last row, small controls, each located in the source, with what was not measured. `picture: true` adds an approximate image, if you read images. It runs hidden with empty state and an in-memory database. Pass `library` instead to read the declarations an App is checked against: window.theorem, @theorem/ui, @theorem/runtime, @theorem/spatial, @theorem/annotate (the files, index.d.ts or `file`, and a `digest`). Read what you use instead of guessing its shape.",
    effect: 'read',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        html: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_HTML,
          description: 'A complete App document to check as a draft.',
        },
        artifact: {
          type: 'object',
          description:
            'An artifact in another form, as write_app takes it, to check as a draft.',
        },
        documentId: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          description:
            'A published App, checked as it is saved now. For a notebook, `visible` is added when the person has that revision open: what their open view shows, apart from the hidden run.',
        },
        runMs: {
          type: 'integer',
          minimum: 0,
          maximum: MAX_RUN_MS,
          description:
            'How long to run the App and listen for errors. 0 builds and checks types without running it. Default 1500; for a notebook, the run ends once every cell settles, at most 5000. `started` says whether the page ran; a notebook\'s `cells` say which showed a value, failed, or were still `pending` when the run ended, which is not seen yet rather than failed.',
        },
        picture: {
          type: 'boolean',
          description:
            "Also return an approximate image reconstruction. It omits the App's fonts and is not a browser screenshot. Only a model that reads images is shown it.",
        },
        design: {
          type: 'boolean',
          description:
            'Collect live sandbox DOM geometry and styles in the light and the dark theme, then return design issues: each rule, status and authority with what was measured and expected once, how many elements have it, where (source place, else selector) and, when found in only one theme, `schemes`; plus pass/fail counts per scheme and coverage. Requires runMs > 0; defaults to false.',
        },
        library: {
          type: 'string',
          minLength: 1,
          maxLength: 100,
          description:
            'Read declarations instead of checking: window.theorem, @theorem/ui, @theorem/runtime, @theorem/spatial or @theorem/annotate.',
        },
        file: {
          type: 'string',
          minLength: 1,
          maxLength: 100,
          description:
            'With library: one declaration file its listing names, such as operations.d.ts.',
        },
      },
    },
  },
  {
    name: APP_CONTROL,
    description:
      "Reads and changes the controls a running App on the person's screen names for you (with `theorem.controls.register`, or @theorem/ui's `control` prop). `list` returns each control: its name, label, kind (number, boolean, choice, text or action), value, and range or options. `set` gives one a value and `invoke` presses one, through the same function the visible control calls; the person sees the change. The result is the control as read back once the App has drawn it, which can differ from what was asked (a number is held to its range and step). Pass `documentId` for a saved App; without it, the one running App is used.",
    effect: 'presentation',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['list', 'set', 'invoke'] },
        documentId: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          description: 'The saved App, when more than one is running.',
        },
        name: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          description: 'With set or invoke: the control, by the name `list` gives.',
        },
        value: { description: 'With set: the new value, of the control\'s kind.' },
      },
    },
  },
] as const

/** A library's declaration files as the App check reads them, by file name. */
const declarationsOf = (library: string): Record<string, string> | undefined =>
  library === BRIDGE_LIBRARY
    ? theoremAppDeclarations
    : Object.hasOwn(libraryDeclarations, library)
      ? libraryDeclarations[library]
      : undefined

/** What `app.check` with `library` answers: the library's files, its identity, and the text asked for. */
export interface AppLibraryRead {
  library: string
  digest: string
  files: Array<{ name: string; bytes: number }>
  file: string
  text: string
}

/**
 * Reads one library's declarations as the page's App check holds them, so
 * what the agent reads is what an App it writes is checked against. Answers
 * undefined, with the libraries there are, for a library or file not held.
 */
export async function readAppLibrary(
  library: string,
  file = 'index.d.ts',
): Promise<AppLibraryRead | { missing: string }> {
  const files = declarationsOf(library)
  if (!files)
    return {
      missing: `There is no library ${library}; there are ${[BRIDGE_LIBRARY, ...Object.keys(libraryDeclarations)].join(', ')}.`,
    }
  if (!Object.hasOwn(files, file))
    return {
      missing: `${library} has no file ${file}; it has ${Object.keys(files).join(', ')}.`,
    }
  const encoder = new TextEncoder()
  return {
    library,
    digest: await digestBytes(encoder.encode(canonicalJson(files))),
    files: Object.entries(files).map(([name, text]) => ({
      name,
      bytes: encoder.encode(text).length,
    })),
    file,
    text: files[file]!,
  }
}

/** One request the run made of the page's App operations, read off a message. */
export interface AppRequest {
  readonly runId: string
  readonly requestRef: string
  readonly operation: string
  readonly args: Record<string, unknown>
  /** The page revision the run expects; a check changes nothing, so it is the receipt's too. */
  readonly expectedRevision: number
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/** The App requests still pending among one run's message parts. */
function pendingAppRequests(
  runId: string,
  content: ThreadMessage['content'],
): Array<AppRequest> {
  return content.flatMap((part) => {
    if (part.type !== 'data' || part.name !== 'theorem-client_operation')
      return []
    const data = record(part.data)
    const { requestRef, operation, expectedRevision } = data
    if (
      (data.state ?? 'pending') !== 'pending' ||
      typeof requestRef !== 'string' ||
      typeof operation !== 'string' ||
      !operation.startsWith('app.')
    )
      return []
    return [
      {
        runId,
        requestRef,
        operation,
        args: record(data.args),
        expectedRevision:
          typeof expectedRevision === 'number' ? expectedRevision : 0,
      },
    ]
  })
}

/**
 * The App requests pending in the conversation's live turn: the last
 * assistant message, while it runs.
 */
export function appRequestsOf(
  messages: readonly ThreadMessage[],
  running: boolean,
): Array<AppRequest> {
  const last = messages.at(-1)
  if (!running || last?.role !== 'assistant') return []
  const runId = record(last.metadata.custom).theoremRunId
  if (typeof runId !== 'string') return []
  return pendingAppRequests(runId, last.content)
}

/**
 * The App requests pending in a specialist's run. A builder is handed the
 * page's check when the turn that started it was sent from a page, and asks on
 * its own run, which is not a message of the conversation: the page follows
 * that run by its id while the specialist works.
 */
export function appRequestsOfRun(
  runId: string,
  message: ThreadMessage | undefined,
): Array<AppRequest> {
  if (message?.status?.type !== 'running') return []
  return pendingAppRequests(runId, message.content)
}

/**
 * What the owner records of a request. `interrupted` is the page's receipt for
 * work whose outcome it cannot recover (`CLIENT_OUTCOME_UNKNOWN`): neither
 * applied nor failed, and never read as success.
 */
export type Outcome = 'applied' | 'rejected' | 'interrupted' | 'failed'

/**
 * What a receipt for unrecovered work carries beside its reason: that the
 * outcome is not known, and whether asking again is safe.
 */
export interface AppUnknownResult {
  unknown: true
  operation: string
  repeat: RepeatDisposition
  detail: string
}

/** What the page says back: the check's findings, or why there are none. */
export interface AppAnswer {
  readonly outcome: Outcome
  readonly reason?: string
  readonly result?:
    | AppControlResult
    | AppUnknownResult
    | (AppInspection & {
        /** The saved revision that was checked, when a published App was. */
        revision?: string
        /** What the open view of that revision shows on the page, when one is open. */
        visible?: unknown
      })
    | AppLibraryRead
}

/**
 * What answering needs of the page: the check, an App's saved source, and an
 * Observable notebook's page, which is checked as an App is.
 */
export interface AppOperationHost {
  inspect: typeof inspectApp
  /** The newest running frame of a saved App, and the Apps running on the page. */
  running: { app: (documentId: string) => Rpc | undefined; list: typeof runningApps }
  /** A saved App's head, its source read as the form it is saved in. */
  load: (
    documentId: string,
  ) => Promise<
    Pick<AppSnapshot, 'html' | 'form' | 'publication' | 'unreadable'> & {
      revision: { position: unknown }
    }
  >
  notebookPage: (notebook: ObservableNotebook) => Promise<string>
  /** What a view of the saved notebook open on the page shows, when one is open on `notebook`. */
  visible: (documentId: string, notebook: ObservableNotebook) => Promise<unknown>
}

const pageHost: AppOperationHost = {
  inspect: inspectApp,
  running: { app: runningApp, list: runningApps },
  load: (documentId) => appDocumentFor(documentId).load(),
  // Loaded only when a notebook is checked: the notebook runtime is large.
  notebookPage: async (notebook) => {
    const [{ observablePage }, { resolvedTheme }] = await Promise.all([
      import('@/lib/notebooks/observable-document'),
      import('@/lib/blocks/sandbox/theme'),
    ])
    return observablePage(notebook, resolvedTheme())
  },
  visible: async (documentId, notebook) => {
    const { currentReceipt, documentViewKey, notebookRevision, useViewInstances } =
      await import('@/lib/generative/view-instances')
    const key = documentViewKey(documentId)
    const view = useViewInstances.getState().byKey[key]
    return view && view.revision === notebookRevision(notebook)
      ? currentReceipt(key, view)
      : undefined
  },
}

/**
 * Why a form is not checked here, by form: what checks it instead, so the
 * agent knows the save is not the last word on it.
 */
const UNCHECKED: Record<string, string> = {
  marimo:
    'This page does not run a marimo notebook before the person starts it; its outputs are recorded when it runs.',
  openui:
    'This page does not run an OpenUI program before it is shown; the host checks its components when it is saved.',
}

/**
 * Checks an artifact in another form as write_app takes it. An Observable
 * notebook is read cell by cell before it runs (notebooks/cells.ts), then its
 * page is built and run as an App is, so a cell that throws is found too.
 */
async function checkArtifact(
  artifact: Readonly<Record<string, unknown>>,
  options: Parameters<typeof inspectApp>[1],
  host: AppOperationHost,
): Promise<AppAnswer> {
  const form = typeof artifact.form === 'string' ? artifact.form : undefined
  if (form === 'html-app' && typeof artifact.html === 'string' && artifact.html)
    return { outcome: 'applied', result: await host.inspect(artifact.html, options) }
  if (form && Object.hasOwn(UNCHECKED, form))
    return { outcome: 'rejected', reason: UNCHECKED[form] }
  const parsed = ObservableForm.safeParse(artifact)
  if (!parsed.success)
    return {
      outcome: 'rejected',
      reason: `This page checks an App, as html or as form html-app, and an Observable notebook, as form observable with title and cells: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || 'artifact'}: ${issue.message}`).join('; ')}`,
    }
  const { cellProblems } = await import('@/lib/notebooks/cells')
  const read = cellProblems(parsed.data.cells).map((message) => ({
    kind: 'build' as const,
    message,
  }))
  const ran = await host.inspect(await host.notebookPage(parsed.data), {
    ...options,
    cells: parsed.data.cells.map((cell) => cell.id),
  })
  return {
    outcome: 'applied',
    result: { ...ran, problems: [...read, ...ran.problems] },
  }
}

const failure = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/** What `app.control` returns: the App reached, and its controls or the one acted on. */
export interface AppControlResult {
  documentId: string
  controls?: Array<ControlState>
  control?: ControlState
}

/** Lists, sets or presses a running App's named controls, in its frame. */
async function controlApp(args: Record<string, unknown>, host: AppOperationHost): Promise<AppAnswer> {
  const { action, name, value } = args
  const apps = host.running.list()
  const documentId =
    typeof args.documentId === 'string' && args.documentId
      ? args.documentId
      : apps.length === 1
        ? apps[0]!.documentId
        : undefined
  const named = apps.map((app) => `${app.documentId} (${app.title})`).join(', ')
  if (!documentId)
    return {
      outcome: 'rejected',
      reason: apps.length ? `Name the App by documentId: ${named}.` : 'No App is running on the page.',
    }
  const rpc = host.running.app(documentId)
  if (!rpc)
    return {
      outcome: 'rejected',
      reason: `App ${documentId} is not running on the page${apps.length ? `; ${named} is` : ''}.`,
    }
  try {
    if (action === 'list')
      return {
        outcome: 'applied',
        result: { documentId, controls: await call<SandboxMethods, 'controls.list'>(rpc, 'controls.list', {}) },
      }
    if ((action !== 'set' && action !== 'invoke') || typeof name !== 'string' || !name)
      return { outcome: 'rejected', reason: 'Pass action list, or set or invoke with the control\'s name.' }
    const control = await call<SandboxMethods, 'controls.act'>(rpc, 'controls.act', {
      name,
      action,
      ...(action === 'set' && { value }),
    })
    return { outcome: 'applied', result: { documentId, control } }
  } catch (error) {
    // The App's refusal (no such control, a value it does not take) is its answer.
    return { outcome: 'rejected', reason: failure(error) }
  }
}

/**
 * Answers one request. A check that finds problems is `applied`: the check
 * was made, and its result says what it found. `failed` is a check that could
 * not be made.
 */
export async function answerAppRequest(
  request: AppRequest,
  host: AppOperationHost = pageHost,
): Promise<AppAnswer> {
  if (request.operation === APP_CONTROL) return controlApp(request.args, host)
  if (request.operation !== APP_CHECK)
    return {
      outcome: 'rejected',
      reason: `This page has no operation ${request.operation}.`,
    }
  if (request.args.library !== undefined) {
    const { library, file } = request.args
    if (typeof library !== 'string' || !library)
      return { outcome: 'rejected', reason: 'Name the library to read.' }
    const read = await readAppLibrary(
      library,
      typeof file === 'string' && file ? file : undefined,
    )
    return 'missing' in read
      ? { outcome: 'rejected', reason: read.missing }
      : { outcome: 'applied', result: read }
  }
  const { html, documentId, runMs, picture, design } = request.args
  const options = {
    ...(typeof runMs === 'number' ? { runMs } : {}),
    ...(picture === true ? { picture: true } : {}),
    ...(design === true ? { design: true } : {}),
  }
  try {
    if (typeof html === 'string' && html)
      return { outcome: 'applied', result: await host.inspect(html, options) }
    if (Object.keys(record(request.args.artifact)).length)
      return await checkArtifact(record(request.args.artifact), options, host)
    if (typeof documentId === 'string' && documentId) {
      // A saved artifact is checked as the form it is saved in, the way its
      // draft was: an HTML App's page, another form's publication.
      const saved = await host.load(documentId)
      if (!saved.publication)
        return {
          outcome: 'rejected',
          reason: saved.unreadable ?? `The saved ${saved.form} could not be read.`,
        }
      const checked = await checkArtifact(saved.publication, options, host)
      const visible =
        checked.result && saved.publication.form === 'observable'
          ? await host.visible(documentId, saved.publication)
          : undefined
      return checked.result
        ? {
            ...checked,
            result: {
              ...checked.result,
              revision: String(saved.revision.position),
              ...(visible !== undefined && { visible }),
            },
          }
        : checked
    }
  } catch (error) {
    return { outcome: 'failed', reason: failure(error) }
  }
  return {
    outcome: 'rejected',
    reason:
      'Pass html or artifact to check a draft, or documentId to check a saved App.',
  }
}

export interface AppReceipt extends AppAnswer {
  readonly revision: number
}

// ---------------------------------------------------------------------------
// Where the work runs, and whether the run was told what came of it.
//
// A run has to know which of three things it is hearing about. Availability:
// is a live host there to run the operation. Effect: what the work came to,
// which only the page can say. Delivery: whether the run has the receipt. A
// closed page is an availability result, not an empty success and not a
// server doing the same work; a receipt that has not been acknowledged is
// sent again as it was, never made again; and work whose outcome the page
// cannot recover is reported as unknown, never as applied.
// ---------------------------------------------------------------------------

/**
 * The host an App operation runs in: a browser page a person has open. The
 * name theorem-capability-registry's client_executor.rs declares.
 */
export const BROWSER_PAGE_HOST = 'browser_page'

/**
 * What each App operation needs live to run. The compiler and the sandbox are
 * in the page, so neither has a server equivalent to fall back on. Mirrors the
 * registry's `ClientExecutors` for `client.operation/app.check` and
 * `client.operation/app.control`; there is no drift check across the two
 * languages, so a change to one is a change to the other.
 */
export const APP_EXECUTORS: Readonly<Record<string, { readonly liveHost: string }>> = {
  [APP_CHECK]: { liveHost: BROWSER_PAGE_HOST },
  [APP_CONTROL]: { liveHost: BROWSER_PAGE_HOST },
}

/** The stable code of an operation that no live host can run now. */
export const NO_LIVE_HOST = 'no_live_host'
/** The `reason` of a receipt for work whose outcome the page could not recover. */
export const CLIENT_OUTCOME_UNKNOWN = 'client_outcome_unknown'

/** Where an operation can run now. */
export type ClientExecution =
  | { readonly state: 'host'; readonly host: string }
  | {
      readonly state: 'unavailable'
      readonly code: typeof NO_LIVE_HOST
      readonly requires: string
      readonly detail: string
    }

/** Whether asking again is safe after an unknown outcome. */
export type RepeatDisposition = 'safe' | 'read_state_first'

/**
 * Only an operation that reads is safe to ask again. Read off the declaration's
 * effect, as the registry reads it off the descriptor.
 */
export const repeatOf = (operation: string): RepeatDisposition =>
  APP_OPERATIONS.find(({ name }) => name === operation)?.effect === 'read'
    ? 'safe'
    : 'read_state_first'

/**
 * The hosts mounted now. A page mounts its host while it can run work and
 * unmounts it when it closes, so what is declared to a turn is what can be
 * done when the turn asks.
 */
export class ExecutorAvailability {
  private readonly mounted = new Map<string, number>()
  private readonly listeners = new Set<() => void>()

  /** Mounts a host. The function it returns unmounts that mount, once. */
  mount(host: string): () => void {
    this.mounted.set(host, (this.mounted.get(host) ?? 0) + 1)
    this.notify()
    let released = false
    return () => {
      if (released) return
      released = true
      const left = (this.mounted.get(host) ?? 1) - 1
      if (left > 0) this.mounted.set(host, left)
      else this.mounted.delete(host)
      this.notify()
    }
  }

  isLive(host: string): boolean {
    return this.mounted.has(host)
  }

  /**
   * Where `operation` can run, or undefined for one this page declares no
   * requirement for: its absence here is not availability.
   */
  execution(operation: string): ClientExecution | undefined {
    if (!Object.hasOwn(APP_EXECUTORS, operation)) return undefined
    const { liveHost } = APP_EXECUTORS[operation]!
    return this.isLive(liveHost)
      ? { state: 'host', host: liveHost }
      : {
          state: 'unavailable',
          code: NO_LIVE_HOST,
          requires: liveHost,
          detail: `The operation runs only in a live ${liveHost}, and none is open; nothing ran.`,
        }
  }

  /** Called when a host mounts or unmounts. Returns the way to stop. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify() {
    for (const listener of [...this.listeners]) listener()
  }
}

/** How far a request's receipt got. */
export type DeliveryPhase = 'started' | 'settled' | 'delivered'

/**
 * What is kept about one request across page lives. `deliveryId` is the
 * identity the receipt is sent under every time: the owner's own token for it.
 */
export interface DeliveryRecord {
  readonly deliveryId: string
  readonly runId: string
  readonly requestRef: string
  readonly operation: string
  readonly phase: DeliveryPhase
  /** What is sent, or was: from `settled` until it is acknowledged. */
  readonly receipt?: AppReceipt
}

/** The identity a request's receipt is delivered under, whichever page life sends it. */
export const deliveryIdOf = (requestRef: string) =>
  `client-operation-receipt:${requestRef}`

const DELIVERIES_KEY = 'theorem-ui:app-operations:deliveries'
/** The acknowledged records kept; one still owed to its run is never dropped. */
export const DELIVERIES_KEPT = 200

const isDeliveryRecord = (value: unknown): value is DeliveryRecord => {
  const kept = record(value)
  return (
    typeof kept.deliveryId === 'string' &&
    typeof kept.runId === 'string' &&
    typeof kept.requestRef === 'string' &&
    typeof kept.operation === 'string' &&
    (kept.phase === 'started' ||
      kept.phase === 'delivered' ||
      (kept.phase === 'settled' && Object.keys(record(kept.receipt)).length > 0))
  )
}

/**
 * The requests this page has begun and what became of each: written before the
 * work begins, before its receipt is sent and when it is acknowledged, so a
 * page that closes at any point leaves the next life knowing where it was.
 * Without a shelf, or when the shelf refuses a write, it holds them for this
 * page life only (`durable` says which).
 */
export class DeliveryLedger {
  private records: Record<string, DeliveryRecord>
  durable: boolean

  constructor(private readonly shelf: Shelf | undefined) {
    this.durable = shelf !== undefined
    this.records = this.read()
  }

  get(requestRef: string): DeliveryRecord | undefined {
    return Object.hasOwn(this.records, requestRef) ? this.records[requestRef] : undefined
  }

  /** The work is about to start; if the page closes now, its outcome is not known. */
  begin(request: AppRequest) {
    this.put({
      deliveryId: deliveryIdOf(request.requestRef),
      runId: request.runId,
      requestRef: request.requestRef,
      operation: request.operation,
      phase: 'started',
    })
  }

  /** The work has an outcome, and this is the receipt for it, sent as it is every time. */
  settle(requestRef: string, receipt: AppReceipt) {
    const kept = this.get(requestRef)
    if (kept) this.put({ ...kept, phase: 'settled', receipt })
  }

  /**
   * The run acknowledged the receipt: nothing is owed and nothing needs
   * reconciling. What it said is kept without its result, so the outcome is
   * still the one that was sent and is never read as a success it was not.
   */
  deliver(requestRef: string) {
    const kept = this.get(requestRef)
    if (!kept) return
    const { receipt } = kept
    this.put({
      ...kept,
      phase: 'delivered',
      ...(receipt && {
        receipt: {
          outcome: receipt.outcome,
          ...(receipt.reason !== undefined && { reason: receipt.reason }),
          revision: receipt.revision,
        },
      }),
    })
  }

  /** The receipts finished and not yet acknowledged. */
  owed(): Array<DeliveryRecord> {
    return Object.values(this.records).filter(({ phase }) => phase === 'settled')
  }

  private put(kept: DeliveryRecord) {
    const next = { ...this.records, [kept.requestRef]: kept }
    const spare = Object.values(next).filter(({ phase }) => phase === 'delivered')
    for (const old of spare.slice(0, Math.max(0, spare.length - DELIVERIES_KEPT)))
      delete next[old.requestRef]
    this.records = next
    try {
      this.shelf?.setItem(DELIVERIES_KEY, JSON.stringify(next))
    } catch {
      // A blocked or full store: the ledger holds for this page life only.
      this.durable = false
    }
  }

  private read(): Record<string, DeliveryRecord> {
    try {
      const parsed: unknown = JSON.parse(this.shelf?.getItem(DELIVERIES_KEY) ?? '{}')
      return Object.fromEntries(
        Object.entries(record(parsed)).filter(([, kept]) => isDeliveryRecord(kept)),
      ) as Record<string, DeliveryRecord>
    } catch {
      return {}
    }
  }
}

/**
 * One request in the three terms a run needs apart. `executor`: whether a live
 * host stands behind its operation. `effect`: what the work came to, which is
 * `unknown` when it started and its outcome was not recovered. `delivery`:
 * whether the run has the receipt.
 */
export interface DeliveryStatus {
  readonly executor: 'live' | 'closed'
  readonly effect:
    | { readonly state: 'unstarted' }
    | { readonly state: 'started' }
    | { readonly state: 'settled'; readonly outcome: Outcome }
    | { readonly state: 'unknown'; readonly repeat: RepeatDisposition }
  readonly delivery: 'none' | 'pending' | 'acknowledged'
}

/** What a request's receipt says when the outcome of its work was lost with the page. */
function unknownReceipt(request: AppRequest): AppReceipt {
  return {
    outcome: 'interrupted',
    reason: CLIENT_OUTCOME_UNKNOWN,
    result: {
      unknown: true,
      operation: request.operation,
      repeat: repeatOf(request.operation),
      detail:
        'The page closed after it started this request and before it recorded what came of it. The work may or may not have happened.',
    },
    revision: request.expectedRevision,
  }
}

function postReceipt(
  request: AppRequest,
  receipt: AppReceipt,
  deliveryId: string,
) {
  return mutate((headers) =>
    theorem().chat.runs.command({
      runId: request.runId,
      command: 'client-operation-receipt',
      requestRef: request.requestRef,
      receipt: { ...receipt },
      ...headers,
      // One key for every sending of this receipt, from whichever page life.
      'Idempotency-Key': deliveryId,
    }),
  )
}

const RECEIPT_RETRIES = 6
const receiptDelay = (failures: number) => Math.min(500 * 2 ** failures, 8_000)
const receipts = new QueryClient()
// Mounted for the page's life: only a mounted client resumes what it paused offline.
receipts.mount()

/** How a receipt is sent: the request, the receipt, and the identity it is sent under. */
export type ReceiptPost = (
  request: AppRequest,
  receipt: AppReceipt,
  deliveryId: string,
) => Promise<unknown>

/** What a serving uses in place of the page's own, as a test or another host does. */
export interface AppServing {
  readonly host?: AppOperationHost
  readonly post?: ReceiptPost
  readonly retryDelay?: (failures: number) => number
}

export interface AppOperationScopeOptions {
  /** Where requests are kept between page lives; without one, for this life only. */
  readonly shelf?: Shelf
  /** Mount the page's executor now. Default: when there is a page. */
  readonly mounted?: boolean
  readonly availability?: ExecutorAvailability
}

/**
 * One page life's App operations: its executor, its queue and the requests it
 * has begun. A page that closes and opens again, or a new page over the same
 * shelf, is the next life and finds the earlier one's requests in the ledger.
 */
export class AppOperationScope {
  readonly availability: ExecutorAvailability
  readonly ledger: DeliveryLedger
  private readonly attempted = new Set<string>()
  private readonly running = new Set<string>()
  private queue: Promise<void> = Promise.resolve()
  private life = 0
  private unmount: (() => void) | undefined

  constructor({
    shelf,
    mounted = typeof window !== 'undefined',
    availability = new ExecutorAvailability(),
  }: AppOperationScopeOptions = {}) {
    this.availability = availability
    this.ledger = new DeliveryLedger(shelf)
    if (mounted) this.mount()
  }

  /** The page is open and can run work. */
  mount() {
    this.unmount ??= this.availability.mount(BROWSER_PAGE_HOST)
  }

  /**
   * The page is closing. Nothing more is declared, started or retried; work in
   * flight is left as the ledger holds it, which is `started` and so unknown to
   * the next life; and a task of this life that outlasts it changes nothing.
   */
  close() {
    this.life += 1
    this.attempted.clear()
    this.running.clear()
    this.queue = Promise.resolve()
    this.unmount?.()
    this.unmount = undefined
  }

  /** The operations among `operations` that a live host stands behind now. */
  advertised<T extends { readonly name: string }>(operations: readonly T[]): Array<T> {
    return operations.filter(
      ({ name }) => this.availability.execution(name)?.state === 'host',
    )
  }

  /**
   * Answers each request once, one at a time: the checker is one worker and a
   * run is one frame. A request whose host is closed is left for the next
   * serving. One this ledger has begun is not run again: its receipt is sent
   * as it was, or, when the page closed before the outcome was recorded,
   * reported as unknown. Whatever is sent is sent under the request's delivery
   * identity until the run acknowledges it.
   */
  serve(requests: ReadonlyArray<AppRequest>, using: AppServing = {}): Promise<void> {
    const life = this.life
    for (const request of requests) {
      if (
        this.attempted.has(request.requestRef) ||
        this.availability.execution(request.operation)?.state === 'unavailable'
      )
        continue
      this.attempted.add(request.requestRef)
      this.queue = this.queue
        .then(() => this.answer(request, life, using))
        .catch((error: unknown) => {
          console.warn('The App check could not answer its run', error)
        })
    }
    return this.queue
  }

  /** One request's executor, effect and delivery, apart. */
  status(request: Pick<AppRequest, 'requestRef' | 'operation'>): DeliveryStatus {
    const kept = this.ledger.get(request.requestRef)
    const executor =
      this.availability.execution(request.operation)?.state === 'host' ? 'live' : 'closed'
    if (!kept) return { executor, effect: { state: 'unstarted' }, delivery: 'none' }
    const delivery = kept.phase === 'delivered' ? 'acknowledged' : kept.phase === 'settled' ? 'pending' : 'none'
    const repeat = repeatOf(kept.operation)
    if (kept.phase === 'started')
      return {
        executor,
        effect: this.running.has(kept.requestRef)
          ? { state: 'started' }
          : { state: 'unknown', repeat },
        delivery,
      }
    // A record with no receipt to read says nothing of the outcome: unknown, never applied.
    return {
      executor,
      effect:
        kept.receipt && kept.receipt.reason !== CLIENT_OUTCOME_UNKNOWN
          ? { state: 'settled', outcome: kept.receipt.outcome }
          : { state: 'unknown', repeat },
      delivery,
    }
  }

  private async answer(
    request: AppRequest,
    life: number,
    using: AppServing,
  ): Promise<void> {
    const { requestRef } = request
    const kept = this.ledger.get(requestRef)
    if (kept?.phase === 'delivered') return
    if (!kept) {
      // The intent is kept before the work, so a page that closes during it
      // leaves a request the next life knows it began.
      this.ledger.begin(request)
      this.running.add(requestRef)
      let answer: AppAnswer
      try {
        answer = await answerAppRequest(request, using.host ?? pageHost)
      } catch (error) {
        answer = { outcome: 'failed', reason: failure(error) }
      }
      if (this.life !== life) return
      this.running.delete(requestRef)
      this.ledger.settle(requestRef, { ...answer, revision: request.expectedRevision })
    } else if (kept.phase === 'started') {
      // Begun in an earlier life and never recorded: it may have happened.
      this.ledger.settle(requestRef, unknownReceipt(request))
    }
    await this.deliver(request, life, using)
  }

  private async deliver(
    request: AppRequest,
    life: number,
    using: AppServing,
  ): Promise<void> {
    const kept = this.ledger.get(request.requestRef)
    if (kept?.phase !== 'settled' || !kept.receipt) return
    const post = using.post ?? postReceipt
    await new MutationObserver(receipts, {
      mutationFn: (receipt: AppReceipt) => post(request, receipt, kept.deliveryId),
      retry: (failures, error) =>
        this.life === life &&
        failures < RECEIPT_RETRIES &&
        !hasStatus(error, 400, 404, 409, 422),
      retryDelay: using.retryDelay ?? receiptDelay,
    })
      .mutate(kept.receipt)
      .then(() => {
        if (this.life === life) this.ledger.deliver(request.requestRef)
      })
      .catch((error: unknown) => {
        console.warn('The App check could not answer its run', error)
        // Still owed unless the run refused it for good: the next time the run
        // reports the request pending, the same receipt is sent again.
        if (this.life === life && !hasStatus(error, 400, 404, 409, 422))
          this.attempted.delete(request.requestRef)
      })
  }
}

const pageShelf = (): Shelf | undefined => {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

/** The page's one scope: its executor mounted while the page is open, its requests kept on the page's shelf. */
export const pageScope = new AppOperationScope({ shelf: pageShelf() })

if (typeof window !== 'undefined') {
  // A page that is going away is no executor; one restored from the
  // back-forward cache is one again.
  window.addEventListener('pagehide', () => {
    pageScope.close()
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) pageScope.mount()
  })
}

/**
 * What a send carries so the turn can check Apps: the operations a live host
 * stands behind. With the page closed there are none, and a turn is not told
 * it can ask.
 */
export const appTurnOptions = (scope: AppOperationScope = pageScope) => ({
  clientOperations: scope.advertised(APP_OPERATIONS),
})

/**
 * Answers each request once, whichever conversation reports it, one at a
 * time. A receipt that fails to post is sent again, under the same identity;
 * the check is not made again.
 */
export function serveAppRequests(
  requests: ReadonlyArray<AppRequest>,
  post: ReceiptPost = postReceipt,
  host: AppOperationHost = pageHost,
  retryDelay: (failures: number) => number = receiptDelay,
): Promise<void> {
  return pageScope.serve(requests, { post, host, retryDelay })
}

/** The part of an assistant-ui thread runtime requests are read from. */
interface ThreadSource {
  readonly thread: {
    getState: () => {
      readonly messages: readonly ThreadMessage[]
      readonly isRunning: boolean
    }
    subscribe: (callback: () => void) => () => void
  }
}

/** Serves the App requests of one specialist's run for as long as it is mounted. */
export function useSpecialistAppRequests(
  runId: string,
  message: ThreadMessage | undefined,
) {
  useEffect(() => {
    const serve = () => {
      void serveAppRequests(appRequestsOfRun(runId, message))
    }
    serve()
    // The host coming back is the resume: what it left pending is served again.
    return pageScope.availability.subscribe(serve)
  }, [runId, message])
}

/** Serves App requests from one conversation for as long as it is mounted. */
export function useAppRequests(runtime: ThreadSource) {
  useEffect(() => {
    const serve = () => {
      const { messages, isRunning } = runtime.thread.getState()
      void serveAppRequests(appRequestsOf(messages, isRunning))
    }
    serve()
    const stopThread = runtime.thread.subscribe(serve)
    const stopHost = pageScope.availability.subscribe(serve)
    return () => {
      stopThread()
      stopHost()
    }
  }, [runtime])
}
