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
import {
  MutationObserver,
  QueryClient,
  QueryClientContext,
  onlineManager,
} from '@tanstack/react-query'
import { useContext, useEffect } from 'react'
import type { Shelf } from '@/lib/face/book'
import { ObservableForm } from '@/lib/notebooks/forms'
import type { ObservableNotebook } from '@/lib/notebooks/forms'
import { appDocumentFor } from '@/lib/theorem/apps'
import type { AppSnapshot } from '@/lib/theorem/apps'
import { bootstrap, hasStatus, isSignedOut, theorem } from '@/lib/theorem/client'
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

/** Authenticated tenant and principal identity an App operation scope or record belongs to. */
export interface AppOperationOwner {
  readonly tenantId: string
  readonly principalId: string
}

/** Session fields needed to verify identity and post a receipt. */
export interface AppOperationSession extends AppOperationOwner {
  readonly csrfToken?: string
}

/** Stable collision-free key for an authenticated tenant/principal pair. */
export const ownerKeyOf = ({ tenantId, principalId }: AppOperationOwner): string =>
  `${encodeURIComponent(tenantId)}:${encodeURIComponent(principalId)}`

const normalizeOwner = (
  owner: AppOperationOwner | null | undefined,
): AppOperationOwner | null | undefined => {
  if (owner === undefined || owner === null) return owner
  if (
    typeof owner.tenantId === 'string' &&
    owner.tenantId.length > 0 &&
    typeof owner.principalId === 'string' &&
    owner.principalId.length > 0
  ) {
    return { tenantId: owner.tenantId, principalId: owner.principalId }
  }
  return null
}

const sameOwner = (
  a: AppOperationOwner | null | undefined,
  b: AppOperationOwner | null | undefined,
): boolean => {
  if (a === b) return true
  if (!a || !b) return false
  return a.tenantId === b.tenantId && a.principalId === b.principalId
}

const ownerFromSession = (
  session: { tenantId?: unknown; principalId?: unknown } | undefined,
): AppOperationOwner | undefined => {
  if (
    typeof session?.tenantId === 'string' &&
    session.tenantId.length > 0 &&
    typeof session?.principalId === 'string' &&
    session.principalId.length > 0
  ) {
    return { tenantId: session.tenantId, principalId: session.principalId }
  }
  return undefined
}

/**
 * Thrown when the authenticated tenant or principal changed before a receipt
 * could be sent, so a pending or offline receipt never adopts the new user's
 * CSRF token or session identity.
 */
export class OwnerMismatchError extends Error {
  readonly expected: AppOperationOwner
  readonly actual: AppOperationOwner | undefined

  constructor(
    expected: AppOperationOwner,
    actual: AppOperationOwner | undefined,
  ) {
    super(
      actual
        ? `The signed-in account changed from ${ownerKeyOf(expected)} to ${ownerKeyOf(actual)}; the receipt was not sent.`
        : 'The signed-in account for this receipt could not be verified; the receipt was not sent.',
    )
    this.name = 'OwnerMismatchError'
    this.expected = expected
    this.actual = actual
  }
}

class ObsoleteDeliveryError extends Error {
  constructor() {
    super('The page scope closed or changed before receipt delivery began.')
    this.name = 'ObsoleteDeliveryError'
  }
}

/** Whether a receipt reports an unrecovered (`unknown`) outcome rather than authoritative evidence. */
export const isUnknownReceipt = (receipt: AppReceipt | undefined): boolean =>
  receipt?.outcome === 'interrupted' && receipt.reason === CLIENT_OUTCOME_UNKNOWN

function cloneReceipt(receipt: AppReceipt): AppReceipt {
  const { result, ...rest } = receipt
  if (result === undefined) return { ...rest }
  return {
    ...rest,
    result:
      typeof result === 'object' && result !== null
        ? structuredClone(result)
        : result,
  }
}

/** An immutable snapshot of a prior settled/delivered observation before reconciliation. */
export interface DeliveryObservation {
  readonly deliveryId: string
  readonly phase: 'settled' | 'delivered'
  readonly receipt: AppReceipt
}

/**
 * What is kept about one request across page lives. `deliveryId` is the
 * identity the current observation's receipt is sent under every time.
 */
export interface DeliveryRecord {
  readonly deliveryId: string
  readonly runId: string
  readonly requestRef: string
  readonly operation: string
  readonly phase: DeliveryPhase
  /** What is sent, or was: from `settled` until it is acknowledged. */
  readonly receipt?: AppReceipt
  /** Authenticated tenant/principal this record belongs to, when bound. */
  readonly owner?: AppOperationOwner
  /**
   * Truthful outcome observed from an in-flight execution that finished after
   * its page life closed. Kept apart from `phase`/`receipt` so an obsolete
   * generation never overwrites a newer owner/generation's settlement.
   */
  readonly lateReceipt?: AppReceipt
  /**
   * Earlier observations preserved immutably when authoritative evidence later
   * supersedes an `unknown` observation under a distinct `deliveryId`.
   */
  readonly priorDeliveries?: ReadonlyArray<DeliveryObservation>
}

/**
 * The identity a request's receipt is delivered under, whichever page life
 * sends it. Initial observations use `client-operation-receipt:{requestRef}`.
 * Authoritative evidence that later supersedes an `unknown` observation for
 * the same `requestRef` uses `client-operation-receipt:{requestRef}:reconciled`
 * so a previously used `Idempotency-Key` is never reused for changed bytes.
 */
export const deliveryIdOf = (
  requestRef: string,
  observation: 'initial' | 'reconciled' = 'initial',
) =>
  observation === 'reconciled'
    ? `client-operation-receipt:${requestRef}:reconciled`
    : `client-operation-receipt:${requestRef}`

const DELIVERIES_KEY = 'theorem-ui:app-operations:deliveries'
/** Storage key for one principal/tenant partition (or legacy unbound shelf when omitted). */
export const deliveriesKeyFor = (owner?: AppOperationOwner): string =>
  owner ? `${DELIVERIES_KEY}:${ownerKeyOf(owner)}` : DELIVERIES_KEY

/** The acknowledged records kept per owner partition; one still owed to its run is never dropped. */
export const DELIVERIES_KEPT = 200

const isOutcome = (value: unknown): value is Outcome =>
  value === 'applied' ||
  value === 'rejected' ||
  value === 'interrupted' ||
  value === 'failed'

const isReceipt = (value: unknown): value is AppReceipt => {
  const kept = record(value)
  return (
    isOutcome(kept.outcome) &&
    typeof kept.revision === 'number' &&
    (kept.reason === undefined || typeof kept.reason === 'string')
  )
}

const isOwnerRecord = (value: unknown): value is AppOperationOwner => {
  const kept = record(value)
  return (
    typeof kept.tenantId === 'string' &&
    kept.tenantId.length > 0 &&
    typeof kept.principalId === 'string' &&
    kept.principalId.length > 0
  )
}

const isDeliveryObservation = (value: unknown): value is DeliveryObservation => {
  const kept = record(value)
  return (
    typeof kept.deliveryId === 'string' &&
    (kept.phase === 'settled' || kept.phase === 'delivered') &&
    isReceipt(kept.receipt)
  )
}

const isDeliveryRecord = (
  value: unknown,
  expectedOwner?: AppOperationOwner,
): value is DeliveryRecord => {
  const kept = record(value)
  if (
    typeof kept.deliveryId !== 'string' ||
    typeof kept.runId !== 'string' ||
    typeof kept.requestRef !== 'string' ||
    typeof kept.operation !== 'string'
  )
    return false
  if (
    kept.phase !== 'started' &&
    kept.phase !== 'delivered' &&
    !(kept.phase === 'settled' && Object.keys(record(kept.receipt)).length > 0)
  )
    return false
  if (kept.owner !== undefined && !isOwnerRecord(kept.owner)) return false
  if (expectedOwner && kept.owner !== undefined && !sameOwner(kept.owner, expectedOwner))
    return false
  if (kept.lateReceipt !== undefined && !isReceipt(kept.lateReceipt)) return false
  if (
    kept.priorDeliveries !== undefined &&
    (!Array.isArray(kept.priorDeliveries) ||
      !kept.priorDeliveries.every(isDeliveryObservation))
  )
    return false
  return true
}

/**
 * The requests this page has begun and what became of each: written before the
 * work begins, before its receipt is sent and when it is acknowledged, so a
 * page that closes at any point leaves the next life knowing where it was.
 * Records are partitioned by authenticated principal/tenant when bound.
 * Without a shelf, or when the shelf refuses a write, it holds them for this
 * page life only (`durable` says which). A `localStorage` shelf provides
 * best-effort same-origin reload persistence, NOT cross-tab mutual exclusion or
 * cross-tab exactly-once execution (the run owner owns canonical settlement).
 */
export class DeliveryLedger {
  private readonly memoryPartitions = new Map<string, Record<string, DeliveryRecord>>()
  private currentOwner: AppOperationOwner | null | undefined
  private records: Record<string, DeliveryRecord>
  durable: boolean

  constructor(
    private readonly shelf: Shelf | undefined,
    owner?: AppOperationOwner | null,
  ) {
    this.durable = shelf !== undefined
    this.currentOwner = normalizeOwner(owner)
    this.records = this.readFor(this.currentOwner)
  }

  get owner(): AppOperationOwner | null | undefined {
    return this.currentOwner
  }

  /** Rebinds the ledger view to another principal/tenant partition without losing prior partitions. */
  bind(owner: AppOperationOwner | null | undefined) {
    const next = normalizeOwner(owner)
    if (sameOwner(this.currentOwner, next)) return
    if (this.currentOwner !== null) {
      this.memoryPartitions.set(deliveriesKeyFor(this.currentOwner), this.records)
    }
    this.currentOwner = next
    this.records = this.readFor(next)
  }

  get(requestRef: string, owner?: AppOperationOwner): DeliveryRecord | undefined {
    if (owner !== undefined) {
      const target = normalizeOwner(owner)
      if (!target) return undefined
      const partition = sameOwner(target, this.currentOwner)
        ? this.records
        : this.readFor(target)
      return Object.hasOwn(partition, requestRef) ? partition[requestRef] : undefined
    }
    return Object.hasOwn(this.records, requestRef) ? this.records[requestRef] : undefined
  }

  /** The work is about to start; if the page closes now, its outcome is not known. */
  begin(request: AppRequest) {
    if (this.currentOwner === null) return
    this.putFor(
      {
        deliveryId: deliveryIdOf(request.requestRef),
        runId: request.runId,
        requestRef: request.requestRef,
        operation: request.operation,
        phase: 'started',
        ...(this.currentOwner && { owner: this.currentOwner }),
      },
      this.currentOwner,
    )
  }

  /**
   * The work has an outcome, and this is the receipt for it, sent as it is every time.
   * Never clobbers an already-recorded authoritative settlement; if authoritative
   * evidence supersedes an `unknown` observation, allocates a distinct reconciled
   * delivery idempotency key and preserves the prior observation immutably.
   */
  settle(requestRef: string, receipt: AppReceipt): boolean {
    if (this.currentOwner === null) return false
    const kept = this.get(requestRef)
    if (!kept) return false
    if (kept.receipt && !isUnknownReceipt(kept.receipt)) return false
    if (kept.phase === 'delivered' && isUnknownReceipt(receipt)) return false
    if (kept.receipt && isUnknownReceipt(kept.receipt) && !isUnknownReceipt(receipt)) {
      return this.reconcile(requestRef, receipt)
    }
    this.putFor(
      {
        ...kept,
        phase: 'settled',
        receipt: cloneReceipt(receipt),
      },
      this.currentOwner,
    )
    return true
  }

  /**
   * Transitions an `unknown` observation (or `started` entry) to an authoritative
   * receipt under a distinct delivery idempotency key when an `unknown`
   * observation was already recorded, preserving prior observations immutably.
   */
  reconcile(
    requestRef: string,
    receipt: AppReceipt,
    owner?: AppOperationOwner,
  ): boolean {
    if (isUnknownReceipt(receipt)) return false
    const target = owner !== undefined ? normalizeOwner(owner) : this.currentOwner
    if (target === null) return false
    const partition = sameOwner(target, this.currentOwner)
      ? this.records
      : this.readFor(target)
    const kept = Object.hasOwn(partition, requestRef) ? partition[requestRef] : undefined
    if (!kept) return false
    if (kept.receipt && !isUnknownReceipt(kept.receipt)) return false
    if (kept.receipt && isUnknownReceipt(kept.receipt)) {
      const prior: DeliveryObservation = {
        deliveryId: kept.deliveryId,
        phase: kept.phase === 'delivered' ? 'delivered' : 'settled',
        receipt: cloneReceipt(kept.receipt),
      }
      this.putFor(
        {
          ...kept,
          deliveryId: deliveryIdOf(requestRef, 'reconciled'),
          phase: 'settled',
          receipt: cloneReceipt(receipt),
          priorDeliveries: [...(kept.priorDeliveries ?? []), prior],
        },
        target,
      )
      return true
    }
    this.putFor(
      {
        ...kept,
        phase: 'settled',
        receipt: cloneReceipt(receipt),
      },
      target,
    )
    return true
  }

  /**
   * Preserves a truthful late outcome from an obsolete generation in its
   * original owner partition without overwriting `phase`, `receipt`, or any
   * newer generation's authoritative settlement.
   */
  recordLateOutcome(
    requestRef: string,
    receipt: AppReceipt,
    options?: { readonly owner?: AppOperationOwner | null },
  ): boolean {
    const target =
      options !== undefined ? normalizeOwner(options.owner) : this.currentOwner
    if (target === null) return false
    const partition = sameOwner(target, this.currentOwner)
      ? this.records
      : this.readFor(target)
    const kept = Object.hasOwn(partition, requestRef) ? partition[requestRef] : undefined
    if (!kept) return false
    if (kept.receipt && !isUnknownReceipt(kept.receipt)) return false
    if (kept.lateReceipt) return false
    this.putFor(
      {
        ...kept,
        lateReceipt: cloneReceipt(receipt),
      },
      target,
    )
    return true
  }

  /**
   * The run acknowledged the receipt: nothing is owed and nothing needs
   * reconciling. What it said is kept without its result, so the outcome is
   * still the one that was sent and is never read as a success it was not.
   */
  deliver(
    requestRef: string,
    expectedDeliveryId?: string,
    owner?: AppOperationOwner,
  ) {
    const target = owner !== undefined ? normalizeOwner(owner) : this.currentOwner
    if (target === null) return
    const partition = sameOwner(target, this.currentOwner)
      ? this.records
      : this.readFor(target)
    const kept = Object.hasOwn(partition, requestRef) ? partition[requestRef] : undefined
    if (!kept) return
    if (expectedDeliveryId !== undefined && kept.deliveryId !== expectedDeliveryId) return
    const { receipt } = kept
    this.putFor(
      {
        ...kept,
        phase: 'delivered',
        ...(receipt && {
          receipt: {
            outcome: receipt.outcome,
            ...(receipt.reason !== undefined && { reason: receipt.reason }),
            revision: receipt.revision,
          },
        }),
      },
      target,
    )
  }

  /** The receipts finished and not yet acknowledged for the active (or specified) owner. */
  owed(owner?: AppOperationOwner): Array<DeliveryRecord> {
    if (owner !== undefined) {
      const target = normalizeOwner(owner)
      if (!target) return []
      const partition = sameOwner(target, this.currentOwner)
        ? this.records
        : this.readFor(target)
      return Object.values(partition).filter(({ phase }) => phase === 'settled')
    }
    return Object.values(this.records).filter(({ phase }) => phase === 'settled')
  }

  private putFor(
    kept: DeliveryRecord,
    targetOwner: AppOperationOwner | undefined,
  ) {
    const partitionKey = deliveriesKeyFor(targetOwner)
    const base = sameOwner(targetOwner, this.currentOwner)
      ? this.records
      : this.readFor(targetOwner)
    const next = { ...base, [kept.requestRef]: kept }
    const spare = Object.values(next).filter(({ phase }) => phase === 'delivered')
    for (const old of spare.slice(0, Math.max(0, spare.length - DELIVERIES_KEPT)))
      delete next[old.requestRef]
    this.memoryPartitions.set(partitionKey, next)
    if (sameOwner(targetOwner, this.currentOwner)) {
      this.records = next
    }
    try {
      this.shelf?.setItem(partitionKey, JSON.stringify(next))
    } catch {
      // A blocked or full store: the ledger holds for this page life only.
      this.durable = false
    }
  }

  private readFor(
    targetOwner: AppOperationOwner | null | undefined,
  ): Record<string, DeliveryRecord> {
    if (targetOwner === null) return {}
    const partitionKey = deliveriesKeyFor(targetOwner)
    const cached = this.memoryPartitions.get(partitionKey)
    if (!this.shelf) return cached ? { ...cached } : {}
    try {
      const raw = this.shelf.getItem(partitionKey)
      if (raw === null) return cached ? { ...cached } : {}
      const parsed: unknown = JSON.parse(raw)
      return Object.fromEntries(
        Object.entries(record(parsed)).filter(([, kept]) =>
          isDeliveryRecord(kept, targetOwner),
        ),
      ) as Record<string, DeliveryRecord>
    } catch {
      return cached ? { ...cached } : {}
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

/** Delivery context passed to receipt transports beside the request, receipt, and key. */
export interface ReceiptDeliveryContext {
  readonly owner?: AppOperationOwner
  readonly attempt: number
  readonly resumedAfterOffline: boolean
}

async function sendReceiptCommand(
  request: AppRequest,
  receipt: AppReceipt,
  deliveryId: string,
  owner: AppOperationOwner | undefined,
  forceBootstrap: boolean,
) {
  let session = await bootstrap(forceBootstrap)
  let actual = ownerFromSession(session)
  if (owner && !sameOwner(owner, actual) && !forceBootstrap) {
    // Refresh the cached bootstrap once before concluding the live session changed.
    session = await bootstrap(true)
    actual = ownerFromSession(session)
  }
  if (owner && !sameOwner(owner, actual)) {
    throw new OwnerMismatchError(owner, actual)
  }
  const identity = owner ?? actual
  return theorem().chat.runs.command({
    runId: request.runId,
    command: 'client-operation-receipt',
    requestRef: request.requestRef,
    receipt: { ...receipt },
    'X-CSRF-Token': session.csrfToken,
    // One key for every sending of this observation, from whichever page life.
    'Idempotency-Key': deliveryId,
    ...(identity && {
      'X-Theorem-Expected-Tenant': identity.tenantId,
      'X-Theorem-Expected-Principal': identity.principalId,
    }),
  })
}

async function postReceipt(
  request: AppRequest,
  receipt: AppReceipt,
  deliveryId: string,
  context?: ReceiptDeliveryContext,
) {
  const owner = context?.owner
  const forceInitial =
    context?.resumedAfterOffline === true || (context?.attempt ?? 0) > 0
  try {
    return await sendReceiptCommand(
      request,
      receipt,
      deliveryId,
      owner,
      forceInitial,
    )
  } catch (error) {
    // Never silently retry with another user's CSRF token on 403.
    if (error instanceof OwnerMismatchError || !hasStatus(error, 403)) {
      throw error
    }
    return sendReceiptCommand(request, receipt, deliveryId, owner, true)
  }
}

const RECEIPT_RETRIES = 6
const receiptDelay = (failures: number) => Math.min(500 * 2 ** failures, 8_000)

/** How a receipt is sent: the request, the receipt, and the identity it is sent under. */
export type ReceiptPost = (
  request: AppRequest,
  receipt: AppReceipt,
  deliveryId: string,
  context?: ReceiptDeliveryContext,
) => Promise<unknown>

/** What a serving uses in place of the page's own, as a test or another host does. */
export interface AppServing {
  readonly host?: AppOperationHost
  readonly post?: ReceiptPost
  readonly retryDelay?: (failures: number) => number
  readonly identify?: (force?: boolean) => Promise<AppOperationSession>
}

export interface AppOperationScopeOptions {
  /** Where requests are kept between page lives; without one, for this life only. */
  readonly shelf?: Shelf
  /** Mount the page's executor now. Default: when there is a page. */
  readonly mounted?: boolean
  readonly availability?: ExecutorAvailability
  /** Authenticated tenant/principal identity this scope is bound to. */
  readonly owner?: AppOperationOwner | null
  /** Session identity verifier (e.g. `@/lib/theorem/client`'s `bootstrap`). */
  readonly identify?: (force?: boolean) => Promise<AppOperationSession>
}

/**
 * One page life's App operations: its executor, its queue, its authenticated
 * owner binding, and the requests it has begun. A page that closes and opens
 * again (such as through BFCache), or a new page over the same shelf for the
 * same principal/tenant, is the next life and finds the earlier one's requests
 * in its owner-scoped ledger.
 */
export class AppOperationScope {
  readonly availability: ExecutorAvailability
  readonly ledger: DeliveryLedger
  private readonly identifyFn:
    | ((force?: boolean) => Promise<AppOperationSession>)
    | undefined
  private readonly receipts = new QueryClient()
  private receiptsMounted = false
  private currentOwner: AppOperationOwner | null | undefined
  private readonly attempted = new Set<string>()
  private readonly running = new Set<string>()
  private queue: Promise<void> = Promise.resolve()
  private life = 0
  private lifeEnd = Promise.withResolvers<void>()
  private unmount: (() => void) | undefined

  constructor({
    shelf,
    mounted = typeof window !== 'undefined',
    availability = new ExecutorAvailability(),
    owner,
    identify,
  }: AppOperationScopeOptions = {}) {
    this.availability = availability
    this.currentOwner = normalizeOwner(owner)
    this.identifyFn = identify
    this.ledger = new DeliveryLedger(shelf, this.currentOwner)
    if (mounted) this.mount()
  }

  /** The authenticated tenant/principal currently bound to this scope, if any. */
  get owner(): AppOperationOwner | null | undefined {
    return this.currentOwner
  }

  /**
   * Binds this scope to an authenticated tenant/principal (`null` when signed
   * out). Changing principal or tenant immediately invalidates queued work and
   * paused offline deliveries from the prior identity while keeping historical
   * ledger evidence preserved under its original principal/tenant partition.
   */
  setOwner(next: AppOperationOwner | null | undefined) {
    const normalized = normalizeOwner(next)
    if (sameOwner(this.currentOwner, normalized)) return
    this.invalidateLife()
    this.currentOwner = normalized
    this.ledger.bind(normalized)
    if (normalized === null) {
      this.unmountReceipts()
    } else if (this.unmount !== undefined) {
      this.mountReceipts()
    }
  }

  /** The page is open and can run work. */
  mount() {
    if (this.currentOwner !== null) this.mountReceipts()
    this.unmount ??= this.availability.mount(BROWSER_PAGE_HOST)
  }

  /**
   * The page is closing. Nothing more is declared, started or retried; queued
   * work and paused offline deliveries from this life are invalidated so
   * obsolete transport never begins; work already in flight is left as `started`
   * in the ledger (preserving any late completion without clobbering a newer
   * generation's settlement).
   */
  close() {
    this.invalidateLife()
    this.unmountReceipts()
    this.unmount?.()
    this.unmount = undefined
  }

  /** The operations among `operations` that a live host stands behind now. */
  advertised<T extends { readonly name: string }>(operations: readonly T[]): Array<T> {
    if (this.currentOwner === null) return []
    return operations.filter(
      ({ name }) => this.availability.execution(name)?.state === 'host',
    )
  }

  /**
   * Answers each request once, one at a time: the checker is one worker and a
   * run is one frame. A request whose host is closed is left for the next
   * serving. One this ledger has begun is not run again: its receipt is sent
   * as it was, or, when the page closed before the outcome was recorded,
   * reported as unknown. Whatever is sent is sent under its observation's
   * delivery identity until the run acknowledges it.
   */
  serve(requests: ReadonlyArray<AppRequest>, using: AppServing = {}): Promise<void> {
    if (this.currentOwner === null) return this.queue
    const life = this.life
    const expectedOwner = this.currentOwner
    for (const request of requests) {
      if (!this.isExecutorLive(request.operation)) continue
      const kept = this.ledger.get(request.requestRef)
      const attemptKey = kept?.deliveryId ?? deliveryIdOf(request.requestRef)
      if (this.attempted.has(attemptKey)) continue
      this.attempted.add(attemptKey)
      this.queue = this.queue
        .then(() =>
          this.answer(request, life, expectedOwner, attemptKey, using),
        )
        .catch((error: unknown) => {
          console.warn('The App check could not answer its run', error)
        })
    }
    return this.queue
  }

  /**
   * Records authoritative evidence for a request whose prior observation was
   * `unknown` (or started in an earlier life) and delivers it under a distinct
   * observation idempotency key (`client-operation-receipt:{requestRef}:reconciled`)
   * without mutating the prior observation payload.
   */
  reconcile(
    request: AppRequest,
    receipt: AppReceipt,
    using: AppServing = {},
  ): Promise<void> {
    if (this.currentOwner === null) return this.queue
    if (!this.ledger.reconcile(request.requestRef, receipt)) return this.queue
    return this.serve([request], using)
  }

  /** One request's executor, effect and delivery, apart. */
  status(request: Pick<AppRequest, 'requestRef' | 'operation'>): DeliveryStatus {
    const kept = this.ledger.get(request.requestRef)
    const executor =
      this.currentOwner !== null &&
      this.availability.execution(request.operation)?.state === 'host'
        ? 'live'
        : 'closed'
    if (!kept) return { executor, effect: { state: 'unstarted' }, delivery: 'none' }
    const delivery =
      kept.phase === 'delivered'
        ? 'acknowledged'
        : kept.phase === 'settled'
          ? 'pending'
          : 'none'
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
        kept.receipt && !isUnknownReceipt(kept.receipt)
          ? { state: 'settled', outcome: kept.receipt.outcome }
          : { state: 'unknown', repeat },
      delivery,
    }
  }

  private mountReceipts() {
    if (this.receiptsMounted) return
    this.receipts.mount()
    this.receiptsMounted = true
  }

  private unmountReceipts() {
    if (!this.receiptsMounted) return
    this.receipts.unmount()
    this.receiptsMounted = false
  }

  private invalidateLife() {
    this.life += 1
    const ended = this.lifeEnd
    this.lifeEnd = Promise.withResolvers<void>()
    ended.resolve()
    this.attempted.clear()
    this.running.clear()
    this.queue = Promise.resolve()
    this.receipts.getMutationCache().clear()
  }

  private isExecutorLive(operation: string): boolean {
    const execution = this.availability.execution(operation)
    return execution
      ? execution.state === 'host'
      : this.availability.isLive(BROWSER_PAGE_HOST)
  }

  private canExecuteInLife(
    operation: string,
    life: number,
    expectedOwner: AppOperationOwner | null | undefined,
  ): boolean {
    if (this.life !== life) return false
    if (this.currentOwner === null) return false
    if (
      expectedOwner !== undefined &&
      !sameOwner(this.currentOwner, expectedOwner)
    ) {
      return false
    }
    return this.isExecutorLive(operation)
  }

  private resolveIdentify(
    using: AppServing,
  ): ((force?: boolean) => Promise<AppOperationSession>) | undefined {
    if (using.identify) return using.identify
    if (this.identifyFn) return this.identifyFn
    if ((using.post ?? postReceipt) === postReceipt) return bootstrap
    return undefined
  }

  private adoptInitialOwner(actual: AppOperationOwner) {
    if (this.currentOwner !== undefined) return
    this.currentOwner = actual
    this.ledger.bind(actual)
  }

  private async verifyIdentityBeforeWork(
    identify: (force?: boolean) => Promise<AppOperationSession>,
    life: number,
    expectedOwner: AppOperationOwner | null | undefined,
  ): Promise<{ readonly ok: boolean; readonly owner: AppOperationOwner | undefined }> {
    const targetOwner = expectedOwner ?? this.currentOwner ?? undefined
    try {
      let session = await identify(false)
      if (this.life !== life) return { ok: false, owner: undefined }
      let actual = ownerFromSession(session)
      if (targetOwner && !sameOwner(targetOwner, actual)) {
        session = await identify(true)
        if (this.life !== life) return { ok: false, owner: undefined }
        actual = ownerFromSession(session)
      }
      if (targetOwner) {
        if (!sameOwner(targetOwner, actual)) {
          this.setOwner(actual ?? null)
          return { ok: false, owner: undefined }
        }
        return { ok: true, owner: targetOwner }
      }
      if (actual) {
        this.adoptInitialOwner(actual)
        return { ok: true, owner: actual }
      }
      return { ok: true, owner: undefined }
    } catch (error) {
      if (this.life !== life) return { ok: false, owner: undefined }
      if (isSignedOut(error)) {
        this.setOwner(null)
        return { ok: false, owner: undefined }
      }
      // Network/5xx while checking session before local work: conclude no sign-out;
      // delivery will still verify session identity with `bootstrap(true)` once online.
      return { ok: true, owner: targetOwner }
    }
  }

  private async answer(
    request: AppRequest,
    life: number,
    expectedOwner: AppOperationOwner | null | undefined,
    attemptKey: string,
    using: AppServing,
  ): Promise<void> {
    // Pre-start lifecycle gate: verify scope generation, owner, AND executor
    // availability immediately before touching the ledger or starting work.
    if (!this.canExecuteInLife(request.operation, life, expectedOwner)) {
      if (this.life === life) this.attempted.delete(attemptKey)
      return
    }

    let activeOwner = expectedOwner ?? (this.currentOwner ?? undefined)
    const identify = this.resolveIdentify(using)
    if (identify) {
      const verified = await this.verifyIdentityBeforeWork(
        identify,
        life,
        expectedOwner,
      )
      if (!verified.ok) {
        if (this.life === life) this.attempted.delete(attemptKey)
        return
      }
      activeOwner = verified.owner
      if (!this.canExecuteInLife(request.operation, life, activeOwner)) {
        if (this.life === life) this.attempted.delete(attemptKey)
        return
      }
    }

    const { requestRef } = request
    const kept = this.ledger.get(requestRef)
    if (kept?.phase === 'delivered') return

    if (!kept) {
      // Final pre-start check immediately before writing `started` and running effect.
      if (!this.canExecuteInLife(request.operation, life, activeOwner)) {
        if (this.life === life) this.attempted.delete(attemptKey)
        return
      }
      const startedOwner = activeOwner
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
      const receipt: AppReceipt = { ...answer, revision: request.expectedRevision }
      if (
        this.life !== life ||
        (startedOwner !== undefined && !sameOwner(this.currentOwner, startedOwner))
      ) {
        // Preserve the truthful late outcome in the original owner's partition
        // without clobbering `phase` or any newer owner/generation's settlement.
        this.ledger.recordLateOutcome(requestRef, receipt, { owner: startedOwner })
        return
      }
      this.running.delete(requestRef)
      this.ledger.settle(requestRef, receipt)
    } else if (kept.phase === 'started') {
      if (!this.canExecuteInLife(request.operation, life, activeOwner)) {
        if (this.life === life) this.attempted.delete(attemptKey)
        return
      }
      // Begun in an earlier life and never recorded: it may have happened.
      this.ledger.settle(requestRef, unknownReceipt(request))
    }

    await this.deliver(request, life, activeOwner, using)
  }

  private async deliver(
    request: AppRequest,
    life: number,
    expectedOwner: AppOperationOwner | null | undefined,
    using: AppServing,
  ): Promise<void> {
    const kept = this.ledger.get(request.requestRef)
    if (kept?.phase !== 'settled' || !kept.receipt) return

    // Pre-delivery lifecycle gate: verify scope generation, owner, AND executor
    // availability immediately before initiating delivery.
    if (!this.canExecuteInLife(request.operation, life, expectedOwner)) {
      if (this.life === life) this.attempted.delete(kept.deliveryId)
      return
    }

    const recordOwner = kept.owner ?? (expectedOwner ?? undefined)
    if (
      recordOwner &&
      this.currentOwner &&
      !sameOwner(recordOwner, this.currentOwner)
    ) {
      return
    }

    const deliveryId = kept.deliveryId
    const receiptSnapshot = cloneReceipt(kept.receipt)
    const post = using.post ?? postReceipt
    const identify = this.resolveIdentify(using)

    this.mountReceipts()

    let attempts = 0
    let pausedOffline = !onlineManager.isOnline()
    const lifeEnded = this.lifeEnd.promise

    const observer = new MutationObserver<unknown, unknown, AppReceipt>(
      this.receipts,
      {
        mutationFn: async (receipt: AppReceipt) => {
          // Re-check scope generation, owner, AND executor availability
          // immediately before every transport attempt (including after offline resume).
          if (!this.canExecuteInLife(request.operation, life, expectedOwner)) {
            throw new ObsoleteDeliveryError()
          }
          if (
            recordOwner &&
            this.currentOwner &&
            !sameOwner(recordOwner, this.currentOwner)
          ) {
            throw new OwnerMismatchError(recordOwner, this.currentOwner)
          }
          const attempt = attempts
          const resumedAfterOffline = pausedOffline
          attempts += 1
          // When a custom `identify` verifier is supplied (or `post` is not
          // `postReceipt`, which already calls `bootstrap` itself), verify
          // session identity before initiating transport.
          if (identify && (post !== postReceipt || identify !== bootstrap)) {
            const force = resumedAfterOffline || attempt > 0
            const session = await identify(force)
            if (!this.canExecuteInLife(request.operation, life, expectedOwner)) {
              throw new ObsoleteDeliveryError()
            }
            const actual = ownerFromSession(session)
            if (recordOwner && !sameOwner(recordOwner, actual)) {
              this.setOwner(actual ?? null)
              throw new OwnerMismatchError(recordOwner, actual)
            }
          }
          if (!this.canExecuteInLife(request.operation, life, expectedOwner)) {
            throw new ObsoleteDeliveryError()
          }
          return post(request, receipt, deliveryId, {
            ...(recordOwner && { owner: recordOwner }),
            attempt,
            resumedAfterOffline,
          })
        },
        retry: (failures, error) => {
          if (
            error instanceof ObsoleteDeliveryError ||
            error instanceof OwnerMismatchError ||
            isSignedOut(error)
          ) {
            return false
          }
          return (
            this.canExecuteInLife(request.operation, life, expectedOwner) &&
            failures < RECEIPT_RETRIES &&
            !hasStatus(error, 400, 404, 409, 422)
          )
        },
        retryDelay: using.retryDelay ?? receiptDelay,
      },
    )

    const stopWatching = observer.subscribe((result) => {
      if (result.isPaused) pausedOffline = true
    })

    const deliveryPromise = observer
      .mutate(receiptSnapshot)
      .then(() => {
        if (
          this.life === life &&
          (expectedOwner === undefined || sameOwner(this.currentOwner, expectedOwner))
        ) {
          this.ledger.deliver(request.requestRef, deliveryId, recordOwner)
        }
      })
      .catch((error: unknown) => {
        if (error instanceof ObsoleteDeliveryError) {
          if (this.life === life) this.attempted.delete(deliveryId)
          return
        }
        if (error instanceof OwnerMismatchError) {
          this.setOwner(error.actual ?? null)
          return
        }
        if (isSignedOut(error)) {
          this.setOwner(null)
          return
        }
        console.warn('The App check could not answer its run', error)
        // Still owed unless the run refused it for good: the next time the run
        // reports the request pending, the same receipt is sent again.
        if (
          this.life === life &&
          (expectedOwner === undefined || sameOwner(this.currentOwner, expectedOwner)) &&
          !hasStatus(error, 400, 404, 409, 422)
        ) {
          this.attempted.delete(deliveryId)
        }
      })
      .finally(() => {
        stopWatching()
      })

    await Promise.race([deliveryPromise, lifeEnded])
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

/** Optional overrides for mounted App-request hooks (defaults to `pageScope` and `QueryClient` bootstrap identity). */
export interface UseAppRequestsOptions extends AppServing {
  readonly scope?: AppOperationScope
  readonly owner?: AppOperationOwner | null
}

const BOOTSTRAP_QUERY_KEY = ['theorem', 'bootstrap'] as const

function ownerFromBootstrapCache(
  queryClient: QueryClient,
): AppOperationOwner | null | undefined {
  const state =
    queryClient.getQueryState<Partial<AppOperationSession>>(BOOTSTRAP_QUERY_KEY)
  if (!state) return undefined
  if (state.status === 'error' && isSignedOut(state.error)) return null
  return ownerFromSession(state.data)
}

function syncScopeOwnerFromCache(
  scope: AppOperationScope,
  queryClient: QueryClient | undefined,
  explicitOwner: AppOperationOwner | null | undefined,
  onSwitch: () => void,
  onHydrate?: () => void,
): () => void {
  if (explicitOwner !== undefined) {
    scope.setOwner(explicitOwner)
    return () => {}
  }
  if (!queryClient) return () => {}
  const initial = ownerFromBootstrapCache(queryClient)
  if (initial !== undefined) scope.setOwner(initial)
  return queryClient.getQueryCache().subscribe((event) => {
    const key = event.query.queryKey
    if (
      !Array.isArray(key) ||
      key[0] !== BOOTSTRAP_QUERY_KEY[0] ||
      key[1] !== BOOTSTRAP_QUERY_KEY[1]
    ) {
      return
    }
    const next = ownerFromBootstrapCache(queryClient)
    if (next === undefined) return
    const previous = scope.owner
    scope.setOwner(next)
    if (previous !== undefined && !sameOwner(previous, next)) {
      onSwitch()
    } else if (previous === undefined && next !== null) {
      onHydrate?.()
    }
  })
}

/** Serves the App requests of one specialist's run for as long as it is mounted. */
export function useSpecialistAppRequests(
  runId: string,
  message: ThreadMessage | undefined,
  options: UseAppRequestsOptions = {},
) {
  const queryClient = useContext(QueryClientContext)
  const { scope = pageScope, owner, host, post, retryDelay, identify } = options
  const ownerTenant = owner?.tenantId
  const ownerPrincipal = owner?.principalId
  const ownerSignedOut = owner === null
  useEffect(() => {
    let ownerInvalidated = false
    const using: AppServing = {
      ...(host && { host }),
      ...(post && { post }),
      ...(retryDelay && { retryDelay }),
      ...(identify && { identify }),
    }
    const serve = () => {
      if (ownerInvalidated) return
      void scope.serve(appRequestsOfRun(runId, message), using)
    }
    const stopOwner = syncScopeOwnerFromCache(
      scope,
      queryClient,
      owner,
      () => {
        ownerInvalidated = true
      },
      serve,
    )
    serve()
    // The host coming back is the resume: what it left pending is served again.
    const stopHost = scope.availability.subscribe(serve)
    return () => {
      stopHost()
      stopOwner()
    }
  }, [
    runId,
    message,
    scope,
    queryClient,
    ownerTenant,
    ownerPrincipal,
    ownerSignedOut,
    host,
    post,
    retryDelay,
    identify,
  ])
}

/** Serves App requests from one conversation for as long as it is mounted. */
export function useAppRequests(
  runtime: ThreadSource,
  options: UseAppRequestsOptions = {},
) {
  const queryClient = useContext(QueryClientContext)
  const { scope = pageScope, owner, host, post, retryDelay, identify } = options
  const ownerTenant = owner?.tenantId
  const ownerPrincipal = owner?.principalId
  const ownerSignedOut = owner === null
  useEffect(() => {
    let ownerInvalidated = false
    const using: AppServing = {
      ...(host && { host }),
      ...(post && { post }),
      ...(retryDelay && { retryDelay }),
      ...(identify && { identify }),
    }
    const serve = () => {
      if (ownerInvalidated) return
      const { messages, isRunning } = runtime.thread.getState()
      void scope.serve(appRequestsOf(messages, isRunning), using)
    }
    const stopOwner = syncScopeOwnerFromCache(
      scope,
      queryClient,
      owner,
      () => {
        ownerInvalidated = true
      },
      serve,
    )
    serve()
    const stopThread = runtime.thread.subscribe(serve)
    const stopHost = scope.availability.subscribe(serve)
    return () => {
      stopThread()
      stopHost()
      stopOwner()
    }
  }, [
    runtime,
    scope,
    queryClient,
    ownerTenant,
    ownerPrincipal,
    ownerSignedOut,
    host,
    post,
    retryDelay,
    identify,
  ])
}
