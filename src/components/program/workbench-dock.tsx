// Shared Computational Workbench Dock (CW-03, CW-04, CW-05, CW-14, CW-17, CW-29).
// Positioned dynamically 12px (desktop) / 10px (compact) above the live measured floating
// Theorem composer via `useFloatingComposerInset`. Follows Modern Web Guidance `toolbar`
// semantics (`role="toolbar"`, `focusgroup="toolbar wrap"` with progressive roving-tabindex
// fallback, `aria-pressed` only on toggles, live `role="status"` outside the toolbar).
import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useReactFlow, useStoreApi } from '@xyflow/react'
import {
  AlertTriangle,
  LayoutGrid,
  List,
  MoreHorizontal,
  Play,
  Plus,
  Redo2,
  SlidersHorizontal,
  SplitSquareHorizontal,
  Sparkles,
  Undo2,
  Workflow,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from '@/components/coss/popover'
import { Button } from '@/components/ui/button'
import { useFloatingComposerInset } from '@/components/shell/composer-float'
import { useSpacesAssistantScope } from '@/lib/canvas/assistant-scope'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { freeSpot } from '@/lib/free-spot'
import {
  forkProgram,
  listPrograms,
  programAuthorization,
  programKeys,
  requestApproval,
  saveProgram,
} from '@/lib/program/api'
import { relayoutProgram } from '@/lib/program/flow'
import { formatDisplayLabel } from '@/lib/program/parameters'
import { startProgramRun } from '@/lib/program/run'
import { sameDocument, useProgramDoc } from '@/lib/program/store'
import { describeError } from '@/lib/theorem/client'
import type { WorkbenchRepresentation } from '@/routes/_chat/spaces'
import { cn } from '@/lib/utils'
import { freeName } from './new-graph'
import { usePalette } from './palette'
import { useWorkbenchOutputs } from './workbench-output-stage'

const NOTE_SIZE = { width: 240, height: 140 }

function formatDiagnosticMessage(raw: string): string {
  // Unwrap upstream JSON error envelopes like `media transport error: HTTP 402: {"error":{"message":"..."}}`
  const jsonStart = raw.indexOf('{')
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart)) as {
        error?: { message?: string }
        message?: string
        detail?: string
        title?: string
      }
      const extracted =
        parsed.error?.message ?? parsed.detail ?? parsed.message ?? parsed.title
      if (typeof extracted === 'string' && extracted.trim()) {
        return extracted.trim()
      }
    } catch {
      const msgMatch = raw.match(/"message"\s*:\s*"([^"]+)"/)
      if (msgMatch?.[1]) return msgMatch[1]
    }
  }
  return raw
}

function useDockRovingFallback(ref: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const bar = ref.current
    if (!bar || typeof HTMLElement === 'undefined') return
    if ('focusGroup' in HTMLElement.prototype) return

    const getItems = () =>
      Array.from(
        bar.querySelectorAll<HTMLButtonElement>(
          'button[type="button"]:not([disabled])',
        ),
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
      if (event.key === 'Home') {
        event.preventDefault()
        current[0]?.focus()
      } else if (event.key === 'End') {
        event.preventDefault()
        current[current.length - 1]?.focus()
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault()
        const step =
          event.key === 'ArrowRight' ? (rtl ? -1 : 1) : rtl ? 1 : -1
        current[(idx + step + current.length) % current.length]?.focus()
      }
    }

    bar.addEventListener('focusin', onFocusIn)
    bar.addEventListener('keydown', onKeyDown)
    return () => {
      bar.removeEventListener('focusin', onFocusIn)
      bar.removeEventListener('keydown', onKeyDown)
    }
  }, [ref])
}

export function useRunProgramAction() {
  const client = useQueryClient()
  const run = useProgramDoc((doc) => doc.run)

  const startRun = useMutation({
    mutationKey: programKeys.run(),
    mutationFn: async () => {
      const { program, layout, tweaks, setRunFailure } =
        useProgramDoc.getState()
      if (!program || program.nodes.length === 0) return
      const still = sameDocument()
      try {
        let authorization = await programAuthorization(program)
        if (!authorization) {
          await requestApproval(program)
          authorization = await programAuthorization(program)
        }
        if (!still()) return
        if (authorization) {
          await startProgramRun(
            { pinned_nodes: layout.pins ?? {}, tweaks },
            authorization,
          )
        } else {
          setRunFailure('This canvas needs approval before it runs.')
        }
      } catch (failure) {
        if (still()) setRunFailure(describeError(failure))
      }
    },
  })

  const mutating = useIsMutating({ mutationKey: programKeys.run() }) > 0
  const running = Boolean(run?.active) || mutating

  const triggerRun = () => {
    if (client.isMutating({ mutationKey: programKeys.run() }) > 0) return
    startRun.mutate()
  }

  return { triggerRun, running }
}

export function WorkbenchDock({
  representation,
  onChangeRepresentation,
  inspectorOpen,
  onToggleInspector,
  canvasViewId,
  saveError,
}: {
  representation: WorkbenchRepresentation
  onChangeRepresentation: (next: WorkbenchRepresentation) => void
  inspectorOpen: boolean
  onToggleInspector: () => void
  canvasViewId: string
  saveError?: string
}) {
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  useDockRovingFallback(toolbarRef)

  const program = useProgramDoc((doc) => doc.program)
  const openId = useProgramDoc((doc) => doc.nodeId)
  const selection = useProgramDoc((doc) => doc.selection)
  const selected = useProgramDoc((doc) => doc.selected)
  const verdict = useProgramDoc((doc) => doc.verdict)
  const run = useProgramDoc((doc) => doc.run)
  const addNote = useProgramDoc((doc) => doc.addNote)
  const group = useProgramDoc((doc) => doc.group)
  const setTrigger = useProgramDoc((doc) => doc.setTrigger)
  const selectNode = useProgramDoc((doc) => doc.select)
  const openPalette = usePalette((palette) => palette.openAt)

  const flow = useReactFlow()
  const store = useStoreApi()
  const navigate = useNavigate()
  const client = useQueryClient()
  const { triggerRun, running } = useRunProgramAction()
  const { hasEvaluatedOutput } = useWorkbenchOutputs()
  const composerInset = useFloatingComposerInset(14)
  const outlineMode = useScopedCanvasViews(
    (s) => s.views[canvasViewId]?.outlineMode ?? false,
  )
  const setOutlineMode = useScopedCanvasViews((s) => s.setOutlineMode)
  const [statusMessage, setStatusMessage] = useState('')
  const [dismissedFailureKey, setDismissedFailureKey] = useState<string | undefined>()
  const [profileOpen, setProfileOpen] = useState(false)
  const canUndo = useProgramDoc((doc) => doc.past.length > 0)
  const canRedo = useProgramDoc((doc) => doc.future.length > 0)
  const undo = useProgramDoc((doc) => doc.undo)
  const redo = useProgramDoc((doc) => doc.redo)
  const scopeMode = useSpacesAssistantScope((s) => s.mode)
  const toggleScopeMode = useSpacesAssistantScope((s) => s.toggleMode)

  const hasNodes = (program?.nodes.length ?? 0) > 0
  const selectedNodeIds = selection.filter((id) =>
    program?.nodes.some((n) => n.id === id),
  )
  const selectedNodeLabel =
    selectedNodeIds.length === 1
      ? (() => {
          const found = program?.nodes.find((n) => n.id === selectedNodeIds[0])
          return found ? found.contract?.name || formatDisplayLabel(found.id) : undefined
        })()
      : selectedNodeIds.length > 1
        ? `${selectedNodeIds.length} nodes`
        : undefined

  const fork = useMutation({
    mutationFn: async () => {
      if (!program) throw new Error('No open canvas')
      const doc = useProgramDoc.getState()
      const existing = await client.ensureQueryData({
        queryKey: programKeys.list(),
        queryFn: listPrograms,
      })
      const copy = await forkProgram(
        program,
        freeName(
          `${program.name} copy`,
          new Set(existing.map((other) => other.name)),
        ),
        program.intent,
      )
      const { last_run_id: _original, ...layout } = doc.layout
      return saveProgram(copy, { ...layout, nodes: doc.positions })
    },
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: programKeys.list() })
      setStatusMessage('Forked canvas copy')
      void navigate({ to: '/spaces', search: { program: saved.node_id } })
    },
  })

  const centerPoint = () => {
    const pane = store.getState().domNode?.getBoundingClientRect()
    const screen = pane
      ? { x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    return { screen, anchor: flow.screenToFlowPosition(screen) }
  }

  const openOperatorBrowser = () => {
    if (representation === 'output') onChangeRepresentation('graph')
    const { anchor, screen } = centerPoint()
    const barRect = toolbarRef.current?.getBoundingClientRect()
    const anchorScreen = barRect
      ? { x: Math.max(16, barRect.left), y: barRect.top }
      : screen
    openPalette(anchor, anchorScreen)
    setStatusMessage('Opened operator browser')
  }

  const handleAutoLayout = async () => {
    const doc = useProgramDoc.getState()
    if (!doc.program) return
    const placed = await relayoutProgram(doc.program, doc.layout, doc.sizes)
    doc.applyLayout(placed.positions, placed.groups)
    setStatusMessage('Arranged canvas layout')
    requestAnimationFrame(() => {
      void flow.fitView({ padding: 0.16, maxZoom: 1, duration: 240 })
    })
  }

  const executionModeLabel =
    program?.trigger.kind === 'schedule'
      ? 'Scheduled'
      : program?.trigger.kind === 'coordination_stream'
        ? 'Stream'
        : 'Run once'

  // Actionable diagnostic summary (never blocks composer or Add/Run controls)
  const runFailureKey = run?.failure
    ? `${run.runId ?? 'local'}:${run.failure}`
    : undefined
  const activeError =
    saveError ??
    (verdict?.status === 'refused' ? verdict.message : undefined) ??
    (run?.failure && runFailureKey !== dismissedFailureKey
      ? run.failure
      : undefined)

  const isUnboundedTrigger =
    verdict?.status === 'refused' &&
    verdict.code === 'graph_change_trigger_unbounded'

  const isApprovalNeededError = Boolean(
    activeError && /needs approval|authorization/i.test(activeError),
  )

  const isInsufficientCreditsError = Boolean(
    activeError &&
      /HTTP 402|insufficient.*credit|balance|add more credits|openrouter_credits/i.test(
        activeError,
      ),
  )

  const isMissingKeyError = Boolean(
    !isInsufficientCreditsError &&
      activeError &&
      /no configured.*credential|api[_ ]?key|missing_credential|unauthorized|HTTP 401/i.test(
        activeError,
      ),
  )

  const displayError = activeError ? formatDiagnosticMessage(activeError) : undefined

  // Dynamic gap above live floating composer: 12px desktop / 10px compact.
  // Because `[data-slot="computational-workbench"]` sets `container-type: inline-size`,
  // `fixed inset-x-0` spans the workspace column cleanly and centers directly above the composer.
  const gapPx =
    typeof window !== 'undefined' && window.innerWidth < 640 ? 10 : 12
  const dockBottomPx = composerInset.visible
    ? Math.round(composerInset.bottomPx + gapPx)
    : 16

  return (
    <div
      data-slot="workbench-dock-container"
      data-artifact-dock="true"
      style={{ bottom: `${dockBottomPx}px` }}
      className="pointer-events-none fixed inset-x-0 z-30 flex flex-col items-center gap-2 px-3 transition-[bottom] duration-150 ease-out motion-reduce:transition-none"
    >
      {/* Actionable inline diagnostic pill above the dock */}
      {activeError && displayError && (
        <div
          role="alert"
          data-slot="workbench-diagnostic-pill"
          className="pointer-events-auto flex max-w-2xl items-center gap-2 rounded-lg border border-destructive/40 bg-raised/95 px-3 py-2 text-xs text-ink shadow-md backdrop-blur-md"
        >
          <AlertTriangle
            aria-hidden="true"
            className="size-3.5 shrink-0 text-destructive"
          />
          <span className="min-w-0 flex-1 line-clamp-2 leading-snug" title={displayError}>
            {displayError}
          </span>
          {isInsufficientCreditsError ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => void navigate({ to: '/settings/keys' })}
            >
              Manage keys
            </Button>
          ) : isMissingKeyError ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => void navigate({ to: '/settings/keys' })}
            >
              Add API key
            </Button>
          ) : isApprovalNeededError ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                if (!inspectorOpen) onToggleInspector()
              }}
            >
              Review approval
            </Button>
          ) : isUnboundedTrigger ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                setTrigger({
                  kind: 'graph_change',
                  labels: ['CanvasDraft'],
                  properties: [],
                })
                setStatusMessage('Fixed trigger scope to CanvasDraft')
              }}
            >
              Fix trigger
            </Button>
          ) : verdict?.status === 'refused' && verdict.nodeIds.length > 0 ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                const target = verdict.nodeIds[0]
                if (target) {
                  selectNode(target)
                  if (!inspectorOpen) onToggleInspector()
                }
              }}
            >
              Inspect node
            </Button>
          ) : null}
          {runFailureKey ? (
            <button
              type="button"
              aria-label="Dismiss run error"
              onClick={() => setDismissedFailureKey(runFailureKey)}
              className="shrink-0 rounded p-0.5 text-ink-muted hover:bg-hover hover:text-ink"
            >
              <Icon.Close className="size-3.5" />
            </button>
          ) : null}
        </div>
      )}

      {/* Primary quiet shared control dock */}
      <div
        ref={toolbarRef}
        role="toolbar"
        {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
        aria-label="Workbench controls"
        className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-separator/90 bg-raised/92 p-1 text-ink shadow-lg backdrop-blur-md supports-[not(backdrop-filter:blur(1px))]:bg-raised"
      >
        {/* Group 1: Add operator */}
        <div role="group" aria-label="Build" className="flex items-center gap-1">
          <button
            type="button"
            onClick={openOperatorBrowser}
            className="inline-flex min-h-9 min-w-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-ink transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11"
          >
            <Plus aria-hidden="true" className="size-3.5" />
            <span>Add</span>
          </button>
        </div>

        {/* Group 2: ComfyUI-inspired primary Run pill (shown when executable nodes exist) */}
        {hasNodes && (
          <>
            <span
              role="separator"
              aria-orientation="vertical"
              className="mx-0.5 h-5 border-l border-separator"
            />
            <div
              role="group"
              aria-label="Execute"
              className="flex items-center gap-0.5"
            >
              <button
                type="button"
                aria-disabled={running || undefined}
                onClick={() => {
                  if (running) return
                  triggerRun()
                  setStatusMessage('Started canvas run')
                }}
                className={cn(
                  'inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground shadow-xs transition-colors hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11',
                  running && 'opacity-75',
                )}
              >
                <Play aria-hidden="true" className="size-3.5 fill-current" />
                <span>{running ? 'Running…' : 'Run'}</span>
              </button>

              <Popover open={profileOpen} onOpenChange={setProfileOpen}>
                <PopoverTrigger
                  render={
                    <button
                      type="button"
                      aria-label={`Execution profile: ${executionModeLabel}`}
                      title={`Execution profile: ${executionModeLabel}`}
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11"
                    />
                  }
                >
                  <span>{executionModeLabel}</span>
                  <Icon.ChevronDown aria-hidden="true" className="size-3" />
                </PopoverTrigger>
                <PopoverPopup side="top" align="center" sideOffset={8} className="w-64 p-3 text-xs">
                  <p className="font-medium text-ink">Execution profile</p>
                  <p className="mt-0.5 text-[11px] text-ink-muted">
                    Choose whether this canvas runs only when you press Run, reacts to record updates, or runs on a schedule.
                  </p>
                  <div className="mt-2.5 flex flex-col gap-1">
                    {(
                      [
                        {
                          id: 'once',
                          label: 'Run once (explicit)',
                          desc: 'Runs when you click Run',
                          active: program?.trigger.kind === 'graph_change',
                          apply: () =>
                            setTrigger({
                              kind: 'graph_change',
                              labels:
                                program?.trigger.kind === 'graph_change' &&
                                program.trigger.labels.length > 0
                                  ? program.trigger.labels
                                  : ['CanvasDraft'],
                              properties:
                                program?.trigger.kind === 'graph_change'
                                  ? program.trigger.properties
                                  : [],
                            }),
                        },
                        {
                          id: 'schedule',
                          label: 'Scheduled (every 15 min)',
                          desc: 'Standing cron cadence',
                          active: program?.trigger.kind === 'schedule',
                          apply: () =>
                            setTrigger({
                              kind: 'schedule',
                              cron: '*/15 * * * *',
                            }),
                        },
                      ] as const
                    ).map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={option.active}
                        onClick={() => {
                          option.apply()
                          setProfileOpen(false)
                          setStatusMessage(`Set execution mode to ${option.label}`)
                        }}
                        className={cn(
                          'flex flex-col rounded-lg border px-2.5 py-2 text-left transition-colors',
                          option.active
                            ? 'border-focus bg-selected/60 text-ink'
                            : 'border-separator/70 bg-sheet/50 text-ink-muted hover:bg-hover hover:text-ink',
                        )}
                      >
                        <span className="font-medium text-ink">{option.label}</span>
                        <span className="text-[11px] text-ink-muted">{option.desc}</span>
                      </button>
                    ))}
                  </div>
                </PopoverPopup>
              </Popover>
            </div>
          </>
        )}

        {/* Group 3: Graph / Split / Output representation switcher */}
        <span
          role="separator"
          aria-orientation="vertical"
          className="mx-0.5 h-5 border-l border-separator"
        />
        <div
          role="group"
          aria-label="Representation"
          className="flex items-center gap-0.5 rounded-lg bg-sheet/70 p-0.5"
        >
          {(
            [
              { id: 'graph', label: 'Graph', Glyph: Workflow },
              { id: 'split', label: 'Split', Glyph: SplitSquareHorizontal },
              { id: 'output', label: 'Output', Glyph: Sparkles },
            ] as const
          ).map(({ id, label, Glyph }) => {
            const active = representation === id
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  onChangeRepresentation(id)
                  setStatusMessage(`Switched to ${label} view`)
                }}
                className={cn(
                  'inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-10',
                  active
                    ? 'bg-raised text-ink shadow-xs ring-1 ring-separator'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                <Glyph aria-hidden="true" className="size-3.5" />
                <span>{label}</span>
                {id === 'output' && hasEvaluatedOutput && (
                  <span
                    aria-label="Output ready"
                    className="size-1.5 rounded-full bg-emerald-400"
                  />
                )}
              </button>
            )
          })}
        </div>

        {/* Group 4: Contextual inspector & overflow */}
        <span
          role="separator"
          aria-orientation="vertical"
          className="mx-0.5 h-5 border-l border-separator"
        />
        <div
          role="group"
          aria-label="Inspect and more"
          className="flex items-center gap-0.5"
        >
          <button
            type="button"
            aria-pressed={inspectorOpen}
            aria-label={inspectorOpen ? 'Close inspector' : 'Open inspector'}
            title={selected ? 'Inspect selected node' : 'Inspect canvas'}
            onClick={() => {
              onToggleInspector()
              setStatusMessage(
                inspectorOpen ? 'Closed inspector' : 'Opened inspector',
              )
            }}
            className={cn(
              'inline-flex min-h-9 min-w-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11',
              inspectorOpen
                ? 'bg-selected text-ink ring-1 ring-separator'
                : 'text-ink-muted hover:bg-hover hover:text-ink',
            )}
          >
            <SlidersHorizontal aria-hidden="true" className="size-3.5" />
            <span className="max-sm:sr-only">Inspect</span>
          </button>

          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label="More canvas actions"
                  title="More actions"
                  className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                />
              }
            >
              <MoreHorizontal aria-hidden="true" className="size-4" />
            </MenuTrigger>
            <MenuPopup side="top" align="end" sideOffset={8} className="min-w-48">
              <MenuItem
                disabled={!canUndo}
                onClick={() => {
                  undo()
                  setStatusMessage('Undid last change')
                }}
              >
                <Undo2 className="size-4" />
                Undo (⌘Z)
              </MenuItem>
              <MenuItem
                disabled={!canRedo}
                onClick={() => {
                  redo()
                  setStatusMessage('Redid change')
                }}
              >
                <Redo2 className="size-4" />
                Redo (⌘⇧Z)
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                onClick={() => {
                  const spot = freeSpot(
                    centerPoint().anchor,
                    flow.getNodes().map((n) => ({
                      ...n.position,
                      width: n.measured?.width ?? 248,
                      height: n.measured?.height ?? 100,
                    })),
                    NOTE_SIZE,
                  )
                  addNote(spot)
                  setStatusMessage('Added text card')
                }}
              >
                <Icon.Note className="size-4" />
                Add text card
              </MenuItem>
              <MenuItem
                disabled={selectedNodeIds.length < 2}
                onClick={() => {
                  if (selectedNodeIds.length >= 2) {
                    group(selectedNodeIds)
                    setStatusMessage(`Grouped ${selectedNodeIds.length} nodes`)
                  }
                }}
              >
                <Icon.Group className="size-4" />
                Group selection
              </MenuItem>
              <MenuItem
                disabled={!hasNodes}
                onClick={() => void handleAutoLayout()}
              >
                <LayoutGrid className="size-4" />
                Auto-arrange nodes
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                onClick={() => {
                  const next = !outlineMode
                  setOutlineMode(canvasViewId, next)
                  setStatusMessage(
                    next
                      ? 'Switched to accessible outline'
                      : 'Switched to spatial canvas',
                  )
                }}
              >
                <List className="size-4" />
                {outlineMode ? 'Spatial canvas view' : 'Accessible outline'}
              </MenuItem>
              <MenuItem
                disabled={!program || fork.isPending}
                onClick={() => fork.mutate()}
              >
                <Icon.Fork className="size-4" />
                Fork canvas copy
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>

      {/* Explicit composer target scope indicator directly above the floating composer (`MM-06`) */}
      {program && (
        <div
          data-slot="spaces-composer-target"
          data-scope-mode={scopeMode}
          data-target-canvas-id={scopeMode === 'canvas' ? (openId ?? '') : ''}
          className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full border border-separator/85 bg-raised/92 px-3 py-1 text-[11px] text-ink-muted shadow-xs backdrop-blur-md"
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              scopeMode === 'canvas' ? 'bg-primary' : 'bg-ink-faint',
            )}
          />
          <span className="truncate">
            {scopeMode === 'canvas' ? (
              <>
                <span className="font-medium text-ink">Target:</span>{' '}
                <span className="text-ink">{program.name || 'Untitled canvas'}</span>
                {' · '}
                <span>{selectedNodeLabel ?? 'Whole canvas'}</span>
              </>
            ) : (
              <>
                <span className="font-medium text-ink">Target:</span> General chat
                (canvas detached)
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => {
              toggleScopeMode()
              setStatusMessage(
                scopeMode === 'canvas'
                  ? 'Switched assistant target to General chat'
                  : `Switched assistant target to ${program.name || 'this canvas'}`,
              )
            }}
            className="shrink-0 rounded-full border border-separator/80 bg-sheet/80 px-2 py-0.5 text-[10px] font-medium text-ink transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
          >
            {scopeMode === 'canvas' ? 'General chat' : 'Target canvas'}
          </button>
        </div>
      )}

      {/* Live region kept strictly outside role="toolbar" per Modern Web Guidance */}
      <p role="status" aria-live="polite" className="sr-only">
        {statusMessage}
      </p>
    </div>
  )
}
