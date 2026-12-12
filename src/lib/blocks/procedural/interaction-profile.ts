/**
 * Theorem Artifact Interaction Profile 0.1 (`@theorem/procedural`).
 *
 * Narrow consumer of Composable Design Framework 1.1:
 *  - Shared appearance tokens (`dusk`, `graphite`, `pearl`) with verified
 *    WCAG AA/AAA contrast ratios and reduced-transparency solid fallbacks
 *    independent of scene artwork colors (`AIC-08`).
 *  - Open, extensible Control Contribution Contract & compatible presenter
 *    slots (`AIC-02`, `AIC-03`, `AIC-06`) — role names are open metadata, not
 *    a closed built-in enum.
 *  - Inspectable dock placement budget so overflowing "primary" requests
 *    preserve a clean shared dock while remaining discoverable in `More`.
 *  - Instance-scoped dispatch fences so pending async operations stay strictly
 *    bound to their originating artifact instance even when focus switches
 *    between mounted artifacts (`AIC-06`).
 *  - Measured composer/viewport layout solver consuming live host exclusions
 *    (`window.theorem.presentation`) and `visualViewport` without hardcoded
 *    bottom offsets (`AIC-05`).
 *  - Explicit user layout customization (`AIC-10`) kept strictly in view
 *    composition state, never polluting domain packages or `world.revision`.
 */
import type { ReactNode } from 'react'
import type { ProceduralWorld } from './world'

export type ArtifactThemeId = 'dusk' | 'graphite' | 'pearl'

export interface ArtifactAppearanceState {
  readonly theme: ArtifactThemeId
  readonly reducedMotion: boolean
  readonly reducedTransparency: boolean
}

export interface ArtifactThemeTokens {
  readonly id: ArtifactThemeId
  readonly label: string
  readonly colorScheme: 'dark' | 'light'
  readonly swatch: string
  /** Translucent frosted-glass surface with deliberate opacity floor for moving scenes. */
  readonly surface: string
  /** Opaque fallback surface for reduced-transparency mode & contrast verification. */
  readonly solid: string
  readonly control: string
  readonly text: string
  readonly muted: string
  readonly quiet: string
  readonly accent: string
  readonly accentInk: string
  readonly focus: string
  readonly edge: string
  readonly shadow: string
  readonly handleBg: string
  readonly handleBorder: string
  readonly handleDotBorder: string
  readonly handleDotBg: string
  readonly handleDotCore: string
  readonly handleText: string
  readonly toastBg: string
  readonly toastText: string
  readonly toastBorder: string
}

/**
 * Shared appearance roles derived from the validated Artifact Control Study
 * (`dusk`, `graphite`, `pearl`). Every text/ink token meets >= 4.5:1 WCAG 2.2
 * AA contrast against its opaque surface fallback (and >= 4.8:1 even for quiet
 * labels). Scene colors remain strictly independent inputs.
 */
export const ARTIFACT_THEMES: Record<ArtifactThemeId, ArtifactThemeTokens> = {
  dusk: {
    id: 'dusk',
    label: 'Dusk',
    colorScheme: 'dark',
    swatch: '#30243e',
    surface: 'rgba(32, 28, 41, 0.95)',
    solid: '#201c29',
    control: '#302a3b',
    text: '#f4eef7',
    muted: '#bdb2c9',
    quiet: '#9689a5',
    accent: '#d6c6ed',
    accentInk: '#2d213d',
    focus: '#ecd9ff',
    edge: 'rgba(240, 225, 255, 0.14)',
    shadow: '0 10px 36px rgba(0, 0, 0, 0.34)',
    handleBg: '#261f32',
    handleBorder: '#79678b',
    handleDotBorder: '#e5d9f7',
    handleDotBg: '#2b2239',
    handleDotCore: '#eee5f7',
    handleText: '#f4eef7',
    toastBg: '#282231',
    toastText: '#eee5f6',
    toastBorder: '#5a4e68',
  },
  graphite: {
    id: 'graphite',
    label: 'Graphite',
    colorScheme: 'dark',
    swatch: '#2b343b',
    surface: 'rgba(27, 31, 35, 0.96)',
    solid: '#1b1f23',
    control: '#2d343b',
    text: '#eef3f6',
    muted: '#b2bec8',
    quiet: '#8999a7',
    accent: '#c8d9e4',
    accentInk: '#22333e',
    focus: '#d9f0ff',
    edge: 'rgba(225, 240, 255, 0.14)',
    shadow: '0 10px 36px rgba(0, 0, 0, 0.36)',
    handleBg: '#20262c',
    handleBorder: '#637382',
    handleDotBorder: '#d7e6f0',
    handleDotBg: '#242c33',
    handleDotCore: '#eef3f6',
    handleText: '#eef3f6',
    toastBg: '#22272c',
    toastText: '#eef3f6',
    toastBorder: '#4e5b66',
  },
  pearl: {
    id: 'pearl',
    label: 'Pearl',
    colorScheme: 'light',
    swatch: '#e8deef',
    surface: 'rgba(242, 237, 246, 0.96)',
    solid: '#f2edf6',
    control: '#e4dce9',
    text: '#292332',
    muted: '#5e5069',
    quiet: '#6c5d76',
    accent: '#72518f',
    accentInk: '#fffaff',
    focus: '#684284',
    edge: 'rgba(62, 36, 81, 0.18)',
    shadow: '0 10px 36px rgba(0, 0, 0, 0.24)',
    handleBg: '#f2edf6',
    handleBorder: '#7d688f',
    handleDotBorder: '#5f4378',
    handleDotBg: '#f6f2fa',
    handleDotCore: '#5f4378',
    handleText: '#292332',
    toastBg: '#f2edf6',
    toastText: '#292332',
    toastBorder: '#9784a8',
  },
}

export function resolveThemeTokens(state: ArtifactAppearanceState): ArtifactThemeTokens {
  return Object.hasOwn(ARTIFACT_THEMES, state.theme)
    ? ARTIFACT_THEMES[state.theme]
    : ARTIFACT_THEMES.dusk
}

/** Parse a 6-digit hex color into linear-sRGB relative luminance (WCAG 2.2). */
export function relativeLuminanceHex(hex: string): number {
  const clean = hex.replace(/^#/, '')
  if (!/^[0-9a-f]{6}$/i.test(clean)) return 0
  const channels = [0, 2, 4].map((i) => {
    const s = Number.parseInt(clean.slice(i, i + 2), 16) / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
}

/** WCAG 2.2 contrast ratio between two opaque 6-digit hex colors. */
export function wcagContrastHex(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminanceHex(fgHex)
  const l2 = relativeLuminanceHex(bgHex)
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2))
}

/** Explicit user layout composition override — view state ONLY, never domain data (`AIC-10`). */
export interface ArtifactLayoutComposition {
  readonly dockPosition: 'above-composer' | 'top'
  readonly shotNavigation: 'dock-picker' | 'top-bar'
}

export const DEFAULT_LAYOUT_COMPOSITION: ArtifactLayoutComposition = {
  dockPosition: 'above-composer',
  shotNavigation: 'dock-picker',
}

/** Open control contribution kinds (extensible via `'custom'` + compatible presenter). */
export type ArtifactContributionKind = 'action' | 'number' | 'choice' | 'boolean' | 'text' | 'custom'

/** Requested placement surface for a contribution; host resolves actual placement cleanly. */
export type ArtifactContributionSurface = 'dock' | 'more' | 'inspector' | 'panel'

export interface ArtifactContributionChoiceOption {
  readonly value: string
  readonly label: string
  readonly description?: string
}

export interface ArtifactContributionSchema {
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly unit?: string
  readonly options?: ReadonlyArray<ArtifactContributionChoiceOption>
  readonly placeholder?: string
}

export interface ArtifactDispatchContext {
  readonly instanceId: string
  readonly worldId: string
  readonly runId: string
  readonly expectedRevision?: number
  readonly source: 'dock' | 'menu' | 'inspector' | 'handle' | 'keyboard' | 'agent' | 'presenter'
  readonly dispatchSeq: number
  readonly notify: (message: string) => void
}

export interface ArtifactPresenterContext {
  readonly contribution: ArtifactContributionDescriptor
  readonly instanceId: string
  readonly world: ProceduralWorld
  readonly appearance: ArtifactAppearanceState
  readonly tokens: ArtifactThemeTokens
  readonly value: unknown
  readonly busy: boolean
  readonly available: boolean
  readonly unavailableReason?: string
  readonly dispatch: (payload?: unknown) => Promise<ArtifactDispatchOutcome>
  readonly closePanel: () => void
  readonly notify: (message: string) => void
}

/**
 * Declarative field for open schema-driven presenter panels when an agent or
 * App contributes an unfamiliar control without supplying custom React JSX.
 */
export interface ArtifactDeclarativeField {
  readonly key: string
  readonly label: string
  readonly description?: string
  readonly kind: 'number' | 'choice' | 'boolean' | 'text'
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly unit?: string
  readonly options?: ReadonlyArray<ArtifactContributionChoiceOption>
  readonly read: () => unknown
  readonly write: (value: unknown) => void | Promise<void>
}

/**
 * Compatible presenter reference for an open contribution (`AIC-02`).
 * Supports either a custom React render function OR declarative fields/metrics
 * rendered inside the shared profile's floating surface with automatic fallback.
 */
export interface ArtifactCompatiblePresenter {
  readonly id: string
  readonly kind: 'panel' | 'inline-row'
  readonly title?: string
  readonly subtitle?: string
  readonly render?: (ctx: ArtifactPresenterContext) => ReactNode
  readonly fields?: ReadonlyArray<ArtifactDeclarativeField>
  readonly summary?: () => string
  readonly primaryActionLabel?: string
}

/**
 * Open Control Contribution Descriptor (`THEOREM-ARTIFACT-INTERACTION-PROFILE-0.1` §6).
 *
 * Role strings are open extensible metadata (never a closed built-in enum).
 * Any App or agent with host source frozen can register an unfamiliar action
 * and optional compatible presenter through `world.registerContribution(...)`.
 */
export interface ArtifactContributionDescriptor {
  /** Stable contribution identity unique within this artifact instance. */
  readonly id: string
  /** Existing or newly authored semantic operation identifier. */
  readonly operationId: string
  /** Extensible semantic role metadata (e.g. `'transport.primary'`, `'analysis.measure'`, `'field.burst'`). */
  readonly role: string
  readonly kind: ArtifactContributionKind
  readonly label: string
  readonly shortLabel?: string
  readonly description?: string
  readonly accessibleName?: string
  readonly icon?: string
  readonly shortcut?: string
  readonly targetSubjectId?: string
  readonly requestedSurface?: ArtifactContributionSurface
  readonly priority?: number
  readonly schema?: ArtifactContributionSchema
  readonly read?: () => unknown
  readonly available?: () => boolean
  readonly unavailableReason?: () => string | undefined
  readonly busy?: () => boolean
  readonly presenter?: ArtifactCompatiblePresenter
  readonly run: (payload: unknown, ctx: ArtifactDispatchContext) => unknown | Promise<unknown>
}

export interface ArtifactDispatchOutcome {
  readonly status: 'applied' | 'refused' | 'stale-instance' | 'error'
  readonly contributionId: string
  readonly instanceId: string
  readonly dispatchSeq: number
  readonly value?: unknown
  readonly reason?: string
}

export interface ContributionPlacementDecision {
  readonly id: string
  readonly role: string
  readonly requestedSurface: ArtifactContributionSurface
  readonly resolvedSurface: ArtifactContributionSurface
  readonly reason: string
}

export interface ContributionPlacementReport {
  readonly dockBudget: number
  readonly dockItems: ReadonlyArray<ArtifactContributionDescriptor>
  readonly moreItems: ReadonlyArray<ArtifactContributionDescriptor>
  readonly inspectorItems: ReadonlyArray<ArtifactContributionDescriptor>
  readonly decisions: ReadonlyArray<ContributionPlacementDecision>
}

/**
 * Resolve shared placement for open contributions without letting an
 * over-eager caller break the usable dock budget (`§6`).
 *
 * Built-in core dock slots (Play, Time, View Picker, More) stay coherent and
 * stable; custom `'dock'` requests receive at most `maxCustomDockItems`
 * promoted slots (default 1 on wide desktop, 0 on compact phone), and any
 * overflow lands cleanly in the `More` menu with an inspectable reason.
 */
export function resolveContributionPlacement(
  contributions: ReadonlyArray<ArtifactContributionDescriptor>,
  options: { readonly compact?: boolean; readonly maxCustomDockItems?: number } = {},
): ContributionPlacementReport {
  const compact = Boolean(options.compact)
  const dockBudget = options.maxCustomDockItems ?? (compact ? 0 : 1)

  const sorted = [...contributions].sort((a, b) => {
    const pa = a.priority ?? 0
    const pb = b.priority ?? 0
    if (pb !== pa) return pb - pa
    return a.id.localeCompare(b.id)
  })

  const dockItems: Array<ArtifactContributionDescriptor> = []
  const moreItems: Array<ArtifactContributionDescriptor> = []
  const inspectorItems: Array<ArtifactContributionDescriptor> = []
  const decisions: Array<ContributionPlacementDecision> = []

  for (const c of sorted) {
    const requested: ArtifactContributionSurface = c.requestedSurface ?? 'more'
    if (requested === 'inspector') {
      inspectorItems.push(c)
      decisions.push({
        id: c.id,
        role: c.role,
        requestedSurface: requested,
        resolvedSurface: 'inspector',
        reason: 'Placed in contextual selection inspector.',
      })
      continue
    }
    if (requested === 'dock') {
      if (dockItems.length < dockBudget) {
        dockItems.push(c)
        decisions.push({
          id: c.id,
          role: c.role,
          requestedSurface: requested,
          resolvedSurface: 'dock',
          reason: 'Promoted within shared dock budget.',
        })
      } else {
        moreItems.push(c)
        decisions.push({
          id: c.id,
          role: c.role,
          requestedSurface: requested,
          resolvedSurface: 'more',
          reason: compact
            ? 'Overflowed to More menu in compact viewport to preserve composer and touch targets.'
            : `Overflowed to More menu because custom dock budget (${dockBudget}) is full.`,
        })
      }
      continue
    }
    // Both 'more' and 'panel' remain reliably discoverable through the shared More menu
    moreItems.push(c)
    decisions.push({
      id: c.id,
      role: c.role,
      requestedSurface: requested,
      resolvedSurface: 'more',
      reason:
        requested === 'panel'
          ? 'Exposed in More menu to open compatible floating presenter panel.'
          : 'Placed in shared More actions menu.',
    })
  }

  return {
    dockBudget,
    dockItems,
    moreItems,
    inspectorItems,
    decisions,
  }
}

export interface ExclusionBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface StageLayoutMetrics {
  readonly compact: boolean
  readonly wideDesktop: boolean
  readonly composerDetected: boolean
  /** CSS px from bottom of stage to bottom of the Artifact Dock (when above-composer). */
  readonly dockBottomPx: number
  /** Top edge (Y from stage top) of the usable stage area above the dock. */
  readonly safeBottomY: number
  /** Top edge (Y from stage top) of the usable stage area below any optional top override. */
  readonly safeTopY: number
  /** Left edge (X from stage left) of the usable stage area clear of floating navigation (N-07). */
  readonly safeLeftX: number
  /** Right edge (X from stage left) of the usable stage area clear of right side panels (N-07). */
  readonly safeRightX: number
  /** Maximum height for floating panels/sheets so they never clip behind composer or top edge. */
  readonly panelMaxHeightPx: number
}

/**
 * Compute measured dock & panel placement strictly from live host exclusions
 * (the real `[data-appearance-part="composer"]` float), viewport dimensions,
 * and mobile `visualViewport` keyboard inset — zero hardcoded composer offsets!
 */
export function computeStageLayout(input: {
  readonly width: number
  readonly height: number
  readonly visualViewportTop?: number
  readonly visualViewportHeight?: number
  readonly exclusions?: ReadonlyArray<ExclusionBox>
  readonly dockHeight?: number
  readonly layout: ArtifactLayoutComposition
}): StageLayoutMetrics {
  const width = Math.max(280, input.width)
  const height = Math.max(240, input.height)
  const vtop = Math.max(0, input.visualViewportTop ?? 0)
  const vheight = Math.max(200, input.visualViewportHeight ?? height)
  const keyboardOffset = Math.max(0, height - (vtop + vheight))
  const compact = width <= 600
  const dockHeight = input.dockHeight ?? (compact ? 54 : 52)
  const dockGapAboveComposer = compact ? 10 : 12
  const exclusions = input.exclusions ?? []

  // Locate left/right vertical host exclusions (floating navigation sidebar or drawer, N-07).
  let safeLeftX = 0
  let safeRightX = width
  for (const box of exclusions) {
    if (box.width <= 0 || box.height <= 0) continue
    if (box.x <= 28 && box.x + box.width < width * 0.58 && box.height >= height * 0.45) {
      safeLeftX = Math.max(safeLeftX, Math.round(box.x + box.width))
    } else if (
      box.x + box.width >= width - 28 &&
      width - box.x < width * 0.58 &&
      box.height >= height * 0.45
    ) {
      safeRightX = Math.min(safeRightX, Math.round(box.x))
    }
  }
  if (safeRightX - safeLeftX < 200) {
    safeLeftX = 0
    safeRightX = width
  }
  const usableWidth = Math.max(200, safeRightX - safeLeftX)
  const effectiveCompact = usableWidth <= 600
  const effectiveWideDesktop = usableWidth > 1000

  // Locate bottom host exclusion (the real floating glass composer) that overlaps the lower half
  const bottomExclusions = exclusions.filter(
    (box) =>
      box.width > 80 &&
      box.height > 20 &&
      box.y + box.height > height * 0.45 &&
      box.y < height + 20,
  )
  let composerTopY = vtop + vheight - (compact ? 12 : 20)
  let composerDetected = false
  if (bottomExclusions.length > 0) {
    composerTopY = Math.min(...bottomExclusions.map((b) => b.y))
    composerDetected = true
  }

  // Locate any top host exclusions (e.g. "Show conversation" control)
  const topExclusions = exclusions.filter(
    (box) => box.width > 20 && box.height > 16 && box.y < height * 0.25,
  )
  const hostTopClearY =
    topExclusions.length > 0
      ? Math.max(...topExclusions.map((b) => b.y + b.height)) + 8
      : vtop + 12

  // Ensure dock clears BOTH measured composer exclusion AND any visualViewport keyboard
  const visibleFootY = vtop + vheight - (compact ? 10 : 16)
  const anchorY = composerDetected
    ? Math.min(composerTopY - dockGapAboveComposer, visibleFootY)
    : visibleFootY
  const dockBottomPx = Math.max(
    compact ? 12 + keyboardOffset : 20 + keyboardOffset,
    Math.round(height - anchorY),
  )

  const topBarReserve =
    input.layout.dockPosition === 'top' || input.layout.shotNavigation === 'top-bar'
      ? (compact ? 64 : 68)
      : 0
  const safeTopY = Math.max(hostTopClearY, vtop + 12 + topBarReserve)
  const safeBottomY =
    input.layout.dockPosition === 'above-composer'
      ? Math.max(safeTopY + 80, height - dockBottomPx - dockHeight - 14)
      : Math.max(safeTopY + 80, (composerDetected ? composerTopY - 14 : visibleFootY - 14))

  const panelMaxHeightPx = Math.max(120, Math.round(safeBottomY - safeTopY - 8))

  return {
    compact: effectiveCompact,
    wideDesktop: effectiveWideDesktop,
    composerDetected,
    dockBottomPx,
    safeBottomY,
    safeTopY,
    safeLeftX,
    safeRightX,
    panelMaxHeightPx,
  }
}

export function formatTimecode(seconds: number): string {
  const clamped = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  const mins = Math.floor(clamped / 60)
  const secs = clamped % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}
