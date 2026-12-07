// Shared React Flow canvas host (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0
// C-01, C-02, C-03, C-04, C-05, C-06, C-07, C-11; CAN-008, CAN-051).
//
// Reusable host bound explicitly to (canvasId, canvasViewId) — never a singleton
// canvas or global view state. Applies Modern Web Guidance toolbar semantics
// (`role="toolbar"`, `focusgroup="toolbar wrap"` with progressive roving-tabindex
// fallback, `aria-pressed` only on toggles, outside `role="status"` live region).
import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react'
import type {
  Edge,
  EdgeTypes,
  Node,
  NodeTypes,
  OnConnect,
  OnEdgesChange,
  OnNodesChange,
  Viewport,
} from '@xyflow/react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import {
  useScopedCanvasViews,
  type CanvasLod,
  type SavedCanvasSummary,
} from '@/lib/canvas/scoped-views'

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
    stroke: semantics.userColor ?? semantics.defaultColor ?? 'var(--color-border-strong, #64748b)',
    strokeDasharray: semantics.proposed ? '6 4' : undefined,
    strokeWidth: semantics.proposed ? 1.75 : 2,
  }
}

/**
 * C-02 editor focus handoff: returns true when focus sits inside an embedded
 * Editor.js block, CodeMirror editor, textarea, or text input so graph keyboard
 * shortcuts and wheel panning yield to the editor.
 */
export function isEditableFocusTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return Boolean(
    target.closest('[contenteditable="true"], .ce-block, .codex-editor, .cm-editor, .ProseMirror'),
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
  outlineNodes?: CanvasOutlineNode[]
  /** Optional multi-canvas switcher data for C-10 lifecycle controls. */
  canvases?: readonly SavedCanvasSummary[]
  onSelectCanvas?: (canvasId: string) => void
  onCreateCanvas?: () => void
  onDuplicateCanvas?: () => void
  onArchiveCanvas?: () => void
  colorMode?: 'light' | 'dark' | 'system'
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
      Array.from(bar.querySelectorAll<HTMLButtonElement>('button[type="button"]'))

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
  outlineNodes,
  canvases,
  onSelectCanvas,
  onCreateCanvas,
  onDuplicateCanvas,
  onArchiveCanvas,
  colorMode = 'system',
  children,
  renderContextInfo,
}: SharedCanvasHostProps<TNode, TEdge>) {
  const regionId = useId()
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const [statusMessage, setStatusMessage] = useState('')
  const flow = useReactFlow<TNode, TEdge>()

  useToolbarRovingFallback(toolbarRef)

  const openView = useScopedCanvasViews((s) => s.openView)
  const closeView = useScopedCanvasViews((s) => s.closeView)
  const setViewport = useScopedCanvasViews((s) => s.setViewport)
  const setSelection = useScopedCanvasViews((s) => s.setSelection)
  const setFocusedNode = useScopedCanvasViews((s) => s.setFocusedNode)
  const setActiveEditorNode = useScopedCanvasViews((s) => s.setActiveEditorNode)
  const setOutlineMode = useScopedCanvasViews((s) => s.setOutlineMode)
  const viewState = useScopedCanvasViews((s) => s.views[canvasViewId])

  useEffect(() => {
    openView(canvasViewId, canvasId)
    return () => {
      closeView(canvasViewId)
    }
  }, [canvasId, canvasViewId, openView, closeView])

  const lod: CanvasLod = viewState?.lod ?? 'interactive'
  const outlineMode = viewState?.outlineMode ?? false
  const selectedIds = viewState?.selection ?? []

  const handleMoveEnd = useCallback(
    (_event: unknown, viewport: Viewport) => {
      setViewport(canvasViewId, viewport)
    },
    [canvasViewId, setViewport],
  )

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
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
    [canvasViewId, selectedIds.length, setFocusedNode, setSelection],
  )

  const handleFitView = useCallback(() => {
    void flow.fitView({ padding: 0.16, maxZoom: 1 })
    setStatusMessage(`Fitted view for ${title}`)
  }, [flow, title])

  const handleToggleOutline = useCallback(() => {
    const next = !outlineMode
    setOutlineMode(canvasViewId, next)
    setStatusMessage(next ? 'Switched to accessible outline view' : 'Switched to spatial canvas view')
  }, [canvasViewId, outlineMode, setOutlineMode])

  const derivedOutline: CanvasOutlineNode[] =
    outlineNodes ??
    nodes.map((node) => ({
      id: node.id,
      label:
        typeof (node.data as Record<string, unknown> | undefined)?.label === 'string'
          ? ((node.data as Record<string, unknown>).label as string)
          : node.id,
      kind: node.type ?? 'node',
      status:
        typeof (node.data as Record<string, unknown> | undefined)?.status === 'string'
          ? ((node.data as Record<string, unknown>).status as string)
          : undefined,
    }))

  return (
    <section
      data-slot="shared-canvas-host"
      data-canvas-id={canvasId}
      data-canvas-view-id={canvasViewId}
      data-canvas-lod={lod}
      className="flex h-full w-full flex-col"
      aria-label={`Canvas: ${title}`}
      onKeyDown={handleKeyDown}
      onFocusCapture={(event) => {
        if (isEditableFocusTarget(event.target)) {
          const nodeEl = (event.target as HTMLElement).closest('[data-id]')
          setActiveEditorNode(canvasViewId, nodeEl?.getAttribute('data-id') ?? '__editor__')
        }
      }}
      onBlurCapture={() => {
        setActiveEditorNode(canvasViewId, null)
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-medium">{title}</span>
          <span className="rounded bg-muted/70 px-1.5 py-0.5 text-[11px] opacity-75">
            LOD: {lod}
          </span>
          {canvases && canvases.length > 0 && onSelectCanvas && (
            <label className="flex items-center gap-1">
              <span className="sr-only">Switch saved canvas</span>
              <select
                aria-label="Switch saved canvas"
                value={canvasId}
                onChange={(e) => onSelectCanvas(e.target.value)}
                className="rounded bg-muted/70 px-1.5 py-0.5 text-xs"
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
          <div role="group" aria-label="View mode" className="flex items-center gap-1">
            <button
              type="button"
              aria-pressed={outlineMode}
              onClick={handleToggleOutline}
              className="min-h-6 min-w-6 rounded px-2 py-0.5 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              Outline
            </button>
            <button
              type="button"
              onClick={handleFitView}
              className="min-h-6 min-w-6 rounded px-2 py-0.5 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              Fit view
            </button>
          </div>
          {(onCreateCanvas || onDuplicateCanvas || onArchiveCanvas) && (
            <>
              <span role="separator" aria-orientation="vertical" className="mx-1 h-4 border-l border-border" />
              <div role="group" aria-label="Canvas lifecycle" className="flex items-center gap-1">
                {onCreateCanvas && (
                  <button
                    type="button"
                    onClick={() => {
                      onCreateCanvas()
                      setStatusMessage('Created new canvas')
                    }}
                    className="min-h-6 min-w-6 rounded px-2 py-0.5 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2"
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
                    className="min-h-6 min-w-6 rounded px-2 py-0.5 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2"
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
                    className="min-h-6 min-w-6 rounded px-2 py-0.5 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2"
                  >
                    Archive
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Live region stays outside role="toolbar" per Modern Web Guidance */}
      <p role="status" className="sr-only">
        {statusMessage}
      </p>

      {renderContextInfo?.(lod)}

      <div id={regionId} className="relative flex-1 min-h-0">
        {outlineMode ? (
          <div
            role="region"
            aria-label={`${title} accessible outline`}
            className="h-full overflow-auto p-3"
          >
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
                      className="flex w-full items-center justify-between rounded border px-3 py-2 text-left text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      <span>
                        <strong>{item.label}</strong>{' '}
                        <span className="opacity-70">({item.kind})</span>
                      </span>
                      <span className="flex items-center gap-2">
                        {item.ports && item.ports.length > 0 && (
                          <span className="opacity-70">Ports: {item.ports.join(', ')}</span>
                        )}
                        {item.status && (
                          <span className="rounded border px-1.5 py-0.5">{item.status}</span>
                        )}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {edges.length > 0 && (
              <div className="mt-4">
                <h3 className="mb-1 text-xs font-medium">Connections ({edges.length})</h3>
                <ul className="space-y-1 text-xs opacity-80">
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
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onMoveEnd={handleMoveEnd}
            defaultViewport={viewState?.viewport}
            colorMode={colorMode}
            panOnScroll={!viewState?.activeEditorNodeId}
          >
            <Background />
            <Controls />
            {children}
          </ReactFlow>
        )}
      </div>
    </section>
  )
}

export function SharedCanvasHost<
  TNode extends Node = Node,
  TEdge extends Edge = Edge,
>(props: SharedCanvasHostProps<TNode, TEdge>) {
  return (
    <ReactFlowProvider>
      <SharedCanvasInner {...props} />
    </ReactFlowProvider>
  )
}
