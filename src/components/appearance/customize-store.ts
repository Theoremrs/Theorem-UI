// SOURCING: Transient UI navigation & target-selection state for C13-01 ("Three entry points, one editor")
// and C13-06 reversible optical/paint isolation diagnostics.
//
// IMPORTANT (C13-03): This store NEVER holds appearance settings or duplicates resolved tokens.
// All appearance settings, previews, undo/redo, revisions, and profile state live exclusively in
// `useAppearance` (`@/lib/appearance`).

import { create } from 'zustand'
import { useAppearance } from '@/lib/appearance'
import type { AppearanceScopeTarget } from '@/lib/appearance'
import type { CdfControlGroup } from '@/lib/cdf/controls-registry'
import type { SurfaceRole } from '@/lib/appearance-policy'

export type CustomizeTargetId =
  | 'composer'
  | 'assistant-response'
  | 'user-message'
  | 'navigation'
  | 'sheet-background'
  | 'menus-popovers'
  | 'notes-editor'
  | 'code-terminal'
  | 'charts-artifacts'

export type CustomizeScopeLevel =
  | 'all-workspaces'
  | 'this-workspace'
  | 'surface-family'
  | 'this-view'

export type OpticalDiagnosticMode =
  | 'normal'
  | 'neither'
  | 'css-only'
  | 'webgl-only'
  | 'both'
  | 'silhouette'

export type CustomizeTargetDefinition = {
  id: CustomizeTargetId
  label: string
  description: string
  surfaceRole: SurfaceRole
  surfaceFamilyLabel: string
  defaultGroup: CdfControlGroup
  recommendedGroups: readonly CdfControlGroup[]
  domSelector: string
}

export const CUSTOMIZE_TARGETS: Readonly<
  Record<CustomizeTargetId, CustomizeTargetDefinition>
> = {
  composer: {
    id: 'composer',
    label: 'Composer & Draft',
    description:
      'Bottom message composer shape, radius, glass/liquid material, draft font, and compact line budget.',
    surfaceRole: 'composer',
    surfaceFamilyLabel: 'All composers',
    defaultGroup: 'corners',
    recommendedGroups: ['corners', 'material', 'type', 'geometry', 'motion'],
    domSelector:
      '[data-appearance-part="composer"], .appearance-composer-box, [data-composer-shell]',
  },
  'assistant-response': {
    id: 'assistant-response',
    label: 'Assistant Response & Reading',
    description:
      'Response typography, calibrated reading measure, paragraph rhythm, diagrams, and read-aloud highlighting.',
    surfaceRole: 'assistant-reading',
    surfaceFamilyLabel: 'All reading views',
    defaultGroup: 'type',
    recommendedGroups: ['type', 'reading', 'reading-aloud', 'color'],
    domSelector:
      '[data-appearance-part="assistant-message"], [data-message-role="assistant"], .aui-assistant-message-root',
  },
  'user-message': {
    id: 'user-message',
    label: 'Sent Human Message',
    description:
      'Human message typeface (Manrope by default), bubble material, corners, and entry motion.',
    surfaceRole: 'user-message',
    surfaceFamilyLabel: 'All human messages',
    defaultGroup: 'type',
    recommendedGroups: ['type', 'material', 'corners', 'color', 'motion'],
    domSelector:
      '[data-appearance-part="user-message"], [data-message-role="user"], .aui-user-message-root',
  },
  navigation: {
    id: 'navigation',
    label: 'Navigation Sidebar & Rail',
    description:
      'Floating navigation card material, panel width, interface font scale, and density.',
    surfaceRole: 'navigation',
    surfaceFamilyLabel: 'All navigation panels',
    defaultGroup: 'material',
    recommendedGroups: ['material', 'geometry', 'type', 'corners'],
    domSelector:
      '[data-appearance-part="navigation"], [data-appearance-part="drawer"], .appearance-docked-rail, .floating-card',
  },
  'sheet-background': {
    id: 'sheet-background',
    label: 'Workspace Sheet & Background Field',
    description:
      'Shared OKLab linear & layered radial background field, Life backdrop, and canvas palette.',
    surfaceRole: 'canvas',
    surfaceFamilyLabel: 'All workspace sheets',
    defaultGroup: 'background',
    recommendedGroups: ['background', 'color', 'material'],
    domSelector: '.sheet, [data-appearance-part="sheet-frame"]',
  },
  'menus-popovers': {
    id: 'menus-popovers',
    label: 'Menus, Popovers & Command Palette',
    description:
      'Portaled menu typography (14/20), frosted/liquid menu glass, and corner geometry.',
    surfaceRole: 'popover',
    surfaceFamilyLabel: 'All menus & popovers',
    defaultGroup: 'material',
    recommendedGroups: ['material', 'type', 'corners', 'color'],
    domSelector:
      '[data-context-actions], [role="menu"], [role="dialog"], [data-slot="select-popup"]',
  },
  'notes-editor': {
    id: 'notes-editor',
    label: 'Notes & Pages Editor',
    description:
      'Notes prose & Editor.js block editor typography (linked to Main by default), measure, and spacing.',
    surfaceRole: 'canvas',
    surfaceFamilyLabel: 'All notes & pages',
    defaultGroup: 'type',
    recommendedGroups: ['type', 'reading', 'color', 'geometry'],
    domSelector:
      '[data-notes-workspace], .editorcn-root, .milkdown, [data-page-editor]',
  },
  'code-terminal': {
    id: 'code-terminal',
    label: 'Code Blocks, Diffs & Terminal',
    description:
      'Paper Mono code recipe (14/21), code wrapping, and terminal ANSI contrast palette.',
    surfaceRole: 'artifact',
    surfaceFamilyLabel: 'All code & terminals',
    defaultGroup: 'type',
    recommendedGroups: ['type', 'reading', 'color'],
    domSelector:
      'pre, code, [data-terminal-surface], .xterm, [data-code-surface]',
  },
  'charts-artifacts': {
    id: 'charts-artifacts',
    label: 'Charts, Diagrams & Artifacts',
    description:
      'Data series 1–5 colors, Mermaid diagram width ceiling, and artifact card material.',
    surfaceRole: 'chart',
    surfaceFamilyLabel: 'All charts & diagrams',
    defaultGroup: 'color',
    recommendedGroups: ['color', 'reading', 'material', 'corners'],
    domSelector:
      '[data-mermaid-diagram], [data-appearance-part="chart"], .recharts-wrapper, [data-artifact-card]',
  },
}

export const CUSTOMIZE_TARGET_LIST: readonly CustomizeTargetDefinition[] =
  Object.values(CUSTOMIZE_TARGETS)

/**
 * Resolves the nearest semantic Theorem surface target from any DOM element under the pointer or focus.
 */
export function resolveCustomizeTargetFromElement(
  element: Element | null,
): CustomizeTargetDefinition {
  if (!element) return CUSTOMIZE_TARGETS['sheet-background']

  const orderedChecks: Array<[string, CustomizeTargetId]> = [
    [
      '[data-appearance-part="composer"], .appearance-composer-box, [data-composer-shell], [aria-label="Message input"]',
      'composer',
    ],
    [
      '[data-mermaid-diagram], [data-appearance-part="chart"], .recharts-wrapper, [data-artifact-card]',
      'charts-artifacts',
    ],
    [
      '[data-terminal-surface], .xterm, [data-code-surface], pre',
      'code-terminal',
    ],
    [
      '[data-notes-workspace], .editorcn-root, .milkdown, [data-page-editor]',
      'notes-editor',
    ],
    [
      '[data-appearance-part="user-message"], [data-message-role="user"], .aui-user-message-root',
      'user-message',
    ],
    [
      '[data-appearance-part="assistant-message"], [data-message-role="assistant"], .aui-assistant-message-root',
      'assistant-response',
    ],
    [
      '[data-appearance-part="navigation"], [data-appearance-part="drawer"], .appearance-docked-rail, .floating-card',
      'navigation',
    ],
    [
      '[data-context-actions], [role="menu"], [role="dialog"], [data-slot="select-popup"]',
      'menus-popovers',
    ],
  ]

  for (const [selector, id] of orderedChecks) {
    if (element.closest(selector)) {
      return CUSTOMIZE_TARGETS[id]
    }
  }
  return CUSTOMIZE_TARGETS['sheet-background']
}

export interface CustomizeUiState {
  open: boolean
  activeTab: 'controls' | 'inspect' | 'profiles'
  targetId: CustomizeTargetId
  /** Weak-ish live reference to the specific DOM element right-clicked or focused, if still connected. */
  targetElement: HTMLElement | null
  /** Element that triggered Customize/Inspect so closing restores keyboard focus cleanly (C13-01). */
  returnFocusElement: HTMLElement | null
  activeGroup: CdfControlGroup
  inspectControlId: string | null
  scopeLevel: CustomizeScopeLevel
  workspaceScopeKey: string
  surfaceFamilyScopeKey: string
  instanceScopeKey: string
  searchQuery: string
  showAdvanced: boolean
  /** Reversible C13-06 optical isolation diagnostic switch (`normal` in standard operation). */
  opticalDiagnostic: OpticalDiagnosticMode
  /** Reversible C13-07 migration toggle comparing legacy 2-stop glass scene vs shared field. */
  legacyGradientComparison: boolean

  openCustomizeForElement: (
    element: Element | null,
    options?: {
      returnFocus?: HTMLElement | null
      tab?: 'controls' | 'inspect' | 'profiles'
      controlId?: string | null
    },
  ) => void
  openCustomizeForTargetId: (
    targetId: CustomizeTargetId,
    options?: {
      returnFocus?: HTMLElement | null
      tab?: 'controls' | 'inspect' | 'profiles'
      controlId?: string | null
      group?: CdfControlGroup
    },
  ) => void
  setTargetId: (targetId: CustomizeTargetId) => void
  inspectControl: (controlId: string) => void
  closeCustomize: () => void
  setActiveTab: (tab: 'controls' | 'inspect' | 'profiles') => void
  setActiveGroup: (group: CdfControlGroup) => void
  setScopeLevel: (scope: CustomizeScopeLevel) => void
  setSearchQuery: (query: string) => void
  setShowAdvanced: (show: boolean) => void
  setOpticalDiagnostic: (mode: OpticalDiagnosticMode) => void
  setLegacyGradientComparison: (enabled: boolean) => void
}

function syncDiagnosticAttributes(
  mode: OpticalDiagnosticMode,
  legacyGradient: boolean,
) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (mode === 'normal') {
    delete root.dataset.cdfOpticalDiagnostic
  } else {
    root.dataset.cdfOpticalDiagnostic = mode
  }
  if (legacyGradient) {
    root.dataset.cdfLegacyGradient = 'true'
  } else {
    delete root.dataset.cdfLegacyGradient
  }
}

function extractScopeIdentities(
  element: Element | null,
  def: CustomizeTargetDefinition,
) {
  const activeWs = useAppearance.getState().activeWorkspaceId || 'default'
  const wsAttr =
    element
      ?.closest('[data-cdf-workspace-id]')
      ?.getAttribute('data-cdf-workspace-id') || undefined
  const famAttr =
    element
      ?.closest('[data-cdf-surface-family]')
      ?.getAttribute('data-cdf-surface-family') || undefined
  const instAttr =
    element
      ?.closest('[data-cdf-instance-id]')
      ?.getAttribute('data-cdf-instance-id') || undefined

  const workspaceScopeKey = wsAttr ?? activeWs
  const surfaceFamilyScopeKey =
    famAttr ?? (def.id === 'notes-editor' ? 'notes-editor' : def.surfaceRole)
  const instanceScopeKey =
    instAttr ?? `${def.id}:${workspaceScopeKey}:primary`

  return {
    workspaceScopeKey,
    surfaceFamilyScopeKey,
    instanceScopeKey,
  }
}

export function resolveActiveCustomizeScope(params: {
  scopeLevel: CustomizeScopeLevel
  targetId: CustomizeTargetId
  workspaceScopeKey: string
  surfaceFamilyScopeKey: string
  instanceScopeKey: string
  activeWorkspaceId: string
}): AppearanceScopeTarget {
  const def = CUSTOMIZE_TARGETS[params.targetId]
  const wsKey =
    params.workspaceScopeKey && params.workspaceScopeKey !== 'default'
      ? params.workspaceScopeKey
      : params.activeWorkspaceId || 'default'
  const famKey =
    params.surfaceFamilyScopeKey ||
    (def.id === 'notes-editor' ? 'notes-editor' : def.surfaceRole)
  const instKey =
    params.instanceScopeKey && params.instanceScopeKey !== 'primary'
      ? params.instanceScopeKey
      : `${def.id}:${wsKey}:primary`

  switch (params.scopeLevel) {
    case 'this-workspace':
      return {
        level: 'this-workspace',
        workspaceId: wsKey,
        label: 'This workspace',
      }
    case 'surface-family':
      return {
        level: 'surface-family',
        surfaceFamily: famKey,
        label: def.surfaceFamilyLabel,
      }
    case 'this-view':
      return {
        level: 'this-view',
        instanceId: instKey,
        surfaceFamily: famKey,
        workspaceId: wsKey,
        label: 'This view',
      }
    case 'all-workspaces':
    default:
      return {
        level: 'all-workspaces',
        label: 'All workspaces',
      }
  }
}

export function resolveCustomizeTargetContext(params: {
  targetId: CustomizeTargetId
  workspaceScopeKey: string
  surfaceFamilyScopeKey: string
  instanceScopeKey: string
  activeWorkspaceId: string
}) {
  const def = CUSTOMIZE_TARGETS[params.targetId]
  const workspaceId =
    params.workspaceScopeKey && params.workspaceScopeKey !== 'default'
      ? params.workspaceScopeKey
      : params.activeWorkspaceId || 'default'
  const surfaceFamily =
    params.surfaceFamilyScopeKey ||
    (def.id === 'notes-editor' ? 'notes-editor' : def.surfaceRole)
  const instanceId =
    params.instanceScopeKey && params.instanceScopeKey !== 'primary'
      ? params.instanceScopeKey
      : `${def.id}:${workspaceId}:primary`
  return {
    workspaceId,
    surfaceFamily,
    surfaceFamilyLabel: def.surfaceFamilyLabel,
    instanceId,
  }
}

export const useCustomizeUi = create<CustomizeUiState>()((set, get) => ({
  open: false,
  activeTab: 'controls',
  targetId: 'composer',
  targetElement: null,
  returnFocusElement: null,
  activeGroup: 'corners',
  inspectControlId: 'corners.shape',
  scopeLevel: 'all-workspaces',
  workspaceScopeKey: 'default',
  surfaceFamilyScopeKey: 'composer',
  instanceScopeKey: 'composer:default:primary',
  searchQuery: '',
  showAdvanced: false,
  opticalDiagnostic: 'normal',
  legacyGradientComparison: false,

  openCustomizeForElement: (element, options) => {
    const def = resolveCustomizeTargetFromElement(element)
    const matchedEl =
      element instanceof HTMLElement
        ? ((element.closest(def.domSelector) as HTMLElement | null) ?? element)
        : null
    const ids = extractScopeIdentities(matchedEl ?? element, def)
    const fallbackReturn =
      options?.returnFocus ??
      (typeof document !== 'undefined' &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : matchedEl)
    set({
      open: true,
      activeTab: options?.tab ?? 'controls',
      targetId: def.id,
      targetElement: matchedEl,
      returnFocusElement: fallbackReturn,
      activeGroup: def.defaultGroup,
      inspectControlId: options?.controlId ?? get().inspectControlId,
      ...ids,
    })
  },

  openCustomizeForTargetId: (targetId, options) => {
    const def = CUSTOMIZE_TARGETS[targetId]
    const queried =
      typeof document !== 'undefined'
        ? (document.querySelector(def.domSelector) as HTMLElement | null)
        : null
    const ids = extractScopeIdentities(queried, def)
    const fallbackReturn =
      options?.returnFocus ??
      (typeof document !== 'undefined' &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : queried)
    set({
      open: true,
      activeTab: options?.tab ?? 'controls',
      targetId,
      targetElement: queried,
      returnFocusElement: fallbackReturn,
      activeGroup: options?.group ?? def.defaultGroup,
      inspectControlId: options?.controlId ?? get().inspectControlId,
      ...ids,
    })
  },

  setTargetId: (targetId) => {
    const def = CUSTOMIZE_TARGETS[targetId]
    const queried =
      typeof document !== 'undefined'
        ? (document.querySelector(def.domSelector) as HTMLElement | null)
        : null
    const ids = extractScopeIdentities(queried, def)
    set({
      targetId,
      targetElement: queried,
      ...ids,
    })
  },

  inspectControl: (controlId) =>
    set({
      activeTab: 'inspect',
      inspectControlId: controlId,
    }),

  closeCustomize: () => {
    const returnEl = get().returnFocusElement
    set({ open: false })
    if (returnEl && typeof window !== 'undefined') {
      requestAnimationFrame(() => {
        if (returnEl.isConnected) {
          returnEl.focus({ preventScroll: true })
        }
      })
    }
  },

  setActiveTab: (activeTab) => set({ activeTab }),
  setActiveGroup: (activeGroup) => set({ activeGroup }),
  setScopeLevel: (scopeLevel) => set({ scopeLevel }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setShowAdvanced: (showAdvanced) => set({ showAdvanced }),

  setOpticalDiagnostic: (opticalDiagnostic) => {
    syncDiagnosticAttributes(opticalDiagnostic, get().legacyGradientComparison)
    set({ opticalDiagnostic })
  },

  setLegacyGradientComparison: (legacyGradientComparison) => {
    syncDiagnosticAttributes(get().opticalDiagnostic, legacyGradientComparison)
    set({ legacyGradientComparison })
  },
}))
