// SOURCING: CDF 1.2 §4 (CDF12-R05, CDF12-R09..11, CDF12-A01) and Modern Web Guidance (`css-layout`, `size-aware-styling`).
// Content-aware two-pane layout primitive consuming resolved CDF profile relationships.
// Preserves DOM/React tree identity across `columns` <-> `overlay` transitions so focus,
// IME composition, and live views never remount on resize.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useScopedAppearance } from '@/lib/appearance'
import { resolveTwoPaneAllocation } from '@/lib/cdf/relationships'
import type {
  TwoPaneAllocationResult,
  TwoPaneMode,
} from '@/lib/cdf/relationships'
import type { ResolvedCdfProfile } from '@/lib/cdf/profiles'
import { cn } from '@/lib/utils'

const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect

export type CdfTwoPaneProps = {
  main: ReactNode
  inspector: ReactNode
  /** Optional explicit profile override (e.g., scoped workspace or `cdf12-fixture-v1` specimen). */
  profile?: Pick<
    ResolvedCdfProfile,
    | 'profileId'
    | 'minMainCssPx'
    | 'minInspectorCssPx'
    | 'maxInspectorCssPx'
    | 'inspectorFraction'
    | 'trackGapPx'
    | 'groupGapPx'
    | 'sectionGapPx'
  >
  /** Optional explicit content-box width override when known ahead of ResizeObserver. */
  explicitWidthCssPx?: number
  /** Extra width the main pane must gain before overlay returns to columns (CDF12-R11). */
  hysteresisPx?: number
  inspectorOpenInOverlay?: boolean
  inspectorAriaLabel?: string
  className?: string
  mainClassName?: string
  inspectorClassName?: string
  onAllocationChange?: (allocation: TwoPaneAllocationResult) => void
}

function measureContentBoxInlineWidth(element: HTMLElement): number {
  const style = getComputedStyle(element)
  const padStart =
    Number.parseFloat(style.paddingInlineStart || style.paddingLeft) || 0
  const padEnd =
    Number.parseFloat(style.paddingInlineEnd || style.paddingRight) || 0
  // clientWidth includes padding but excludes border and vertical scrollbar; subtracting
  // padding once yields the exact allocated content-box width W (CDF12-R09).
  return Math.max(0, element.clientWidth - padStart - padEnd)
}

export function CdfTwoPaneLayout({
  main,
  inspector,
  profile: profileOverride,
  explicitWidthCssPx,
  hysteresisPx = 16,
  inspectorOpenInOverlay = true,
  inspectorAriaLabel = 'Inspector',
  className,
  mainClassName,
  inspectorClassName,
  onAllocationChange,
}: CdfTwoPaneProps) {
  const { containerRef, profile, allocation } = usePaneAllocation({
    profile: profileOverride,
    explicitWidthCssPx,
    hysteresisPx,
    onAllocationChange,
  })
  const style = {
    position: 'relative',
    display: 'grid',
    gridTemplateColumns:
      allocation.mode === 'columns' ? 'minmax(0, 1fr) auto' : 'minmax(0, 1fr)',
    columnGap: allocation.consumedInlineGap,
    '--cdf-track-gap': `${allocation.consumedInlineGap}px`,
    '--cdf-group-gap': `${allocation.groupGap}px`,
    '--cdf-section-gap': `${allocation.sectionGap}px`,
    '--cdf-min-main': `${profile.minMainCssPx}px`,
    '--cdf-min-inspector': `${profile.minInspectorCssPx}px`,
    '--cdf-max-inspector': `${profile.maxInspectorCssPx}px`,
    '--cdf-resolved-inspector': `${allocation.inspectorWidth}px`,
  } as CSSProperties

  const showInspector = allocation.mode === 'columns' || inspectorOpenInOverlay

  return (
    <div
      ref={containerRef}
      data-cdf-two-pane=""
      data-cdf-mode={allocation.mode}
      data-cdf-profile={profile.profileId}
      data-cdf-group-gap={allocation.groupGap}
      data-cdf-section-gap={allocation.sectionGap}
      style={style}
      className={cn('min-w-0', className)}
    >
      <div
        data-cdf-pane="main"
        style={{
          inlineSize:
            allocation.mode === 'columns'
              ? `${allocation.mainWidth}px`
              : '100%',
        }}
        className={cn('min-w-0', mainClassName)}
      >
        {main}
      </div>
      <aside
        aria-label={inspectorAriaLabel}
        data-cdf-pane="inspector"
        hidden={!showInspector}
        style={{
          inlineSize: `min(100%, ${allocation.inspectorWidth}px)`,
          ...(allocation.mode === 'overlay' && {
            position: 'absolute',
            insetInlineEnd: 0,
            insetBlock: 0,
            zIndex: 1,
          }),
        }}
        className={cn('min-w-0', inspectorClassName)}
      >
        {inspector}
      </aside>
    </div>
  )
}

/** Shared measurement for CSS panes and imperative splitters such as Dockview. */
export function usePaneAllocation({
  profile: profileOverride,
  explicitWidthCssPx,
  hysteresisPx = 16,
  onAllocationChange,
  minimumToolWidth = 0,
}: Omit<CdfTwoPaneProps, 'main' | 'inspector'> & {
  minimumToolWidth?: number
} = {}) {
  const appearance = useScopedAppearance()
  const profile = profileOverride ?? appearance.cdfProfile
  const preferred = profileOverride
    ? undefined
    : appearance.geometry.preferredInspectorWidthPx
  const containerRef = useRef<HTMLDivElement | null>(null)
  const previousModeRef = useRef<TwoPaneMode | undefined>(undefined)
  const [measuredWidth, setMeasuredWidth] = useState<number>(
    explicitWidthCssPx ?? 1024,
  )

  useIsomorphicLayoutEffect(() => {
    if (explicitWidthCssPx !== undefined) {
      setMeasuredWidth(explicitWidthCssPx)
      return
    }
    const el = containerRef.current
    if (!el) return
    const update = () => {
      const next = measureContentBoxInlineWidth(el)
      setMeasuredWidth((prev) => (Math.abs(prev - next) >= 0.25 ? next : prev))
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    let raf = 0
    const observer = new ResizeObserver(() => {
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0
          update()
        })
      }
    })
    observer.observe(el)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [explicitWidthCssPx])

  const effectiveWidth = explicitWidthCssPx ?? measuredWidth
  const allocation = useMemo(() => {
    const ratio =
      profile.groupGapPx > 0 ? profile.sectionGapPx / profile.groupGapPx : 2
    const solved = resolveTwoPaneAllocation({
      contentWidth: effectiveWidth,
      minMain: profile.minMainCssPx,
      minInspector: Math.max(minimumToolWidth, profile.minInspectorCssPx),
      maxInspector: Math.max(minimumToolWidth, profile.maxInspectorCssPx),
      preferredInspectorFraction: preferred
        ? preferred / Math.max(1, effectiveWidth)
        : profile.inspectorFraction,
      trackGap: profile.trackGapPx,
      groupGap: profile.groupGapPx,
      sectionToGroupRatio: ratio,
      previousMode: previousModeRef.current,
      hysteresisPx,
    })
    return solved
  }, [
    effectiveWidth,
    preferred,
    minimumToolWidth,
    profile.minMainCssPx,
    profile.minInspectorCssPx,
    profile.maxInspectorCssPx,
    profile.inspectorFraction,
    profile.trackGapPx,
    profile.groupGapPx,
    profile.sectionGapPx,
    hysteresisPx,
  ])

  useEffect(() => {
    previousModeRef.current = allocation.mode
    onAllocationChange?.(allocation)
  }, [allocation, onAllocationChange])

  return { containerRef, profile, allocation }
}
