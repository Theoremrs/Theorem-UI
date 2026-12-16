// SOURCING: SPEC-THEOREM-UI-CUSTOMIZATION-1.3 §3 (C13-01 item 2 & 3) & §6 (C13-10, V11).
// - `TargetBoundaryHighlight`: Geometry-preserving fixed SVG overlay highlighting the targeted
//   element's exact contour (including superellipse squircle paths) with zero DOM box mutation.
// - `CustomizeInspectorHost`: Docks at the outer right of `ChatShell` when the remaining workspace
//   has >= `minMainCssPx` usable room without obscuring the composer; switches automatically to a
//   full-width temporary Base UI `Dialog` sheet on narrow screens (e.g. 320 CSS px reflow),
//   restoring focus to the trigger element on close.

import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useCdfPortalAttributes } from '@/components/ui/cdf-profile-scope'
import { resolveAppearance, useAppearance } from '@/lib/appearance'
import { buildSuperellipseBoxSvgPath } from '@/lib/cdf'
import { AppearanceEditorControls } from './appearance-editor-controls'
import {
  CUSTOMIZE_TARGET_LIST,
  CUSTOMIZE_TARGETS,
  resolveCustomizeTargetContext,
  useCustomizeUi,
} from './customize-store'
import type { CustomizeTargetId } from './customize-store'
import { PropertyInspectPanel } from './property-inspect-panel'

type HighlightBox = {
  left: number
  top: number
  width: number
  height: number
}

function TargetBoundaryHighlight() {
  const open = useCustomizeUi((s) => s.open)
  const targetId = useCustomizeUi((s) => s.targetId)
  const targetElement = useCustomizeUi((s) => s.targetElement)
  const workspaceScopeKey = useCustomizeUi((s) => s.workspaceScopeKey)
  const surfaceFamilyScopeKey = useCustomizeUi((s) => s.surfaceFamilyScopeKey)
  const instanceScopeKey = useCustomizeUi((s) => s.instanceScopeKey)
  const preset = useAppearance((s) => s.preset)
  const overrides = useAppearance((s) => s.overrides)
  const customProfiles = useAppearance((s) => s.customProfiles)
  const environment = useAppearance((s) => s.environment)
  const safeMode = useAppearance((s) => s.safeMode)
  const activeWorkspaceId = useAppearance((s) => s.activeWorkspaceId)

  const targetAppearance = resolveAppearance(
    { preset, overrides },
    customProfiles,
    {
      environment,
      safeMode,
      ...resolveCustomizeTargetContext({
        targetId,
        workspaceScopeKey,
        surfaceFamilyScopeKey,
        instanceScopeKey,
        activeWorkspaceId,
      }),
    },
  )
  const composerCornerRecipe = targetAppearance.corners.composerCornerRecipe
  const [box, setBox] = useState<HighlightBox | null>(null)

  useLayoutEffect(() => {
    if (!open || typeof window === 'undefined') {
      setBox(null)
      return
    }
    const def = CUSTOMIZE_TARGETS[targetId]
    let raf = 0
    let settleRaf = 0

    const resolveNode = (): HTMLElement | null => {
      if (targetElement && targetElement.isConnected) return targetElement
      return document.querySelector(def.domSelector) as HTMLElement | null
    }

    const measure = () => {
      raf = 0
      const el = resolveNode()
      if (!el) {
        setBox(null)
        return null
      }
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) {
        setBox(null)
        return null
      }
      const next = {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }
      setBox((cur) =>
        cur &&
        Math.abs(cur.left - next.left) < 0.25 &&
        Math.abs(cur.top - next.top) < 0.25 &&
        Math.abs(cur.width - next.width) < 0.25 &&
        Math.abs(cur.height - next.height) < 0.25
          ? cur
          : next,
      )
      return next
    }

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure)
    }

    // Track target geometry across 36 animation frames (~600ms) after opening/switching
    // so multi-stage flex + Dockview Splitview/DockShell reflows always settle cleanly.
    let framesRemaining = 36
    const settleStep = () => {
      settleRaf = 0
      measure()
      framesRemaining--
      if (framesRemaining > 0) {
        settleRaf = requestAnimationFrame(settleStep)
      }
    }
    settleRaf = requestAnimationFrame(settleStep)
    const lateSettleTimer = window.setTimeout(measure, 650)

    const ro = new ResizeObserver(schedule)
    const node = resolveNode()
    if (node) {
      ro.observe(node)
      let cur: HTMLElement | null = node.parentElement
      while (cur && cur !== document.body) {
        ro.observe(cur)
        cur = cur.parentElement
      }
    }
    const sheetFrame = document.querySelector(
      '[data-appearance-part="sheet-frame"]',
    )
    if (sheetFrame) ro.observe(sheetFrame)
    ro.observe(document.documentElement)

    window.addEventListener('scroll', schedule, { capture: true, passive: true })
    window.addEventListener('resize', schedule, { passive: true })
    document.addEventListener('theorem-appearance-reflow', schedule)

    return () => {
      if (settleRaf) cancelAnimationFrame(settleRaf)
      window.clearTimeout(lateSettleTimer)
      ro.disconnect()
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('resize', schedule)
      document.removeEventListener('theorem-appearance-reflow', schedule)
    }
  }, [
    open,
    targetId,
    targetElement,
    composerCornerRecipe.shape,
    composerCornerRecipe.radiusPx,
    composerCornerRecipe.exponent,
  ])

  if (!open || !box) return null

  const def = CUSTOMIZE_TARGETS[targetId]
  const pathD =
    targetId === 'composer'
      ? buildSuperellipseBoxSvgPath(
          box.width,
          box.height,
          composerCornerRecipe,
          0,
          20,
        )
      : buildSuperellipseBoxSvgPath(
          box.width,
          box.height,
          { shape: 'round', radiusPx: 10, exponent: 2 },
          0,
          12,
        )

  // Place the target pill below-left (or top-center) so it never collides with a companion avatar perched at top-left.
  const badgeTop =
    box.top + box.height + 28 < window.innerHeight
      ? box.top + box.height + 6
      : Math.max(6, box.top - 26)
  const badgeLeft = Math.max(
    6,
    Math.min(box.left + 12, window.innerWidth - 220),
  )

  return (
    <div
      aria-hidden="true"
      data-customize-target-highlight={targetId}
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 42,
      }}
    >
      <svg
        width="100%"
        height="100%"
        style={{ display: 'block', overflow: 'visible' }}
      >
        <g transform={`translate(${box.left}, ${box.top})`}>
          <path
            d={pathD}
            fill="none"
            stroke="var(--focus, #e0703a)"
            strokeWidth={2}
            strokeDasharray="6 3"
          />
        </g>
      </svg>
      <div
        style={{
          position: 'fixed',
          top: `${badgeTop}px`,
          left: `${badgeLeft}px`,
        }}
        className="rounded-md bg-redwood px-2 py-0.5 text-[11px] font-medium text-on-redwood shadow-sm"
      >
        Target: {def.label}
      </div>
    </div>
  )
}

function InspectorBody({
  closeButtonRef,
  onClose,
}: {
  closeButtonRef: React.RefObject<HTMLButtonElement | null>
  onClose: () => void
}) {
  const targetId = useCustomizeUi((s) => s.targetId)
  const activeTab = useCustomizeUi((s) => s.activeTab)
  const setActiveTab = useCustomizeUi((s) => s.setActiveTab)
  const openCustomizeForTargetId = useCustomizeUi(
    (s) => s.openCustomizeForTargetId,
  )
  const targetDef = CUSTOMIZE_TARGETS[targetId]

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-background text-ink">
      <header className="flex shrink-0 flex-col gap-2 border-b border-separator px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2
            data-appearance-recipe="ui.label"
            className="font-semibold text-ink"
          >
            Customize appearance
          </h2>
          <Button
            ref={closeButtonRef}
            size="sm"
            variant="outline"
            aria-label="Close Customize inspector"
            onClick={onClose}
          >
            Close
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-1.5 text-xs">
            <span className="shrink-0 text-ink-muted">Target:</span>
            <select
              aria-label="Selected target element"
              value={targetId}
              onChange={(e) =>
                openCustomizeForTargetId(
                  e.currentTarget.value as CustomizeTargetId,
                )
              }
              className="min-w-0 flex-1 truncate rounded-md border border-control bg-surface-raised px-2 py-1 text-xs text-ink"
            >
              {CUSTOMIZE_TARGET_LIST.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>

          <div
            role="tablist"
            aria-label="Inspector mode"
            className="flex rounded-md border border-separator p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'controls'}
              onClick={() => setActiveTab('controls')}
              className={`rounded px-2 py-0.5 ${
                activeTab === 'controls'
                  ? 'bg-surface-selected font-medium text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Controls
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'inspect'}
              onClick={() => setActiveTab('inspect')}
              className={`rounded px-2 py-0.5 ${
                activeTab === 'inspect'
                  ? 'bg-surface-selected font-medium text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Inspect
            </button>
          </div>
        </div>

        <p data-appearance-recipe="metadata" className="text-ink-muted">
          {targetDef.description}
        </p>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {activeTab === 'inspect' ? (
          <PropertyInspectPanel />
        ) : (
          <AppearanceEditorControls compact showTargetJump={false} />
        )}
      </div>
    </div>
  )
}

export function CustomizeInspectorHost() {
  const open = useCustomizeUi((s) => s.open)
  const closeCustomize = useCustomizeUi((s) => s.closeCustomize)
  const appearance = useAppearance((s) => s.appearance)
  const portalAttrs = useCdfPortalAttributes()
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)
  const dockedRef = useRef<HTMLElement | null>(null)

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window === 'undefined' ? 1280 : window.innerWidth,
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize, { passive: true })
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const inspectorWidth = Math.min(
    460,
    Math.max(280, appearance.geometry.inspectorWidthPx),
  )
  const minMain = Math.max(320, appearance.cdfProfile.minMainCssPx)
  // Dock on the outer right ONLY when the remaining workspace stays >= minMain + rail margin!
  const canDockRight = viewportWidth - inspectorWidth >= minMain + 64

  // Escape key closes the docked inspector when focus is inside it and restores focus cleanly.
  useEffect(() => {
    if (!open || !canDockRight) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        dockedRef.current?.contains(e.target as Node)
      ) {
        e.preventDefault()
        closeCustomize()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, canDockRight, closeCustomize])

  if (!open) return null

  return (
    <>
      <TargetBoundaryHighlight />
      {canDockRight ? (
        <aside
          ref={dockedRef}
          aria-label="Customize appearance"
          data-appearance-part="customize-inspector"
          data-customize-dock="right"
          style={{ width: `${inspectorWidth}px` }}
          className="relative z-45 h-full shrink-0 border-l border-separator bg-background shadow-lg"
        >
          <InspectorBody
            closeButtonRef={closeBtnRef}
            onClose={closeCustomize}
          />
        </aside>
      ) : (
        <Dialog.Root
          open={open}
          onOpenChange={(next) => {
            if (!next) closeCustomize()
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/45" />
            <Dialog.Viewport className="fixed inset-0 z-50 flex items-stretch justify-end">
              <Dialog.Popup
                {...portalAttrs.dataAttributes}
                style={portalAttrs.scopeStyle}
                initialFocus={closeBtnRef}
                data-appearance-part="customize-inspector"
                data-customize-dock="sheet"
                className="flex h-full w-full max-w-full flex-col bg-background text-ink outline-none"
              >
                <Dialog.Title className="sr-only">
                  Customize appearance
                </Dialog.Title>
                <InspectorBody
                  closeButtonRef={closeBtnRef}
                  onClose={closeCustomize}
                />
              </Dialog.Popup>
            </Dialog.Viewport>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </>
  )
}
