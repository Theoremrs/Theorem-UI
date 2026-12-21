// SOURCING: Surface arrangement model, optional panel removal with atomic owned-action
// retirement, deterministic narrow/wide responsive reflow, focus transfer, and staged
// required-role removal guard (SPEC-THEOREM-BLOCK-SYSTEM-1.0 §4, BS-019).
import { REVIEW_REQUIRED_OPERATIONS, REVIEW_ROLE_ID, semverMajor } from './contracts'

export interface ArrangementOwnedAction {
  readonly actionId: string
  readonly label: string
  readonly ownerPlacementId: string
  readonly ownerInstanceId: string
  readonly roleId: string
  readonly shortcut?: string
  readonly required?: boolean
  readonly handler?: (payload?: Readonly<Record<string, unknown>>) => unknown
}

export interface PanelDimensions {
  readonly minWidthPx: number
  readonly preferredWidthPx: number
  readonly maxWidthPx?: number
  readonly minHeightPx: number
}

export interface PanelKeyboardAccess {
  readonly shortcut?: string
  readonly tabStop: boolean
}

export interface ArrangementLayoutRules {
  readonly narrowBreakpointPx: number
  readonly composerMinHeightPx: number
  readonly gapPx?: number
}

export interface RequiredRolePolicy {
  readonly roleId: string
  readonly roleVersion: string
  readonly requiredOperations: readonly string[]
}

export interface ArrangementPanelSpec {
  readonly roleId: string
  readonly roleVersion: string
  readonly instanceId: string
  readonly placementId: string
  readonly title: string
  readonly required: boolean
  readonly requiredOperations?: readonly string[]
  readonly declaredOperations?: readonly string[]
  readonly compatibleSubstitutes?: readonly string[]
  readonly dimensions: PanelDimensions
  readonly priority: number
  readonly readingOrder: number
  readonly keyboardAccess: PanelKeyboardAccess
  readonly focusDestination: string
  readonly focusFallbackChain?: readonly string[]
  readonly themeRevision: string
  readonly ownedActions: readonly ArrangementOwnedAction[]
}

export interface ArrangementRoot {
  readonly arrangementId: string
  readonly revision: number
  readonly themeRevision: string
  readonly requiredRoles: readonly RequiredRolePolicy[]
  readonly layoutRules: ArrangementLayoutRules
  readonly panels: readonly ArrangementPanelSpec[]
}

export interface PanelRect {
  readonly placementId: string
  readonly instanceId: string
  readonly roleId: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly right: number
  readonly bottom: number
  readonly clipped: boolean
  readonly minWidthPx: number
  readonly minHeightPx: number
  readonly readingOrder: number
}

export interface ComposerRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly top: number
  readonly bottom: number
  readonly clearOfPanels: boolean
}

export interface ArrangementGeometry {
  readonly viewportWidth: number
  readonly viewportHeight: number
  readonly mode: 'narrow' | 'wide'
  readonly panels: readonly PanelRect[]
  readonly composerRect: ComposerRect
  readonly hasClippedControls: boolean
  readonly hasComposerOverlap: boolean
}

export interface StagedArrangementEdit {
  readonly baseRevision: number
  readonly candidatePanels: readonly ArrangementPanelSpec[]
  readonly removedPlacementIds: readonly string[]
  readonly missingRequiredRoles: readonly string[]
  readonly reason: string
}

export type ArrangementRemovalOutcome =
  | {
      readonly status: 'committed'
      readonly activeRootChanged: true
      readonly activeRoot: ArrangementRoot
      readonly stagedArrangement: null
      readonly removedPlacementId: string
      readonly retiredActionIds: readonly string[]
      readonly nextFocusTarget: string
      readonly missingRequiredRoles: readonly []
      readonly message: string
    }
  | {
      readonly status: 'staged'
      readonly activeRootChanged: false
      readonly activeRoot: ArrangementRoot
      readonly stagedArrangement: StagedArrangementEdit
      readonly missingRequiredRoles: readonly string[]
      readonly message: string
      readonly recovery: string
    }

export type CommandInvocationOutcome =
  | {
      readonly ok: true
      readonly actionId: string
      readonly ownerPlacementId: string
      readonly ownerInstanceId: string
      readonly result: unknown
    }
  | {
      readonly ok: false
      readonly code: 'action_retired' | 'unknown_action'
      readonly actionId: string
      readonly message: string
    }

export interface ArrangementValidationResult {
  readonly valid: boolean
  readonly missingRequiredRoles: readonly string[]
  readonly issues: readonly string[]
}

export interface ArrangementInvariantAudit {
  readonly ok: boolean
  readonly orphanCommands: readonly string[]
  readonly missingRequiredRoles: readonly string[]
  readonly clippedPanels: readonly string[]
  readonly composerOverlap: boolean
  readonly readingOrderMonotonic: boolean
  readonly focusLostToBody: boolean
}

export function sortPanelsByReadingOrder(
  panels: readonly ArrangementPanelSpec[],
): ArrangementPanelSpec[] {
  return [...panels].sort(
    (a, b) =>
      a.readingOrder - b.readingOrder ||
      b.priority - a.priority ||
      a.placementId.localeCompare(b.placementId),
  )
}

/**
 * Checks whether a single panel satisfies a required role policy (matching roleId,
 * compatible semver major version, and all required operations declared).
 */
export function panelSatisfiesRequiredRole(
  panel: ArrangementPanelSpec,
  policy: RequiredRolePolicy,
): boolean {
  if (panel.roleId !== policy.roleId) return false
  const wantMajor = semverMajor(policy.roleVersion)
  const haveMajor = semverMajor(panel.roleVersion)
  if (wantMajor === null || haveMajor === null || wantMajor !== haveMajor) {
    return false
  }
  const declared = new Set(panel.declaredOperations ?? [])
  return policy.requiredOperations.every((op) => declared.has(op))
}

/**
 * Validates that an arrangement root satisfies every required role policy and has
 * no duplicate placement IDs.
 */
export function validateArrangementRoot(
  root: ArrangementRoot,
): ArrangementValidationResult {
  const issues: string[] = []
  const missingRequiredRoles: string[] = []
  const seenPlacements = new Set<string>()

  for (const panel of root.panels) {
    if (seenPlacements.has(panel.placementId)) {
      issues.push(`Duplicate placementId "${panel.placementId}" in arrangement.`)
    }
    seenPlacements.add(panel.placementId)
  }

  for (const policy of root.requiredRoles) {
    const covered = root.panels.some((panel) =>
      panelSatisfiesRequiredRole(panel, policy),
    )
    if (!covered) {
      missingRequiredRoles.push(policy.roleId)
      issues.push(
        `Required role "${policy.roleId}@${policy.roleVersion}" has no compatible placement.`,
      )
    }
  }

  return {
    valid: missingRequiredRoles.length === 0 && issues.length === 0,
    missingRequiredRoles,
    issues,
  }
}

/**
 * Resolves the deterministic visible focus destination when `removedPanel` is
 * unmounted from the arrangement. Never selects a removed placement.
 */
export function resolveNextFocusTarget(
  removedPanel: ArrangementPanelSpec,
  survivingPanels: readonly ArrangementPanelSpec[],
): string {
  const survivingIds = new Set(survivingPanels.map((p) => p.placementId))
  const candidates = [
    removedPanel.focusDestination,
    ...(removedPanel.focusFallbackChain ?? []),
    ...sortPanelsByReadingOrder(survivingPanels).map((p) => p.placementId),
    'composer',
    'recovery',
  ]
  for (const candidate of candidates) {
    if (candidate === 'composer' || candidate === 'recovery') {
      return candidate
    }
    if (candidate !== removedPanel.placementId && survivingIds.has(candidate)) {
      return candidate
    }
  }
  return 'composer'
}

/**
 * Computes deterministic narrow (`360px` / `640px`) and wide (`1440px`) layout
 * geometry for the surviving panels and composer bar. Guarantees:
 * - Surviving neighbors expand to reclaim space when an optional panel is removed.
 * - Composer clearance (`composerRect.height >= 56` and `panel.bottom <= composerRect.top`).
 * - Zero clipped controls (`panel.right <= viewportWidth`, `panel.width >= effectiveMinWidth`).
 */
export function computeArrangementGeometry(
  root: ArrangementRoot,
  viewport: { readonly width: number; readonly height: number },
): ArrangementGeometry {
  const viewportWidth = Math.max(240, Math.floor(viewport.width))
  const viewportHeight = Math.max(200, Math.floor(viewport.height))
  const gapPx = Math.max(0, root.layoutRules.gapPx ?? 8)
  const composerHeight = Math.max(56, root.layoutRules.composerMinHeightPx)
  const composerTop = Math.max(0, viewportHeight - composerHeight)
  const availableHeight = Math.max(0, composerTop - gapPx)
  const ordered = sortPanelsByReadingOrder(root.panels)

  const totalMinWidth = ordered.reduce((sum, p) => sum + p.dimensions.minWidthPx, 0)
  const horizontalGapTotal = Math.max(0, ordered.length - 1) * gapPx
  const fitsWide =
    viewportWidth >= root.layoutRules.narrowBreakpointPx &&
    totalMinWidth + horizontalGapTotal <= viewportWidth
  const mode: 'narrow' | 'wide' = fitsWide ? 'wide' : 'narrow'

  const panelRects: PanelRect[] = []

  if (mode === 'wide') {
    const usableWidth = Math.max(0, viewportWidth - horizontalGapTotal)
    const totalPreferred = ordered.reduce(
      (sum, p) => sum + Math.max(p.dimensions.minWidthPx, p.dimensions.preferredWidthPx),
      0,
    )

    // First allocate each panel's minWidthPx, then distribute remaining space
    // proportionally to preferredWidthPx (clamped to maxWidthPx), redistributing
    // any capped remainder to uncapped neighbors so surviving panels expand cleanly.
    const widths = ordered.map((p) => p.dimensions.minWidthPx)
    let remaining = Math.max(0, usableWidth - totalMinWidth)
    const maxWidths = ordered.map((p) => p.dimensions.maxWidthPx ?? Number.POSITIVE_INFINITY)

    for (let pass = 0; pass < 4 && remaining > 0; pass += 1) {
      const growableIndices = ordered
        .map((_, idx) => idx)
        .filter((idx) => (widths[idx] ?? 0) < (maxWidths[idx] ?? Number.POSITIVE_INFINITY))
      if (growableIndices.length === 0) break

      const weightSum = growableIndices.reduce(
        (sum, idx) =>
          sum +
          Math.max(
            1,
            ordered[idx]?.dimensions.preferredWidthPx || totalPreferred / ordered.length,
          ),
        0,
      )
      let distributed = 0
      for (const idx of growableIndices) {
        const panel = ordered[idx]
        const curWidth = widths[idx] ?? 0
        const maxWidth = maxWidths[idx] ?? Number.POSITIVE_INFINITY
        if (!panel) continue
        const weight = Math.max(
          1,
          panel.dimensions.preferredWidthPx || totalPreferred / ordered.length,
        )
        const share = (remaining * weight) / weightSum
        const headroom = maxWidth - curWidth
        const grant = Math.min(share, headroom)
        widths[idx] = curWidth + grant
        distributed += grant
      }
      if (distributed <= 0.01) break
      remaining = Math.max(0, remaining - distributed)
    }

    // Integer rounding while keeping exact right edge within viewportWidth.
    const roundedWidths = widths.map((w) => Math.floor(w))
    let leftoverPx = Math.max(
      0,
      usableWidth - roundedWidths.reduce((sum, w) => sum + w, 0),
    )
    for (let idx = 0; idx < roundedWidths.length && leftoverPx > 0; idx += 1) {
      const cur = roundedWidths[idx] ?? 0
      const maxWidth = maxWidths[idx] ?? Number.POSITIVE_INFINITY
      if (cur + 1 <= maxWidth) {
        roundedWidths[idx] = cur + 1
        leftoverPx -= 1
      }
    }

    let cursorX = 0
    for (let idx = 0; idx < ordered.length; idx += 1) {
      const panel = ordered[idx]
      if (!panel) continue
      const width = roundedWidths[idx] ?? panel.dimensions.minWidthPx
      const height = Math.max(1, availableHeight)
      const right = cursorX + width
      const bottom = height
      const clipped =
        width < panel.dimensions.minWidthPx ||
        right > viewportWidth ||
        bottom > composerTop
      panelRects.push({
        placementId: panel.placementId,
        instanceId: panel.instanceId,
        roleId: panel.roleId,
        x: cursorX,
        y: 0,
        width,
        height,
        right,
        bottom,
        clipped,
        minWidthPx: panel.dimensions.minWidthPx,
        minHeightPx: panel.dimensions.minHeightPx,
        readingOrder: panel.readingOrder,
      })
      cursorX = right + gapPx
    }
  } else {
    // Narrow stacked mode (`360px` / `640px`): full viewport width per panel,
    // partitioned vertically above the composer so composer clearance is preserved.
    const verticalGapTotal = Math.max(0, ordered.length - 1) * gapPx
    const usableHeight = Math.max(ordered.length, availableHeight - verticalGapTotal)
    const perPanelHeight =
      ordered.length > 0 ? Math.floor(usableHeight / ordered.length) : 0
    let cursorY = 0
    for (let idx = 0; idx < ordered.length; idx += 1) {
      const panel = ordered[idx]
      if (!panel) continue
      const isLast = idx === ordered.length - 1
      const height = isLast
        ? Math.max(1, availableHeight - cursorY)
        : Math.max(1, perPanelHeight)
      const width = viewportWidth
      const right = width
      const bottom = cursorY + height
      const effectiveMinWidth = Math.min(panel.dimensions.minWidthPx, viewportWidth)
      const clipped =
        width < effectiveMinWidth || right > viewportWidth || bottom > composerTop
      panelRects.push({
        placementId: panel.placementId,
        instanceId: panel.instanceId,
        roleId: panel.roleId,
        x: 0,
        y: cursorY,
        width,
        height,
        right,
        bottom,
        clipped,
        minWidthPx: effectiveMinWidth,
        minHeightPx: panel.dimensions.minHeightPx,
        readingOrder: panel.readingOrder,
      })
      cursorY = bottom + gapPx
    }
  }

  const maxPanelBottom = panelRects.reduce((max, p) => Math.max(max, p.bottom), 0)
  const composerRect: ComposerRect = {
    x: 0,
    y: composerTop,
    width: viewportWidth,
    height: composerHeight,
    top: composerTop,
    bottom: composerTop + composerHeight,
    clearOfPanels: maxPanelBottom <= composerTop,
  }

  return {
    viewportWidth,
    viewportHeight,
    mode,
    panels: panelRects,
    composerRect,
    hasClippedControls: panelRects.some((p) => p.clipped),
    hasComposerOverlap: !composerRect.clearOfPanels,
  }
}

export function createDefaultCodeArrangement(options?: {
  readonly themeRevision?: string
  readonly actionHandlers?: Readonly<
    Record<string, (payload?: Readonly<Record<string, unknown>>) => unknown>
  >
}): ArrangementRoot {
  const themeRevision = options?.themeRevision ?? 'sunset-dock@1.0.0'
  const handlers = options?.actionHandlers ?? {}

  return {
    arrangementId: 'theorem.code.default',
    revision: 1,
    themeRevision,
    requiredRoles: [
      {
        roleId: 'theorem.conversation',
        roleVersion: '1.0.0',
        requiredOperations: ['compose', 'send'],
      },
      {
        roleId: REVIEW_ROLE_ID,
        roleVersion: '1.0.0',
        requiredOperations: [...REVIEW_REQUIRED_OPERATIONS],
      },
    ],
    layoutRules: {
      narrowBreakpointPx: 768,
      composerMinHeightPx: 64,
      gapPx: 8,
    },
    panels: [
      {
        roleId: 'theorem.conversation',
        roleVersion: '1.0.0',
        instanceId: 'conversation',
        placementId: 'placement-conversation',
        title: 'Conversation',
        required: true,
        requiredOperations: ['compose', 'send'],
        declaredOperations: ['compose', 'send'],
        dimensions: {
          minWidthPx: 300,
          preferredWidthPx: 540,
          minHeightPx: 140,
        },
        priority: 100,
        readingOrder: 1,
        keyboardAccess: { shortcut: 'Mod+1', tabStop: true },
        focusDestination: 'composer',
        focusFallbackChain: ['composer', 'recovery'],
        themeRevision,
        ownedActions: [
          {
            actionId: 'conversation.focusComposer',
            label: 'Focus composer',
            ownerPlacementId: 'placement-conversation',
            ownerInstanceId: 'conversation',
            roleId: 'theorem.conversation',
            shortcut: 'Mod+L',
            required: true,
            handler: handlers['conversation.focusComposer'],
          },
        ],
      },
      {
        roleId: REVIEW_ROLE_ID,
        roleVersion: '1.0.0',
        instanceId: 'review',
        placementId: 'placement-review',
        title: 'Review',
        required: true,
        requiredOperations: [...REVIEW_REQUIRED_OPERATIONS],
        declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
        compatibleSubstitutes: ['theorem.code.review'],
        dimensions: {
          minWidthPx: 320,
          preferredWidthPx: 560,
          minHeightPx: 160,
        },
        priority: 90,
        readingOrder: 2,
        keyboardAccess: { shortcut: 'Mod+2', tabStop: true },
        focusDestination: 'placement-conversation',
        focusFallbackChain: ['placement-conversation', 'composer'],
        themeRevision,
        ownedActions: [
          {
            actionId: 'review.refresh',
            label: 'Refresh Review',
            ownerPlacementId: 'placement-review',
            ownerInstanceId: 'review',
            roleId: REVIEW_ROLE_ID,
            shortcut: 'Mod+Shift+R',
            required: true,
            handler: handlers['review.refresh'],
          },
          {
            actionId: 'review.attach',
            label: 'Attach change reference',
            ownerPlacementId: 'placement-review',
            ownerInstanceId: 'review',
            roleId: REVIEW_ROLE_ID,
            shortcut: 'Mod+Shift+A',
            required: true,
            handler: handlers['review.attach'],
          },
        ],
      },
      {
        roleId: 'theorem.code.files',
        roleVersion: '1.0.0',
        instanceId: 'files',
        placementId: 'placement-files',
        title: 'Files',
        required: false,
        declaredOperations: ['files.toggleTree', 'files.revealActive'],
        dimensions: {
          minWidthPx: 220,
          preferredWidthPx: 300,
          maxWidthPx: 420,
          minHeightPx: 120,
        },
        priority: 40,
        readingOrder: 3,
        keyboardAccess: { shortcut: 'Mod+3', tabStop: true },
        focusDestination: 'placement-review',
        focusFallbackChain: ['placement-review', 'placement-conversation', 'composer'],
        themeRevision,
        ownedActions: [
          {
            actionId: 'files.toggleTree',
            label: 'Toggle file tree',
            ownerPlacementId: 'placement-files',
            ownerInstanceId: 'files',
            roleId: 'theorem.code.files',
            shortcut: 'Mod+Shift+E',
            handler: handlers['files.toggleTree'],
          },
          {
            actionId: 'files.revealActive',
            label: 'Reveal active file',
            ownerPlacementId: 'placement-files',
            ownerInstanceId: 'files',
            roleId: 'theorem.code.files',
            shortcut: 'Mod+Shift+F',
            handler: handlers['files.revealActive'],
          },
        ],
      },
    ],
  }
}

/**
 * Stateful arrangement & owned-action controller for `BS-019`.
 * Atomically retires owned commands when optional panels are removed and holds
 * required-role removals in a staged edit until a compatible substitute is provided.
 */
export class ArrangementController {
  private activeRoot: ArrangementRoot
  private stagedArrangement: StagedArrangementEdit | null = null
  private readonly retiredActions = new Map<
    string,
    { readonly ownerPlacementId: string; readonly retiredAt: number }
  >()

  constructor(initialRoot: ArrangementRoot = createDefaultCodeArrangement()) {
    this.activeRoot = initialRoot
  }

  getActiveRoot(): ArrangementRoot {
    return this.activeRoot
  }

  getStagedArrangement(): StagedArrangementEdit | null {
    return this.stagedArrangement
  }

  listActiveCommands(): ArrangementOwnedAction[] {
    return sortPanelsByReadingOrder(this.activeRoot.panels).flatMap(
      (panel) => panel.ownedActions,
    )
  }

  listRetiredActionIds(): string[] {
    return Array.from(this.retiredActions.keys()).sort()
  }

  findCommandByShortcut(shortcut: string): ArrangementOwnedAction | null {
    const normalized = shortcut.trim().toLowerCase()
    if (!normalized) return null
    for (const action of this.listActiveCommands()) {
      if (action.shortcut && action.shortcut.trim().toLowerCase() === normalized) {
        return action
      }
    }
    return null
  }

  invokeCommand(
    actionId: string,
    payload?: Readonly<Record<string, unknown>>,
  ): CommandInvocationOutcome {
    const retired = this.retiredActions.get(actionId)
    if (retired) {
      return {
        ok: false,
        code: 'action_retired',
        actionId,
        message: `Command "${actionId}" was retired when placement "${retired.ownerPlacementId}" was removed.`,
      }
    }
    const active = this.listActiveCommands().find((cmd) => cmd.actionId === actionId)
    if (!active) {
      return {
        ok: false,
        code: 'unknown_action',
        actionId,
        message: `Command "${actionId}" is not registered on the active arrangement.`,
      }
    }
    const result = active.handler
      ? active.handler(payload)
      : { dispatched: true, actionId, payload: payload ?? {} }
    return {
      ok: true,
      actionId: active.actionId,
      ownerPlacementId: active.ownerPlacementId,
      ownerInstanceId: active.ownerInstanceId,
      result,
    }
  }

  removePanel(placementId: string): ArrangementRemovalOutcome {
    const target = this.activeRoot.panels.find((p) => p.placementId === placementId)
    if (!target) {
      return {
        status: 'staged',
        activeRootChanged: false,
        activeRoot: this.activeRoot,
        stagedArrangement: {
          baseRevision: this.activeRoot.revision,
          candidatePanels: this.activeRoot.panels,
          removedPlacementIds: [],
          missingRequiredRoles: [],
          reason: `Placement "${placementId}" is not mounted in the active arrangement.`,
        },
        missingRequiredRoles: [],
        message: `Placement "${placementId}" was not found in the active arrangement.`,
        recovery: 'Inspect active placements before attempting removal.',
      }
    }

    const candidatePanels = this.activeRoot.panels.filter(
      (p) => p.placementId !== placementId,
    )
    const validation = validateArrangementRoot({
      ...this.activeRoot,
      panels: candidatePanels,
    })

    if (!validation.valid) {
      const staged: StagedArrangementEdit = {
        baseRevision: this.activeRoot.revision,
        candidatePanels,
        removedPlacementIds: [placementId],
        missingRequiredRoles: validation.missingRequiredRoles,
        reason: `Removing "${target.title}" (${target.roleId}) requires a compatible substitute before committing.`,
      }
      this.stagedArrangement = staged
      return {
        status: 'staged',
        activeRootChanged: false,
        activeRoot: this.activeRoot,
        stagedArrangement: staged,
        missingRequiredRoles: validation.missingRequiredRoles,
        message: staged.reason,
        recovery: `Supply a compatible substitute for ${validation.missingRequiredRoles.join(', ')} or cancel the staged edit.`,
      }
    }

    const now = Date.now()
    const retiredActionIds: string[] = []
    for (const action of target.ownedActions) {
      this.retiredActions.set(action.actionId, {
        ownerPlacementId: target.placementId,
        retiredAt: now,
      })
      retiredActionIds.push(action.actionId)
    }

    const nextRoot: ArrangementRoot = {
      ...this.activeRoot,
      revision: this.activeRoot.revision + 1,
      panels: candidatePanels,
    }
    this.activeRoot = nextRoot
    this.stagedArrangement = null
    const nextFocusTarget = resolveNextFocusTarget(target, candidatePanels)

    return {
      status: 'committed',
      activeRootChanged: true,
      activeRoot: nextRoot,
      stagedArrangement: null,
      removedPlacementId: placementId,
      retiredActionIds,
      nextFocusTarget,
      missingRequiredRoles: [],
      message: `Removed optional panel "${target.title}" and retired ${retiredActionIds.length} owned action(s).`,
    }
  }

  stageSubstitutePanel(substitute: ArrangementPanelSpec): StagedArrangementEdit | null {
    if (!this.stagedArrangement) return null
    const candidatePanels = [
      ...this.stagedArrangement.candidatePanels.filter(
        (p) => p.placementId !== substitute.placementId,
      ),
      substitute,
    ]
    const validation = validateArrangementRoot({
      ...this.activeRoot,
      panels: candidatePanels,
    })
    this.stagedArrangement = {
      ...this.stagedArrangement,
      candidatePanels,
      missingRequiredRoles: validation.missingRequiredRoles,
      reason: validation.valid
        ? 'All required roles are satisfied by compatible substitutes; ready to commit.'
        : validation.issues.join(' '),
    }
    return this.stagedArrangement
  }

  commitStagedArrangement(): ArrangementRemovalOutcome {
    if (!this.stagedArrangement) {
      return {
        status: 'staged',
        activeRootChanged: false,
        activeRoot: this.activeRoot,
        stagedArrangement: {
          baseRevision: this.activeRoot.revision,
          candidatePanels: this.activeRoot.panels,
          removedPlacementIds: [],
          missingRequiredRoles: [],
          reason: 'No staged arrangement edit exists.',
        },
        missingRequiredRoles: [],
        message: 'No staged arrangement edit to commit.',
        recovery: 'Stage a panel edit first.',
      }
    }

    const validation = validateArrangementRoot({
      ...this.activeRoot,
      panels: this.stagedArrangement.candidatePanels,
    })
    if (!validation.valid) {
      this.stagedArrangement = {
        ...this.stagedArrangement,
        missingRequiredRoles: validation.missingRequiredRoles,
        reason: validation.issues.join(' '),
      }
      return {
        status: 'staged',
        activeRootChanged: false,
        activeRoot: this.activeRoot,
        stagedArrangement: this.stagedArrangement,
        missingRequiredRoles: validation.missingRequiredRoles,
        message: `Cannot commit staged arrangement: missing compatible placements for ${validation.missingRequiredRoles.join(', ')}.`,
        recovery: 'Provide a compatible substitute matching roleId, major version, and required operations.',
      }
    }

    const removedIds = new Set(this.stagedArrangement.removedPlacementIds)
    const retiredActionIds: string[] = []
    const now = Date.now()
    let primaryRemoved: ArrangementPanelSpec | undefined
    for (const panel of this.activeRoot.panels) {
      if (removedIds.has(panel.placementId)) {
        primaryRemoved ??= panel
        for (const action of panel.ownedActions) {
          this.retiredActions.set(action.actionId, {
            ownerPlacementId: panel.placementId,
            retiredAt: now,
          })
          retiredActionIds.push(action.actionId)
        }
      }
    }

    const nextRoot: ArrangementRoot = {
      ...this.activeRoot,
      revision: this.activeRoot.revision + 1,
      panels: this.stagedArrangement.candidatePanels,
    }
    // Re-activate any action IDs declared by the newly committed panels.
    for (const panel of nextRoot.panels) {
      for (const action of panel.ownedActions) {
        this.retiredActions.delete(action.actionId)
      }
    }
    this.activeRoot = nextRoot
    this.stagedArrangement = null

    const nextFocusTarget = primaryRemoved
      ? resolveNextFocusTarget(primaryRemoved, nextRoot.panels)
      : 'composer'

    return {
      status: 'committed',
      activeRootChanged: true,
      activeRoot: nextRoot,
      stagedArrangement: null,
      removedPlacementId: primaryRemoved?.placementId ?? '',
      retiredActionIds,
      nextFocusTarget,
      missingRequiredRoles: [],
      message: 'Committed staged arrangement with compatible substitute.',
    }
  }

  cancelStagedArrangement(): void {
    this.stagedArrangement = null
  }
}

/**
 * Evaluates all `BS-019` structural, layout, command, and focus invariants
 * (used both by runtime guards and negative-control tests).
 */
export function auditArrangementInvariants(input: {
  readonly root: ArrangementRoot
  readonly activeCommands: readonly ArrangementOwnedAction[]
  readonly geometry: ArrangementGeometry
  readonly activeElement?: Element | null
  readonly documentBody?: Element | null
}): ArrangementInvariantAudit {
  const mountedPlacements = new Set(input.root.panels.map((p) => p.placementId))
  const orphanCommands = input.activeCommands
    .filter((cmd) => !mountedPlacements.has(cmd.ownerPlacementId))
    .map((cmd) => cmd.actionId)

  const validation = validateArrangementRoot(input.root)
  const clippedPanels = input.geometry.panels
    .filter((p) => p.clipped)
    .map((p) => p.placementId)

  let readingOrderMonotonic = true
  for (let idx = 1; idx < input.geometry.panels.length; idx += 1) {
    const cur = input.geometry.panels[idx]
    const prev = input.geometry.panels[idx - 1]
    if (cur && prev && cur.readingOrder < prev.readingOrder) {
      readingOrderMonotonic = false
      break
    }
  }

  let focusLostToBody = false
  if (input.documentBody !== undefined) {
    const active = input.activeElement ?? null
    const isHiddenOrInert =
      active !== null &&
      (active.hasAttribute('hidden') ||
        active.hasAttribute('inert') ||
        active.closest('[hidden],[inert]') !== null)
    focusLostToBody =
      active === null ||
      active === input.documentBody ||
      !active.isConnected ||
      isHiddenOrInert
  }

  const ok =
    orphanCommands.length === 0 &&
    validation.missingRequiredRoles.length === 0 &&
    clippedPanels.length === 0 &&
    !input.geometry.hasComposerOverlap &&
    readingOrderMonotonic &&
    !focusLostToBody

  return {
    ok,
    orphanCommands,
    missingRequiredRoles: validation.missingRequiredRoles,
    clippedPanels,
    composerOverlap: input.geometry.hasComposerOverlap,
    readingOrderMonotonic,
    focusLostToBody,
  }
}
