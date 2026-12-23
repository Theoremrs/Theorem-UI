// Shared React Flow canvas host (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0
// C-01, C-02, C-03, C-04, C-05, C-06, C-07, C-11; CAN-008, CAN-051).
//
// Single operational host consumed by BOTH Spaces (`src/components/canvas/canvas.tsx`)
// and Program Canvas (`src/components/program/program-canvas.tsx`) as well as
// standalone canvas previews. Always bound explicitly to (canvasId, canvasViewId) —
// never a singleton canvas or global view state. Applies Modern Web Guidance
// toolbar semantics (`role="toolbar"`, `focusgroup="toolbar wrap"` with progressive
// roving-tabindex fallback, `aria-pressed` only on toggles, outside `role="status"`).
import {
  Background,
  BackgroundVariant,
  Controls,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react'
import type {
  ConnectionLineType,
  ConnectionMode,
  Edge,
  EdgeTypes,
  FitViewOptions,
  IsValidConnection,
  Node,
  NodeTypes,
  OnBeforeDelete,
  OnConnect,
  OnConnectEnd,
  OnConnectStart,
  OnEdgesChange,
  OnMoveEnd,
  OnMoveStart,
  OnNodeDrag,
  OnNodesChange,
  OnReconnect,
  OnSelectionChangeFunc,
  ReactFlowProps,
  Viewport,
} from '@xyflow/react'
import { useTheme } from 'next-themes'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type {
  DragEvent as ReactDragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  RefObject,
} from 'react'
import {
  readPersistedViewport,
  startCanvasViewportOwner,
  useScopedCanvasViews,
} from '@/lib/canvas/scoped-views'
import type { CanvasLod, SavedCanvasSummary } from '@/lib/canvas/scoped-views'
import { cn } from '@/lib/utils'

const SharedCanvasProviderContext = createContext(false)

/**
 * Outer provider wrapper for routes (`Canvas`, `ProgramCanvas`) whose own surface
 * component calls `useReactFlow()`, `useNodesInitialized()`, or `useStore()` above
 * `<SharedCanvasHost>`. Prevents nested duplicate `<ReactFlowProvider>` instances.
 */
export function SharedCanvasProvider({ children }: { children: ReactNode }) {
  const alreadyProvided = useContext(SharedCanvasProviderContext)
  if (alreadyProvided) {
    return <>{children}</>
  }
  return <OwnedCanvasProvider>{children}</OwnedCanvasProvider>
}

function OwnedCanvasProvider({ children }: { children: ReactNode }) {
  const owner = useScopedCanvasViews((state) => state.owner)
  const epoch = useScopedCanvasViews((state) => state.epoch)
  useEffect(() => {
    void startCanvasViewportOwner()
  }, [])

  if (owner === undefined) return null
  return (
    <SharedCanvasProviderContext.Provider value={true}>
      <ReactFlowProvider key={epoch}>{children}</ReactFlowProvider>
    </SharedCanvasProviderContext.Provider>
  )
}

export type CanvasEdgeSemantics = {
  proposed?: boolean
  userColor?: string
  defaultColor?: string
}

/**
 * C-07 visual edge grammar:
 * - Proposed edges are dotted; committed edges are solid.
 * - User-authored edge colors always take precedence over shape defaults.
 */
export function styleForCanvasEdge(semantics: CanvasEdgeSemantics): {
  stroke: string
  strokeDasharray?: string
  strokeWidth: number
} {
  return {
    stroke:
      semantics.userColor ??
      semantics.defaultColor ??
      'var(--line-control, var(--line-separator, #64748b))',
    strokeDasharray: semantics.proposed ? '6 4' : undefined,
    strokeWidth: semantics.proposed ? 1.75 : 2,
  }
}

/**
 * C-02 editor focus handoff: returns true when focus sits inside an embedded
 * Editor.js block, CodeMirror editor, Milkdown editor, textarea, or text input
 * so graph keyboard shortcuts and wheel panning yield to the editor.
 */
export function isEditableFocusTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return Boolean(
    target.closest(
      '[contenteditable="true"], .ce-block, .codex-editor, .cm-editor, .ProseMirror, .milkdown',
    ),
  )
}

export type CanvasOutlineNode = {
  id: string
  label: string
  kind: string
  status?: string
  ports?: string[]
}

export type SharedCanvasHostProps<
  TNode extends Node = Node,
  TEdge extends Edge = Edge,
> = {
  /** Stable saved canvas identity (e.g. `space:canvas:...` or `program:...`). */
  canvasId: string
  /** Unique mounted view identity so two open views of one canvas isolate viewport/selection/focus. */
  canvasViewId: string
  title: string
  nodes: TNode[]
  edges: TEdge[]
  nodeTypes?: NodeTypes
  edgeTypes?: EdgeTypes
  onNodesChange?: OnNodesChange<TNode>
  onEdgesChange?: OnEdgesChange<TEdge>
  onConnect?: OnConnect
  onConnectStart?: OnConnectStart
  onConnectEnd?: OnConnectEnd
  onReconnect?: OnReconnect<TEdge>
  onReconnectStart?: ReactFlowProps<TNode, TEdge>['onReconnectStart']
  onReconnectEnd?: ReactFlowProps<TNode, TEdge>['onReconnectEnd']
  isValidConnection?: IsValidConnection<TEdge>
  connectionMode?: ConnectionMode
  connectionLineType?: ConnectionLineType
  onBeforeDelete?: OnBeforeDelete<TNode, TEdge>
  onNodeDragStart?: OnNodeDrag<TNode>
  onNodeDrag?: OnNodeDrag<TNode>
  onNodeDragStop?: OnNodeDrag<TNode>
  onNodeDoubleClick?: (event: ReactMouseEvent, node: TNode) => void
  onEdgeDoubleClick?: (event: ReactMouseEvent, edge: TEdge) => void
  onPaneClick?: (event: ReactMouseEvent) => void
  onDoubleClick?: (event: ReactMouseEvent<HTMLDivElement>) => void
  onNodeContextMenu?: (event: ReactMouseEvent, node: TNode) => void
  onPaneContextMenu?: (event: ReactMouseEvent | MouseEvent) => void
  onSelectionContextMenu?: (event: ReactMouseEvent, nodes: TNode[]) => void
  onSelectionChange?: OnSelectionChangeFunc<TNode, TEdge>
  onMoveStart?: OnMoveStart
  onMoveEnd?: OnMoveEnd
  fitView?: boolean
  fitViewOptions?: FitViewOptions<TNode>
  minZoom?: number
  maxZoom?: number
  zoomOnDoubleClick?: boolean
  onlyRenderVisibleElements?: boolean
  panOnScroll?: boolean
  /**
   * React Flow's own gestures. A surface that draws the canvas through its own camera
   * (a tilted ground, components/patch) takes them over and turns these off.
   */
  panOnDrag?: boolean
  zoomOnScroll?: boolean
  zoomOnPinch?: boolean
  nodesDraggable?: boolean
  nodesConnectable?: boolean
  selectionKeyCode?: string | null
  /** Accessible outline items; derived automatically from `nodes` if omitted. */
  outlineNodes?: CanvasOutlineNode[]
  /** Optional multi-canvas switcher data for C-10 lifecycle controls. */
  canvases?: readonly SavedCanvasSummary[]
  onSelectCanvas?: (canvasId: string) => void
  onCreateCanvas?: () => void
  onDuplicateCanvas?: () => void
  onArchiveCanvas?: () => void
  colorMode?: 'light' | 'dark' | 'system'
  /**
   * Show the built-in top host header bar (`true` by default for standalone hosts).
   * Full-screen routes (`Canvas`, `ProgramCanvas`) that supply their own floating
   * canvas panels set `showHeader={false}` and still keep a quiet floating
   * accessible Outline toggle & status live region.
   */
  showHeader?: boolean
  /**
   * When `showHeader` is `false`, render the small floating top-left LOD/Outline pill
   * (`true` by default). Set `false` when the parent dock already exposes Accessible Outline.
   */
  showFloatingOutlineToggle?: boolean
  /** Custom `<Background>` slot; pass `null` to omit, omit prop for default fine dot grid. */
  background?: ReactNode | null
  /** Custom `<Controls>` slot; pass `null` to omit, omit prop for default `<Controls>`. */
  controls?: ReactNode | null
  /** Extra classes for the outer section (always includes `theorem-canvas`). */
  className?: string
  /** Optional ref bound to the outer canvas section element. */
  wrapperRef?: RefObject<HTMLElement | null>
  /** Consumer keyboard handler composed after editor-focus handoff. */
  onKeyDown?: (event: ReactKeyboardEvent<HTMLElement>) => void
  onDragOver?: (event: ReactDragEvent<HTMLElement>) => void
  onDrop?: (event: ReactDragEvent<HTMLElement>) => void
  /** Rendered outside `<ReactFlow>` inside the section wrapper (e.g. hidden pickers/portals). */
  afterFlow?: ReactNode
  children?: ReactNode
  renderContextInfo?: (lod: CanvasLod) => ReactNode
}

function useToolbarRovingFallback(
  toolbarRef: React.RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    const bar = toolbarRef.current
    if (!bar || typeof HTMLElement === 'undefined') return
    if ('focusGroup' in HTMLElement.prototype) return

    const getItems = () =>
      Array.from(
        bar.querySelectorAll<HTMLButtonElement>('button[type="button"]'),
      )

    const items = getItems()
    items.forEach((btn, idx) => {
      btn.tabIndex = idx === 0 ? 0 : -1
    })

    const onFocusIn = (event: FocusEvent) => {
      const current = getItems()
      const target = event.target as HTMLButtonElement | null
      if (target && current.includes(target)) {
        current.forEach((btn) => {
          btn.tabIndex = btn === target ? 0 : -1
        })
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const current = getItems()
      const idx = current.indexOf(document.activeElement as HTMLButtonElement)
      if (idx === -1) return
      const rtl = getComputedStyle(bar).direction === 'rtl'
      const stepMap: Record<string, number> = {
        ArrowRight: rtl ? -1 : 1,
        ArrowLeft: rtl ? 1 : -1,
      }
      if (event.key === 'Home') {
        event.preventDefault()
        current[0]?.focus()
      } else if (event.key === 'End') {
        event.preventDefault()
        current[current.length - 1]?.focus()
      } else if (event.key in stepMap) {
        event.preventDefault()
        const delta = stepMap[event.key] ?? 0
        const next = (idx + delta + current.length) % current.length
        current[next]?.focus()
      }
    }

    bar.addEventListener('focusin', onFocusIn)
    bar.addEventListener('keydown', onKeyDown)
    return () => {
      bar.removeEventListener('focusin', onFocusIn)
      bar.removeEventListener('keydown', onKeyDown)
    }
  }, [toolbarRef])
}

function SharedCanvasInner<TNode extends Node, TEdge extends Edge>({
  canvasId,
  canvasViewId,
  title,
  nodes,
  edges,
  nodeTypes,
  edgeTypes,
  onNodesChange,
  onEdgesChange,
  onConnect,
  onConnectStart,
  onConnectEnd,
  onReconnect,
  onReconnectStart,
  onReconnectEnd,
  isValidConnection,
  connectionMode,
  connectionLineType,
  onBeforeDelete,
  onNodeDragStart,
  onNodeDrag,
  onNodeDragStop,
  onNodeDoubleClick,
  onEdgeDoubleClick,
  onPaneClick,
  onDoubleClick,
  onNodeContextMenu,
  onPaneContextMenu,
  onSelectionContextMenu,
  onSelectionChange,
  onMoveStart,
  onMoveEnd,
  fitView,
  fitViewOptions,
  minZoom = 0.1,
  maxZoom = 2,
  zoomOnDoubleClick = false,
  onlyRenderVisibleElements,
  panOnScroll = false,
  panOnDrag,
  zoomOnScroll,
  zoomOnPinch,
  nodesDraggable,
  nodesConnectable,
  selectionKeyCode,
  outlineNodes,
  canvases,
  onSelectCanvas,
  onCreateCanvas,
  onDuplicateCanvas,
  onArchiveCanvas,
  colorMode,
  showHeader = true,
  showFloatingOutlineToggle = true,
  background,
  controls,
  className,
  wrapperRef,
  onKeyDown,
  onDragOver,
  onDrop,
  afterFlow,
  children,
  renderContextInfo,
}: SharedCanvasHostProps<TNode, TEdge>) {
  const regionId = useId()
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const [statusMessage, setStatusMessage] = useState('')
  const flow = useReactFlow<TNode, TEdge>()
  const { resolvedTheme } = useTheme()

  useToolbarRovingFallback(toolbarRef)

  const openView = useScopedCanvasViews((s) => s.openView)
  const closeView = useScopedCanvasViews((s) => s.closeView)
  const setViewport = useScopedCanvasViews((s) => s.setViewport)
  const setSelection = useScopedCanvasViews((s) => s.setSelection)
  const setFocusedNode = useScopedCanvasViews((s) => s.setFocusedNode)
  const setActiveEditorNode = useScopedCanvasViews((s) => s.setActiveEditorNode)
  const setOutlineMode = useScopedCanvasViews((s) => s.setOutlineMode)
  const owner = useScopedCanvasViews((s) => s.owner)
  const epoch = useScopedCanvasViews((s) => s.epoch)
  const viewState = useScopedCanvasViews((s) => s.views[canvasViewId])

  // Read any persisted viewport synchronously on initial render so `<ReactFlow defaultViewport>`
  // and `fitView` never hit a mount-order race before `openView` lands.
  const initialPersistedViewport = useMemo(
    () => {
      const view = useScopedCanvasViews.getState().views[canvasViewId]
      return view?.hasViewport && view.canvasId === canvasId
        ? view.viewport
        : readPersistedViewport(canvasId, canvasViewId, owner)
    },
    [canvasId, canvasViewId, owner],
  )

  useLayoutEffect(() => {
    openView(canvasViewId, canvasId, initialPersistedViewport)
    return () => {
      closeView(canvasViewId, epoch)
    }
  }, [canvasId, canvasViewId, closeView, epoch, initialPersistedViewport, openView])

  const lod: CanvasLod = viewState?.lod ?? 'interactive'
  const outlineMode = viewState?.outlineMode ?? false
  const selectedIds = viewState?.selection ?? []
  const effectiveColorMode: 'light' | 'dark' | 'system' =
    colorMode ?? (resolvedTheme === 'dark' ? 'dark' : resolvedTheme === 'light' ? 'light' : 'system')

  const handleMoveEnd: OnMoveEnd = useCallback(
    (event, viewport: Viewport) => {
      if (epoch !== useScopedCanvasViews.getState().epoch) return
      setViewport(canvasViewId, viewport, epoch)
      onMoveEnd?.(event, viewport)
    },
    [canvasViewId, epoch, onMoveEnd, setViewport],
  )

  const handleSelectionChange: OnSelectionChangeFunc<TNode, TEdge> = useCallback(
    (params) => {
      setSelection(
        canvasViewId,
        params.nodes.map((node) => node.id),
      )
      onSelectionChange?.(params)
    },
    [canvasViewId, onSelectionChange, setSelection],
  )

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      onKeyDown?.(event)
      if (event.defaultPrevented) return
      if (isEditableFocusTarget(event.target)) {
        // Focused text/code editors keep their own keyboard events (C-02).
        return
      }
      if (event.key === 'Escape' && selectedIds.length > 0) {
        setSelection(canvasViewId, [])
        setFocusedNode(canvasViewId, null)
        setStatusMessage('Selection cleared')
      }
    },
    [canvasViewId, onKeyDown, selectedIds.length, setFocusedNode, setSelection],
  )

  const handleFitView = useCallback(() => {
    void flow.fitView(fitViewOptions ?? { padding: 0.16, maxZoom: 1 })
    setStatusMessage(`Fitted view for ${title}`)
  }, [fitViewOptions, flow, title])

  const handleToggleOutline = useCallback(() => {
    const next = !outlineMode
    setOutlineMode(canvasViewId, next)
    setStatusMessage(
      next
        ? 'Switched to accessible outline view'
        : 'Switched to spatial canvas view',
    )
  }, [canvasViewId, outlineMode, setOutlineMode])

  const derivedOutline: CanvasOutlineNode[] =
    outlineNodes ??
    nodes.map((node) => {
      const data = node.data as Record<string, unknown> | undefined
      const nestedNode = data?.node as Record<string, unknown> | undefined
      const label =
        typeof data?.label === 'string'
          ? data.label
          : typeof nestedNode?.id === 'string'
            ? nestedNode.id
            : node.id
      const kind =
        typeof nestedNode?.kind === 'string'
          ? nestedNode.kind
          : (node.type ?? 'node')
      const status =
        typeof data?.status === 'string'
          ? data.status
          : typeof data?.liveness === 'string'
            ? data.liveness
            : undefined
      return { id: node.id, label, kind, status }
    })

  // Opening the scoped view installs a default viewport before React Flow
  // measures the nodes. Only a restored or completed viewport can skip fit.
  const effectiveDefaultViewport = viewState?.hasViewport
    ? viewState.viewport
    : initialPersistedViewport
  const effectiveFitView = fitView ?? !effectiveDefaultViewport

  return (
    <section
      ref={wrapperRef}
      data-slot="shared-canvas-host"
      data-canvas-id={canvasId}
      data-canvas-view-id={canvasViewId}
      data-canvas-lod={lod}
      className={cn('theorem-canvas flex h-full w-full flex-col', className)}
      aria-label={`Canvas: ${title}`}
      onKeyDown={handleKeyDown}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onFocusCapture={(event) => {
        if (isEditableFocusTarget(event.target)) {
          const nodeEl = event.target.closest('[data-id]')
          setActiveEditorNode(
            canvasViewId,
            nodeEl?.getAttribute('data-id') ?? '__editor__',
          )
        }
      }}
      onBlurCapture={() => {
        setActiveEditorNode(canvasViewId, null)
      }}
    >
      {showHeader && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator bg-raised/90 px-3 py-1.5 text-xs text-ink">
          <div className="flex items-center gap-2">
            <span className="font-medium text-ink">{title}</span>
            <span className="rounded bg-artifact px-1.5 py-0.5 text-[11px] text-ink-muted">
              LOD: {lod}
            </span>
            {canvases && canvases.length > 0 && onSelectCanvas && (
              <label className="flex items-center gap-1">
                <span className="sr-only">Switch saved canvas</span>
                <select
                  aria-label="Switch saved canvas"
                  value={canvasId}
                  onChange={(e) => onSelectCanvas(e.target.value)}
                  className="rounded border border-separator bg-artifact px-1.5 py-0.5 text-xs text-ink"
                >
                  {canvases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                      {c.archived ? ' (Archived)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {/* Modern Web Guidance toolbar: role="toolbar", focusgroup="toolbar wrap", aria-pressed only on toggles */}
          <div
            ref={toolbarRef}
            role="toolbar"
            {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
            aria-label={`${title} canvas controls`}
            aria-controls={regionId}
            className="flex items-center gap-1"
          >
            <div
              role="group"
              aria-label="View mode"
              className="flex items-center gap-1"
            >
              <button
                type="button"
                aria-pressed={outlineMode}
                onClick={handleToggleOutline}
                className="min-h-6 min-w-6 rounded px-2 py-0.5 text-xs text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus aria-pressed:bg-selected"
              >
                Outline
              </button>
              <button
                type="button"
                onClick={handleFitView}
                className="min-h-6 min-w-6 rounded px-2 py-0.5 text-xs text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                Fit view
              </button>
            </div>
            {(onCreateCanvas || onDuplicateCanvas || onArchiveCanvas) && (
              <>
                <span
                  role="separator"
                  aria-orientation="vertical"
                  className="mx-1 h-4 border-l border-separator"
                />
                <div
                  role="group"
                  aria-label="Canvas lifecycle"
                  className="flex items-center gap-1"
                >
                  {onCreateCanvas && (
                    <button
                      type="button"
                      onClick={() => {
                        onCreateCanvas()
                        setStatusMessage('Created new canvas')
                      }}
                      className="min-h-6 min-w-6 rounded px-2 py-0.5 text-xs text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                    >
                      New canvas
                    </button>
                  )}
                  {onDuplicateCanvas && (
                    <button
                      type="button"
                      onClick={() => {
                        onDuplicateCanvas()
                        setStatusMessage(`Duplicated ${title}`)
                      }}
                      className="min-h-6 min-w-6 rounded px-2 py-0.5 text-xs text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                    >
                      Duplicate
                    </button>
                  )}
                  {onArchiveCanvas && (
                    <button
                      type="button"
                      onClick={() => {
                        onArchiveCanvas()
                        setStatusMessage(`Archived ${title}`)
                      }}
                      className="min-h-6 min-w-6 rounded px-2 py-0.5 text-xs text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                    >
                      Archive
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Live region stays outside role="toolbar" per Modern Web Guidance */}
      <p role="status" className="sr-only">
        {statusMessage}
      </p>

      {renderContextInfo?.(lod)}

      <div id={regionId} className="relative min-h-0 flex-1">
        {outlineMode ? (
          <div
            role="region"
            aria-label={`${title} accessible outline`}
            className="h-full overflow-auto bg-sheet p-4 text-ink"
          >
            {!showHeader && (
              <div className="mb-3 flex items-center justify-between border-b border-separator pb-2 text-xs">
                <span className="font-medium text-ink">
                  {title} · Accessible Outline ({derivedOutline.length})
                </span>
                <button
                  type="button"
                  aria-pressed={true}
                  onClick={handleToggleOutline}
                  className="rounded border border-separator bg-raised px-2 py-1 text-xs text-ink hover:bg-hover"
                >
                  Back to spatial canvas
                </button>
              </div>
            )}
            <ul className="space-y-1.5" role="list">
              {derivedOutline.map((item) => {
                const isSelected = selectedIds.includes(item.id)
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => {
                        setSelection(canvasViewId, [item.id])
                        setFocusedNode(canvasViewId, item.id)
                        setStatusMessage(`Selected ${item.label}`)
                      }}
                      className={cn(
                        'flex w-full items-center justify-between rounded-md border border-separator px-3 py-2 text-left text-xs text-ink transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                        isSelected ? 'bg-selected' : 'bg-raised',
                      )}
                    >
                      <span>
                        <strong>{item.label}</strong>{' '}
                        <span className="text-ink-muted">({item.kind})</span>
                      </span>
                      <span className="flex items-center gap-2">
                        {item.ports && item.ports.length > 0 && (
                          <span className="text-ink-muted">
                            Ports: {item.ports.join(', ')}
                          </span>
                        )}
                        {item.status && (
                          <span className="rounded border border-separator bg-artifact px-1.5 py-0.5 text-[11px] text-ink-muted">
                            {item.status}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {edges.length > 0 && (
              <div className="mt-4">
                <h3 className="mb-1 text-xs font-medium text-ink">
                  Connections ({edges.length})
                </h3>
                <ul className="space-y-1 text-xs text-ink-muted">
                  {edges.map((edge) => (
                    <li key={edge.id}>
                      {edge.source} → {edge.target}
                      {edge.label ? ` (${String(edge.label)})` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <ReactFlow<TNode, TEdge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onConnectStart={onConnectStart}
            onConnectEnd={onConnectEnd}
            onReconnect={onReconnect}
            onReconnectStart={onReconnectStart}
            onReconnectEnd={onReconnectEnd}
            isValidConnection={isValidConnection}
            connectionMode={connectionMode}
            connectionLineType={connectionLineType}
            onBeforeDelete={onBeforeDelete}
            onNodeDragStart={onNodeDragStart}
            onNodeDrag={onNodeDrag}
            onNodeDragStop={onNodeDragStop}
            onNodeDoubleClick={onNodeDoubleClick}
            onEdgeDoubleClick={onEdgeDoubleClick}
            onPaneClick={onPaneClick}
            onDoubleClick={onDoubleClick}
            onNodeContextMenu={onNodeContextMenu}
            onPaneContextMenu={onPaneContextMenu}
            onSelectionContextMenu={onSelectionContextMenu}
            onSelectionChange={handleSelectionChange}
            onMoveStart={onMoveStart}
            onMoveEnd={handleMoveEnd}
            defaultViewport={effectiveDefaultViewport}
            fitView={effectiveFitView}
            fitViewOptions={fitViewOptions}
            minZoom={minZoom}
            maxZoom={maxZoom}
            zoomOnDoubleClick={zoomOnDoubleClick}
            onlyRenderVisibleElements={onlyRenderVisibleElements}
            colorMode={effectiveColorMode}
            panOnScroll={panOnScroll && !viewState?.activeEditorNodeId}
            panOnDrag={panOnDrag}
            zoomOnScroll={zoomOnScroll}
            zoomOnPinch={zoomOnPinch}
            nodesDraggable={nodesDraggable}
            nodesConnectable={nodesConnectable}
            {...(selectionKeyCode !== undefined ? { selectionKeyCode } : {})}
            proOptions={{ hideAttribution: true }}
          >
            {background === undefined ? (
              <Background
                variant={BackgroundVariant.Dots}
                gap={20}
                size={1.25}
              />
            ) : (
              background
            )}
            {controls === undefined ? (
              <Controls showInteractive={false} />
            ) : (
              controls
            )}
            {!showHeader && showFloatingOutlineToggle && (
              <Panel
                position="top-left"
                className="flex items-center gap-1"
              >
                <div
                  ref={toolbarRef}
                  role="toolbar"
                  {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
                  aria-label={`${title} host controls`}
                  aria-controls={regionId}
                  className="flex items-center gap-1 rounded-md border border-separator bg-raised/90 px-1.5 py-1 text-[11px] text-ink-muted backdrop-blur-xs"
                >
                  <span className="px-1 font-mono text-[10px] text-ink-faint">
                    {lod}
                  </span>
                  <button
                    type="button"
                    aria-pressed={outlineMode}
                    onClick={handleToggleOutline}
                    className="rounded px-1.5 py-0.5 text-[11px] text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    Outline
                  </button>
                </div>
              </Panel>
            )}
            {children}
          </ReactFlow>
        )}
      </div>
      {afterFlow}
    </section>
  )
}

export function SharedCanvasHost<
  TNode extends Node = Node,
  TEdge extends Edge = Edge,
>(props: SharedCanvasHostProps<TNode, TEdge>) {
  const alreadyProvided = useContext(SharedCanvasProviderContext)
  if (alreadyProvided) {
    return <SharedCanvasInner {...props} />
  }
  return (
    <SharedCanvasProvider>
      <SharedCanvasInner {...props} />
    </SharedCanvasProvider>
  )
}
