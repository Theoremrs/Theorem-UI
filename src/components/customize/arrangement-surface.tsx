// SOURCING: Mounted responsive ArrangementSurface implementing BS-019:
// optional panel removal, owned-action retirement, narrow/wide reflow without clipped
// controls, deterministic focus transfer, monotonic reading order, composer clearance,
// surviving composer & Review drafts, and staged required-role removal.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ReactNode } from 'react'
import {
  ArrangementController,
  computeArrangementGeometry,
  createDefaultCodeArrangement,
  sortPanelsByReadingOrder,
} from '@/lib/customize/arrangement-layout'
import type {
  ArrangementGeometry,
  ArrangementPanelSpec,
  ArrangementRemovalOutcome,
  ArrangementRoot,
  StagedArrangementEdit,
} from '@/lib/customize/arrangement-layout'
import { cn } from '@/lib/utils'

export interface ArrangementSurfaceProps {
  readonly controller?: ArrangementController
  readonly initialRoot?: ArrangementRoot
  readonly viewportWidth: number
  readonly viewportHeight: number
  readonly initialComposerDraft?: string
  readonly onComposerDraftChange?: (text: string) => void
  readonly onRemovalOutcome?: (outcome: ArrangementRemovalOutcome) => void
  readonly onRecover?: () => void
  readonly renderPanelBody?: (panel: ArrangementPanelSpec) => ReactNode
}

export function ArrangementSurface({
  controller: externalController,
  initialRoot,
  viewportWidth,
  viewportHeight,
  initialComposerDraft = '',
  onComposerDraftChange,
  onRemovalOutcome,
  onRecover,
  renderPanelBody,
}: ArrangementSurfaceProps) {
  const controllerRef = useRef<ArrangementController>(
    externalController ??
      new ArrangementController(initialRoot ?? createDefaultCodeArrangement()),
  )
  const controller = externalController ?? controllerRef.current

  const [version, setVersion] = useState(0)
  const [composerDraft, setComposerDraft] = useState(initialComposerDraft)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [lastCommandMessage, setLastCommandMessage] = useState<string | null>(null)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const pendingFocusTargetRef = useRef<string | null>(null)

  const activeRoot = controller.getActiveRoot()
  const staged: StagedArrangementEdit | null = controller.getStagedArrangement()
  const orderedPanels = useMemo(
    () => sortPanelsByReadingOrder(activeRoot.panels),
    [activeRoot, version],
  )
  const geometry: ArrangementGeometry = useMemo(
    () =>
      computeArrangementGeometry(activeRoot, {
        width: viewportWidth,
        height: viewportHeight,
      }),
    [activeRoot, viewportWidth, viewportHeight, version],
  )
  const rectByPlacement = useMemo(
    () => new Map(geometry.panels.map((rect) => [rect.placementId, rect])),
    [geometry],
  )

  const focusTargetElement = useCallback((targetId: string) => {
    const container = containerRef.current
    if (!container) return
    const selectors = [
      `[data-focus-anchor="${targetId}"]`,
      '[data-slot="arrangement-composer-input"]',
      '[data-slot="arrangement-recovery-trigger"]',
    ]
    for (const selector of selectors) {
      const el = container.querySelector<HTMLElement>(selector)
      if (
        el &&
        el.isConnected &&
        !el.hasAttribute('hidden') &&
        !el.hasAttribute('inert') &&
        el.closest('[hidden],[inert]') === null
      ) {
        el.focus()
        return
      }
    }
  }, [])

  // Deterministic synchronous focus transfer after an optional panel unmounts
  // so document.activeElement never drops to document.body or a detached node.
  useLayoutEffect(() => {
    const target = pendingFocusTargetRef.current
    if (!target) return
    pendingFocusTargetRef.current = null
    focusTargetElement(target)
  }, [version, focusTargetElement])

  const handleRemovePanel = useCallback(
    (placementId: string) => {
      const panelEl = containerRef.current?.querySelector(
        `[data-placement-id="${placementId}"]`,
      )
      const activeEl =
        typeof document !== 'undefined' ? document.activeElement : null
      const focusWasInside = Boolean(
        panelEl && activeEl && panelEl.contains(activeEl),
      )

      const outcome = controller.removePanel(placementId)
      setStatusMessage(outcome.message)
      onRemovalOutcome?.(outcome)

      if (outcome.status === 'committed') {
        if (focusWasInside || activeEl === null || activeEl === document.body) {
          pendingFocusTargetRef.current = outcome.nextFocusTarget
        }
      }
      setVersion((v) => v + 1)
    },
    [controller, onRemovalOutcome],
  )

  const handleInvokeAction = useCallback(
    (actionId: string) => {
      const outcome = controller.invokeCommand(actionId)
      setLastCommandMessage(
        outcome.ok
          ? `Executed ${outcome.actionId}`
          : `[${outcome.code}] ${outcome.message}`,
      )
    },
    [controller],
  )

  const handleCancelStaged = useCallback(() => {
    controller.cancelStagedArrangement()
    setStatusMessage('Cancelled staged required-role removal; active layout unchanged.')
    setVersion((v) => v + 1)
  }, [controller])

  const handleCommitStaged = useCallback(() => {
    const outcome = controller.commitStagedArrangement()
    setStatusMessage(outcome.message)
    onRemovalOutcome?.(outcome)
    if (outcome.status === 'committed') {
      pendingFocusTargetRef.current = outcome.nextFocusTarget
    }
    setVersion((v) => v + 1)
  }, [controller, onRemovalOutcome])

  // Keyboard shortcut dispatch routed strictly through active owned commands
  // (retired shortcuts from removed optional panels never fire).
  useEffect(() => {
    const rootEl = containerRef.current
    if (!rootEl) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return
      const parts = ['Mod']
      if (event.shiftKey) parts.push('Shift')
      if (event.altKey) parts.push('Alt')
      parts.push(event.key.toUpperCase())
      const chord = parts.join('+')
      const match = controller.findCommandByShortcut(chord)
      if (!match) return
      event.preventDefault()
      handleInvokeAction(match.actionId)
    }
    rootEl.addEventListener('keydown', onKeyDown)
    return () => rootEl.removeEventListener('keydown', onKeyDown)
  }, [controller, handleInvokeAction, version])

  return (
    <div
      ref={containerRef}
      data-slot="arrangement-surface"
      data-layout-mode={geometry.mode}
      data-viewport-width={geometry.viewportWidth}
      data-viewport-height={geometry.viewportHeight}
      data-theme-revision={activeRoot.themeRevision}
      data-arrangement-revision={activeRoot.revision}
      style={{
        containerType: 'inline-size',
        width: `${geometry.viewportWidth}px`,
        height: `${geometry.viewportHeight}px`,
      }}
      className="relative flex flex-col bg-canvas text-ink"
    >
      <header
        data-slot="arrangement-toolbar"
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-separator bg-raised px-2 py-1 text-xs"
      >
        <div className="flex items-center gap-2">
          <span className="font-medium text-ink">
            Arrangement ({geometry.mode})
          </span>
          <span
            data-slot="arrangement-command-count"
            className="font-mono text-[11px] text-ink-muted"
          >
            Commands: {controller.listActiveCommands().length}
          </span>
          {statusMessage && (
            <span
              role="status"
              aria-live="polite"
              data-slot="arrangement-status"
              className="text-[11px] text-ink-muted"
            >
              {statusMessage}
            </span>
          )}
          {lastCommandMessage && (
            <span
              data-slot="arrangement-command-status"
              className="font-mono text-[11px] text-ink-muted"
            >
              {lastCommandMessage}
            </span>
          )}
        </div>

        <button
          type="button"
          data-slot="arrangement-recovery-trigger"
          data-focus-anchor="recovery"
          onClick={() => onRecover?.()}
          className="rounded border border-separator bg-sheet px-2 py-0.5 text-[11px] text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
        >
          Recover layout
        </button>
      </header>

      {staged && (
        <div
          role="status"
          aria-live="polite"
          data-slot="arrangement-staged-banner"
          data-missing-roles={staged.missingRequiredRoles.join(',')}
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-ochre-ink/30 bg-ochre-container px-2.5 py-1.5 text-xs text-ochre-ink"
        >
          <span>
            Staged change (active root preserved): {staged.reason}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-slot="arrangement-staged-commit"
              onClick={handleCommitStaged}
              className="rounded border border-ochre-ink/40 px-2 py-0.5 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-focus"
            >
              Commit staged
            </button>
            <button
              type="button"
              data-slot="arrangement-staged-cancel"
              onClick={handleCancelStaged}
              className="rounded border border-ochre-ink/40 px-2 py-0.5 text-[11px] focus-visible:outline-2 focus-visible:outline-focus"
            >
              Cancel staged
            </button>
          </div>
        </div>
      )}

      <main
        data-slot="arrangement-panels"
        aria-label="Workspace panels"
        className={cn(
          'flex min-h-0 flex-1 overflow-auto',
          geometry.mode === 'wide' ? 'flex-row gap-2' : 'flex-col gap-2',
        )}
      >
        {orderedPanels.map((panel) => {
          const rect = rectByPlacement.get(panel.placementId)
          return (
            <section
              key={panel.placementId}
              data-slot="arrangement-panel"
              data-placement-id={panel.placementId}
              data-instance-id={panel.instanceId}
              data-role-id={panel.roleId}
              data-required={panel.required ? 'true' : 'false'}
              data-reading-order={panel.readingOrder}
              data-rect-width={rect?.width ?? 0}
              data-rect-height={rect?.height ?? 0}
              data-rect-right={rect?.right ?? 0}
              data-rect-bottom={rect?.bottom ?? 0}
              data-clipped={rect?.clipped ? 'true' : 'false'}
              aria-label={panel.title}
              style={{
                width: rect ? `${rect.width}px` : undefined,
                minWidth: `${rect?.minWidthPx ?? panel.dimensions.minWidthPx}px`,
                height: rect ? `${rect.height}px` : undefined,
              }}
              className="flex min-w-0 flex-col border border-separator bg-sheet"
            >
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b border-separator bg-raised px-2 py-1 text-xs">
                <button
                  type="button"
                  data-focus-anchor={panel.placementId}
                  data-slot="panel-focus-heading"
                  className="rounded px-1 py-0.5 text-left font-medium text-ink focus-visible:outline-2 focus-visible:outline-focus"
                >
                  {panel.title}
                </button>
                <div className="flex flex-wrap items-center gap-1">
                  {panel.ownedActions.map((action) => (
                    <button
                      key={action.actionId}
                      type="button"
                      data-slot="panel-owned-action"
                      data-owned-action={action.actionId}
                      data-shortcut={action.shortcut ?? ''}
                      onClick={() => handleInvokeAction(action.actionId)}
                      className="rounded border border-separator bg-sheet px-1.5 py-0.5 text-[11px] text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                    >
                      {action.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    data-slot="panel-remove-button"
                    data-remove-panel={panel.placementId}
                    aria-label={`Remove ${panel.title} panel`}
                    onClick={() => handleRemovePanel(panel.placementId)}
                    className="rounded border border-separator bg-sheet px-1.5 py-0.5 text-[11px] text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    Remove
                  </button>
                </div>
              </div>
              <div
                data-slot="panel-body"
                className="min-h-0 flex-1 overflow-auto p-2 text-xs"
              >
                {renderPanelBody ? (
                  renderPanelBody(panel)
                ) : (
                  <p className="text-ink-muted">
                    {panel.roleId} ({panel.instanceId})
                  </p>
                )}
              </div>
            </section>
          )
        })}
      </main>

      <footer
        role="region"
        aria-label="Message composer"
        data-slot="arrangement-composer"
        data-composer-top={geometry.composerRect.top}
        data-composer-height={geometry.composerRect.height}
        data-composer-clear={geometry.composerRect.clearOfPanels ? 'true' : 'false'}
        style={{
          height: `${geometry.composerRect.height}px`,
          minHeight: `${geometry.composerRect.height}px`,
        }}
        className="flex shrink-0 items-center gap-2 border-t border-separator bg-raised px-2 py-1.5"
      >
        <label htmlFor="arrangement-composer-textarea" className="sr-only">
          Composer draft
        </label>
        <textarea
          id="arrangement-composer-textarea"
          data-slot="arrangement-composer-input"
          data-focus-anchor="composer"
          value={composerDraft}
          onChange={(e) => {
            setComposerDraft(e.target.value)
            onComposerDraftChange?.(e.target.value)
          }}
          placeholder="Write a message..."
          rows={2}
          className="h-full min-h-[44px] w-full resize-none rounded border border-separator bg-sheet px-2 py-1 text-xs text-ink focus-visible:outline-2 focus-visible:outline-focus"
        />
      </footer>
    </div>
  )
}
