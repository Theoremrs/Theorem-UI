// Reuse the HTML App sandbox, CodeMirror source editor, and native document owner.
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { ReactNode } from 'react'
import { useAui, useAuiState } from '@assistant-ui/react'
import { QueryClientContext } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useArtifactView } from '@/components/artifacts/artifact-view'
import { useShell } from '@/components/shell/shell-state'
import { SavedReceipts } from '@/components/artifacts/saved-receipts'
import { askAbout } from '@/components/chat/composer-references'
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { documentAppDatabases } from '@/lib/blocks/app-db'
import * as checker from '@/lib/blocks/app-checker'
import { writeAppSource } from '@/lib/blocks/app-edit'
import {
  AppBuildError,
  SOURCE_TYPE,
  appSourcesOf,
} from '@/lib/blocks/app-source'
import type { AppProblem } from '@/lib/blocks/app-source'
import { traceFrameError } from '@/lib/blocks/app-trace'
import { documentAppHost, useDocumentReplica } from '@/lib/blocks/document-app'
import * as hostedApp from '@/lib/blocks/hosted-app'
import { useReciprocalControl } from '@/lib/blocks/reciprocal-control'
import { runningApp, trackRunningApp } from '@/lib/blocks/running-apps'
import type { AppDossier } from '@/lib/blocks/bridge'
import { call } from '@/lib/blocks/sandbox/protocol'
import type {
  AppSelection,
  DossierState,
  FrameError,
  SandboxExperimentInput,
  SandboxExperimentRecord,
  SandboxMethods,
  SandboxObservation,
} from '@/lib/blocks/sandbox/protocol'
import { describeError, mutate, subscribeSessionOwner, theorem } from '@/lib/theorem/client'
import {
  listThreadExperiments,
  listThreadHypotheses,
  notifyProactiveRun,
  placeResourceOnThread,
  recordEnvironmentObservation,
  recordThreadExperiments,
  startActivityFromResource,
  updateHypothesis,
  xanaduKeys,
} from '@/lib/theorem/xanadu'
import type {
  ExecutableHypothesisRecord,
  HypothesisStance,
  ObservationStratum,
  QuantitativeEvidenceEnvelope,
  ResourceLocationRecord,
} from '@/lib/theorem/xanadu'
import { useXanaduDock } from '@/lib/theorem/xanadu-dock'
import { useXanaduInstrumentLinks } from '@/lib/theorem/xanadu-instruments'
import { appDocumentFor } from '@/lib/theorem/apps'
import {
  APP_PENDING_CONTEXT_MESSAGE,
  appContextReference,
  appRepairReference,
  captureAppSelection,
  selectionForSource,
} from '@/lib/theorem/app-references'
import type { AppSelectionContext } from '@/lib/theorem/app-references'
import {
  DOSSIER_METADATA,
  discoveredOperations,
  dossierReference,
  questionBinding,
  dossierState,
  sourceOf,
  withHeld,
} from '@/lib/theorem/app-dossier'
import type { ConversationMessage, Displayed } from '@/lib/theorem/app-dossier'
import {
  clearDossierQueue,
  dropQueuedForDocument,
  hold,
  queued,
  sent,
  undelivered,
  useQueued,
} from '@/lib/theorem/dossier-queue'
import {
  messageOrigin,
  ORIGIN_METADATA,
  validateOriginMessageText,
} from '@/lib/theorem/message-origin'
import type { MessageOrigin } from '@/lib/theorem/message-origin'
import type { Queued } from '@/lib/theorem/dossier-queue'
import type { AppDocument, AppSnapshot } from '@/lib/theorem/apps'
import type {
  Receipt,
  RuntimeRevisions,
} from '@/components/artifacts/artifact-runtime-revisions'
import { persistenceReceipts } from '@/components/artifacts/artifact-runtime-revisions'
import type { RuntimeSurface } from '@/components/artifacts/artifact-runtime'
import { cn } from '@/lib/utils'
import { AppAskConfirm } from './app-ask-confirm'
import type { PendingAppAsk } from './app-ask-confirm'
import {
  publishPendingAsk,
  readAskConversation,
  useAskConversation,
  useHasExternalAskHost,
} from './app-ask-slots'
import { AppElement } from './app-element'
import { AppProblems } from './app-problems'
import { BlockFrame, detectExplicitReadinessPolicy } from './block-frame'
import type {
  FrameRoom,
  StandbyFailure,
  SwapStatusSnapshot,
  VisibleActivationReceipt,
} from './block-frame'
import { BlockMessage } from './block-status'
import { appDeclarations } from './html-app-handler'
import { SourceEditor } from './source-editor'
import type { MutationGuard } from '@/lib/theorem/client'
import { threadTreeKey } from '@/lib/theorem/thread-tree'
import { captureReportOwner, useAutoDiscuss } from './use-auto-discuss'

/** What the running App shows, as a runtime host reports it (artifact-runtime-revisions). */
export type AppRunReport = {
  /** The revision the frame was built from. */
  running?: string
  /** The saved revision is being built to run. */
  building: boolean
  /** The saved revision did not build; an earlier one may still run. */
  failed: boolean
  /** The frame runs the saved revision's own source. */
  current?: boolean
  /** Standby state handoff aborted due to conflict or incompatible migration. */
  handoffConflict?: string
}

const APP_REPORT_ORIGIN = {
  warrant: 'app_reported',
  actorKind: 'sandbox_app',
  untrustedSandboxOrigin: true,
} as const

function defaultObservationStratum(
  observation: SandboxObservation,
): ObservationStratum {
  if (observation.stratum) return observation.stratum
  switch (observation.kind) {
    case 'selection':
      return 'human_interaction'
    case 'constraint_violation':
      return 'computational_result'
    case 'finding_preserved':
      return observation.evidence
        ? 'computational_result'
        : 'committed_state_change'
    case 'peer_evidence':
      return 'intellectual_interpretation'
    case 'parameter_change':
    case 'instrument_linked':
      return 'committed_state_change'
  }
}

function buildQuantitativeEvidence(
  source: ResourceLocationRecord,
  sourceDigest: string | undefined,
  observation?: SandboxObservation,
  statePayload?: Record<string, unknown>,
  hypothesisEvaluation?: {
    hypothesisId: string
    stance: HypothesisStance
    note?: string
  },
): QuantitativeEvidenceEnvelope | undefined {
  const obsEvidence = observation?.evidence
  const evalEntry =
    hypothesisEvaluation ??
    (obsEvidence?.hypothesisId && obsEvidence.stance
      ? {
          hypothesisId: obsEvidence.hypothesisId,
          stance: obsEvidence.stance,
          ...(obsEvidence.note !== undefined ? { note: obsEvidence.note } : {}),
        }
      : undefined)
  const inputSnapshot = obsEvidence?.inputSnapshot ?? statePayload
  const hasAny =
    Boolean(obsEvidence) ||
    Boolean(inputSnapshot && Object.keys(inputSnapshot).length > 0) ||
    Boolean(evalEntry) ||
    Boolean(sourceDigest)
  if (!hasAny) return undefined
  return {
    ...(sourceDigest
      ? {
          programRevision: {
            location: source,
            sourceDigest,
          },
        }
      : {}),
    ...(inputSnapshot !== undefined ? { inputSnapshot } : {}),
    ...(obsEvidence?.runReference !== undefined
      ? { runReference: obsEvidence.runReference }
      : {}),
    ...(obsEvidence?.units !== undefined ? { units: obsEvidence.units } : {}),
    ...(obsEvidence?.assumptions !== undefined
      ? { assumptions: obsEvidence.assumptions }
      : {}),
    ...(obsEvidence?.result !== undefined ? { result: obsEvidence.result } : {}),
    ...(evalEntry ? { hypothesisEvaluation: evalEntry } : {}),
  }
}

function errorText(error: unknown): string {
  return describeError(error, 'document')
}

/** A revision's page as its frame loads it, and what it was built from. */
interface Shown {
  html: string
  src: string
  /** The hosted page itself: a built App's page says how it was built. */
  page: string
  /** The revision the page was built from: what is running, whatever is newer. */
  snapshot: AppSnapshot
}


/** Whether an App's HTML carries TypeScript source, which is built before it runs. */
const carriesSource = (html: string) => html.includes(SOURCE_TYPE)

/**
 * The page to show for `html`. A plain HTML App's old page goes the moment
 * its source changes. An App built from source keeps showing the last
 * revision that built while the next is built, and after it fails to: then
 * `problems` says why and `shown` is still the earlier revision.
 */
function useHostedPreview(snapshot: AppSnapshot, ready: Promise<void> | undefined) {
  const { html } = snapshot
  // The revision whose page is built: read when the build finishes, for that html.
  const building = useRef(snapshot)
  useEffect(() => {
    building.current = snapshot
  })
  const [state, setState] = useState<{
    shown?: Shown
    failed?: { html: string; problems: Array<AppProblem>; error?: string }
  }>({})
  const urls = useRef<Array<string>>([])
  useEffect(() => {
    if (!ready) return
    let active = true
    void Promise.all([hostedApp.hostedAppDocument(html), ready]).then(
      ([page]) => {
        if (!active) return
        const src = URL.createObjectURL(new Blob([page], { type: 'text/html' }))
        // Keep the previous blob URL alive while double-buffered standby swaps,
        // revoking only older retired URLs beyond the active + standby pair.
        urls.current.push(src)
        while (urls.current.length > 2) {
          const retired = urls.current.shift()
          if (retired) URL.revokeObjectURL(retired)
        }
        setState({ shown: { html, src, page, snapshot: building.current } })
      },
      (failure: unknown) => {
        if (!active) return
        setState((previous) => ({
          shown: previous.shown,
          failed:
            failure instanceof AppBuildError
              ? { html, problems: failure.problems }
              : { html, problems: [], error: errorText(failure) },
        }))
      },
    )
    return () => {
      active = false
    }
  }, [html, ready])
  useEffect(() => {
    return () => {
      for (const url of urls.current) URL.revokeObjectURL(url)
      urls.current = []
    }
  }, [])
  const failed = state.failed?.html === html ? state.failed : undefined
  // An earlier revision stays only for an App that is built from source.
  const shown =
    state.shown && (state.shown.html === html || carriesSource(html))
      ? state.shown
      : undefined
  return {
    shown,
    current: shown?.html === html,
    problems: failed?.problems ?? [],
    error: failed?.error,
  }
}

/** The type check of the revision on screen: its problems, once they are known. */
function useTypeCheck(html: string, built: boolean) {
  const [state, setState] = useState<{
    html: string
    problems: Array<AppProblem>
    error?: string
  }>()
  const checks = built && carriesSource(html)
  useEffect(() => {
    if (!checks) return
    let active = true
    void Promise.resolve()
      .then(() => {
        const sources = appSourcesOf(html)
        return sources ? checker.checkInWorker(sources) : undefined
      })
      .then(
        (result) => {
          if (active) setState({ html, problems: result?.problems ?? [] })
        },
        (failure: unknown) => {
          if (active)
            setState({
              html,
              problems: [],
              error:
                failure instanceof Error ? failure.message : String(failure),
            })
        },
      )
    return () => {
      active = false
    }
  }, [html, checks])
  // A result for another revision says nothing about this one.
  const result = checks && state?.html === html ? state : undefined
  return {
    problems: result?.problems ?? [],
    error: result?.error,
    checking: checks && !result,
  }
}

/** The most uncaught errors listed for one frame. */
const MAX_RUNTIME_PROBLEMS = 20

function AppPreview({
  app,
  snapshot,
  onSelection,
  onObservation,
  isProactiveWatchEnabled,
  onRecordExperiments,
  onListExperiments,
  dossier,
  onCancelAsk,
  displayedRef,
  onStart,
  onReport,
  chrome,
  elsewhere = false,
  presentation,
}: {
  app: AppDocument
  snapshot: AppSnapshot
  onSelection: (value: AppSelectionContext | undefined) => void
  isProactiveWatchEnabled: () => boolean
  onObservation?: (observation: SandboxObservation) => boolean | void | Promise<boolean | void>
  onRecordExperiments?: (
    entries: Array<SandboxExperimentInput>,
  ) => number | Promise<number>
  onListExperiments?: () =>
    | Array<SandboxExperimentRecord>
    | Promise<Array<SandboxExperimentRecord>>
  dossier: AppDossier
  onCancelAsk: (reason?: string) => void
  displayedRef: { current: Displayed }
  /** Called each time a frame starts the App: its startup runs. */
  onStart?: () => void
  onReport?: (report: AppRunReport) => void
  /** Everything the view says about the App besides what this frame explains. */
  chrome: ReactNode
  /** Its conversation is not the one on screen: no Ask to fix there. */
  elsewhere?: boolean
  /** Where a runtime host shows this frame; absent, the page around it decides. */
  presentation?: FrameRoom
}) {
  const { state, error: stateError } = useDocumentReplica(app)
  const preview = useHostedPreview(snapshot, state?.ready)
  const { shown } = preview
  const [swapStatus, setSwapStatus] = useState<SwapStatusSnapshot>()
  const [standbyFailure, setStandbyFailure] = useState<StandbyFailure>()
  const [handoffConflict, setHandoffConflict] = useState<string>()
  const postedActivations = useRef(new Set<string>())
  const activeRunId = useAuiState((s) => {
    const thread = s.optional.thread
    if (!thread?.isRunning) return undefined
    const last = thread.messages.at(-1)
    const custom = (
      last?.metadata as { custom?: Record<string, unknown> } | undefined
    )?.custom
    return typeof custom?.theoremRunId === 'string'
      ? custom.theoremRunId
      : undefined
  })
  const activeRunIdRef = useRef(activeRunId)
  useEffect(() => {
    activeRunIdRef.current = activeRunId
  })
  const handleActivated = useCallback(
    (receipt: VisibleActivationReceipt) => {
      setStandbyFailure(undefined)
      setHandoffConflict(undefined)
      const runId = activeRunIdRef.current
      if (!runId || !receipt.documentId || !receipt.sourceRevision) return
      const key = `${runId}:${receipt.documentId}:${receipt.sourceRevision}:${receipt.visibleActive ? 'v' : 'h'}`
      if (postedActivations.current.has(key)) return
      postedActivations.current.add(key)
      void mutate((headers) =>
        theorem().chat.runs.command({
          runId,
          command: 'artifact-activation',
          receipt: { ...receipt },
          ...headers,
        } as unknown as Parameters<
          ReturnType<typeof theorem>['chat']['runs']['command']
        >[0]),
      ).catch(() => {})
    },
    [],
  )
  const handleStandbyFailed = useCallback((failure: StandbyFailure) => {
    setStandbyFailure(failure)
  }, [])
  const handleSwapAborted = useCallback((failure: StandbyFailure) => {
    setHandoffConflict(failure.reason)
  }, [])
  // What a question names: the revision running, not merely the latest saved.
  useEffect(() => {
    displayedRef.current = {
      snapshot: shown?.snapshot,
      status: preview.current ? undefined : preview.problems.length || preview.error ? 'failed' : 'building',
    }
  })
  const types = useTypeCheck(snapshot.html, preview.current)
  const runningPosition =
    swapStatus?.activeRevision !== undefined
      ? String(swapStatus.activeRevision)
      : shown && String(shown.snapshot.revision.position)
  const failedBuild = Boolean(
    preview.problems.length || preview.error || standbyFailure,
  )
  const runsCurrent =
    preview.current && !swapStatus?.preparing && !standbyFailure
  const report = useRef(onReport)
  useEffect(() => {
    report.current = onReport
  })
  useEffect(() => {
    report.current?.({
      running: runningPosition || undefined,
      building: (!runsCurrent && !failedBuild) || Boolean(swapStatus?.preparing),
      failed: !runsCurrent && failedBuild,
      current: runsCurrent,
      ...(handoffConflict ? { handoffConflict } : {}),
    })
  }, [runningPosition, runsCurrent, failedBuild, swapStatus?.preparing, handoffConflict])
  const start = useRef(onStart)
  useEffect(() => {
    start.current = onStart
  })
  const connected = useCallback(
    (connection: Parameters<typeof hostedApp.followTheme>[0]) => {
      start.current?.()
      const unfollow = hostedApp.followTheme(connection)
      const untrack = trackRunningApp(app.documentId, snapshot.title, connection)
      return () => {
        untrack()
        unfollow()
      }
    },
    [app.documentId, snapshot.title],
  )
  const [thrown, setThrown] = useState<{
    src: string
    problems: Array<AppProblem>
  }>()
  const shownHtml = shown?.html
  const shownSrc = shown?.src
  useEffect(() => {
    return () => {
      if (shownSrc) onCancelAsk('The App was reloaded.')
    }
  }, [shownSrc, onCancelAsk])
  const declarations = useMemo(
    () => (shownHtml === undefined ? undefined : appDeclarations(shownHtml)),
    [shownHtml],
  )
  // Named by the document, so the next revision of this App finds its records.
  const databases = useMemo(
    () => documentAppDatabases(app.documentId),
    [app.documentId],
  )
  useEffect(() => () => databases.dispose(), [databases])
  // They outlive a revision, so they are told each one's history windows. The
  // frame reaches a database only after this runs for the source it shows.
  useEffect(() => {
    if (declarations) databases.setHistoryDays(declarations.dbHistoryDays)
  }, [databases, declarations])
  const onError = useCallback(
    (failure: FrameError) => {
      if (!shown) return
      const problem = traceFrameError(failure, hostedApp.hostedBuild(shown.page))
      setThrown((previous) => {
        const before = previous?.src === shown.src ? previous.problems : []
        const repeat = before.some(
          (other) =>
            other.message === problem.message &&
            other.file === problem.file &&
            other.line === problem.line,
        )
        return repeat || before.length >= MAX_RUNTIME_PROBLEMS
          ? (previous ?? { src: shown.src, problems: before })
          : { src: shown.src, problems: [...before, problem] }
      })
    },
    [shown],
  )
  // State-only saves update the existing frame rather than restarting its controls.
  const host = useMemo(
    () =>
      state &&
      declarations &&
      shownHtml !== undefined && {
        ...documentAppHost(
          app,
          app.getSnapshot()!,
          state.state,
          databases,
        ),
        onError,
        dossier,
        onSelection: (selection: AppSelection) => {
          const context = captureAppSelection(
            shownHtml,
            app.getSnapshot(),
            selection,
          )
          onSelection(context)
        },
        isProactiveWatchEnabled,
        ...(onObservation ? { onObservation } : {}),
        ...(onRecordExperiments ? { onRecordExperiments } : {}),
        ...(onListExperiments ? { onListExperiments } : {}),
      },
    [
      app,
      shownHtml,
      declarations,
      state,
      databases,
      onSelection,
      onObservation,
      isProactiveWatchEnabled,
      onRecordExperiments,
      onListExperiments,
      onError,
      dossier,
    ],
  )
  // What the frame threw belongs to the revision in it; it is listed with the
  // source's own problems only while that revision is the current one.
  const standbyProblems: Array<AppProblem> = standbyFailure
    ? [
        standbyFailure.error && shown
          ? traceFrameError(standbyFailure.error, hostedApp.hostedBuild(shown.page))
          : {
              kind: 'runtime',
              message: standbyFailure.reason,
            },
      ]
    : []
  const problems = [
    ...preview.problems,
    ...standbyProblems,
    ...(preview.current
      ? [
          ...types.problems,
          ...(thrown?.src === shown?.src ? (thrown?.problems ?? []) : []),
        ]
      : []),
  ]
  const error = preview.error || stateError
  // What the frame threw belongs to the revision in it, and it is listed with
  // the source's own problems only while that revision is the current one.
  const told = (
    <>
      {error && <BlockMessage tone="error">{error}</BlockMessage>}
      <AppProblems
        problems={problems}
        kept={Boolean(shown) && (!preview.current || Boolean(standbyFailure))}
        checking={types.checking}
        checkError={types.error}
        onFix={
          elsewhere
            ? undefined
            : () => {
                const current = app.getSnapshot()
                if (current && !current.pendingState)
                  askAbout(appRepairReference(current, problems))
              }
        }
      />
      {!shown && !error && !problems.length && (
        <div role="status" className="flex items-center gap-2 text-xs text-ink-muted">
          <progress
            aria-label="Preparing interactive artifact"
            className="h-1.5 w-24 overflow-hidden rounded-full accent-current motion-reduce:animate-none"
          />
          <span>Preparing interactive artifact…</span>
        </div>
      )}
    </>
  )
  const readinessPolicy = useMemo(
    () => (shownHtml ? detectExplicitReadinessPolicy(shownHtml) : undefined),
    [shownHtml],
  )
  // A holder fills the stage: the frame is the whole rectangle, and what the
  // App has to say about itself floats over it rather than shortening it (D2).
  const fills = presentation !== undefined && presentation.mode !== 'inline'
  return (
    <>
      {fills ? (
        <AppFloatingChrome>
          {chrome}
          <div className="flex flex-col gap-2">{told}</div>
        </AppFloatingChrome>
      ) : (
        <>
          {chrome}
          {told}
        </>
      )}
      {shown && host && (
        <BlockFrame
          src={shown.src}
          host={host}
          title={snapshot.title}
          onConnection={connected}
          presentation={presentation}
          doubleBuffer={carriesSource(shown.html)}
          readinessPolicy={readinessPolicy}
          candidateRevision={Number(shown.snapshot.revision.position)}
          documentId={app.documentId}
          onActivated={handleActivated}
          onStandbyFailed={handleStandbyFailed}
          onSwapAborted={handleSwapAborted}
          onSwapStatus={setSwapStatus}
          className={fills ? 'absolute inset-0' : undefined}
        />
      )}
    </>
  )
}

/**
 * Everything a view says about its App, drawn over the frame a holder fills
 * (D2): one stack over the frame's own rectangle and outside its flow, so the
 * frame keeps the whole room rather than being shortened by what the App has to
 * report. What stands between the parts lets a press through to the frame; each
 * part takes its own. The host's own standing control keeps the start corner —
 * the stage publishes its width as `--artifact-host-chrome-inline-size` — so
 * the two cannot cover each other.
 */
function AppFloatingChrome({ children }: { children: ReactNode }) {
  return (
    <div
      data-slot="app-chrome"
      className="flex flex-col gap-2 overflow-y-auto p-2 [&>*]:pointer-events-auto"
      style={{
        position: 'absolute',
        inset: 0,
        insetInlineStart: 'var(--artifact-host-chrome-inline-size, 0px)',
        zIndex: 2,
        pointerEvents: 'none',
      }}
    >
      {children}
    </div>
  )
}

type Attempt = (action: () => Promise<unknown>) => Promise<void>
function useAppSnapshot(app: AppDocument, pinnedPosition?: number | string) {
  const snapshot = useSyncExternalStore(
    app.subscribe,
    app.getSnapshot,
    () => null,
  )
  const [error, setError] = useState<string>()
  const [loadError, setLoadError] = useState<string>()
  const attempt: Attempt = async (action) => {
    setLoadError(undefined)
    setError(undefined)
    try {
      await action()
    } catch (failure) {
      setError(errorText(failure))
    }
  }
  useEffect(() => {
    void app.load().catch((failure) => setLoadError(errorText(failure)))
  }, [app, pinnedPosition])
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible')
        void app.load().then(() => setLoadError(undefined), (failure) => setLoadError(errorText(failure)))
    }
    const timer = setInterval(refresh, 10_000)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [app])
  return { snapshot, error: error ?? loadError, attempt }
}

type Edit = {
  html: string
  base: AppSnapshot
  /** Where the editor opens: a file of the App and a line in it. */
  reveal?: { file: string; line: number }
}

/** The whole page, among an App's files. */
const PAGE = 'Page'

/** An App's source files in the HTML being edited, or none when it is not built from source. */
function editableFiles(html: string): Record<string, string> {
  if (!carriesSource(html)) return {}
  try {
    return appSourcesOf(html)?.files ?? {}
  } catch {
    // A page that no longer reads as source files is edited whole.
    return {}
  }
}

function AppSourceEditor({
  app,
  edit,
  setEdit,
  attempt,
}: {
  app: AppDocument
  edit: Edit
  setEdit: (edit: Edit | undefined) => void
  attempt: Attempt
}) {
  const files = editableFiles(edit.html)
  const paths = Object.keys(files)
  const [chosen, setChosen] = useState(edit.reveal?.file)
  const [problem, setProblem] = useState<string>()
  // An App built from source opens on its first file; the page is the last tab.
  const file =
    chosen !== undefined && (chosen === PAGE || Object.hasOwn(files, chosen))
      ? chosen
      : (paths[0] ?? PAGE)
  return (
    <div className="flex flex-col gap-2">
      {paths.length > 0 && (
        <div
          role="tablist"
          aria-label="App files"
          className="flex flex-wrap gap-1"
        >
          {[...paths, PAGE].map((path) => (
            <Button
              key={path}
              role="tab"
              aria-selected={path === file}
              size="xs"
              variant={path === file ? 'outline' : 'ghost'}
              onClick={() => {
                setProblem(undefined)
                setChosen(path)
              }}
            >
              {path}
            </Button>
          ))}
        </div>
      )}
      {file === PAGE ? (
        <SourceEditor
          value={edit.html}
          lang="html"
          label="App source"
          onChange={(html) => setEdit({ ...edit, html })}
        />
      ) : (
        <SourceEditor
          key={file}
          value={files[file] ?? ''}
          lang={file.slice(file.lastIndexOf('.') + 1)}
          label={file}
          revealLine={edit.reveal?.file === file ? edit.reveal.line : undefined}
          onChange={(text) => {
            try {
              setEdit({ ...edit, html: writeAppSource(edit.html, file, text) })
              setProblem(undefined)
            } catch (failure) {
              setProblem(errorText(failure))
            }
          }}
        />
      )}
      {problem && <BlockMessage tone="error">{problem}</BlockMessage>}
      <div className="flex gap-2">
        <Button
          size="xs"
          onClick={() =>
            void attempt(async () => {
              await app.saveSource(edit.html, edit.base.revision)
              setEdit(undefined)
            })
          }
        >
          Save source
        </Button>
        <Button size="xs" variant="ghost" onClick={() => setEdit(undefined)}>
          Cancel edit
        </Button>
      </div>
    </div>
  )
}

function AppToolbar({
  snapshot,
  pinnedPosition,
  running,
  toggle,
  edit,
  about,
  preserveFinding,
  preservingFinding = false,
  startInvestigation,
  startingInvestigation = false,
  proactiveWatch,
  watchPending,
  onToggleProactiveWatch,
  selected,
  reload,
  attention,
  editing,
  hosted = false,
  receipts,
}: {
  snapshot: AppSnapshot
  pinnedPosition?: number | string
  running: boolean
  /** Something here needs the person (a failed save): the toolbar stays in view. */
  attention: boolean
  toggle: () => void
  edit: () => void
  /** Left out when the App's conversation is not the one on screen. */
  about?: () => void
  /** Records a durable `finding_preserved` observation for the active thread. */
  preserveFinding?: () => void
  preservingFinding?: boolean
  /** Originates an investigation directly from this instrument without starting in chat. */
  startInvestigation?: () => void
  startingInvestigation?: boolean
  /** Explicit owner-authorized watch grant permitting proactive discussion on changes. */
  proactiveWatch?: boolean
  watchPending?: boolean
  onToggleProactiveWatch?: () => void
  selected: boolean
  reload: () => void
  /** The source editor is open, with an edit that is not saved. */
  editing?: boolean
  /** A runtime host draws this App: a healthy one shows one menu, not a row (D4). */
  hosted?: boolean
  /** The separate saves of this running App, shown inside that menu (AR-11). */
  receipts?: ReadonlyArray<Receipt>
}) {
  const changed =
    pinnedPosition !== undefined &&
    String(pinnedPosition) !== String(snapshot.revision.position)
  // What a person has to reach without opening anything. An open unsaved edit
  // keeps the row only where a host draws the App: a view in place has always
  // shown the row it shows.
  const needsPerson = !running || changed || attention || (hosted && editing)
  // Hosted and healthy: the actions and the receipts are one small menu over
  // the stage, so nothing standing in the view is a control row.
  if (hosted && !needsPerson)
    return (
      <div
        data-slot="app-actions"
        // Over the frame's own corner: what it draws keeps clear of it (D3).
        data-runtime-exclusion=""
        // The frame's end corner, where it stood when the row was in flow: the
        // stack over a filled frame puts it there (D2).
        className="flex items-center gap-1 self-end"
      >
        <AppActions
          running={running}
          toggle={toggle}
          edit={edit}
          about={about}
          preserveFinding={preserveFinding}
          startInvestigation={startInvestigation}
          proactiveWatch={proactiveWatch}
          watchPending={watchPending}
          onToggleProactiveWatch={onToggleProactiveWatch}
          selected={selected}
          reload={reload}
          pending={Boolean(snapshot.pendingState)}
          receipts={receipts ?? []}
        />
      </div>
    )
  return (
    <div
      data-slot="app-toolbar"
      data-revision={String(snapshot.revision.position)}
      // A stopped App, one that changed since this result, or a failed save
      // keeps its actions in view; a healthy one shows them when reached for.
      data-attention={!running || changed || attention || undefined}
      className="flex flex-wrap items-center gap-1 text-xs text-ink-muted"
    >
      {changed && <span>Changed since this result</span>}
      <Button size="xs" variant="ghost" onClick={toggle}>
        {running ? 'Stop App' : 'Run App'}
      </Button>
      <Button size="xs" variant="ghost" onClick={edit}>
        Edit source
      </Button>
      {about && (
        <Button
          size="xs"
          variant="ghost"
          onClick={about}
          disabled={snapshot.pendingState}
        >
          {selected ? 'Ask about selection' : 'Ask about this App'}
        </Button>
      )}
      {startInvestigation && (
        <Button
          size="xs"
          variant="ghost"
          data-action="start-investigation-from-resource"
          onClick={startInvestigation}
          disabled={snapshot.pendingState || startingInvestigation}
        >
          {startingInvestigation ? 'Starting…' : 'Start investigation'}
        </Button>
      )}
      {preserveFinding && (
        <Button
          size="xs"
          variant="ghost"
          data-action="preserve-finding"
          onClick={preserveFinding}
          disabled={snapshot.pendingState || preservingFinding}
        >
          {preservingFinding ? 'Preserving…' : 'Preserve finding'}
        </Button>
      )}
      {onToggleProactiveWatch && (
        <Button
          size="xs"
          variant={proactiveWatch ? 'secondary' : 'ghost'}
          data-action="toggle-proactive-watch"
          aria-busy={watchPending}
          aria-pressed={Boolean(proactiveWatch)}
          onClick={onToggleProactiveWatch}
        >
          {proactiveWatch ? 'Auto-discuss: on' : 'Auto-discuss changes'}
        </Button>
      )}
      <Button size="xs" variant="ghost" onClick={reload}>
        Reload
      </Button>
    </div>
  )
}

/**
 * The one control a healthy hosted App shows (D4): a menu with the same
 * actions the visible row offers, each calling that same function, and the
 * receipts of what is saved. Base UI's menu owns the keyboard: Tab reaches the
 * trigger without opening it, ArrowDown opens onto the items, Escape closes and
 * returns to the trigger, and the popup flips rather than clipping.
 */
function AppActions({
  running,
  toggle,
  edit,
  about,
  preserveFinding,
  startInvestigation,
  proactiveWatch,
  watchPending,
  onToggleProactiveWatch,
  selected,
  reload,
  pending,
  receipts,
}: {
  running: boolean
  toggle: () => void
  edit: () => void
  about?: () => void
  preserveFinding?: () => void
  startInvestigation?: () => void
  proactiveWatch?: boolean
  watchPending?: boolean
  onToggleProactiveWatch?: () => void
  selected: boolean
  reload: () => void
  pending: boolean
  receipts: ReadonlyArray<Receipt>
}) {
  return (
    <Menu>
      <MenuTrigger
        aria-label="App actions"
        className="inline-flex size-8 items-center justify-center rounded-md text-ink-muted transition-colors outline-none hover:bg-surface-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-focus pointer-coarse:size-11"
      >
        <Icon.More aria-hidden className="size-4" />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-56">
        <MenuItem onClick={toggle}>{running ? 'Stop App' : 'Run App'}</MenuItem>
        <MenuItem onClick={edit}>Edit source</MenuItem>
        {about && (
          <MenuItem disabled={pending} onClick={about}>
            {selected ? 'Ask about selection' : 'Ask about this App'}
          </MenuItem>
        )}
        {startInvestigation && (
          <MenuItem disabled={pending} onClick={startInvestigation}>
            Start investigation
          </MenuItem>
        )}
        {preserveFinding && (
          <MenuItem disabled={pending} onClick={preserveFinding}>
            Preserve finding
          </MenuItem>
        )}
        {onToggleProactiveWatch && (
          <MenuItem aria-busy={watchPending} onClick={onToggleProactiveWatch}>
            {proactiveWatch
              ? 'Auto-discuss changes (on)'
              : 'Auto-discuss changes'}
          </MenuItem>
        )}
        <MenuItem onClick={reload}>Reload</MenuItem>
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>What’s saved</MenuGroupLabel>
          <SavedReceipts receipts={receipts} className="mx-1 mb-1" />
        </MenuGroup>
      </MenuPopup>
    </Menu>
  )
}

export function DocumentApp({
  documentId,
  pinnedPosition,
  initiallyRunning = false,
}: {
  documentId: string
  pinnedPosition?: number | string
  initiallyRunning?: boolean
}) {
  const app = useMemo(() => appDocumentFor(documentId), [documentId])
  return (
    <DocumentAppView
      app={app}
      pinnedPosition={pinnedPosition}
      initiallyRunning={initiallyRunning}
    />
  )
}

// A sign-out ends a report even if the same person signs back in.
// Unowned selections can still be used for local App context.
function useCurrentReport<T extends { guard?: MutationGuard }>(report: T | undefined) {
  return useSyncExternalStore(
    subscribeSessionOwner,
    () => report?.guard && !report.guard.isCurrent() ? undefined : report,
    () => undefined,
  )
}

function useAppSelection(app: AppDocument) {
  const [report, setReport] = useState<{
    selection: AppSelectionContext
    guard?: MutationGuard
  }>()
  const setSelection = useCallback((selection?: AppSelectionContext) => {
    setReport(selection && { selection, guard: captureReportOwner() })
  }, [])
  useEffect(
    () =>
      app.subscribe(() => {
        if (app.hasPendingState()) setReport(undefined)
      }),
    [app],
  )
  return [report, setSelection] as const
}

const NO_MESSAGES: ReadonlyArray<ConversationMessage> = []
const CLOSED: DossierState = { available: false, running: false, messages: [] }

/** Active waiting ask request id per App document: at most one waiting request per App. */
const activeAskByApp = new Map<string, string>()

function readRuntimeRunning(aui: ReturnType<typeof useAui>): boolean {
  if (!aui.thread.source) return false
  return aui.thread.getState().isRunning
}

interface WaitingAsk {
  readonly id: string
  readonly origin: MessageOrigin
  readonly question: Omit<Queued, 'id' | 'failed'>
  readonly conversation: string | undefined
  readonly resolve: () => void
  readonly reject: (error: Error) => void
  readonly stopAbort: () => void
  readonly unpublish: () => void
}

function createDossierStore() {
  let state = CLOSED
  let said = JSON.stringify(state)
  const listeners = new Set<(next: DossierState) => void>()
  return {
    set(next: DossierState) {
      const saying = JSON.stringify(next)
      if (saying === said) return
      state = next
      said = saying
      for (const listener of listeners) listener(next)
    },
    state: () => state,
    subscribe(listener: (next: DossierState) => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

/**
 * The page's conversation as an App's dossier reaches it: one conversation,
 * whichever part of the App a question is asked from. A question waits for
 * the person's own trusted press of Send on the host page before it goes to
 * the thread on screen with the revision that is running, the moment the App
 * says it shows and the App's account of where the person is; the App is told
 * the questions it asked and their replies. An approved question whose turn is
 * still running is held in the dossier queue and sent when that turn ends, so
 * it belongs to the conversation and this App rather than to whichever view of
 * the App happened to ask it.
 */
function useAppDossier(
  app: AppDocument,
  openSource: (reveal: { file: string; line: number }) => void,
  displayedRef: { current: Displayed },
  appRunning: boolean,
  elsewhere = false,
) {
  const aui = useAui()
  // A runtime kept while its conversation is not on screen asks nothing of
  // the conversation that is.
  const threadShown = useAuiState((s) => s.optional.thread !== undefined)
  const available = threadShown && !elsewhere
  const running = useAuiState((s) => s.optional.thread?.isRunning ?? false)
  const conversation = useAskConversation()
  const runtimeRef = useRef({ aui, openSource, elsewhere, appRunning })
  useLayoutEffect(() => {
    runtimeRef.current = { aui, openSource, elsewhere, appRunning }
  })
  const messages = useAuiState(
    (s) => s.optional.thread?.messages ?? NO_MESSAGES,
  ) as ReadonlyArray<ConversationMessage>
  const waitingRef = useRef<WaitingAsk | undefined>(undefined)
  const [pendingAsk, setPendingAsk] = useState<PendingAppAsk>()
  const clearWaiting = useCallback(
    (target: WaitingAsk): boolean => {
      if (waitingRef.current !== target) return false
      waitingRef.current = undefined
      target.stopAbort()
      target.unpublish()
      if (activeAskByApp.get(app.documentId) === target.id)
        activeAskByApp.delete(app.documentId)
      setPendingAsk((current) =>
        current?.id === target.id ? undefined : current,
      )
      return true
    },
    [app.documentId],
  )
  const cancelWaiting = useCallback(
    (target: WaitingAsk, reason: string) => {
      if (!clearWaiting(target)) return
      target.reject(new Error(reason))
    },
    [clearWaiting],
  )
  const cancelPendingAsk = useCallback(
    (reason = 'Cancelled by user.') => {
      const waiting = waitingRef.current
      if (waiting) cancelWaiting(waiting, reason)
    },
    [cancelWaiting],
  )
  const cancelWaitingRef = useRef(cancelWaiting)
  const cancelPendingAskRef = useRef(cancelPendingAsk)
  const confirmPendingAskRef = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    cancelWaitingRef.current = cancelWaiting
    cancelPendingAskRef.current = cancelPendingAsk
  })
  const dropAppQueue = useCallback(() => {
    dropQueuedForDocument(app.documentId)
  }, [app.documentId])
  // What this App is holding in this conversation, from the queue's store: a
  // revision flip unmounts this view and mounts the next, and the questions
  // still waiting come with it.
  const held = useQueued(conversation, app.documentId)
  const dossier = useMemo(() => {
    const send = (question: Omit<Queued, 'id' | 'failed'>) => {
      const { aui: liveAui, elsewhere: isElsewhere, appRunning: isAppRunning } =
        runtimeRef.current
      if (isElsewhere)
        throw new Error('This App’s conversation is not the one open.')
      if (!isAppRunning)
        throw new Error('The App was closed.')
      if (!liveAui.thread.source)
        throw new Error('This App is not shown in a conversation.')
      const liveConversation = readAskConversation(liveAui)
      if (!liveConversation || question.conversation !== liveConversation)
        throw new Error('The conversation it was asked in is no longer the one open.')
      const { running: revision, binding } = question.asked
      // The App wrote these words, so they go as the App's.
      const origin =
        question.origin ?? messageOrigin('app', app.getSnapshot()?.title)
      liveAui.thread.append({
        role: 'user',
        content: [{ type: 'text', text: question.text }],
        metadata: {
          custom: {
            [ORIGIN_METADATA]: origin,
            [DOSSIER_METADATA]: {
              documentId: question.documentId,
              ...(binding.subject && { subject: binding.subject }),
            },
          },
        },
        runConfig: {
          custom: {
            theoremTurnOptions: { origin },
            theoremContextReferences: [
              dossierReference(revision, withOperations(question.context, revision.html), binding),
            ],
          },
        },
      })
    }
    return {
      ...createDossierStore(),
      send,
      ask(
        text: string,
        context: Record<string, unknown>,
        signal?: AbortSignal,
      ) {
        const { aui: liveAui, elsewhere: isElsewhere, appRunning: isAppRunning } =
          runtimeRef.current
        if (isElsewhere)
          return Promise.reject(
            new Error('This App’s conversation is not the one open.'),
          )
        if (!isAppRunning)
          return Promise.reject(new Error('The App was closed.'))
        if (!liveAui.thread.source)
          return Promise.reject(
            new Error('This App is not shown in a conversation.'),
          )
        if (signal?.aborted)
          return Promise.reject(
            new Error('The App closed before the message was sent.'),
          )
        if (waitingRef.current || activeAskByApp.has(app.documentId))
          return Promise.reject(
            new Error(
              'This App already has a message waiting to be sent or cancelled.',
            ),
          )
        // Captured now as a snapshot: a later build, selection, title change,
        // or frame mutation cannot alter what is shown or sent.
        const snapshotText = String(text)
        const textProblem = validateOriginMessageText(snapshotText)
        if (textProblem) return Promise.reject(new Error(textProblem))
        const snapshotContext = structuredClone(context)
        let asked: ReturnType<typeof questionBinding>
        try {
          asked = questionBinding(
            { ...displayedRef.current },
            app.getSnapshot(),
            snapshotContext,
          )
        } catch (error) {
          return Promise.reject(
            error instanceof Error ? error : new Error(String(error)),
          )
        }
        const origin = messageOrigin('app', app.getSnapshot()?.title)
        const askedConversation = readAskConversation(liveAui)
        if (!askedConversation)
          return Promise.reject(
            new Error('This App is not shown in a conversation.'),
          )
        const question: Omit<Queued, 'id' | 'failed'> = {
          text: snapshotText,
          context: snapshotContext,
          asked,
          conversation: askedConversation,
          documentId: app.documentId,
          origin,
        }
        const id = `ask:${crypto.randomUUID()}`
        return new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            const reason =
              signal?.reason instanceof Error
                ? signal.reason.message
                : 'The App closed before the message was sent.'
            cancelWaitingRef.current(waiting, reason)
          }
          const unpublish = publishPendingAsk({
            id,
            documentId: app.documentId,
            conversation: askedConversation,
            origin,
            text: snapshotText,
            onSend: () => confirmPendingAskRef.current(),
            onCancel: () => cancelPendingAskRef.current('Cancelled by user.'),
          })
          const waiting: WaitingAsk = {
            id,
            origin,
            question,
            conversation: askedConversation,
            resolve,
            reject,
            stopAbort: () => signal?.removeEventListener('abort', onAbort),
            unpublish,
          }
          waitingRef.current = waiting
          activeAskByApp.set(app.documentId, id)
          signal?.addEventListener('abort', onAbort, { once: true })
          setPendingAsk({
            id,
            documentId: app.documentId,
            conversation: askedConversation,
            origin,
            text: snapshotText,
          })
        })
      },
      source(name: string) {
        const current = app.getSnapshot()
        const files = current && editableFiles(current.html)
        const place = files ? sourceOf(files, name) : undefined
        if (place) runtimeRef.current.openSource(place)
        return Boolean(place)
      },
    }
  }, [app, displayedRef])
  const confirmPendingAsk = useCallback(() => {
    const waiting = waitingRef.current
    if (!waiting || !clearWaiting(waiting)) return
    const { aui: liveAui, elsewhere: isElsewhere, appRunning: isAppRunning } =
      runtimeRef.current
    if (!isAppRunning) {
      waiting.reject(new Error('The App was closed.'))
      return
    }
    const liveConversation = readAskConversation(liveAui)
    if (
      isElsewhere ||
      !liveAui.thread.source ||
      !liveConversation ||
      waiting.conversation !== liveConversation
    ) {
      waiting.reject(
        new Error('The conversation it was asked in is no longer the one open.'),
      )
      return
    }
    try {
      if (readRuntimeRunning(liveAui)) {
        hold({ id: `queued:${crypto.randomUUID()}`, ...waiting.question })
      } else {
        dossier.send(waiting.question)
      }
      waiting.resolve()
    } catch (error) {
      waiting.reject(error instanceof Error ? error : new Error(String(error)))
    }
  }, [clearWaiting, dossier])
  useLayoutEffect(() => {
    confirmPendingAskRef.current = confirmPendingAsk
  })
  // Switching threads or leaving the conversation cancels any waiting request.
  useEffect(() => {
    const waiting = waitingRef.current
    if (!waiting) return
    const liveConversation = readAskConversation(aui)
    if (waiting.conversation !== liveConversation || elsewhere || !threadShown) {
      cancelWaiting(
        waiting,
        'The conversation changed before the message was sent.',
      )
    }
  }, [aui, conversation, elsewhere, threadShown, cancelWaiting])
  // Signing out, leaving the page, or switching accounts cancels waiting
  // requests and empties the held queue so another account never inherits them.
  // Learning who is signed in for the first time, or refreshing as the same
  // person, is not a change.
  useEffect(() => {
    let lastOwnerKey: string | undefined
    return subscribeSessionOwner((owner) => {
      const next = owner
        ? `${owner.tenantId}\u0000${owner.personKey ?? owner.principalId}`
        : null
      if (next === null) {
        lastOwnerKey = undefined
        cancelPendingAsk('The session changed before the message was sent.')
        clearDossierQueue()
        return
      }
      if (lastOwnerKey !== undefined && lastOwnerKey !== next) {
        cancelPendingAsk('The session changed before the message was sent.')
        clearDossierQueue()
      }
      lastOwnerKey = next
    })
  }, [cancelPendingAsk])
  // Unmounting the App cancels any waiting request.
  useEffect(
    () => () => {
      if (waitingRef.current)
        cancelWaiting(waitingRef.current, 'The App was closed.')
    },
    [cancelWaiting],
  )
  // Held questions go, in order, once the turn that was running ends, and
  // only while this App is still running in the conversation each was asked
  // in: one asked elsewhere waits for its conversation to be open again. One
  // that cannot be sent stays, marked with why, rather than vanishing. The
  // queue is read again at the moment of sending, so two views of one App in
  // one conversation each see what the other has already sent.
  useEffect(() => {
    if (running || elsewhere || !appRunning) return
    if (readRuntimeRunning(aui)) return
    const liveConversation = readAskConversation(aui)
    if (!liveConversation) return
    const next = queued(liveConversation, app.documentId).find(
      (question) =>
        question.failed === undefined &&
        question.conversation === liveConversation,
    )
    if (!next) return
    try {
      dossier.send(next)
      // The turn that held it has ended and it has gone: it leaves the queue.
      sent(next)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      undelivered(next, reason)
    }
  }, [aui, running, elsewhere, appRunning, held, dossier, conversation, app.documentId])
  useEffect(() => {
    dossier.set(withHeld(dossierState(messages, app.documentId, available), held))
  }, [dossier, messages, available, app.documentId, held])
  return {
    dossier,
    conversation,
    pendingAsk,
    confirmPendingAsk,
    cancelPendingAsk,
    dropAppQueue,
  }
}

export function DocumentAppView({
  app,
  pinnedPosition,
  initiallyRunning = false,
  elsewhere = false,
  onStart,
  onRevisions,
  presentation,
  hosted = false,
  surface,
  names,
}: {
  app: AppDocument
  pinnedPosition?: number | string
  initiallyRunning?: boolean
  /** Its conversation is not the one on screen: it asks nothing of the one that is. */
  elsewhere?: boolean
  /** Called each time a frame executes the App's startup. */
  onStart?: () => void
  /** What runs, what is saved and what is being edited, for a runtime host. */
  onRevisions?: (revisions: RuntimeRevisions) => void
  /**
   * Where a runtime host shows this App: the holder's mode and the element its
   * frame fills (D1). Given, the stage is the holder's rectangle.
   */
  presentation?: FrameRoom
  /**
   * A runtime host draws this view: its chrome is one menu, and its frame obeys
   * the holder (D1, D4). True before the holder publishes a room, too.
   */
  hosted?: boolean
  /** The surface a runtime host draws this view on, for what a view saves (AR-11). */
  surface?: RuntimeSurface
  /** What a runtime host calls a revision: the thread's versions, where it has them. */
  names?: (position: string) => string | undefined
}) {
  const { snapshot, error, attempt } = useAppSnapshot(app, pinnedPosition)
  const queryClient = useContext(QueryClientContext)
  const router = useRouter({ warn: false }) as
    | ReturnType<typeof useRouter>
    | undefined
  const shellProjectId = useShell((s) => s.projectId)
  const auiThreadId = useAuiState((s) => s.optional.threadListItem?.remoteId)
  const artifactThreadId = useArtifactView((s) => s.threadId)
  const activeThreadId = elsewhere ? undefined : (auiThreadId ?? artifactThreadId)
  const activeThreadIdRef = useRef(activeThreadId)
  useEffect(() => {
    activeThreadIdRef.current = activeThreadId
  }, [activeThreadId])
  const hasInstrumentLink = useXanaduInstrumentLinks((s) =>
    Boolean(s.findForDocument(app.documentId, activeThreadId)),
  )
  const reciprocalReceipt = useReciprocalControl(
    (s) => s.receiptsByDocument[app.documentId],
  )
  const [edit, setEdit] = useState<Edit>()
  const [running, setRunning] = useState(initiallyRunning)
  const [reportedSelection, setSelection] = useAppSelection(app)
  const [reportedObservation, setLatestObservation] = useState<
    SandboxObservation & { guard: MutationGuard }
  >()
  const { enabled, pending: watchPending, toggle: toggleWatch, currentWatch, isProactiveWatchEnabled } =
    useAutoDiscuss(app.documentId, activeThreadId)
  const [loadedHypotheses, setLoadedHypotheses] = useState<{
    threadId: string
    items: ExecutableHypothesisRecord[]
  }>({ threadId: '', items: [] })
  const threadHypotheses = useMemo(
    () =>
      activeThreadId && loadedHypotheses.threadId === activeThreadId
        ? loadedHypotheses.items
        : [],
    [activeThreadId, loadedHypotheses],
  )
  const [selectedHypothesisId, setSelectedHypothesisId] = useState('')
  const [selectedHypothesisStance, setSelectedHypothesisStance] =
    useState<HypothesisStance>('supports')
  const [preservingFinding, setPreservingFinding] = useState(false)
  const [startingInvestigation, setStartingInvestigation] = useState(false)
  const [undoingReciprocal, setUndoingReciprocal] = useState(false)
  const [storedReceipt, setPreservedReceipt] = useState<{
    observationId?: string
    guard: MutationGuard
    summary: string
    state?: Record<string, unknown>
    revision: string
    pin?: 'confirmed' | 'replayed'
    evaluatedHypothesisId?: string
  }>()
  const currentSelection = useCurrentReport(reportedSelection)
  const selection = currentSelection?.selection
  const selectionOwner = currentSelection?.guard
  const latestObservation = useCurrentReport(reportedObservation)
  const preservedReceipt = useCurrentReport(storedReceipt)
  const expired = Boolean(
    !currentSelection && !latestObservation && !preservedReceipt &&
      (reportedSelection || reportedObservation || storedReceipt),
  )
  const recordedReciprocalIdsRef = useRef(new Set<string>())
  const displayedRef = useRef<Displayed>({})

  useEffect(() => {
    if (!activeThreadId || !queryClient) return
    let active = true
    void listThreadHypotheses(activeThreadId)
      .then((list) => {
        if (active) setLoadedHypotheses({ threadId: activeThreadId, items: list })
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [activeThreadId, queryClient])

  // Record an attributed committed_state_change observation whenever Theo or a
  // deterministic program acts on this running App via `app.control` (Spec §2.3).
  useEffect(() => {
    if (!reciprocalReceipt || !activeThreadId) return
    if (recordedReciprocalIdsRef.current.has(reciprocalReceipt.id)) return
    const currentSnapshot = app.getSnapshot()
    if (!currentSnapshot) return
    recordedReciprocalIdsRef.current.add(reciprocalReceipt.id)
    const source: ResourceLocationRecord = {
      resource: {
        kind: 'graph-object',
        objectId: app.documentId,
        objectType: 'theorem.app',
      },
      revision: String(currentSnapshot.revision.position),
    }
    const link = useXanaduInstrumentLinks
      .getState()
      .getLink(activeThreadId, app.documentId)
    void recordEnvironmentObservation(activeThreadId, {
      source,
      kind: 'parameter_change',
      stratum: 'committed_state_change',
      // The receipt names the caller, but the control reports its own result.
      ...APP_REPORT_ORIGIN,
      summary: `${reciprocalReceipt.actorLabel}: ${reciprocalReceipt.summary}`,
      ...(reciprocalReceipt.state ? { state: reciprocalReceipt.state } : {}),
      delivery: 'context_only',
      ...(link?.derivedFrom ? { derivedFrom: link.derivedFrom } : {}),
      ...(link?.placementId ? { placementId: link.placementId } : {}),
    }, reciprocalReceipt.guard)
      .then((result) => {
        if (!result) return
        void queryClient?.invalidateQueries({
          queryKey: xanaduKeys.observations(activeThreadId),
        })
      })
      .catch(() => {})
  }, [activeThreadId, app, queryClient, reciprocalReceipt])

  const handleUndoReciprocalControl = useCallback(() => {
    if (!reciprocalReceipt || (reciprocalReceipt.guard && !reciprocalReceipt.guard.isCurrent())) return
    const rpc = runningApp(app.documentId)
    if (!rpc) {
      useReciprocalControl.getState().clearReceipt(app.documentId)
      return
    }
    setUndoingReciprocal(true)
    void attempt(async () => {
      try {
        if (reciprocalReceipt.priorSnapshot) {
          await call<SandboxMethods, 'frame.adopt_state'>(
            rpc,
            'frame.adopt_state',
            { snapshot: reciprocalReceipt.priorSnapshot },
          )
        } else if (
          reciprocalReceipt.controlName &&
          reciprocalReceipt.priorControlValue !== undefined
        ) {
          await call<SandboxMethods, 'controls.act'>(rpc, 'controls.act', {
            name: reciprocalReceipt.controlName,
            action: 'set',
            value: reciprocalReceipt.priorControlValue,
          })
        }
        useReciprocalControl.getState().clearReceipt(app.documentId)
      } finally {
        setUndoingReciprocal(false)
      }
    })
  }, [app.documentId, attempt, reciprocalReceipt])

  const handleObservation = useCallback(
    async (observation: SandboxObservation) => {
      const owner = captureReportOwner()
      if (!owner) return false
      setLatestObservation({ ...observation, guard: owner })
      const targetThreadId = activeThreadIdRef.current
      const currentSnapshot = app.getSnapshot()
      if (!targetThreadId || !currentSnapshot) return false
      const store = useXanaduInstrumentLinks.getState()
      const link = store.getLink(targetThreadId, app.documentId)
      store.setLatestObservation(targetThreadId, app.documentId, observation)
      const source: ResourceLocationRecord = {
        resource: {
          kind: 'graph-object',
          objectId: app.documentId,
          objectType: 'theorem.app',
        },
        revision: String(currentSnapshot.revision.position),
        ...(observation.anchorId
          ? { anchor: { kind: 'parameter', id: observation.anchorId } }
          : {}),
      }
      const evidence = buildQuantitativeEvidence(
        source,
        currentSnapshot.revision.contentDigest,
        observation,
        observation.state,
      )
      const result = await recordEnvironmentObservation(
        targetThreadId,
        {
          source,
          kind: observation.kind,
          stratum: defaultObservationStratum(observation),
          ...APP_REPORT_ORIGIN,
          summary: observation.summary,
          ...(observation.state ? { state: observation.state } : {}),
          ...(observation.coalescingKey
            ? { coalescingKey: observation.coalescingKey }
            : {}),
          ...(evidence ? { evidence } : {}),
          delivery: observation.delivery ?? 'safe_checkpoint',
          ...(link?.derivedFrom ? { derivedFrom: link.derivedFrom } : {}),
          ...(link?.placementId ? { placementId: link.placementId } : {}),
        },
        owner,
        currentWatch(),
      )
      if (!result) return false
      if (result.record.proactiveRunId) {
        void queryClient?.invalidateQueries({ queryKey: threadTreeKey(targetThreadId) })
        void queryClient?.invalidateQueries({ queryKey: xanaduKeys.lanes(targetThreadId) })
        notifyProactiveRun(targetThreadId)
      }
      void queryClient?.invalidateQueries({
        queryKey: xanaduKeys.observations(targetThreadId),
      })
      void queryClient?.invalidateQueries({
        queryKey: xanaduKeys.hypotheses(targetThreadId),
      })
      void queryClient?.invalidateQueries({
        queryKey: xanaduKeys.events(targetThreadId),
      })
      return true
    },
    [app, currentWatch, queryClient],
  )

  const handleRecordExperiments = useCallback(
    async (entries: Array<SandboxExperimentInput>) => {
      const targetThreadId = activeThreadIdRef.current
      const currentSnapshot = app.getSnapshot()
      if (!targetThreadId || !currentSnapshot || entries.length === 0) return 0
      const instrumentLocation: ResourceLocationRecord = {
        resource: {
          kind: 'graph-object',
          objectId: app.documentId,
          objectType: 'theorem.app',
        },
        revision: String(currentSnapshot.revision.position),
      }
      const res = await recordThreadExperiments(targetThreadId, {
        experiments: entries.map((entry) => ({
          ...entry,
          instrument: instrumentLocation,
          warrant: 'app_reported',
        })),
      }, captureReportOwner())
      if (!res) return 0
      void queryClient?.invalidateQueries({
        queryKey: xanaduKeys.experiments(targetThreadId),
      })
      return res.records.length
    },
    [app, queryClient],
  )

  const handleListExperiments = useCallback(async (): Promise<
    Array<SandboxExperimentRecord>
  > => {
    const targetThreadId = activeThreadIdRef.current
    if (!targetThreadId) return []
    const records = await listThreadExperiments(targetThreadId, app.documentId)
    return records.map((record) => ({
      experimentId: record.experimentId,
      threadId: record.threadId,
      instrumentId: record.instrumentId,
      label: record.label,
      inputs: record.inputs,
      outputs: record.outputs,
      units: record.units,
      assumptions: record.assumptions,
      constraintViolated: record.constraintViolated,
      hypothesisId: record.hypothesisId,
      executorKind:
        record.executorKind === 'solver'
          ? 'deterministic_program'
          : record.executorKind,
      createdAtMs: record.createdAtMs,
    }))
  }, [app.documentId])
  const {
    dossier,
    conversation,
    pendingAsk,
    confirmPendingAsk,
    cancelPendingAsk,
    dropAppQueue,
  } = useAppDossier(
    app,
    (reveal) => {
      const current = app.getSnapshot()
      if (current) setEdit({ html: current.html, base: current, reveal })
    },
    displayedRef,
    running,
    elsewhere,
  )
  const externalAskHost = useHasExternalAskHost(
    pendingAsk?.conversation ?? conversation,
  )
  const wasRunningRef = useRef(running)
  useEffect(() => {
    const wasRunning = wasRunningRef.current
    wasRunningRef.current = running
    if (!running) {
      cancelPendingAsk('The App was closed.')
      if (wasRunning) dropAppQueue()
    }
  }, [running, cancelPendingAsk, dropAppQueue])
  const [run, setRun] = useState<AppRunReport>({
    building: false,
    failed: false,
  })
  const committed = snapshot && String(snapshot.revision.position)
  const pending = Boolean(snapshot?.pendingState)
  const saveError = error || snapshot?.saveError
  // What runs, what is saved and what is being edited: reported to a runtime
  // host, and the receipts this view's own chrome shows.
  const revisions = useMemo<RuntimeRevisions>(
    () => ({
      committed: committed || undefined,
      ...(running
        ? {
            running: run.running,
            building: run.building,
            failed: run.failed,
            runsCommittedSource: run.current,
            ...(run.handoffConflict
              ? { handoffConflict: run.handoffConflict }
              : {}),
          }
        : { building: false, failed: false }),
      stopped: !running,
      editing: edit !== undefined,
      content: { pending, ...(saveError && { error: saveError }) },
    }),
    [committed, running, run, edit, pending, saveError],
  )
  const reportRevisions = useRef(onRevisions)
  useEffect(() => {
    reportRevisions.current = onRevisions
  })
  useEffect(() => {
    reportRevisions.current?.(revisions)
  }, [revisions])
  const receipts = useMemo(
    () => persistenceReceipts(revisions, surface ?? 'inline', names),
    [revisions, surface, names],
  )
  // What was pointed at, while it is still this revision that is on screen.
  const pointed = snapshot && selectionForSource(snapshot, selection)
  const findingOwner = pointed ? selectionOwner : latestObservation?.guard
  const canPreserveFinding = Boolean(
    activeThreadId &&
      snapshot &&
      !snapshot.pendingState &&
      findingOwner,
  )
  const canStartInvestigation = Boolean(
    !elsewhere &&
      snapshot &&
      !snapshot.pendingState &&
      (!pointed || selectionOwner) &&
      (!activeThreadId || !hasInstrumentLink || pointed),
  )
  const handleStartInvestigation = useCallback(() => {
    const currentSnapshot = app.getSnapshot()
    if (!currentSnapshot || currentSnapshot.pendingState) return
    const activeSelection = selectionForSource(currentSnapshot, selection)?.selection
    const originResource: ResourceLocationRecord = {
      resource: {
        kind: 'graph-object',
        objectId: app.documentId,
        objectType: 'theorem.app',
      },
      revision: String(currentSnapshot.revision.position),
    }
    const guard = activeSelection ? selectionOwner : latestObservation?.guard
    if ((activeSelection || latestObservation) && !guard?.isCurrent()) return
    const excerpt = activeSelection?.text.trim().slice(0, 300) || latestObservation?.summary
    const selectionSnapshot: Record<string, unknown> = {
      title: currentSnapshot.title,
      ...(latestObservation || activeSelection ? {
        label: `App-reported: ${activeSelection?.entityLabel || currentSnapshot.title}`,
        excerpt: `App-reported: ${excerpt || activeSelection?.entityLabel || currentSnapshot.title}`,
      } : {}),
      ...(activeSelection?.state
        ? { state: activeSelection.state }
        : latestObservation?.state
          ? { state: latestObservation.state }
          : {}),
    }
    setStartingInvestigation(true)
    void attempt(async () => {
      try {
        const envelope = await startActivityFromResource({
          ...(shellProjectId ? { projectId: shellProjectId } : {}),
          title: currentSnapshot.title,
          originResource,
          selectionSnapshot,
        }, guard)
        const created = envelope.record.discussion.thread
        useXanaduInstrumentLinks
          .getState()
          .bindInstrument(created.threadId, app.documentId, {
            derivedFrom: originResource,
          })
        void queryClient?.invalidateQueries({ queryKey: xanaduKeys.all })
        const docked = useXanaduDock.getState().openDiscussionBeside({
          discussionThreadId: created.threadId,
          ...(shellProjectId ? { projectId: shellProjectId } : {}),
          title: created.title ?? currentSnapshot.title,
        })
        if (!docked) {
          void router?.navigate({
            to: '/c/$threadId',
            params: { threadId: created.threadId },
          })
        }
      } finally {
        setStartingInvestigation(false)
      }
    })
  }, [
    app,
    attempt,
    latestObservation,
    queryClient,
    router,
    selection,
    selectionOwner,
    shellProjectId,
  ])
  const handlePreserveFinding = useCallback(() => {
    const targetThreadId = activeThreadIdRef.current
    const currentSnapshot = app.getSnapshot()
    if (!targetThreadId || !currentSnapshot || currentSnapshot.pendingState) return
    const activeSelection = selectionForSource(currentSnapshot, selection)?.selection
    const guard = activeSelection ? selectionOwner : latestObservation?.guard
    if (!guard?.isCurrent()) return
    const summary =
      latestObservation?.summary ||
      activeSelection?.entityLabel ||
      activeSelection?.text.trim().slice(0, 240) ||
      `${currentSnapshot.title} (revision ${String(currentSnapshot.revision.position)})`
    const combinedState: Record<string, unknown> = {
      ...(latestObservation?.state ?? {}),
      ...(activeSelection?.state ?? {}),
      ...(activeSelection?.ids?.length ? { ids: activeSelection.ids } : {}),
    }
    const statePayload =
      Object.keys(combinedState).length > 0 ? combinedState : undefined
    const revisionStr = String(currentSnapshot.revision.position)
    const source: ResourceLocationRecord = {
      resource: {
        kind: 'graph-object',
        objectId: app.documentId,
        objectType: 'theorem.app',
      },
      revision: revisionStr,
      ...(latestObservation?.anchorId
        ? { anchor: { kind: 'parameter', id: latestObservation.anchorId } }
        : {}),
    }
    const evidence = buildQuantitativeEvidence(
      source,
      currentSnapshot.revision.contentDigest,
      latestObservation,
      statePayload,
      selectedHypothesisId
        ? {
            hypothesisId: selectedHypothesisId,
            stance: selectedHypothesisStance,
          }
        : undefined,
    )
    const link = useXanaduInstrumentLinks
      .getState()
      .getLink(targetThreadId, app.documentId)
    setPreservingFinding(true)
    void attempt(async () => {
      try {
        const res = await recordEnvironmentObservation(targetThreadId, {
          source,
          kind: 'finding_preserved',
          stratum: evidence ? 'computational_result' : 'committed_state_change',
          // Preserving a report or selection does not change who supplied it.
          ...APP_REPORT_ORIGIN,
          summary,
          ...(statePayload ? { state: statePayload } : {}),
          ...(evidence ? { evidence } : {}),
          delivery: 'context_only',
          ...(link?.derivedFrom ? { derivedFrom: link.derivedFrom } : {}),
          ...(link?.placementId ? { placementId: link.placementId } : {}),
        }, guard, 'explicit')
        if (!res) return
        setPreservedReceipt({
          guard,
          observationId: res.record.observationId,
          summary,
          state: statePayload,
          revision: revisionStr,
          ...(selectedHypothesisId
            ? { evaluatedHypothesisId: selectedHypothesisId }
            : {}),
        })
        void queryClient?.invalidateQueries({
          queryKey: xanaduKeys.observations(targetThreadId),
        })
        void queryClient?.invalidateQueries({
          queryKey: xanaduKeys.hypotheses(targetThreadId),
        })
        void queryClient?.invalidateQueries({
          queryKey: xanaduKeys.events(targetThreadId),
        })
      } finally {
        setPreservingFinding(false)
      }
    })
  }, [
    app,
    attempt,
    latestObservation,
    queryClient,
    selectedHypothesisId,
    selectedHypothesisStance,
    selection,
    selectionOwner,
  ])
  const handleEvaluateHypothesisWithFinding = useCallback(() => {
    const targetThreadId = activeThreadIdRef.current
    if (
      !targetThreadId ||
      !preservedReceipt?.observationId ||
      !preservedReceipt.guard.isCurrent() ||
      !selectedHypothesisId
    )
      return
    const target = threadHypotheses.find(
      (h) => h.hypothesisId === selectedHypothesisId,
    )
    if (!target) return
    void attempt(async () => {
      await updateHypothesis(
        target.hypothesisId,
        target.revision,
        {
          evaluateFinding: {
            findingId: preservedReceipt.observationId!,
            stance: selectedHypothesisStance,
          },
        },
        preservedReceipt.guard,
      ).catch((failure: unknown) => {
        if (preservedReceipt.guard.isCurrent()) throw failure
      })
      if (!preservedReceipt.guard.isCurrent()) return
      setPreservedReceipt((prev) =>
        prev === preservedReceipt
          ? { ...prev, evaluatedHypothesisId: target.hypothesisId }
          : prev,
      )
      void queryClient?.invalidateQueries({
        queryKey: xanaduKeys.hypotheses(targetThreadId),
      })
    })
  }, [
    attempt,
    preservedReceipt,
    queryClient,
    selectedHypothesisId,
    selectedHypothesisStance,
    threadHypotheses,
  ])
  const handlePinPreservedFinding = useCallback(() => {
    const targetThreadId = activeThreadIdRef.current
    const currentSnapshot = app.getSnapshot()
    if (!targetThreadId || !currentSnapshot || !preservedReceipt?.guard.isCurrent()) return
    if (selectionOwner && !selectionOwner.isCurrent()) return
    const activeSelection = selectionForSource(currentSnapshot, selection)?.selection
    const source: ResourceLocationRecord = {
      resource: {
        kind: 'graph-object',
        objectId: app.documentId,
        objectType: 'theorem.app',
      },
      revision: preservedReceipt.revision,
    }
    void attempt(async () => {
      const result = await placeResourceOnThread({
        targetThreadId,
        surface: { kind: 'margin' },
        resourceLocation: source,
        linkedInstrument: source,
        selectionSnapshot: {
          title: currentSnapshot.title,
          label: `App-reported finding: ${activeSelection?.entityLabel ?? currentSnapshot.title}`,
          excerpt: `App-reported finding: ${preservedReceipt.summary}`,
          ...(activeSelection?.entityId ? { entityId: activeSelection.entityId } : {}),
          ...(activeSelection?.rowId ? { rowId: activeSelection.rowId } : {}),
          ...(activeSelection?.ids?.length ? { ids: activeSelection.ids } : {}),
          ...(preservedReceipt.state ? { state: preservedReceipt.state } : {}),
        },
      }, preservedReceipt.guard)
      // A replay confirms the original request, not that a later undo was reversed.
      setPreservedReceipt((prev) => prev === preservedReceipt
        ? { ...prev, pin: result.replayed ? 'replayed' : 'confirmed' }
        : prev)
      void queryClient?.invalidateQueries({
        queryKey: xanaduKeys.placements(targetThreadId),
      })
    })
  }, [app, attempt, preservedReceipt, queryClient, selection, selectionOwner])
  const handleCitePreservedFinding = useCallback(() => {
    const currentSnapshot = app.getSnapshot()
    if (!currentSnapshot || currentSnapshot.pendingState || !preservedReceipt?.guard.isCurrent()) return
    askAbout({
      label: `${currentSnapshot.title}: App-reported finding`,
      location: {
        resource: {
          kind: 'graph-object',
          objectId: currentSnapshot.documentId,
          objectType: 'theorem.app',
        },
        revision: preservedReceipt.revision,
      },
      excerpt: JSON.stringify({
        finding: `App-reported finding: ${preservedReceipt.summary}`,
        ...(preservedReceipt.state ? { state: preservedReceipt.state } : {}),
      }),
    })
  }, [app, preservedReceipt])
  if (!snapshot)
    return (
      <BlockMessage tone={error ? 'error' : undefined}>
        {error ?? 'Loading App…'}
      </BlockMessage>
    )
  // Everything this view says about the App, in reading order: a holder that
  // fills the frame draws it in one stack over the frame, and a view in place
  // draws it above the frame (D2).
  const chrome = (
    <>
      <AppToolbar
        snapshot={snapshot}
        pinnedPosition={pinnedPosition}
        running={running}
        toggle={() => {
          if (running) {
            cancelPendingAsk('The App was closed.')
            dropAppQueue()
          }
          setRunning((value) => !value)
          setSelection(undefined)
        }}
        edit={() => setEdit({ html: snapshot.html, base: snapshot })}
        // Asking adds to the composer on screen, which belongs to another
        // conversation when this App's is elsewhere.
        about={
          elsewhere
            ? undefined
            : () =>
                void attempt(async () => {
                  if (selectionOwner && !selectionOwner.isCurrent()) return
                  askAbout(appContextReference(app.getSnapshot()!, selection))
                })
        }
        preserveFinding={canPreserveFinding ? handlePreserveFinding : undefined}
        preservingFinding={preservingFinding}
        startInvestigation={
          canStartInvestigation ? handleStartInvestigation : undefined
        }
        startingInvestigation={startingInvestigation}
        proactiveWatch={enabled}
        watchPending={watchPending}
        onToggleProactiveWatch={
          activeThreadId ? () => void attempt(toggleWatch) : undefined
        }
        selected={Boolean(pointed)}
        reload={() => {
          cancelPendingAsk('The App was reloaded.')
          void attempt(() => app.load())
        }}
        attention={Boolean(error || snapshot.saveError)}
        editing={edit !== undefined}
        hosted={hosted}
        receipts={receipts}
      />
      {running && !externalAskHost && (
        <AppAskConfirm
          pending={pendingAsk}
          onSend={confirmPendingAsk}
          onCancel={() => cancelPendingAsk('Cancelled by user.')}
        />
      )}
      {reciprocalReceipt && (
        <div
          role="status"
          data-slot="reciprocal-control-receipt"
          data-actor-kind={reciprocalReceipt.actorKind}
          className="flex flex-wrap items-center gap-2 rounded-md bg-surface-raised/90 px-2.5 py-1.5 text-xs text-ink-muted backdrop-blur-sm"
        >
          <span className="font-medium text-ink">
            Updated by {reciprocalReceipt.actorLabel} · App-reported result
          </span>
          <span className="min-w-0 flex-1 truncate">
            {reciprocalReceipt.summary}
          </span>
          {(reciprocalReceipt.priorSnapshot ||
            (reciprocalReceipt.controlName &&
              reciprocalReceipt.priorControlValue !== undefined)) && (
            <Button
              size="xs"
              variant="ghost"
              data-action="undo-reciprocal-control"
              disabled={undoingReciprocal}
              onClick={handleUndoReciprocalControl}
            >
              {undoingReciprocal ? 'Undoing…' : 'Undo'}
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            aria-label="Dismiss update receipt"
            onClick={() =>
              useReciprocalControl.getState().clearReceipt(app.documentId)
            }
          >
            ×
          </Button>
        </div>
      )}
      {expired && <BlockMessage>Report the finding again after signing in.</BlockMessage>}
      {preservedReceipt && (
        <div
          role="status"
          data-slot="finding-preserved-receipt"
          className="flex flex-wrap items-center gap-2 rounded-md bg-surface-raised/90 px-2.5 py-1.5 text-xs text-ink-muted backdrop-blur-sm"
        >
          <span className="font-medium text-ink">
            App-reported finding preserved
          </span>
          <span className="min-w-0 flex-1 truncate">{preservedReceipt.summary}</span>
          {threadHypotheses.length > 0 &&
            preservedReceipt.observationId &&
            !preservedReceipt.evaluatedHypothesisId && (
              <span className="inline-flex flex-wrap items-center gap-1">
                <select
                  aria-label="Link finding to hypothesis"
                  value={selectedHypothesisId}
                  onChange={(e) => setSelectedHypothesisId(e.target.value)}
                  className="rounded border border-separator bg-surface-raised px-1.5 py-0.5 text-xs text-ink"
                >
                  <option value="">Evaluate hypothesis…</option>
                  {threadHypotheses.map((h) => (
                    <option key={h.hypothesisId} value={h.hypothesisId}>
                      {h.claim.slice(0, 48)}
                    </option>
                  ))}
                </select>
                {selectedHypothesisId && (
                  <>
                    <select
                      aria-label="Hypothesis evaluation stance"
                      value={selectedHypothesisStance}
                      onChange={(e) =>
                        setSelectedHypothesisStance(
                          e.target.value as HypothesisStance,
                        )
                      }
                      className="rounded border border-separator bg-surface-raised px-1.5 py-0.5 text-xs text-ink"
                    >
                      <option value="supports">supports</option>
                      <option value="challenges">challenges</option>
                      <option value="refines">refines</option>
                    </select>
                    <Button
                      size="xs"
                      variant="ghost"
                      data-action="evaluate-hypothesis-finding"
                      onClick={handleEvaluateHypothesisWithFinding}
                    >
                      Apply
                    </Button>
                  </>
                )}
              </span>
            )}
          <Button
            size="xs"
            variant="ghost"
            data-action="pin-finding-to-activity"
            disabled={Boolean(preservedReceipt.pin)}
            onClick={handlePinPreservedFinding}
          >
            {preservedReceipt.pin === 'replayed'
              ? 'Pin request already processed'
              : preservedReceipt.pin ? 'Pinned' : 'Pin to activity'}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            data-action="cite-finding"
            onClick={handleCitePreservedFinding}
          >
            Cite finding
          </Button>
          <Button
            size="xs"
            variant="ghost"
            aria-label="Dismiss finding receipt"
            onClick={() => setPreservedReceipt(undefined)}
          >
            ×
          </Button>
        </div>
      )}
      {snapshot.pendingState && (
        <p role="status" className="text-sm text-ink-muted">
          {APP_PENDING_CONTEXT_MESSAGE}
        </p>
      )}
      <AppSaveError
        error={error || snapshot.saveError}
        app={app}
        attempt={attempt}
      />
      {pointed?.selection.source && !edit && (
        <AppElement
          html={snapshot.html}
          stamp={pointed.selection.source}
          onApply={(file, source) =>
            attempt(async () => {
              if (selectionOwner && !selectionOwner.isCurrent()) return
              await app.saveSource(
                writeAppSource(snapshot.html, file, source),
                snapshot.revision,
              )
              setSelection(undefined)
            })
          }
        />
      )}
      {edit && (
        <AppSourceEditor
          app={app}
          edit={edit}
          setEdit={setEdit}
          attempt={attempt}
        />
      )}
    </>
  )
  return (
    <section
      aria-label={snapshot.title}
      className={cn(
        'flex flex-col gap-3',
        // A hosted view is the holder's rectangle: the frame fills it, and the
        // chrome that floats over the stage takes no height from it (D2).
        presentation && 'relative h-full min-h-0',
      )}
    >
      {running ? (
        <AppPreview
          app={app}
          snapshot={snapshot}
          onSelection={setSelection}
          onObservation={handleObservation}
          isProactiveWatchEnabled={isProactiveWatchEnabled}
          onRecordExperiments={handleRecordExperiments}
          onListExperiments={handleListExperiments}
          dossier={dossier}
          onCancelAsk={cancelPendingAsk}
          displayedRef={displayedRef}
          onStart={onStart}
          onReport={setRun}
          chrome={chrome}
          elsewhere={elsewhere}
          presentation={presentation}
        />
      ) : (
        <>
          {chrome}
          <p className="text-sm text-ink-muted">
            Run this App to use its controls. Changes to its declared state are
            saved in this document.
          </p>
        </>
      )}
    </section>
  )
}

function AppSaveError({
  error,
  app,
  attempt,
}: {
  error?: string
  app: AppDocument
  attempt: Attempt
}) {
  if (!error) return null
  return (
    <BlockMessage tone="error">
      {error}{' '}
      {app.hasPendingState() && (
        <Button size="xs" onClick={() => void attempt(() => app.flush())}>
          Retry save
        </Button>
      )}
    </BlockMessage>
  )
}

/**
 * The App's account with each operation it defines located in its files, so
 * the agent can read an operation's source as well as call it.
 */
function withOperations(context: Record<string, unknown>, html: string) {
  if (!Array.isArray(context.operations)) return context
  return { ...context, operations: discoveredOperations(context, editableFiles(html)) }
}
