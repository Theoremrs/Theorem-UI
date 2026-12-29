// The Rust workbench uses the shared terminal screen for typography and cell geometry.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import type { ReactNode } from 'react'
import { CellProbe, loadWasm } from '@/components/terminal/terminal-screen'
import { mutate, mutateThread, theorem } from '@/lib/theorem/client'
import { readOrganization } from '@/lib/theorem/organization'
import { createAdapter } from '@/lib/workbench/adapter'
import { setWorkbenchHandle } from '@/lib/workbench/agent/store'
import { useAppearance } from '@/lib/appearance'
import {
  createAppearancePort,
  tellAppearance,
} from '@/lib/workbench/appearance/appearance'
import type { AccountAdapter, Adapter } from '@/lib/workbench/adapter'
import { SignIn } from '@/components/auth/sign-in'
import { createConversation } from '@/lib/workbench/conversation/conversation'
import { createConversationPort } from '@/lib/workbench/conversation/port'
import { createThreadsPort } from '@/lib/workbench/threads/port'
import { createThreads } from '@/lib/workbench/threads/threads'
import { conversationServices } from '@/lib/workbench/conversation/runtime'
import { createSideChatModel } from '@/lib/workbench/conversation/side-chat-model'
import { createSideChats } from '@/lib/workbench/conversation/side-chats'
import { registerActivitySource } from '@/lib/workbench/activity/sources'
import { useConversationRuntime } from '@/lib/workbench/conversation/use-conversation-runtime'
import { deliverReducedMotion, languagePortFor } from './mount-wiring'
import { createRunPort } from '@/lib/workbench/run/port'
import { createSearchPort } from '@/lib/workbench/search/port'
import { createDocumentsPort } from '@/lib/workbench/documents/port'
import { createHistory } from '@/lib/workbench/documents/history'
import { createDelegationsPort } from '@/lib/workbench/delegations/port'
import { createScmPort } from '@/lib/workbench/scm/port'
import {
  accessAfter,
  accessTo,
  acquireWorkspaceRuntime,
  retryWorkspace,
} from '@/lib/workbench/workspace-runtime'
import type {
  RuntimeRetirement,
  WorkspaceAccessError,
} from '@/lib/workbench/workspace-runtime'
import type {
  ArrangementMsg,
  Effect,
  Inbound,
  TerminalBackend,
} from '@/lib/workbench/wire'
import type { WorkbenchHandle } from '@/terminal-wasm/theorem_terminal'
import { createArtifactsPort, createClipboardPort } from './ports'
import { pointerJson } from './pointer-json'
import { isMac, isPasteChord } from './paste-chord'
import { WorkbenchCabinet } from '@/components/cabinet/workbench-cabinet'
import { WorkbenchFace } from './workbench-face'
import { WorkbenchAppearance } from './workbench-appearance'
import { WorkbenchLauncher } from './workbench-launcher'
import type { TerminalPalette } from '@/lib/workbench/terminal-appearance'
import { IconLayer } from './icon-layer'
import { cn } from '@/lib/utils'
import { WorkspacePresence } from './workbench-presence'
import { createIconStore } from './icon-layer/store'
import { SemanticOverlay } from './semantic-overlay'
import { settle, typedSince } from './semantic-overlay/mirror'
import type { InputMirror } from './semantic-overlay/mirror'
import { WORKBENCH_LABEL } from './label'
import { WorkspaceLayoutStatus } from './layout-status'
import { WorkspaceNotice, WorkspaceUnavailable } from './workspace-unavailable'
import type { LayoutStatus } from '@/lib/workbench/layout/status'

/** What the surface lets an adapter's builder do to the mounted core besides answering effects. */
export interface SurfaceHost {
  /** Delivers an arrangement message (load, save, apply, rename, delete) to the core. */
  arrangement: (message: ArrangementMsg) => void
  /** The presets and the account's saved arrangements, as the core lists them. */
  arrangements: () => { name: string; builtin: boolean }[]
  terminalViews: () => string
  restoreTerminalViews: (json: string) => void
  revealTerminal: (
    workspace: string,
    session: string,
    backend: TerminalBackend,
  ) => boolean
  revealFile: (
    workspace: string,
    path: string,
    line?: number,
    column?: number,
  ) => boolean
  revealSideChat: (
    project: string,
    conversation: string,
    reopen?: string,
  ) => boolean
  /** Run a human-initiated built-in action on the mounted core (same path as the semantic overlay). */
  act: (action: string, panel?: string) => string
  /** The person's key overrides (the core's `Overrides`, JSON): what the key table is rebuilt from. */
  setKeys: (overridesJson: string) => void
}

/** Answers to the workbench: completions of its effects and events nobody asked for, each tagged by its channel. */
export type Dispatch = (message: Inbound) => void

/**
 * The semantic tree as Rust publishes it: the first tree, then diffs, each a JSON string
 * (`{type: "full", tree}` or `{type: "diff", diff}`). The overlay (a separate piece of work)
 * reads `latest` and subscribes; nothing here parses it.
 */
export interface SemanticsFeed {
  /** The last update published, `undefined` before the first. */
  readonly latest: string | undefined
  subscribe: (listener: (update: string) => void) => () => void
}

/** What the surface gives its children besides the feed: the mounted core, the element they are drawn in, and the input field. */
export interface SurfaceParts {
  /** The mounted core, once it is up. */
  handle: WorkbenchHandle | undefined
  /** The surface's own element, which the grid and the children share. */
  root: HTMLDivElement | null
  /** The one real text control, once it is mounted, and the text and caret the overlay has mirrored into it. */
  input: HTMLTextAreaElement | null
  mirror: { current: InputMirror | undefined }
}

const FeedContext = createContext<SemanticsFeed | undefined>(undefined)

/** The semantic feed of the enclosing workbench. */
export function useWorkbenchSemantics(): SemanticsFeed {
  const feed = useContext(FeedContext)
  if (!feed)
    throw new Error('useWorkbenchSemantics needs a Workbench around it')
  return feed
}

function createFeed(): SemanticsFeed & { push: (update: string) => void } {
  const listeners = new Set<(update: string) => void>()
  const feed = {
    latest: undefined as string | undefined,
    subscribe(listener: (update: string) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    push(update: string) {
      feed.latest = update
      for (const listener of listeners) listener(update)
    },
  }
  return feed
}

/** One Ratzilla mount per host element; its frames stop when the element leaves the page. */
type Sink = {
  effect: (json: string) => void
  semantics: (json: string) => void
  icons: (json: string) => void
}
const mounts = new WeakMap<
  HTMLElement,
  { handle: Promise<WorkbenchHandle>; sink: Sink }
>()

function mountWorkbench(host: HTMLElement) {
  let mounted = mounts.get(host)
  if (!mounted) {
    const sink: Sink = {
      effect: () => {},
      semantics: () => {},
      icons: () => {},
    }
    const handle = loadWasm().then((wasm) =>
      wasm.mount_workbench(
        host.id,
        (json: string) => sink.effect(json),
        (json: string) => sink.semantics(json),
        (json: string) => sink.icons(json),
      ),
    )
    mounted = { handle, sink }
    mounts.set(host, mounted)
  }
  return mounted
}

/**
 * The workbench over an adapter. `connect` builds the effect dispatcher once the wasm is up and
 * is given the handle's `dispatch`; it is called again if the surface remounts. Children receive
 * the semantic feed (the overlay's seam) and are drawn over the grid.
 */
export function WorkbenchSurface({
  connect,
  onDrawn,
  project,
  loadArrangements = false,
  shown = true,
  companion = false,
  immersive = false,
  focusOnMount = true,
  children,
}: {
  connect: (dispatch: Dispatch, surface: SurfaceHost) => Adapter
  /** Whether the person can see it. Only then may a run's agent read and act on it (lib/workbench/agent). */
  shown?: boolean
  /** Whether it stands beside the conversation rather than taking the whole sheet; the core decides what that leaves out. */
  companion?: boolean
  /**
   * The immersive workspace (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §M1): panes tiled edge to
   * edge with their controls in each strip, split by one cell of rule the core draws.
   */
  immersive?: boolean
  focusOnMount?: boolean
  /** Called once, after the first frame is on the page: what a story or an oracle waits for. */
  onDrawn?: () => void
  /** The project whose artifacts the Artifacts panel shows; absent, the panel's page side is not mounted. */
  project?: { id: string; title: string }
  /** Ask the core to load the account's arrangements once the adapter is ready. */
  loadArrangements?: boolean
  children?: (feed: SemanticsFeed, parts: SurfaceParts) => ReactNode
}) {
  const hostId = `workbench-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
  const host = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [inputElement, setInputElement] = useState<HTMLTextAreaElement | null>(
    null,
  )
  // What the overlay has put into the input: a cell the overlay writes and the input path reads.
  const [mirror] = useState<{ current: InputMirror | undefined }>(() => ({
    current: undefined,
  }))
  const handle = useRef<WorkbenchHandle>(undefined)
  // The same handle as state, for the page parts that are drawn over the grid once it is up.
  const [mountedHandle, setMountedHandle] = useState<WorkbenchHandle>()
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const [workspacePalette, setWorkspacePalette] = useState<TerminalPalette>()
  const arranging = useRef(loadArrangements)
  const latest = useRef(connect)
  const drawn = useRef(onDrawn)
  const mountFocus = useRef(focusOnMount)
  useEffect(() => {
    latest.current = connect
    drawn.current = onDrawn
    arranging.current = loadArrangements
    mountFocus.current = focusOnMount
  })

  const [feed] = useState(createFeed)
  const [icons] = useState(createIconStore)
  const pendingMove = useRef<{ json: string; frame: number } | null>(null)
  const flushMove = useCallback(() => {
    const pending = pendingMove.current
    if (!pending) return
    pendingMove.current = null
    if (pending.frame) cancelAnimationFrame(pending.frame)
    handle.current?.pointer(pending.json)
  }, [])
  useEffect(
    () => () => {
      if (pendingMove.current?.frame)
        cancelAnimationFrame(pendingMove.current.frame)
      pendingMove.current = null
    },
    [],
  )

  useEffect(() => {
    const element = host.current
    if (!element) return
    let disposed = false
    let adapter: Adapter | undefined
    let stopMotion = () => {}
    const { handle: mounting, sink } = mountWorkbench(element)
    sink.semantics = (json) => feed.push(json)
    sink.icons = (json) => icons.set(json)
    void mounting.then((mounted) => {
      if (disposed) return
      handle.current = mounted
      setMountedHandle(mounted)
      // The frames drawn before this sink was taken carry icons it has not seen.
      icons.set(mounted.icons())
      stopMotion = deliverReducedMotion(mounted)
      adapter = latest.current(
        (message) => {
          if (!disposed) mounted.dispatch(JSON.stringify(message))
        },
        {
          arrangement: (message) => {
            if (!disposed) mounted.arrangement(JSON.stringify(message))
          },
          arrangements: () =>
            JSON.parse(mounted.arrangements()) as {
              name: string
              builtin: boolean
            }[],
          terminalViews: () => mounted.terminal_views(),
          restoreTerminalViews: (json) => {
            if (!disposed) mounted.restore_terminal_views(json)
          },
          revealTerminal: (workspace, session, backend) =>
            !disposed && mounted.reveal_terminal(workspace, session, backend),
          revealFile: (workspace, path, line, column) =>
            !disposed && mounted.reveal_file(workspace, path, line, column),
          revealSideChat: (project, conversation, reopen) =>
            !disposed &&
            mounted.reveal_side_chat(project, conversation, reopen),
          act: (action, panel) =>
            disposed
              ? JSON.stringify({
                  outcome: 'refused',
                  code: 'unavailable',
                  reason: 'Workbench is disposed.',
                })
              : mounted.act(action, panel),
          setKeys: (json) => {
            if (!disposed) mounted.set_keys(json)
          },
        },
      )
      sink.effect = (json) => adapter?.perform(JSON.parse(json) as Effect)
      // The adapter is ready (and can take the load's effect): read the account's saved arrangements.
      if (arranging.current)
        mounted.arrangement(JSON.stringify({ type: 'load' }))
      // The keyboard works from load: take focus unless the person is already typing elsewhere.
      const active = document.activeElement
      const typing =
        active instanceof HTMLElement &&
        active !== input.current &&
        (active.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName))
      if (mountFocus.current && !typing)
        input.current?.focus({ preventScroll: true })
      mounted.when_drawn(() => {
        if (!disposed) drawn.current?.()
      })
    })
    // The wheel needs preventDefault, which React's passive listener cannot do.
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      handle.current?.pointer(pointerJson('wheel', event))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => {
      disposed = true
      sink.effect = () => {}
      sink.icons = () => {}
      stopMotion()
      element.removeEventListener('wheel', wheel)
      adapter?.dispose()
      handle.current?.set_visible(false)
      handle.current = undefined
      setMountedHandle(undefined)
    }
  }, [feed, icons])

  useEffect(() => {
    mountedHandle?.set_visible(shown)
  }, [mountedHandle, shown])

  // A run's agent reaches the workbench only while the person can see it: a
  // closed one is opened first (lib/workbench/agent/operations.ts).
  useEffect(() => {
    if (!shown || !mountedHandle) return
    setWorkbenchHandle(mountedHandle)
    return () => setWorkbenchHandle(undefined)
  }, [shown, mountedHandle])

  useEffect(() => {
    mountedHandle?.set_companion(companion)
  }, [companion, mountedHandle])

  useEffect(() => {
    mountedHandle?.set_immersive(immersive)
  }, [immersive, mountedHandle])

  return (
    <FeedContext.Provider value={feed}>
      <div
        ref={setRoot}
        data-terminal-type=""
        // The workspace's own ground under the grid, so the part of a cell past the last whole one
        // is the terminal's too. Full screen it has no ring round it: the panes and their rules
        // are all the chrome it has, drawn in the grid.
        style={{ background: workspacePalette?.bg }}
        className={cn(
          'relative flex h-full min-h-0 w-full flex-1 flex-col bg-term',
          !immersive &&
            'focus-within:ring-1 focus-within:ring-inset focus-within:ring-term-sage/60',
        )}
        onKeyDown={(event) => {
          // Keys pressed during an IME composition belong to the composition, never to the
          // workbench; some browsers report them only as keyCode 229.
          if (
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          )
            return
          // The browser's paste chord is answered by its `paste` event, which carries the text;
          // passing the key on too would paste twice.
          if (isPasteChord(event.nativeEvent, isMac(navigator))) return
          if (handle.current?.key(event.nativeEvent)) {
            event.preventDefault()
            event.stopPropagation()
          }
        }}
      >
        <CellProbe />
        <div
          ref={host}
          id={hostId}
          aria-hidden="true"
          data-terminal-grid=""
          data-base-ui-swipe-ignore=""
          // A press on a non-focusable element would move focus to the page; the input keeps it.
          // The press goes in from `mousedown`, the one event whose `detail` is the click count.
          onMouseDown={(event) => {
            event.preventDefault()
            input.current?.focus({ preventScroll: true })
            flushMove()
            handle.current?.pointer(pointerJson('down', event))
          }}
          onPointerDown={(event) =>
            event.currentTarget.setPointerCapture(event.pointerId)
          }
          onPointerUp={(event) => {
            flushMove()
            handle.current?.pointer(pointerJson('up', event))
          }}
          onPointerMove={(event) => {
            const json = pointerJson('move', event)
            if (pendingMove.current) {
              pendingMove.current.json = json
              return
            }
            const entry = {
              json,
              frame: requestAnimationFrame(() => {
                const current = pendingMove.current
                pendingMove.current = null
                if (current) handle.current?.pointer(current.json)
              }),
            }
            pendingMove.current = entry
          }}
          onContextMenu={(event) => event.preventDefault()}
          className="relative min-h-0 flex-1 cursor-default touch-none overflow-hidden [contain:layout_style_paint] bg-term whitespace-pre text-term-ink outline-none"
        />
        {/* The host-input service (ARCHITECTURE section 8): the one real text control. It takes
            IME composition, typed text and paste, and forwards what was committed. It sits
            outside the host, whose contents Ratzilla replaces. */}
        <textarea
          ref={(element) => {
            input.current = element
            setInputElement(element)
          }}
          name="workbench-input"
          aria-label={`${WORKBENCH_LABEL} input`}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          rows={1}
          // `sr-only` sets `white-space: nowrap`; WebKit then stores a typed space as U+00A0 so it
          // survives collapsing. A text control keeps its own white space.
          className="sr-only whitespace-pre-wrap!"
          onFocus={() => handle.current?.set_focused(true)}
          onBlur={() => handle.current?.set_focused(false)}
          onInput={(event) => {
            const field = event.currentTarget
            if (
              event.nativeEvent instanceof InputEvent &&
              event.nativeEvent.isComposing
            )
              return
            // Undo and redo are the workbench's own (Cmd+Z and Cmd+Shift+Z reach the panel as
            // keys); the field's native history would replay stale text into it.
            if (
              event.nativeEvent instanceof InputEvent &&
              event.nativeEvent.inputType.startsWith('history')
            ) {
              settle(field, mirror.current)
              return
            }
            // The overlay may have mirrored the focused field's text into this one: only what is
            // new against the mirror was typed.
            const typed = typedSince(mirror.current, field.value)
            if (typed)
              handle.current?.text_input(JSON.stringify({ text: typed }))
            settle(field, mirror.current)
          }}
          onCompositionStart={() =>
            handle.current?.composition(JSON.stringify({ type: 'start' }))
          }
          onCompositionUpdate={(event) =>
            handle.current?.composition(
              JSON.stringify({ type: 'update', text: event.data }),
            )
          }
          onCompositionEnd={(event) => {
            // The committed text goes in as the end of the composition, once; the input event
            // that follows it in some browsers finds the field already cleared.
            handle.current?.composition(
              JSON.stringify({ type: 'end', text: event.data }),
            )
            settle(event.currentTarget, mirror.current)
          }}
          onPaste={(event) => {
            event.preventDefault()
            handle.current?.paste(event.clipboardData.getData('text'))
          }}
        />
        {/* Over the grid, under whatever the page draws over it (the cabinet, the face). */}
        <IconLayer store={icons} handle={mountedHandle} />
        {mountedHandle && shown ? (
          <WorkbenchLauncher
            host={mountedHandle}
            immersive={immersive}
            focusInput={() => input.current?.focus({ preventScroll: true })}
          />
        ) : null}
        {mountedHandle && project ? (
          <WorkbenchCabinet
            host={mountedHandle}
            overlay={root}
            projectId={project.id}
            projectTitle={project.title}
            active={shown}
          />
        ) : null}
        {mountedHandle ? (
          <WorkbenchFace host={mountedHandle} active={shown} />
        ) : null}
        {/* The look the layout records for the workspace and each pane, and its editor. */}
        {mountedHandle ? (
          <WorkbenchAppearance
            host={mountedHandle}
            root={root}
            active={shown}
            onWorkspacePalette={setWorkspacePalette}
          />
        ) : null}
        {/* Theo loose in the immersive workspace; the layer reads the core's frame and renders nothing elsewhere. */}
        {mountedHandle && immersive && shown ? (
          <WorkspacePresence host={mountedHandle} />
        ) : null}
        {children?.(feed, {
          handle: mountedHandle,
          root,
          input: inputElement,
          mirror,
        })}
      </div>
    </FeedContext.Provider>
  )
}

/** What `Workbench` owns for one signed-in account; all of it lets go together. */
type Owners = {
  adapter: AccountAdapter
  /** Why the workspace runtime under them ended, once its session has moved on. */
  retirement: () => RuntimeRetirement | undefined
  perform: (effect: Effect) => void
  stop: () => void
}

/**
 * The workbench of a project: the environment, then every owner that has a module (files, documents,
 * scm, language, run and search, the conversation and its side chats, the layout, the terminal, and the
 * clipboard and artifact cabinet of this app) under the adapter. Capabilities come from the adapter,
 * which derives them from the host's operations.
 *
 * Everything kept on this device is scoped by the signed-in account (`session.bootstrap`). When the
 * account changes the adapter retires itself and tells the core; the owners of the old account are then
 * let go, new ones are built for the new account, and the core is asked to load that account's
 * arrangements. A sign-out or a revoked access shows the app's own sign-in page instead.
 */
export function Workbench({
  projectId,
  projectTitle = 'This project',
  shown = true,
  companion = false,
  immersive = false,
  focusOnMount = true,
  onSurfaceHost,
  children,
}: {
  projectId: string
  projectTitle?: string
  /** Whether the person can see it (WorkbenchSurface). */
  shown?: boolean
  /** Whether it stands beside the conversation (WorkbenchSurface). */
  companion?: boolean
  /** The immersive workspace (WorkbenchSurface). */
  immersive?: boolean
  focusOnMount?: boolean
  /** Receives the live SurfaceHost once WASM is mounted, and undefined on dispose. */
  onSurfaceHost?: (host: SurfaceHost | undefined) => void
  children?: (feed: SemanticsFeed) => ReactNode
}) {
  const runtime = useConversationRuntime()
  // One side-chat owner per project: a fresh side chat makes its thread in the project shown now,
  // and switching projects lets the old project's side chats go (React's "adjust state when a prop
  // changes" pattern, so the switch happens in the same render).
  const ownSideChats = () => ({
    projectId,
    chats: createSideChats(
      (request) => createSideChatModel(projectId, request),
      projectId,
    ),
  })
  const [side, setSide] = useState(ownSideChats)
  if (side.projectId !== projectId) setSide(ownSideChats())
  const sideChats = side.chats
  const surfaceHost = useRef<SurfaceHost>(undefined)
  const onSurfaceHostRef = useRef(onSurfaceHost)
  useEffect(() => {
    onSurfaceHostRef.current = onSurfaceHost
  }, [onSurfaceHost])
  const [layoutStatus, setLayoutStatus] = useState<LayoutStatus>({
    kind: 'pending',
    operation: 'restore',
  })
  const [access, setAccess] = useState<WorkspaceAccessError>()
  /** The host is not answering. The conversation and the rest of the workbench go on under the notice. */
  const [lost, setLost] = useState<{
    access: WorkspaceAccessError
    retry: () => void
  }>()
  /** Set when a person asked to try again, for the next start. */
  const asked = useRef(false)
  const connect = useCallback(
    (dispatch: Dispatch, surface: SurfaceHost): Adapter => {
      let disposed = false
      surfaceHost.current = surface
      onSurfaceHostRef.current?.(surface)
      let current: Owners | undefined
      /** Effects asked for while no adapter serves (before the account is known, or between accounts). */
      let waiting: Effect[] = []
      // The core keeps the person's current appearance so a saved arrangement can carry it: told
      // now, before any save or the arrangements load, and again on every change.
      const stopTelling = tellAppearance(useAppearance, (value) =>
        surface.arrangement({ type: 'appearance', value }),
      )

      async function build(byItself: boolean): Promise<Owners> {
        // Acquire the single shared account- and workspace-scoped runtime so
        // standalone Workbench and independently placed panels share one
        // Environment, Documents, Files, SCM, Delegations, and TerminalHost.
        const again = asked.current
        asked.current = false
        setLost(undefined)
        const shared = await acquireWorkspaceRuntime(projectId, {
          forceBootstrap: again,
          asked: again,
          byItself,
        })
        const {
          account,
          environment,
          workspaceId,
          layout,
          terminalHost: host,
          files,
          language,
          runner,
          search,
          documents: documentOwner,
          scm,
          delegations,
          watch,
          store,
          createTerminalSession,
        } = shared
        // The core is told which workspace it shows as soon as it is known, and again when the
        // host's environment (its epoch) changes.
        let announced: string | undefined
        const announce = () => {
          const { workspaceId: workspace, epoch } = environment.identity
          const key = `${workspace}/${epoch ?? ''}`
          if (key === announced) return
          announced = key
          dispatch({
            channel: 'host',
            type: 'workspaceChanged',
            workspace,
            ...(epoch ? { environment: epoch } : {}),
          })
        }
        announce()
        let stopped = false
        const tell = () => {
          if (disposed || stopped) return
          const stoppedBy = accessTo(environment)
          setLost(
            stoppedBy && {
              access: stoppedBy,
              retry: () => retryWorkspace(shared),
            },
          )
        }
        tell()
        const unsubscribe = environment.subscribe((event) => {
          announce()
          if (event.type === 'host') tell()
        })
        const stopLayoutStatus = shared.onLayoutStatus((status) => {
          if (!disposed && !stopped) setLayoutStatus(status)
        })
        const conversation = createConversation({
          runtime,
          sideChats: sideChats.sideChats,
          services: conversationServices,
          workspaceId,
        })
        const threads = createThreads({
          client: theorem(),
          organization: readOrganization,
          mutate,
          mutateThread,
          open: () => {
            const threadId = conversation.snapshot().conversationId
            return threadId ? { projectId, threadId } : undefined
          },
        })
        // The listing marks the open thread; it is read again when another conversation opens.
        let openThread = conversation.snapshot().conversationId
        const stopFollowing = conversation.subscribe((snapshot) => {
          if (snapshot.conversationId === openThread) return
          openThread = snapshot.conversationId
          threads.refresh()
        })
        const documents = createDocumentsPort({
          documents: documentOwner,
          files,
          history: (flush) => createHistory(environment, { flush }),
        })
        // The drawer and compact preview read these owners' listings.
        const stopActivity = registerActivitySource(projectId, {
          terminals: async () => {
            if (!(await host.canList())) return undefined
            const listed = await host.list()
            return listed.sessions.map((row) => ({
              workspace: workspaceId,
              session: row.session,
              label: row.name || row.command || `Terminal ${row.session}`,
              state: row.state,
              agentInput: row.agent_input,
              exitCode: row.exit_code ?? null,
            }))
          },
          revealTerminal: async (resource, signal) => {
            if (!(await host.canList())) return false
            const { sessions } = await host.list()
            if (signal.aborted || stopped || watch.current !== account)
              return false
            const row = sessions.find(
              ({ session }) => `${workspaceId}/${session}` === resource,
            )
            return row
              ? surface.revealTerminal(workspaceId, row.session, row.backend)
              : false
          },
          revealSideChat: async (resource) => {
            const chat = conversation
              .sideChats()
              .find((row) => (row.threadId ?? row.conversationId) === resource)
            return Boolean(
              chat &&
              (!chat.detached || chat.threadId) &&
              surface.revealSideChat(
                projectId,
                chat.conversationId,
                chat.detached ? chat.threadId : undefined,
              ),
            )
          },
          sideChats: () =>
            conversation.sideChats().map((chat) => ({
              conversationId: chat.conversationId,
              ...(chat.threadId ? { threadId: chat.threadId } : {}),
              ...(chat.detached ? { detached: true } : {}),
            })),
          act: (action, panel) => surface.act(action, panel),
        })
        const terminalKey = `theorem-terminal-views.1:${JSON.stringify([account, workspaceId])}`
        let loadingLayout: Effect['id'] | null | undefined
        const saveTerminalViews = () => {
          // A second reload during startup must leave the previous snapshot available.
          if (loadingLayout !== null || watch.current !== account) return
          try {
            window.sessionStorage.setItem(terminalKey, surface.terminalViews())
          } catch {
            // Storage can be disabled or full. The workspace still works for this page load.
          }
        }
        window.addEventListener('pagehide', saveTerminalViews)
        const adapter = createAdapter({
          environment,
          files,
          terminal: { create: createTerminalSession, host },
          layout,
          documents,
          scm: createScmPort(scm),
          language: languagePortFor(language, documents),
          run: createRunPort(runner),
          search: createSearchPort(search),
          conversation: createConversationPort({
            conversation,
            project: projectId,
          }),
          threads: createThreadsPort(threads),
          artifacts: createArtifactsPort(projectId),
          delegations: createDelegationsPort(delegations),
          clipboard: createClipboardPort(),
          appearance: createAppearancePort(useAppearance),
          dispatch(message) {
            dispatch(message)
            if (
              message.channel !== 'completion' ||
              message.effect !== loadingLayout
            )
              return
            // A retiring adapter answers in-flight effects with `uncertain` after
            // the core has cleared the old account. Never restore that account here.
            if (
              watch.current !== account ||
              message.outcome.status === 'uncertain'
            )
              return
            if (
              message.outcome.status === 'refused' &&
              (message.outcome.code === 'signed_out' ||
                message.outcome.code === 'forbidden')
            ) {
              loadingLayout = undefined
              return
            }
            loadingLayout = null
            try {
              const saved = window.sessionStorage.getItem(terminalKey)
              if (saved) {
                surface.restoreTerminalViews(saved)
                window.sessionStorage.removeItem(terminalKey)
              }
            } catch {
              // Unavailable storage or an unreadable snapshot leaves the account layout in place.
            }
          },
          // The runtime hears every way its session can move on, the watch's among them.
          account: {
            refresh: watch.refresh,
            onChange: (listener) =>
              shared.onAccountRetired(({ account: next, reason }) =>
                listener({ account: next, previous: account, reason }),
              ),
          },
          retiring: [store],
        })
        return {
          adapter,
          retirement: () => shared.retirement,
          perform(effect) {
            if (loadingLayout === undefined && effect.kind === 'layoutLoad')
              loadingLayout = effect.id
            adapter.perform(effect)
          },
          stop() {
            stopped = true
            stopLayoutStatus()
            stopActivity()
            window.removeEventListener('pagehide', saveTerminalViews)
            unsubscribe()
            adapter.dispose()
            stopFollowing()
            conversation.dispose()
            shared.release()
          },
        }
      }

      async function start(byItself = false) {
        let owners: Owners
        try {
          owners = await build(byItself)
        } catch (error) {
          if (disposed) return
          const refused = accessAfter(error)
          if (refused.code === 'unreachable')
            console.warn('The workbench could not start', error)
          setAccess(refused)
          return
        }
        if (disposed) {
          owners.stop()
          return
        }
        current = owners
        owners.adapter.onRetired((retirement) => {
          if (disposed || current !== owners) return
          current = undefined
          owners.stop()
          // The same account under a new epoch carries on by itself, within the runtime's allowance.
          // Another account did not ask for this workspace, so it is asked first.
          const ended = owners.retirement()
          if (ended?.reopen) void start(true)
          else setAccess(ended ?? retirement)
        })
        for (const effect of waiting.splice(0)) owners.perform(effect)
        // The saved arrangements. A retired adapter has already told the core to forget what it held;
        // the core is not told again.
        surface.arrangement({ type: 'load' })
      }
      void start()

      return {
        perform(effect) {
          if (current) current.perform(effect)
          else waiting.push(effect)
        },
        dispose() {
          disposed = true
          if (surfaceHost.current === surface) {
            surfaceHost.current = undefined
            onSurfaceHostRef.current?.(undefined)
          }
          stopTelling()
          waiting = []
          current?.stop()
          current = undefined
        },
      }
    },
    [projectId, runtime, sideChats],
  )
  if (access?.code === 'signed_out') return <SignIn returnTo="/" />
  if (access)
    return (
      <WorkspaceUnavailable
        access={access}
        loading={false}
        retry={() => {
          asked.current = true
          setAccess(undefined)
        }}
      />
    )
  return (
    <div className="flex h-full min-h-0 flex-col">
      {lost && <WorkspaceNotice {...lost} />}
      <WorkspaceLayoutStatus
        status={layoutStatus}
        recover={(type) => surfaceHost.current?.arrangement({ type })}
      />
      <div className="min-h-0 flex-1">
        <WorkbenchSurface
          key={projectId}
          connect={connect}
          project={{ id: projectId, title: projectTitle }}
          shown={shown}
          companion={companion}
          immersive={immersive}
          focusOnMount={focusOnMount}
        >
          {(feed, parts) => (
            <>
              <sideChats.Hosts />
              <SemanticOverlay feed={feed} parts={parts} />
              {children?.(feed)}
            </>
          )}
        </WorkbenchSurface>
      </div>
    </div>
  )
}
