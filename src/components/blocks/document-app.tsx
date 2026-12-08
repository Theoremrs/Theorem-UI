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
import type { ReactNode, RefObject } from 'react'
import { useAui, useAuiState } from '@assistant-ui/react'
import { SavedReceipts } from '@/components/artifacts/saved-receipts'
import { useArtifactComposerSlot } from '@/components/artifacts/artifact-composer-slot'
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
import { runningApp, trackRunningApp } from '@/lib/blocks/running-apps'
import type { AppDossier } from '@/lib/blocks/bridge'
import { hostOverlays } from '@/lib/blocks/presentation'
import { safeInsets } from '@/lib/blocks/sandbox/presentation'
import type { SafeInsets } from '@/lib/blocks/sandbox/presentation'
import { call } from '@/lib/blocks/sandbox/protocol'
import type {
  AppSelection,
  DossierState,
  FrameError,
  FrameStageInfo,
  SandboxMethods,
} from '@/lib/blocks/sandbox/protocol'
import { describeError, mutate, theorem } from '@/lib/theorem/client'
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
import { hold, queued, sent, undelivered, useQueued } from '@/lib/theorem/dossier-queue'
import type { Queued } from '@/lib/theorem/dossier-queue'
import type { AppDocument, AppSnapshot } from '@/lib/theorem/apps'
import type {
  Receipt,
  RuntimeRevisions,
} from '@/components/artifacts/artifact-runtime-revisions'
import { persistenceReceipts } from '@/components/artifacts/artifact-runtime-revisions'
import type { RuntimeSurface } from '@/components/artifacts/artifact-runtime'
import { cn } from '@/lib/utils'
import { AppComposerTools, useAppControls } from './app-composer-tools'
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
  displayedRef,
  onStart,
  onReport,
  onStage,
  onActivationReceipt,
  chrome,
  elsewhere = false,
  presentation,
}: {
  app: AppDocument
  snapshot: AppSnapshot
  onSelection: (value: AppSelectionContext | undefined) => void
  dossier: AppDossier
  displayedRef: { current: Displayed }
  /** Called each time a frame starts the App: its startup runs. */
  onStart?: () => void
  onReport?: (report: AppRunReport) => void
  onStage?: (info: FrameStageInfo) => void
  onActivationReceipt?: (receipt: VisibleActivationReceipt) => void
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
      onActivationReceipt?.(receipt)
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
    [onActivationReceipt],
  )
  const handleStandbyFailed = useCallback((failure: StandbyFailure) => {
    setStandbyFailure(failure)
  }, [])
  // A newer revision staging replaces the one that failed: what that one threw
  // no longer describes the App, so it stops being said. If the newer one
  // fails too, its own failure is reported in turn.
  const handleSwapStatus = useCallback((status: SwapStatusSnapshot) => {
    setSwapStatus(status)
    if (status.preparing && !status.failedReason) setStandbyFailure(undefined)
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
        onStage,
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
      onStage,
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
          onSwapStatus={handleSwapStatus}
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
/**
 * How far in each edge the host's glass (sidebar, composer, chips) covers
 * `element`: the same measurement the App's own frame receives, so what the
 * host says about an App stays where a person can read and reach it.
 */
function useHostSafeInsets(ref: RefObject<HTMLElement | null>): SafeInsets {
  const [insets, setInsets] = useState<SafeInsets>({ top: 0, right: 0, bottom: 0, left: 0 })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    // Only what stands over it from outside: the actions menu it holds is
    // marked as an overlay for the App's sake, and padding around it would
    // move it, which would move the padding.
    const outside = () =>
      hostOverlays(element).filter((overlay) => !element.contains(overlay))
    const measure = () => {
      const box = element.getBoundingClientRect()
      const exclusions = outside().flatMap((overlay) => {
        const rect = overlay.getBoundingClientRect()
        return rect.width && rect.height
          ? [
              {
                x: Math.round(rect.left - box.left),
                y: Math.round(rect.top - box.top),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              },
            ]
          : []
      })
      const next = safeInsets({
        mode: 'expanded',
        width: box.width,
        height: box.height,
        exclusions,
      })
      setInsets((current) =>
        current.top === next.top &&
        current.right === next.right &&
        current.bottom === next.bottom &&
        current.left === next.left
          ? current
          : next,
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    for (const overlay of outside()) observer.observe(overlay)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [ref])
  return insets
}

export function AppFloatingChrome({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const safe = useHostSafeInsets(ref)
  return (
    <div
      ref={ref}
      data-slot="app-chrome"
      // What the host says floats over the App's picture, so each piece that
      // says something stands on the glass the stage's other floating
      // controls use; nothing is left as bare text over a running scene.
      className="flex flex-col items-start gap-2 overflow-y-auto p-2 [&>*]:pointer-events-auto [&>*]:max-w-full [&>*:not(:empty)]:rounded-lg [&>*:not(:empty)]:bg-artifact/85 [&>*:not(:empty)]:backdrop-blur-sm"
      style={{
        position: 'absolute',
        inset: 0,
        insetInlineStart: 'var(--artifact-host-chrome-inline-size, 0px)',
        paddingTop: safe.top + 8,
        paddingRight: safe.right + 8,
        paddingBottom: safe.bottom + 8,
        paddingLeft: safe.left + 8,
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
  inspect,
  inspectOpen,
  about,
  selected,
  reload,
  attention,
  editing,
  hosted = false,
  expanded = false,
  receipts,
}: {
  snapshot: AppSnapshot
  pinnedPosition?: number | string
  running: boolean
  /** Something here needs the person (a failed save): the toolbar stays in view. */
  attention: boolean
  toggle: () => void
  edit: () => void
  inspect?: () => void
  inspectOpen?: boolean
  /** Left out when the App's conversation is not the one on screen. */
  about?: () => void
  selected: boolean
  reload: () => void
  /** The source editor is open, with an edit that is not saved. */
  editing?: boolean
  /** A runtime host draws this App: a healthy one shows one menu, not a row (D4). */
  hosted?: boolean
  /** Live focused workspace: user state saves advance the document normally without replacing the quiet actions menu. */
  expanded?: boolean
  /** The separate saves of this running App, shown inside that menu (AR-11). */
  receipts?: ReadonlyArray<Receipt>
}) {
  const changed =
    pinnedPosition !== undefined &&
    String(pinnedPosition) !== String(snapshot.revision.position)
  // What a person has to reach without opening anything. An open unsaved edit
  // keeps the row only where a host draws the App: a view in place has always
  // shown the row it shows. In a live expanded workspace, normal app-state saves
  // advance the revision while the person works and stay inside the quiet menu.
  const needsPerson =
    !running || (changed && !expanded) || attention || (hosted && editing)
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
          inspect={inspect}
          inspectOpen={inspectOpen}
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
  inspect,
  inspectOpen,
  about,
  selected,
  reload,
  pending,
  receipts,
}: {
  running: boolean
  toggle: () => void
  edit: () => void
  inspect?: () => void
  inspectOpen?: boolean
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
        data-stage-pill=""
        className="inline-flex size-8 items-center justify-center rounded-md text-ink-muted transition-colors outline-none hover:bg-surface-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-focus pointer-coarse:size-11"
      >
        <Icon.More aria-hidden className="size-4" />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-56">
        <MenuItem onClick={toggle}>{running ? 'Stop App' : 'Run App'}</MenuItem>
        <MenuItem onClick={edit}>Edit source</MenuItem>
        {inspect && (
          <MenuItem onClick={inspect}>
            {inspectOpen ? 'Hide source & execution' : 'Inspect source & execution'}
          </MenuItem>
        )}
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

/**
 * The page's conversation as an App's dossier reaches it: one conversation,
 * whichever part of the App a question is asked from. A question goes to the
 * thread on screen with the revision that is running, the moment the App
 * says it shows and the App's account of where the person is; the App is told
 * the questions it asked and their replies. A question asked while the
 * conversation is answering is held in the dossier queue and sent when the turn
 * ends, so it belongs to the conversation and this App rather than to whichever
 * view of the App happened to ask it.
 */
function useAppDossier(
  app: AppDocument,
  openSource: (reveal: { file: string; line: number }) => void,
  displayedRef: { current: Displayed },
  elsewhere = false,
): AppDossier {
  const aui = useAui()
  // A runtime kept while its conversation is not on screen asks nothing of
  // the conversation that is.
  const threadShown = useAuiState((s) => s.optional.thread !== undefined)
  const available = threadShown && !elsewhere
  const running = useAuiState((s) => s.optional.thread?.isRunning ?? false)
  const conversation = useAuiState((s) => s.optional.threads?.mainThreadId)
  const messages = useAuiState(
    (s) => s.optional.thread?.messages ?? NO_MESSAGES,
  ) as ReadonlyArray<ConversationMessage>
  const latest = useRef({ aui, openSource, running, conversation, elsewhere })
  useEffect(() => {
    latest.current = { aui, openSource, running, conversation, elsewhere }
  })
  // What this App is holding in this conversation, from the queue's store: a
  // revision flip unmounts this view and mounts the next, and the questions
  // still waiting come with it.
  const held = useQueued(conversation, app.documentId)
  const dossier = useMemo(() => {
    let state = CLOSED
    let said = JSON.stringify(state)
    const listeners = new Set<(next: DossierState) => void>()
    const send = (question: Omit<Queued, 'id' | 'failed'>) => {
      const { thread } = latest.current.aui
      if (latest.current.elsewhere)
        throw new Error('This App’s conversation is not the one open.')
      if (!thread.source)
        throw new Error('This App is not shown in a conversation.')
      if (question.conversation !== latest.current.conversation)
        throw new Error('The conversation it was asked in is no longer the one open.')
      const { running: revision, binding } = question.asked
      thread.append({
        role: 'user',
        content: [{ type: 'text', text: question.text }],
        metadata: {
          custom: {
            [DOSSIER_METADATA]: {
              documentId: question.documentId,
              ...(binding.subject && { subject: binding.subject }),
            },
          },
        },
        runConfig: {
          custom: {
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
      async ask(text: string, context: Record<string, unknown>) {
        // Captured now: a later build or selection does not change what was asked about.
        // A revision saved while it waits is not the one it was asked about.
        const question: Omit<Queued, 'id' | 'failed'> = {
          text,
          context,
          asked: questionBinding({ ...displayedRef.current }, app.getSnapshot(), context),
          conversation: latest.current.conversation,
          documentId: app.documentId,
        }
        if (latest.current.elsewhere)
          throw new Error('This App’s conversation is not the one open.')
        if (!latest.current.aui.thread.source)
          throw new Error('This App is not shown in a conversation.')
        if (latest.current.running) {
          hold({ id: `queued:${crypto.randomUUID()}`, ...question })
          return
        }
        send(question)
      },
      source(name: string) {
        const current = app.getSnapshot()
        const files = current && editableFiles(current.html)
        const place = files ? sourceOf(files, name) : undefined
        if (place) latest.current.openSource(place)
        return Boolean(place)
      },
    }
  }, [app, displayedRef])
  // Held questions go, in order, once the turn that was running ends, and
  // only to the conversation each was asked in: one asked elsewhere waits for
  // its conversation to be open again. One that cannot be sent stays, marked
  // with why, rather than vanishing. The queue is read again at the moment of
  // sending, so two views of one App in one conversation each see what the
  // other has already sent.
  useEffect(() => {
    if (running || elsewhere) return
    const next = queued(conversation, app.documentId).find(
      (question) => question.failed === undefined && question.conversation === conversation,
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
  }, [running, elsewhere, held, dossier, conversation, app.documentId])
  useEffect(() => {
    dossier.set(withHeld(dossierState(messages, app.documentId, available), held))
  }, [dossier, messages, available, app.documentId, held])
  return dossier
}

function detectDarkStageFromHtml(html: string): boolean {
  return /@theorem\/(procedural|playcanvas|ascii|luma)\b/.test(html)
}

function MountedAppInspectorDrawer({
  documentId,
  snapshot,
  activationReceipt,
  stageInfo,
  tab,
  onTab,
  onEditSource,
  onClose,
}: {
  documentId: string
  snapshot: AppSnapshot
  activationReceipt?: VisibleActivationReceipt
  stageInfo?: FrameStageInfo
  tab: 'source' | 'execution' | 'output'
  onTab: (tab: 'source' | 'execution' | 'output') => void
  onEditSource: () => void
  onClose: () => void
}) {
  const [worldReport, setWorldReport] = useState<Record<string, unknown> | null>(null)
  const [inspectError, setInspectError] = useState<string | null>(null)
  const sourceEntries = useMemo(() => {
    const parsed = appSourcesOf(snapshot.html)
    return parsed ? Object.entries(parsed.files) : []
  }, [snapshot.html])

  useEffect(() => {
    if (tab === 'source') return
    let alive = true
    const rpc = runningApp(documentId)
    if (!rpc) {
      setWorldReport(null)
      return
    }
    void call<SandboxMethods, 'world.operate'>(rpc, 'world.operate', { action: 'inspect' })
      .then((res) => {
        if (!alive) return
        if (res.ok && res.data) {
          setWorldReport(res.data as Record<string, unknown>)
          setInspectError(null)
        } else {
          setWorldReport(null)
          setInspectError(res.reason ?? null)
        }
      })
      .catch((err) => {
        if (!alive) return
        setInspectError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      alive = false
    }
  }, [documentId, tab, snapshot.revision.position])

  const traces = Array.isArray(worldReport?.traces)
    ? (worldReport.traces as Array<{
        nodeId?: string
        opType?: string
        label?: string
        durationMs?: number
        cached?: boolean
        summary?: string
        error?: string
      }>)
    : []
  const semanticGraph = worldReport?.semanticGraph as
    | {
        nodes?: Array<{
          id: string
          label?: string
          value: number
          unit?: string
          provenance?: string
          uncertainty?: number | string
        }>
        edges?: Array<{ source: string; target: string; weight?: number; unit?: string }>
      }
    | null
    | undefined
  const rendererInfo = worldReport?.renderer as Record<string, unknown> | null | undefined

  return (
    <section
      data-mounted-app-inspector=""
      data-runtime-exclusion=""
      aria-label="Artifact source and execution inspector"
      className="pointer-events-auto fixed inset-x-0 bottom-0 z-[32] flex max-h-[34vh] flex-col border-t border-white/15 bg-[#090e18]/96 text-slate-100 shadow-[0_-16px_40px_-12px_rgba(0,0,0,0.8)] backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-1.5">
        <div role="tablist" aria-label="Inspector views" className="flex items-center gap-1">
          {(['source', 'execution', 'output'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => onTab(t)}
              className={cn(
                'min-h-8 rounded-md px-2.5 text-xs font-medium capitalize transition focus-visible:outline-2 focus-visible:outline-sky-300',
                tab === t
                  ? 'bg-sky-400/20 text-sky-100 ring-1 ring-sky-300/30'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white',
              )}
            >
              {t}
            </button>
          ))}
          <span className="ml-2 font-mono text-[11px] tabular-nums text-slate-400">
            rev {String(snapshot.revision.position)} · {snapshot.revision.contentDigest.slice(0, 10)}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {tab === 'source' && (
            <button
              type="button"
              onClick={onEditSource}
              className="min-h-8 rounded-md bg-white/10 px-2.5 text-xs font-medium text-slate-100 hover:bg-white/18 focus-visible:outline-2 focus-visible:outline-sky-300"
            >
              Edit source
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close source and execution inspector"
            className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-md text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-300"
          >
            ✕
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed">
        {tab === 'source' && (
          <div className="space-y-3">
            {sourceEntries.length > 0 ? (
              sourceEntries.map(([path, source]) => (
                <div key={path} className="rounded-lg border border-white/10 bg-[#0d1424]/90 p-2.5">
                  <div className="mb-1.5 text-[11px] font-semibold text-sky-200">{path}</div>
                  <pre className="overflow-x-auto whitespace-pre-wrap text-[11px] text-slate-200">
                    {source}
                  </pre>
                </div>
              ))
            ) : (
              <pre className="overflow-x-auto whitespace-pre-wrap text-[11px] text-slate-200">
                {snapshot.html}
              </pre>
            )}
          </div>
        )}
        {tab === 'execution' && (
          <div className="space-y-2.5 text-slate-200">
            <div className="flex flex-wrap gap-3 text-[11px] text-slate-300">
              <span>
                Backend:{' '}
                <strong className="text-sky-200">
                  {String(rendererInfo?.backend ?? stageInfo?.presentationMode ?? 'sandbox-iframe')}
                </strong>
              </span>
              {rendererInfo?.effectivePresentationMode !== undefined && (
                <span>
                  Presentation:{' '}
                  <strong className="text-emerald-200">
                    {String(rendererInfo.effectivePresentationMode)}
                  </strong>
                </span>
              )}
              {activationReceipt && (
                <span>
                  Activation:{' '}
                  <strong className="text-emerald-200">
                    rev {activationReceipt.sourceRevision} ·{' '}
                    {activationReceipt.subjectRendered ? 'subject rendered' : 'pending'} ·{' '}
                    {activationReceipt.visibleActive ? 'visible' : 'hidden'}
                  </strong>
                </span>
              )}
              {(rendererInfo?.degradedReason || stageInfo?.degradedReason) && (
                <span className="text-amber-300">
                  Fallback: {String(rendererInfo?.degradedReason ?? stageInfo?.degradedReason)}
                </span>
              )}
            </div>
            {traces.length > 0 ? (
              <div className="space-y-1">
                {traces.map((tr, i) => (
                  <div
                    key={`${tr.nodeId ?? i}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/8 bg-white/[0.03] px-2 py-1 text-[11px]"
                  >
                    <span>
                      <span className="text-sky-300">{tr.nodeId}</span>{' '}
                      <span className="text-slate-400">({tr.opType})</span>{' '}
                      <span className="text-slate-200">{tr.summary}</span>
                    </span>
                    <span className="tabular-nums text-slate-400">
                      {tr.cached ? 'cached' : `${tr.durationMs ?? 0} ms`}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-slate-400">
                {inspectError ?? 'No live procedural execution traces reported by this App.'}
              </p>
            )}
          </div>
        )}
        {tab === 'output' && (
          <div className="space-y-2 text-slate-200">
            {semanticGraph?.nodes && semanticGraph.nodes.length > 0 ? (
              <div className="grid gap-1.5 sm:grid-cols-2">
                {semanticGraph.nodes.map((node) => (
                  <div
                    key={node.id}
                    className="rounded border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{node.label ?? node.id}</span>
                      <span className="tabular-nums text-emerald-300">
                        {node.value}
                        {node.unit ? ` ${node.unit}` : ''}
                      </span>
                    </div>
                    {(node.uncertainty !== undefined || node.provenance) && (
                      <div className="mt-0.5 text-[10.5px] text-slate-400">
                        {node.uncertainty !== undefined ? `±${node.uncertainty} · ` : ''}
                        {node.provenance ?? ''}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-slate-400">
                {worldReport
                  ? `Active selection: ${JSON.stringify(worldReport.selection ?? null)}`
                  : 'No semantic output records reported by this App.'}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  )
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
  const dossier = useAppDossier(
    app,
    (reveal) => {
      const current = app.getSnapshot()
      if (current) setEdit({ html: current.html, base: current, reveal })
    },
    displayedRef,
    elsewhere,
  )
  const [run, setRun] = useState<AppRunReport>({
    building: false,
    failed: false,
  })
  const [stageInfo, setStageInfo] = useState<FrameStageInfo>()
  const [lastActivation, setLastActivation] = useState<VisibleActivationReceipt>()
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [inspectorTab, setInspectorTab] = useState<'source' | 'execution' | 'output'>('source')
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
  const isExpanded = presentation?.mode === 'expanded' && running && Boolean(snapshot)
  const effectiveStageTone: 'dark' | null =
    stageInfo?.tone === 'dark' ||
    (stageInfo?.tone !== 'light' && Boolean(snapshot && detectDarkStageFromHtml(snapshot.html)))
      ? 'dark'
      : null

  const askAboutSelection = useCallback(() => {
    if (elsewhere) return
    void attempt(async () => {
      askAbout(appContextReference(app.getSnapshot()!, selection))
    })
  }, [elsewhere, attempt, app, selection])

  const mountedSelectionCap = useMemo(() => {
    if (!isExpanded || !pointed || elsewhere) return null
    const sel = pointed.selection
    const name =
      sel.entityLabel ||
      sel.entityId ||
      sel.ids?.[0] ||
      sel.text.slice(0, 48) ||
      snapshot?.title ||
      'Selected item'
    const rawValue = sel.state?.value
    const rawUnit = typeof sel.state?.unit === 'string' ? sel.state.unit : ''
    const rawUncertainty = sel.state?.uncertainty
    const reading =
      typeof rawValue === 'number' && Number.isFinite(rawValue)
        ? `${rawValue}${rawUnit ? ` ${rawUnit}` : ''}${rawUncertainty !== undefined ? ` (±${rawUncertainty})` : ''}`
        : null
    const provenance =
      typeof sel.state?.provenance === 'string' ? sel.state.provenance : null

    return (
      <div
        data-mounted-selection-cap=""
        data-runtime-exclusion=""
        data-pap-controls=""
        role="region"
        aria-label="Selected artifact object"
        className={cn(
          'mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3 py-1.5 shadow-[0_8px_24px_-10px_rgba(0,0,0,0.62)] backdrop-blur-md',
          effectiveStageTone === 'dark'
            ? 'border-white/18 bg-[#0b1220]/90 text-slate-100'
            : 'border-line bg-surface-raised/95 text-ink',
        )}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <span className="truncate font-semibold">{name}</span>
          {reading && (
            <span className="rounded-md bg-emerald-400/15 px-1.5 py-0.5 font-mono text-xs tabular-nums text-emerald-200">
              {reading}
            </span>
          )}
          {provenance && (
            <span className="hidden truncate text-[11px] text-slate-300 md:inline">
              {provenance}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-ask-selection-btn=""
            disabled={Boolean(snapshot?.pendingState)}
            onClick={askAboutSelection}
            className="min-h-8 rounded-lg bg-sky-500/25 px-2.5 text-xs font-medium text-sky-100 ring-1 ring-sky-300/35 transition hover:bg-sky-500/35 focus-visible:outline-2 focus-visible:outline-sky-300 pointer-coarse:min-h-11"
          >
            Ask about {name.length > 22 ? `${name.slice(0, 21)}…` : name}
          </button>
          <button
            type="button"
            aria-label="Clear selection"
            onClick={() => setSelection(undefined)}
            className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-300 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            ✕
          </button>
        </div>
      </div>
    )
  }, [
    isExpanded,
    pointed,
    elsewhere,
    snapshot?.title,
    snapshot?.pendingState,
    effectiveStageTone,
    askAboutSelection,
    setSelection,
  ])

  // While expanded, the App's own controls are the composer's tools: the
  // dossier and the composer are one surface (artifact-composer-slot.ts).
  const { controls: appControls, act: actOnAppControl } = useAppControls(
    app.documentId,
    isExpanded && !elsewhere,
  )
  const appComposerTools = useMemo(
    () =>
      appControls.length ? (
        <AppComposerTools
          controls={appControls}
          act={actOnAppControl}
          dark={effectiveStageTone === 'dark'}
        />
      ) : null,
    [appControls, actOnAppControl, effectiveStageTone],
  )

  const ownsComposerSlotRef = useRef(false)
  useEffect(() => {
    if (!isExpanded) {
      if (ownsComposerSlotRef.current) {
        ownsComposerSlotRef.current = false
        useArtifactComposerSlot.getState().clearArtifactSlot()
      }
      return
    }
    ownsComposerSlotRef.current = true
    useArtifactComposerSlot.getState().setArtifactSlot({
      active: true,
      draggable: true,
      stageTone: effectiveStageTone,
      tools: appComposerTools,
      contextBar: mountedSelectionCap,
      bottomInsetPx: inspectorOpen ? Math.round((typeof window !== 'undefined' ? window.innerHeight : 900) * 0.34) + 12 : 0,
    })
  }, [isExpanded, effectiveStageTone, mountedSelectionCap, appComposerTools, inspectorOpen])

  useEffect(() => {
    return () => {
      if (ownsComposerSlotRef.current) {
        ownsComposerSlotRef.current = false
        useArtifactComposerSlot.getState().clearArtifactSlot()
      }
    }
  }, [])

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
          setRunning((value) => !value)
          setSelection(undefined)
        }}
        edit={() => setEdit({ html: snapshot.html, base: snapshot })}
        inspect={hosted ? () => setInspectorOpen((open) => !open) : undefined}
        inspectOpen={inspectorOpen}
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
        reload={() => void attempt(() => app.load())}
        attention={Boolean(error || snapshot.saveError)}
        editing={edit !== undefined}
        hosted={hosted}
        expanded={isExpanded}
        receipts={receipts}
      />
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
          displayedRef={displayedRef}
          onStart={onStart}
          onReport={setRun}
          onStage={setStageInfo}
          onActivationReceipt={setLastActivation}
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
      {inspectorOpen && snapshot && (
        <MountedAppInspectorDrawer
          documentId={app.documentId}
          snapshot={snapshot}
          activationReceipt={lastActivation}
          stageInfo={stageInfo}
          tab={inspectorTab}
          onTab={setInspectorTab}
          onEditSource={() => {
            setInspectorOpen(false)
            setEdit({ html: snapshot.html, base: snapshot })
          }}
          onClose={() => setInspectorOpen(false)}
        />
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
