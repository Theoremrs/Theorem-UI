// Reuse the HTML App sandbox, CodeMirror source editor, and native document owner.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { ReactNode } from 'react'
import { useAui, useAuiState } from '@assistant-ui/react'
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
import * as hosted from '@/lib/blocks/hosted-app'
import { trackRunningApp } from '@/lib/blocks/running-apps'
import type { AppDossier } from '@/lib/blocks/bridge'
import type {
  AppSelection,
  DossierState,
  FrameError,
} from '@/lib/blocks/sandbox/protocol'
import { describeError, mutate, subscribeSessionOwner, theorem } from '@/lib/theorem/client'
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
    void Promise.all([hosted.hostedAppDocument(html), ready]).then(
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
    })
  }, [runningPosition, runsCurrent, failedBuild, swapStatus?.preparing])
  const start = useRef(onStart)
  useEffect(() => {
    start.current = onStart
  })
  const connected = useCallback(
    (connection: Parameters<typeof hosted.followTheme>[0]) => {
      start.current?.()
      const unfollow = hosted.followTheme(connection)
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
      const problem = traceFrameError(failure, hosted.hostedBuild(shown.page))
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
      },
    [
      app,
      shownHtml,
      declarations,
      state,
      databases,
      onSelection,
      onError,
      dossier,
    ],
  )
  // What the frame threw belongs to the revision in it; it is listed with the
  // source's own problems only while that revision is the current one.
  const standbyProblems: Array<AppProblem> = standbyFailure
    ? [
        standbyFailure.error && shown
          ? traceFrameError(standbyFailure.error, hosted.hostedBuild(shown.page))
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
    () => (shown ? detectExplicitReadinessPolicy(shown.html) : undefined),
    [shown?.html],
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
  const attempt: Attempt = async (action) => {
    setError(undefined)
    try {
      await action()
    } catch (failure) {
      setError(errorText(failure))
    }
  }
  useEffect(() => {
    void app.load().catch((failure) => setError(errorText(failure)))
  }, [app, pinnedPosition])
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') void attempt(() => app.load())
    }
    const timer = setInterval(refresh, 10_000)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [app])
  return { snapshot, error, attempt }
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
        className="flex self-end"
      >
        <AppActions
          running={running}
          toggle={toggle}
          edit={edit}
          about={about}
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
  selected,
  reload,
  pending,
  receipts,
}: {
  running: boolean
  toggle: () => void
  edit: () => void
  about?: () => void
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

function useAppSelection(app: AppDocument) {
  const [selection, setSelection] = useState<AppSelectionContext>()
  useEffect(
    () =>
      app.subscribe(() => {
        if (app.hasPendingState()) setSelection(undefined)
      }),
    [app],
  )
  return [selection, setSelection] as const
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
  const mainThreadId = useAuiState((s) => s.optional.threads?.mainThreadId)
  const conversation = threadShown
    ? mainThreadId && mainThreadId !== 'DEFAULT_THREAD_ID'
      ? mainThreadId
      : readAskConversation(aui)
    : undefined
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
    let state = CLOSED
    let said = JSON.stringify(state)
    const listeners = new Set<(next: DossierState) => void>()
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
  const [edit, setEdit] = useState<Edit>()
  const [running, setRunning] = useState(initiallyRunning)
  const [selection, setSelection] = useAppSelection(app)
  const displayedRef = useRef<Displayed>({})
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
                  askAbout(appContextReference(app.getSnapshot()!, selection))
                })
        }
        selected={Boolean(selectionForSource(snapshot, selection))}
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
