// SOURCING: chromeless single-panel Ratzilla host over the shared account- and
// workspace-scoped WorkspaceRuntime. Mounts one Rust Panel (`document`, `files`,
// `shell`, `diagnostics`, etc.) via `mount_panel` with zero inner dock tabs,
// splitters, or status bars, preserving keyboard/IME input, pointer geometry,
// SemanticOverlay, IconLayer, undo history, and continuity across region moves.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { CellProbe, loadWasm } from '@/components/terminal/terminal-screen'
import { useAppearance } from '@/lib/appearance'
import { cn } from '@/lib/utils'
import { createAdapter } from '@/lib/workbench/adapter'
import type { Adapter } from '@/lib/workbench/adapter'
import { createAppearancePort } from '@/lib/workbench/appearance/appearance'
import { createDelegationsPort } from '@/lib/workbench/delegations/port'
import { createHistory } from '@/lib/workbench/documents/history'
import { createDocumentsPort } from '@/lib/workbench/documents/port'
import { createRunPort } from '@/lib/workbench/run/port'
import { createStudioRunsPort } from '@/lib/workbench/studio-runs/port'
import { createTablesPort } from '@/lib/workbench/tables/port'
import { createLineagePort } from '@/lib/workbench/lineage/port'
import { createWorkPort } from '@/lib/workbench/work/port'
import { createScmPort } from '@/lib/workbench/scm/port'
import { createSearchPort } from '@/lib/workbench/search/port'
import type { Effect, Inbound } from '@/lib/workbench/wire'
import type { WorkspaceRuntime } from '@/lib/workbench/workspace-runtime'
import type { WorkbenchHandle } from '@/terminal-wasm/theorem_terminal'
import { IconLayer } from './icon-layer'
import { createIconStore } from './icon-layer/store'
import { deliverReducedMotion, languagePortFor } from './mount-wiring'
import { isMac, isPasteChord } from './paste-chord'
import { pointerJson } from './pointer-json'
import { createArtifactsPort, createClipboardPort } from './ports'
import { SemanticOverlay } from './semantic-overlay'
import { settle, typedSince } from './semantic-overlay/mirror'
import type { InputMirror } from './semantic-overlay/mirror'
import type { SemanticsFeed, SurfaceParts } from './workbench'

export type SinglePanelKind =
  | 'document'
  | 'files'
  | 'shell'
  | 'diagnostics'
  | 'search'
  | 'run-output'
  | 'changes'

export type PanelHostEvent =
  | {
      type: 'open'
      targetKind: string
      fallbackKind: string
      state: Record<string, unknown>
      reveal?: { line: number; column: number } | null
    }
  | {
      type: 'reference'
      reference: Record<string, unknown>
    }
  | {
      type: 'switchConversation'
      project: string
      thread: string
    }
  | {
      type: 'tabLabel'
      title: string
      modified: boolean
    }

export interface PanelHostHandle {
  readonly revealFile: (
    workspace: string,
    path: string,
    line?: number,
    column?: number,
  ) => boolean
  readonly setPanel: (kind: SinglePanelKind, stateJson: string) => void
  readonly panelState: () => string | undefined
  readonly panelTabLabel: () => { title: string; modified: boolean } | undefined
  readonly act: (action: string) => string
  readonly focus: () => void
}

/** Optional test/harness override for mounting a single panel without fetching browser WASM. */
export interface PanelMountOverride {
  mount: (args: {
    host: HTMLElement
    kind: SinglePanelKind
    initialStateJson: string
    runtime: WorkspaceRuntime
    continuityKey: string
    onHostEvent: (event: PanelHostEvent) => void
  }) => {
    handle: PanelHostHandle
    dispose: () => void
  }
}

export const PanelMountOverrideContext = createContext<
  PanelMountOverride | undefined
>(undefined)

/**
 * Story seam: the owners a mounted panel talks to, in place of the adapter built over the runtime's
 * services (`createAdapter`). The Rust panel, its input, overlay, focus and continuity stay real;
 * only the answers to its effects come from the factory (the stories' fixture host).
 */
export type PanelAdapterFactory = (args: {
  kind: SinglePanelKind
  runtime: WorkspaceRuntime
  dispatch: (message: Inbound) => void
}) => Adapter

export const PanelAdapterContext = createContext<
  PanelAdapterFactory | undefined
>(undefined)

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

interface PanelSink {
  effect: (json: string) => void
  semantics: (json: string) => void
  icons: (json: string) => void
  hostEvent: (json: string) => void
}

const panelMounts = new WeakMap<
  HTMLElement,
  { handle: Promise<WorkbenchHandle | undefined>; sink: PanelSink }
>()

function mountRatzillaPanel(
  host: HTMLElement,
  kind: SinglePanelKind,
  initialStateJson: string,
) {
  let mounted = panelMounts.get(host)
  if (!mounted) {
    const sink: PanelSink = {
      effect: () => {},
      semantics: () => {},
      icons: () => {},
      hostEvent: () => {},
    }
    const handle = loadWasm().then((wasm) => {
      if (!host.isConnected || !document.getElementById(host.id)) {
        panelMounts.delete(host)
        return undefined
      }
      return wasm.mount_panel(
        host.id,
        kind,
        initialStateJson,
        (json: string) => sink.effect(json),
        (json: string) => sink.semantics(json),
        (json: string) => sink.icons(json),
        (json: string) => sink.hostEvent(json),
      )
    })
    mounted = { handle, sink }
    panelMounts.set(host, mounted)
  }
  return mounted
}

export interface PanelSurfaceProps {
  /** Which Rust panel kind to mount (`document`, `files`, `shell`, `diagnostics`, etc.). */
  kind: SinglePanelKind
  /** Shared account- and workspace-scoped runtime owning every workspace service. */
  runtime: WorkspaceRuntime
  /** Stable continuity key (e.g. module instanceId) surviving region moves. */
  continuityKey: string
  /** Initial serialized panel state JSON when no continuity snapshot is cached. */
  initialStateJson?: string
  /** Accessible label for the panel input field. */
  label: string
  /** Whether the panel is currently visible (pauses Ratzilla frames when hidden). */
  shown?: boolean
  /** Whether to move keyboard focus into the panel on mount. */
  focusOnMount?: boolean
  /** Receives cross-panel intents (`open`, `reference`, `tabLabel`, `switchConversation`). */
  onHostEvent?: (event: PanelHostEvent) => void
  /** Receives the mounted PanelHostHandle once ready, and undefined on dispose. */
  onHost?: (host: PanelHostHandle | undefined) => void
}

/**
 * Chromeless single-panel Ratzilla surface bound to a shared `WorkspaceRuntime`.
 * Multiple `PanelSurface` instances on the same page (for example, `Files`,
 * two split `Editor`s, and a `Terminal`) each mount only their own Rust `Panel`
 * while sharing one `Environment`, `Documents`, `Files`, `Scm`, and `TerminalHost`.
 */
export function PanelSurface({
  kind,
  runtime,
  continuityKey,
  initialStateJson = 'null',
  label,
  shown = true,
  focusOnMount = false,
  onHostEvent,
  onHost,
}: PanelSurfaceProps) {
  const override = useContext(PanelMountOverrideContext)
  const adapterFactory = useContext(PanelAdapterContext)
  const hostId = `wb-panel-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
  const host = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [inputElement, setInputElement] = useState<HTMLTextAreaElement | null>(
    null,
  )
  const [mirror] = useState<{ current: InputMirror | undefined }>(() => ({
    current: undefined,
  }))
  const handle = useRef<WorkbenchHandle>(undefined)
  const [mountedHandle, setMountedHandle] = useState<WorkbenchHandle>()
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const [feed] = useState(createFeed)
  const [icons] = useState(createIconStore)

  const onHostEventRef = useRef(onHostEvent)
  const onHostRef = useRef(onHost)
  const focusOnMountRef = useRef(focusOnMount)
  const initialStateRef = useRef(initialStateJson)
  useEffect(() => {
    onHostEventRef.current = onHostEvent
    onHostRef.current = onHost
    focusOnMountRef.current = focusOnMount
    initialStateRef.current = initialStateJson
  })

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
    const saved = runtime.getPanelContinuity(continuityKey)
    const startState = saved?.stateJson ?? initialStateRef.current

    if (override) {
      const mounted = override.mount({
        host: element,
        kind,
        initialStateJson: startState,
        runtime,
        continuityKey,
        onHostEvent: (event) => onHostEventRef.current?.(event),
      })
      onHostRef.current?.(mounted.handle)
      return () => {
        const snapshot = mounted.handle.panelState()
        if (snapshot) {
          runtime.setPanelContinuity(continuityKey, { stateJson: snapshot })
        }
        onHostRef.current?.(undefined)
        mounted.dispose()
      }
    }

    let disposed = false
    let adapter: Adapter | undefined
    let stopMotion = () => {}
    let unsubscribeEnv = () => {}

    const { handle: mounting, sink } = mountRatzillaPanel(
      element,
      kind,
      startState,
    )
    sink.semantics = (json) => feed.push(json)
    sink.icons = (json) => icons.set(json)
    sink.hostEvent = (json) => {
      try {
        const event = JSON.parse(json) as PanelHostEvent
        onHostEventRef.current?.(event)
      } catch {
        // Ignore malformed event payloads.
      }
    }

    void mounting.then((mounted) => {
      if (disposed || !mounted) return
      handle.current = mounted
      setMountedHandle(mounted)
      icons.set(mounted.icons())
      stopMotion = deliverReducedMotion(mounted)

      const dispatch = (message: Inbound) => {
        if (!disposed) mounted.dispatch(JSON.stringify(message))
      }

      if (adapterFactory) {
        // The factory's host announces its own workspace and capabilities.
        adapter = adapterFactory({ kind, runtime, dispatch })
        sink.effect = (json) => adapter?.perform(JSON.parse(json) as Effect)
      } else {
        const {
          environment,
          files,
          documents: documentOwner,
          scm,
          language,
          runner,
          search,
          delegations,
          terminalHost,
          layout,
          watch,
          store,
          projectId,
          createTerminalSession,
        } = runtime

        const documents = createDocumentsPort({
          documents: documentOwner,
          files,
          history: (flush) => createHistory(environment, { flush }),
        })

        adapter = createAdapter({
          environment,
          files,
          terminal: { create: createTerminalSession, host: terminalHost },
          layout,
          documents,
          scm: createScmPort(scm),
          language: languagePortFor(language, documents),
          run: createRunPort(runner),
          studio: createStudioRunsPort(environment),
          tables: createTablesPort(environment),
          lineage: createLineagePort(environment),
          work: createWorkPort(environment),
          search: createSearchPort(search),
          artifacts: createArtifactsPort(projectId),
          delegations: createDelegationsPort(delegations),
          clipboard: createClipboardPort(),
          appearance: createAppearancePort(useAppearance),
          dispatch,
          account: watch,
          retiring: [store],
        })
        sink.effect = (json) => adapter?.perform(JSON.parse(json) as Effect)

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
        unsubscribeEnv = environment.subscribe(announce)
      }

      const hostHandle: PanelHostHandle = {
        revealFile: (workspace, path, line, column) =>
          !disposed && mounted.reveal_file(workspace, path, line, column),
        setPanel: (nextKind, nextStateJson) => {
          if (!disposed) mounted.set_panel(nextKind, nextStateJson)
        },
        panelState: () => (disposed ? undefined : mounted.panel_state()),
        panelTabLabel: () => {
          if (disposed) return undefined
          const raw = mounted.panel_tab_label()
          if (!raw) return undefined
          try {
            return JSON.parse(raw) as { title: string; modified: boolean }
          } catch {
            return undefined
          }
        },
        act: (action) =>
          disposed
            ? JSON.stringify({
                outcome: 'refused',
                code: 'unavailable',
                reason: 'Panel is disposed.',
              })
            : mounted.act(action, undefined),
        focus: () => input.current?.focus({ preventScroll: true }),
      }
      onHostRef.current?.(hostHandle)

      if (focusOnMountRef.current) {
        const active = document.activeElement
        const typing =
          active instanceof HTMLElement &&
          active !== input.current &&
          (active.isContentEditable ||
            ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName))
        if (!typing) input.current?.focus({ preventScroll: true })
      }
    })

    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      handle.current?.pointer(pointerJson('wheel', event))
    }
    element.addEventListener('wheel', wheel, { passive: false })

    return () => {
      disposed = true
      const current = handle.current
      if (current) {
        const snapshot = current.panel_state()
        if (snapshot) {
          try {
            const parsed = JSON.parse(snapshot) as Record<string, unknown>
            runtime.setPanelContinuity(continuityKey, {
              stateJson: snapshot,
              ...(typeof parsed.selected === 'string'
                ? { filePath: parsed.selected }
                : typeof parsed.path === 'string' && parsed.path
                  ? { filePath: parsed.path }
                  : {}),
              ...(typeof parsed.session === 'string'
                ? {
                    terminalSessionId: parsed.session,
                    terminalBackend:
                      parsed.backend === 'herdr' ? 'herdr' : 'native',
                  }
                : {}),
            })
          } catch {
            runtime.setPanelContinuity(continuityKey, { stateJson: snapshot })
          }
        }
        // Detach-only teardown while adapter sink is still live so host receives
        // documentClose / terminalDetach without destroying PTYs or drafts.
        current.teardown_panel()
        current.set_visible(false)
      }
      onHostRef.current?.(undefined)
      sink.effect = () => {}
      sink.icons = () => {}
      sink.hostEvent = () => {}
      stopMotion()
      unsubscribeEnv()
      element.removeEventListener('wheel', wheel)
      adapter?.dispose()
      handle.current = undefined
      setMountedHandle(undefined)
    }
  }, [kind, runtime, continuityKey, override, adapterFactory, feed, icons])

  useEffect(() => {
    mountedHandle?.set_visible(shown)
  }, [mountedHandle, shown])

  const parts: SurfaceParts = {
    handle: mountedHandle,
    root,
    input: inputElement,
    mirror,
  }

  const isShell = kind === 'shell'

  return (
    <div
      ref={setRoot}
      data-terminal-type=""
      data-ratzilla-panel={kind}
      data-panel-continuity-key={continuityKey}
      className={cn(
        'relative flex h-full min-h-0 w-full flex-1 flex-col focus-within:ring-1 focus-within:ring-inset focus-within:ring-term-sage/50',
        isShell ? 'bg-term pt-3.5 ps-3.5 pe-2.5 pb-2' : 'bg-sheet',
      )}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault()
          input.current?.focus({ preventScroll: true })
        }
      }}
      onKeyDown={(event) => {
        if (
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229
        )
          return
        if (isPasteChord(event.nativeEvent, isMac(navigator))) return
        if (handle.current?.key(event.nativeEvent)) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
    >
      <div className="relative flex min-h-0 w-full flex-1 flex-col">
        <CellProbe />
        <div
          ref={host}
          id={hostId}
          aria-hidden="true"
          data-terminal-grid=""
          data-base-ui-swipe-ignore=""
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
        <IconLayer store={icons} handle={mountedHandle} />
        {!override && <SemanticOverlay feed={feed} parts={parts} />}
      </div>
      <textarea
        ref={(element) => {
          input.current = element
          setInputElement(element)
        }}
        name={`workbench-panel-${kind}-input`}
        aria-label={`${label} input`}
        data-label={`${label} input`}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        rows={1}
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
          if (
            event.nativeEvent instanceof InputEvent &&
            event.nativeEvent.inputType.startsWith('history')
          ) {
            settle(field, mirror.current)
            return
          }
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
    </div>
  )
}
