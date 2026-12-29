// SOURCING: SPEC-THEOREM-UI-CUSTOMIZATION-1.3 §3 (C13-01, C13-02, C13-03, C13-04).
// Single shared appearance editor mounted in BOTH `Settings → Appearance` and the
// `Customize this` outer-right inspector / narrow-screen sheet.
// - Never duplicates settings state: every read and write goes through `useAppearance`.
// - Wires all 4 customization scopes (`All workspaces`, `This workspace`, `All <surface family>`,
//   `This view`) end-to-end into `useAppearance` scoped overrides and live `<CdfProfileScope>` views.
// - Exposes all 9 mandatory C13-02 control groups (36 public controls across Everyday + Advanced),
//   search, scope selector, numeric inputs paired with native `<input type="range">` sliders,
//   per-property & per-group reset, reversible factory reset, transactional preview (Undo, Redo,
//   Compare with saved, Cancel, Save), profile gallery (Duplicate, Rename, Delete, Import with
//   Rederive diff, Export in profile-only / palette-only / full-backup formats), revision history
//   restore, pin-conflict one-click repair, and authorized agent proposal review.

import { useTheme } from 'next-themes'
import { useEffect, useMemo, useRef, useState } from 'react'
import { PaletteColors } from '@/components/settings/palette-colors'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/coss/switch'
import { Textarea } from '@/components/coss/textarea'
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@/components/coss/segmented-control'
import { AppearanceSelect } from './appearance-select'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { MATERIALS, PALETTES } from '@/lib/appearance-policy'
import type { Material, SurfaceRole } from '@/lib/appearance-policy'
import {
  detectPalettePinConflicts,
  listPersonalChanges,
  resolveAppearance,
  useAppearance,
} from '@/lib/appearance'
import type {
  AppearanceOverrides,
  AppearanceScopeTarget,
  CornerRoleKey,
} from '@/lib/appearance'
import {
  BUILTIN_CDF_PROFILES,
  BUILTIN_THEME_FIELD_PRESETS,
  CDF13_CONTROL_GROUPS,
  TYPOGRAPHY_LEAF_METADATA,
  buildSuperellipseBoxSvgPath,
  computeResolvedProfileDiff,
  exportPortableCdfProfileBundle,
  resolveCdfProfile,
  resolveFontFamilyStack,
  themeFieldToCssProjection,
} from '@/lib/cdf'
import type {
  CdfControlGroup,
  CdfProfileRecord,
  CornerShapeKind,
  ThemeFieldDescription,
  ThemeFieldPresetId,
  TypographyLeafOverride,
  TypographyLeafRole,
} from '@/lib/cdf'
import {
  CUSTOMIZE_TARGET_LIST,
  CUSTOMIZE_TARGETS,
  resolveActiveCustomizeScope,
  resolveCustomizeTargetContext,
  useCustomizeUi,
} from './customize-store'
import type {
  CustomizeScopeLevel,
  CustomizeTargetId,
  OpticalDiagnosticMode,
} from './customize-store'
import { PropertyInspectPanel } from './property-inspect-panel'

// Keep reading older profiles while presenting one name for the live pane.
const materialChoices = MATERIALS.filter((m) => m !== 'liquid')
const visibleMaterial = (value: Material) => value === 'liquid' ? 'glass' : value

const FONT_CHOICES_SANS = ['IBM Plex Sans', 'Manrope', 'Inter'] as const

const FONT_CHOICES_MONO = [
  'Paper Mono',
  'JetBrains Mono',
  'SF Mono',
] as const

const TUNABLE_SURFACE_ROLES: ReadonlyArray<{
  role: SurfaceRole
  label: string
}> = [
  { role: 'composer', label: 'Composer' },
  { role: 'navigation', label: 'Navigation sidebar' },
  { role: 'popover', label: 'Menus & popovers' },
  { role: 'artifact', label: 'Artifacts & code cards' },
  { role: 'user-message', label: 'Human message bubble' },
  { role: 'chart', label: 'Charts & figures' },
  { role: 'canvas', label: 'Workspace canvas' },
]

const GROUP_SEARCH_KEYWORDS: Readonly<Record<CdfControlGroup, string>> = {
  type: 'font typeface family ibm plex manrope inter paper mono jetbrains scale size weight line height tracking detach link role notes menu draft response sent code',
  reading:
    'reading width measure comfortable wide custom characters paragraph rhythm section spacing list indent code wrap diagram width',
  color:
    'color theme light dark system palette accent contrast ink pin semantic roles',
  background:
    'background gradient solid vertical multistop layered light glow angle depth stops',
  corners:
    'corners shape square round squircle radius smoothness border composer navigation popover',
  material:
    'material surface flat paper glass liquid frosted blur refraction tint clarity grain shadow readability',
  geometry:
    'geometry density compact comfortable touch layout sidecar navigation sidebar inspector control icon',
  motion:
    'motion animation reduced system off tempo send reading open drag',
  'reading-aloud':
    'reading aloud speech voice narration follow highlight sentence word speed opacity margin diagram code',
}

const HUMAN_PATH_LABELS: Readonly<Record<string, string>> = {
  palette: 'Color palette',
  density: 'Spacing density',
  reading: 'Line width',
  layout: 'Conversation layout',
  motion: 'Motion preference',
  contrastTarget: 'Text contrast',
  cdfProfileId: 'Saved style',
  'typography.mainFamily': 'Interface & response font',
  'typography.humanFamily': 'Your writing font',
  'typography.codeFamily': 'Code font',
  'typography.roles': 'Role font links',
  'scales.content': 'Reading text size',
  'scales.ui': 'Interface text size',
  'scales.code': 'Code text size',
  'corners.shape': 'Corner shape',
  'corners.composerRadiusPx': 'Corner roundness',
  'corners.exponent': 'Corner smoothness',
  'corners.borderPx': 'Border thickness',
  'materials.composer': 'Composer finish',
  'materials.navigation': 'Sidebar finish',
  'materials.popover': 'Menu finish',
  'materials.canvas': 'Workspace ground',
  'materials.user-message': 'Message bubble finish',
  'materials.chart': 'Chart finish',
  'materials.artifact': 'Card finish',
  'materials.status': 'Notice finish',
  materials: 'Surface materials',
  corners: 'Corners',
  typography: 'Typography',
  readingMeasure: 'Reading layout',
  materialTuning: 'Glass & finish',
  geometry: 'Layout & sizing',
  motionPolicy: 'Motion',
  readingAloud: 'Voice & reading',
  scales: 'Text scale',
  backgroundField: 'Background light',
  'backgroundField.presetId': 'Background style',
  'backgroundField.depth': 'Background depth',
  'geometry.navigationWidthPx': 'Sidebar width',
  'geometry.inspectorWidthPx': 'Inspector width',
  'geometry.controlMinPx': 'Button height',
  'geometry.iconSizePx': 'Icon size',
  'motionPolicy.tempo': 'Animation speed',
  'readingAloud.follow': 'Auto-follow voice',
  'readingAloud.emphasis': 'Spoken highlight',
  'readingAloud.speed': 'Voice speed',
}

function humanizeChangeChip(path: string, summary: string): string {
  const rawFriendly =
    HUMAN_PATH_LABELS[path] ??
    path
      .split('.')
      .at(-1)
      ?.replace(/([A-Z])/g, ' $1')
      .replace(/Px$|Em$|Rem$/i, '')
      .trim() ??
    'Setting'
  const friendlyKey =
    rawFriendly.length > 0
      ? rawFriendly[0]!.toUpperCase() + rawFriendly.slice(1)
      : 'Setting'
  const colonIdx = summary.indexOf(':')
  if (colonIdx < 0) return friendlyKey
  const rawVal = summary
    .slice(colonIdx + 1)
    .trim()
    .replace(/^"|"$/g, '')
  return `${friendlyKey} · ${rawVal}`
}

const FONT_SPECIMEN_STACKS: Readonly<Record<string, string>> = {
  'IBM Plex Sans': resolveFontFamilyStack('IBM Plex Sans', 'sans').join(', '),
  Manrope: resolveFontFamilyStack('Manrope', 'sans').join(', '),
  Inter: resolveFontFamilyStack('Inter', 'sans').join(', '),
  'Paper Mono': resolveFontFamilyStack('Paper Mono', 'mono').join(', '),
  'JetBrains Mono': resolveFontFamilyStack('JetBrains Mono', 'mono').join(', '),
  'SF Mono': resolveFontFamilyStack('SF Mono', 'mono').join(', '),
}

const CORNER_ICON_PATHS: Readonly<Record<CornerShapeKind, string>> = {
  squircle: buildSuperellipseBoxSvgPath(
    40,
    26,
    { shape: 'squircle', radiusPx: 10, exponent: 4 },
    1,
    10,
  ),
  round: buildSuperellipseBoxSvgPath(
    40,
    26,
    { shape: 'round', radiusPx: 10, exponent: 2 },
    1,
    10,
  ),
  square: buildSuperellipseBoxSvgPath(
    40,
    26,
    { shape: 'square', radiusPx: 0, exponent: 4 },
    1,
    4,
  ),
}

const PRESET_BG_SWATCHES = Object.fromEntries(
  Object.values(BUILTIN_THEME_FIELD_PRESETS).map((p) => [
    p.id,
    {
      light: themeFieldToCssProjection(p.light),
      dark: themeFieldToCssProjection(p.dark),
    },
  ]),
) as Readonly<
  Record<
    string,
    {
      light: ReturnType<typeof themeFieldToCssProjection>
      dark: ReturnType<typeof themeFieldToCssProjection>
    }
  >
>

function InteractiveCornerPad({
  shape,
  radiusPx,
  exponent,
  onSelectShape,
  onChangeRadius,
  compact = false,
}: {
  shape: CornerShapeKind
  radiusPx: number
  exponent: number
  onSelectShape: (shape: CornerShapeKind) => void
  onChangeRadius: (radiusPx: number) => void
  compact?: boolean
}) {
  const padRef = useRef<HTMLDivElement | null>(null)
  const draggingRef = useRef(false)
  const effectiveRadius = shape === 'square' ? 0 : radiusPx
  const previewPath = useMemo(
    () =>
      buildSuperellipseBoxSvgPath(
        164,
        compact ? 56 : 68,
        {
          shape,
          radiusPx: Math.min(28, effectiveRadius),
          exponent: shape === 'round' ? 2 : exponent,
        },
        1,
        14,
      ),
    [shape, effectiveRadius, exponent, compact],
  )

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = padRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const dx = Math.max(0, clientX - rect.left)
    const dy = Math.max(0, clientY - rect.top)
    const diagPx = Math.min(40, Math.max(0, Math.round((dx + dy) * 0.45)))
    onChangeRadius(diagPx)
  }

  const handleOffset = Math.min(28, Math.max(4, effectiveRadius * 0.7))

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-3 gap-1.5">
        {(
          [
            { id: 'squircle' as const, label: 'Squircle' },
            { id: 'round' as const, label: 'Round' },
            { id: 'square' as const, label: 'Square' },
          ] as const
        ).map((item) => {
          const active = shape === item.id
          const iconPath = CORNER_ICON_PATHS[item.id]
          return (
            <button
              key={item.id}
              type="button"
              aria-label={item.label}
              aria-pressed={active}
              onClick={() => onSelectShape(item.id)}
              className={`flex flex-col items-center gap-1.5 rounded-lg border px-2 py-2 text-center transition-colors ${
                active
                  ? 'border-focus bg-surface-selected text-ink shadow-xs'
                  : 'border-separator bg-background/70 text-ink-muted hover:bg-surface-hover hover:text-ink'
              }`}
            >
              <svg width="40" height="26" viewBox="0 0 40 26" aria-hidden="true">
                <path
                  d={iconPath}
                  fill="currentColor"
                  fillOpacity={active ? 0.14 : 0.06}
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
              </svg>
              <span className="text-xs font-medium text-ink">{item.label}</span>
            </button>
          )
        })}
      </div>

      <div
        ref={padRef}
        role="slider"
        tabIndex={0}
        aria-label="Drag corner radius"
        aria-valuemin={0}
        aria-valuemax={40}
        aria-valuenow={effectiveRadius}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault()
            onChangeRadius(Math.min(40, effectiveRadius + 1))
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault()
            onChangeRadius(Math.max(0, effectiveRadius - 1))
          }
        }}
        onPointerDown={(e) => {
          draggingRef.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          updateFromPointer(e.clientX, e.clientY)
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return
          updateFromPointer(e.clientX, e.clientY)
        }}
        onPointerUp={() => {
          draggingRef.current = false
        }}
        onPointerCancel={() => {
          draggingRef.current = false
        }}
        className={`relative flex w-full cursor-nwse-resize select-none items-center justify-between gap-2 overflow-hidden rounded-lg border border-separator bg-surface-raised/50 px-3 ${
          compact ? 'h-16' : 'h-20'
        }`}
      >
        <svg
          width="164"
          height={compact ? 56 : 68}
          viewBox={`0 0 164 ${compact ? 56 : 68}`}
          aria-hidden="true"
          className="pointer-events-none max-w-[68%] shrink"
        >
          <path
            d={previewPath}
            fill="var(--surface-composer, currentColor)"
            fillOpacity={0.85}
            stroke="var(--focus, currentColor)"
            strokeWidth="1.5"
          />
          <circle
            cx={6 + handleOffset * 0.55}
            cy={6 + handleOffset * 0.55}
            r="4.5"
            fill="var(--redwood, #c85a32)"
          />
        </svg>
        <span className="pointer-events-none shrink-0 text-xs font-medium tabular-nums text-ink">
          {effectiveRadius} px
        </span>
      </div>
    </div>
  )
}

function RangeAndNumber({
  id,
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  id: string
  label: string
  value: number
  min: number
  max: number
  step: number
  unit?: string
  onChange: (next: number) => void
}) {
  // What is being typed while it is not a usable value: it may pass through values outside the range on the
  // way to one inside it (340 starts with 3). It is clamped when typing ends.
  const [typed, setTyped] = useState<string | null>(null)
  const finish = () => {
    if (typed === null) return
    setTyped(null)
    const v = Number(typed)
    if (typed.trim() !== '' && Number.isFinite(v)) {
      const clamped = Math.min(max, Math.max(min, v))
      if (clamped !== value) onChange(clamped)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        id={`${id}-range`}
        type="range"
        aria-label={`${label} slider`}
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : min}
        onChange={(e) => {
          const v = Number(e.currentTarget.value)
          if (Number.isFinite(v)) onChange(v)
        }}
        className="h-2 w-28 cursor-pointer accent-redwood"
      />
      <input
        id={`${id}-number`}
        type="number"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={
          typed ?? (Number.isFinite(value) ? Number(value.toFixed(3)) : min)
        }
        onChange={(e) => {
          const raw = e.currentTarget.value
          const v = Number(raw)
          if (raw !== '' && Number.isFinite(v) && v >= min && v <= max) {
            setTyped(null)
            onChange(v)
          } else setTyped(raw)
        }}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish()
        }}
        className="w-16 rounded-md border border-control bg-background px-2 py-1 text-right text-xs tabular-nums text-ink [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      {unit ? (
        <span data-appearance-recipe="metadata" className="text-ink-muted">
          {unit}
        </span>
      ) : null}
    </div>
  )
}

function ControlRowHeader({
  title,
  description,
  inspectId,
  onInspect,
  resetPath,
  scope,
  onBeforeMutate,
}: {
  title: string
  description?: string
  inspectId?: string
  onInspect: (controlId: string) => void
  resetPath?: string
  scope: AppearanceScopeTarget
  onBeforeMutate?: () => void
}) {
  const resetOverrideKey = useAppearance((s) => s.resetOverrideKey)
  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span data-appearance-recipe="ui.label" className="font-medium text-ink">
          {title}
        </span>
        {inspectId ? (
          <button
            type="button"
            aria-label={`Inspect ${title}`}
            onClick={() => onInspect(inspectId)}
            className="rounded px-1.5 py-0.5 text-[11px] text-ink-muted hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
          >
            Inspect
          </button>
        ) : null}
        {resetPath ? (
          <button
            type="button"
            aria-label={`Reset ${title}`}
            onClick={() => {
              onBeforeMutate?.()
              resetOverrideKey(resetPath, scope)
            }}
            className="rounded px-1.5 py-0.5 text-[11px] text-redwood-ink hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus"
          >
            Reset
          </button>
        ) : null}
      </div>
      {description ? (
        <p data-appearance-recipe="metadata" className="mt-0.5 text-ink-muted">
          {description}
        </p>
      ) : null}
    </div>
  )
}

export function AppearanceEditorControls({
  compact = false,
  showTargetJump = true,
  embeddedInSettings = false,
}: {
  compact?: boolean
  showTargetJump?: boolean
  embeddedInSettings?: boolean
}) {
  const { theme, resolvedTheme } = useTheme()
  const setPreviewThemeMode = useAppearance((s) => s.setPreviewThemeMode)
  const preset = useAppearance((s) => s.preset)
  const overrides = useAppearance((s) => s.overrides)
  const customProfiles = useAppearance((s) => s.customProfiles)
  const environment = useAppearance((s) => s.environment)
  const safeMode = useAppearance((s) => s.safeMode)
  const activeWorkspaceId = useAppearance((s) => s.activeWorkspaceId)
  const previewTx = useAppearance((s) => s.previewTransaction)
  const conflictNotice = useAppearance((s) => s.conflictNotice)
  const storageError = useAppearance((s) => s.storageError)
  const rejectedEdit = useAppearance((s) => s.rejectedEdit)
  const dismissRejectedEdit = useAppearance((s) => s.dismissRejectedEdit)
  const revisionHistory = useAppearance((s) => s.revisionHistory)
  const agentProposals = useAppearance((s) => s.agentProposals)

  const selectPreset = useAppearance((s) => s.selectPreset)
  const selectCdfProfile = useAppearance((s) => s.selectCdfProfile)
  const rawSetOverrides = useAppearance((s) => s.setOverrides)
  const rawSetTypographyParent = useAppearance((s) => s.setTypographyParent)
  const rawSetTypographyLeafRole = useAppearance((s) => s.setTypographyLeafRole)
  const resetOverrideKey = useAppearance((s) => s.resetOverrideKey)
  const resetControlGroup = useAppearance((s) => s.resetControlGroup)
  const factoryReset = useAppearance((s) => s.factoryReset)
  const beginPreview = useAppearance((s) => s.beginPreview)
  const undoPreview = useAppearance((s) => s.undoPreview)
  const redoPreview = useAppearance((s) => s.redoPreview)
  const setCompareWithSaved = useAppearance((s) => s.setCompareWithSaved)
  const commitPreview = useAppearance((s) => s.commitPreview)
  const cancelPreview = useAppearance((s) => s.cancelPreview)
  const restoreRevision = useAppearance((s) => s.restoreRevision)
  const restoreLastKnownGood = useAppearance((s) => s.restoreLastKnownGood)
  const duplicateProfile = useAppearance((s) => s.duplicateProfile)
  const renameCustomProfile = useAppearance((s) => s.renameCustomProfile)
  const deleteCustomProfile = useAppearance((s) => s.deleteCustomProfile)
  const importCdfProfile = useAppearance((s) => s.importCdfProfile)
  const previewAgentProposal = useAppearance((s) => s.previewAgentProposal)
  const applyAgentProposal = useAppearance((s) => s.applyAgentProposal)
  const rejectAgentProposal = useAppearance((s) => s.rejectAgentProposal)

  const targetId = useCustomizeUi((s) => s.targetId)
  const activeGroup = useCustomizeUi((s) => s.activeGroup)
  const searchQuery = useCustomizeUi((s) => s.searchQuery)
  const showAdvanced = useCustomizeUi((s) => s.showAdvanced)
  const scopeLevel = useCustomizeUi((s) => s.scopeLevel)
  const workspaceScopeKey = useCustomizeUi((s) => s.workspaceScopeKey)
  const surfaceFamilyScopeKey = useCustomizeUi((s) => s.surfaceFamilyScopeKey)
  const instanceScopeKey = useCustomizeUi((s) => s.instanceScopeKey)
  const opticalDiagnostic = useCustomizeUi((s) => s.opticalDiagnostic)
  const legacyGradientComparison = useCustomizeUi(
    (s) => s.legacyGradientComparison,
  )
  const setActiveGroup = useCustomizeUi((s) => s.setActiveGroup)
  const setSearchQuery = useCustomizeUi((s) => s.setSearchQuery)
  const setShowAdvanced = useCustomizeUi((s) => s.setShowAdvanced)
  const setScopeLevel = useCustomizeUi((s) => s.setScopeLevel)
  const setTargetId = useCustomizeUi((s) => s.setTargetId)
  const openCustomizeForTargetId = useCustomizeUi(
    (s) => s.openCustomizeForTargetId,
  )
  const setOpticalDiagnostic = useCustomizeUi((s) => s.setOpticalDiagnostic)
  const setLegacyGradientComparison = useCustomizeUi(
    (s) => s.setLegacyGradientComparison,
  )

  const [inlineInspectId, setInlineInspectId] = useState<string | null>(null)
  const [customMainInput, setCustomMainInput] = useState('')
  const [customHumanInput, setCustomHumanInput] = useState('')
  const [customCodeInput, setCustomCodeInput] = useState('')
  const [tuningSurfaceRole, setTuningSurfaceRole] =
    useState<SurfaceRole>('composer')
  const [selectedLobeIdx, setSelectedLobeIdx] = useState(0)
  const [dupLabel, setDupLabel] = useState('')
  const [renameLabel, setRenameLabel] = useState('')
  const [exportFormat, setExportFormat] = useState<
    'profile-only' | 'palette-only' | 'full-backup'
  >('profile-only')
  const [importDraft, setImportDraft] = useState('')
  const [importStatus, setImportStatus] = useState<string | null>(null)
  const [editBgMode, setEditBgMode] = useState<'light' | 'dark'>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.classList.contains('dark')
        ? 'dark'
        : 'light'
      : resolvedTheme === 'dark'
        ? 'dark'
        : 'light',
  )

  useEffect(() => {
    const syncBgMode = () => {
      if (typeof document !== 'undefined') {
        setEditBgMode(
          document.documentElement.classList.contains('dark')
            ? 'dark'
            : 'light',
        )
      } else if (resolvedTheme === 'dark' || resolvedTheme === 'light') {
        setEditBgMode(resolvedTheme)
      }
    }
    syncBgMode()
    if (
      typeof document === 'undefined' ||
      typeof MutationObserver === 'undefined'
    ) {
      return
    }
    const obs = new MutationObserver(syncBgMode)
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    })
    return () => obs.disconnect()
  }, [resolvedTheme])
  // Remember pre-preview display mode (`next-themes`) so Cancel / Compare rolls it back cleanly!

  const { isCopied, copyToClipboard } = useCopyToClipboard()
  const targetDef = CUSTOMIZE_TARGETS[targetId]

  // Active 4-level scope target (`All workspaces`, `This workspace`, `All <surfaces>`, `This view`)
  const activeScope = useMemo(
    () =>
      resolveActiveCustomizeScope({
        scopeLevel,
        targetId,
        workspaceScopeKey,
        surfaceFamilyScopeKey,
        instanceScopeKey,
        activeWorkspaceId,
      }),
    [
      scopeLevel,
      targetId,
      workspaceScopeKey,
      surfaceFamilyScopeKey,
      instanceScopeKey,
      activeWorkspaceId,
    ],
  )

  const targetContext = useMemo(
    () =>
      resolveCustomizeTargetContext({
        targetId,
        workspaceScopeKey,
        surfaceFamilyScopeKey,
        instanceScopeKey,
        activeWorkspaceId,
      }),
    [
      targetId,
      workspaceScopeKey,
      surfaceFamilyScopeKey,
      instanceScopeKey,
      activeWorkspaceId,
    ],
  )

  // Resolve appearance at the currently selected scope so every slider/segmented control
  // displays and mutates the exact scope layer being edited!
  const appearance = useMemo(() => {
    const scopeOptions =
      scopeLevel === 'all-workspaces'
        ? {}
        : scopeLevel === 'this-workspace'
          ? { workspaceId: targetContext.workspaceId }
          : scopeLevel === 'surface-family'
            ? {
                workspaceId: targetContext.workspaceId,
                surfaceFamily: targetContext.surfaceFamily,
                surfaceFamilyLabel: targetContext.surfaceFamilyLabel,
              }
            : targetContext
    return resolveAppearance({ preset, overrides }, customProfiles, {
      environment,
      safeMode,
      ...scopeOptions,
    })
  }, [
    preset,
    overrides,
    customProfiles,
    environment,
    safeMode,
    scopeLevel,
    targetContext,
  ])

  const ensurePreview = () => {
    if (!useAppearance.getState().previewTransaction) {
      beginPreview()
    }
  }

  const applyOverrides = (patch: AppearanceOverrides) => {
    ensurePreview()
    rawSetOverrides(patch, activeScope)
  }

  const applyTypographyParent = (
    parent: 'main' | 'human' | 'code',
    family: string,
  ) => {
    ensurePreview()
    rawSetTypographyParent(parent, family, activeScope)
  }

  const applyTypographyLeafRole = (
    role: TypographyLeafRole,
    override: TypographyLeafOverride | null,
  ) => {
    ensurePreview()
    rawSetTypographyLeafRole(role, override, activeScope)
  }

  const handleResetOverrideKey = (path: string, scope: AppearanceScopeTarget) => {
    ensurePreview()
    resetOverrideKey(path, scope)
  }

  const handleResetControlGroup = (
    group: CdfControlGroup,
    scope: AppearanceScopeTarget,
  ) => {
    ensurePreview()
    resetControlGroup(group, scope)
  }

  const typo = appearance.cdfProfile.typographyHierarchy

  const handleInspect = (controlId: string) => {
    if (compact) {
      useCustomizeUi.getState().inspectControl(controlId)
    } else {
      setInlineInspectId((cur) => (cur === controlId ? null : controlId))
    }
  }

  // Personal changes summary list across ALL 4 scopes (`C13-01`)
  const personalChanges = useMemo(
    () => listPersonalChanges(overrides),
    [overrides],
  )

  // Pin conflict diagnostics (`C13-03`, `V09`)
  const pinConflicts = useMemo(() => {
    const pins = overrides.customPalette?.recipe?.pins
    if (!pins) return []
    return detectPalettePinConflicts(pins)
  }, [overrides.customPalette])

  const allProfiles = useMemo<Record<string, CdfProfileRecord>>(
    () => ({
      ...BUILTIN_CDF_PROFILES,
      ...customProfiles,
    }),
    [customProfiles],
  )
  const activeProfileLabel =
    allProfiles[appearance.cdfProfileId]?.label ?? appearance.cdfProfileId

  const importDiffPreview = useMemo(() => {
    if (!importDraft.trim()) return null
    try {
      const parsed = JSON.parse(importDraft)
      const candRecord = parsed?.profile ?? parsed
      if (!candRecord || typeof candRecord.id !== 'string') return null
      const nextResolved = resolveCdfProfile({
        profileId: candRecord.id,
        registry: { ...allProfiles, [candRecord.id]: candRecord },
      })
      return computeResolvedProfileDiff(appearance.cdfProfile, nextResolved)
    } catch {
      return null
    }
  }, [importDraft, allProfiles, appearance.cdfProfile])

  const visibleGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) {
      return compact
        ? CDF13_CONTROL_GROUPS.filter((g) => g.id === activeGroup)
        : CDF13_CONTROL_GROUPS
    }
    return CDF13_CONTROL_GROUPS.filter(
      (g) =>
        g.label.toLowerCase().includes(q) ||
        g.summary.toLowerCase().includes(q) ||
        GROUP_SEARCH_KEYWORDS[g.id].includes(q),
    )
  }, [searchQuery, compact, activeGroup])

  const activeBgField: ThemeFieldDescription =
    appearance.backgroundFields[editBgMode]
  const activeBgProjection = useMemo(
    () => themeFieldToCssProjection(activeBgField),
    [activeBgField],
  )

  const updateActiveBgField = (next: ThemeFieldDescription) => {
    applyOverrides({
      backgroundField: {
        presetId: 'custom',
        depth: next.depth,
        [editBgMode]: next,
      },
    })
  }

  const pendingProposals = agentProposals.filter(
    (p) => p.status === 'pending' || p.status === 'previewing',
  )

  const scopeIdentitySummary =
    activeScope.level === 'this-workspace'
      ? 'This workspace'
      : activeScope.level === 'surface-family'
        ? targetDef.surfaceFamilyLabel
        : activeScope.level === 'this-view'
          ? 'This view'
          : 'All workspaces'

  const currentRoleTuning = appearance.materialTuning[tuningSurfaceRole]
  const lobePadDraggingRef = useRef(false)
  const [showAllCompactGroups, setShowAllCompactGroups] = useState(false)

  return (
    <div
      data-appearance-unified-editor=""
      data-active-scope-level={activeScope.level}
      className="flex min-w-0 flex-col gap-3"
    >
      {/* 1. Automatic Transactional Preview Bar (shown automatically when editing) */}
      {previewTx ? (
        <div
          data-appearance-preview-bar=""
          className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-focus/45 bg-surface-raised/95 p-2.5 shadow-xs backdrop-blur-sm"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              data-appearance-recipe="ui.label"
              className="font-medium text-ink"
            >
              {previewTx.compareWithSaved ? 'Saved view' : 'Unsaved preview'}
            </span>
            <span
              data-scope-target-badge={activeScope.level}
              className="rounded bg-background px-1.5 py-0.5 text-[11px] font-medium text-ink-muted ring-1 ring-separator"
            >
              {scopeIdentitySummary}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              disabled={previewTx.undoStack.length === 0}
              onClick={undoPreview}
            >
              Undo
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={previewTx.redoStack.length === 0}
              onClick={redoPreview}
            >
              Redo
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-pressed={previewTx.compareWithSaved}
              onClick={() => setCompareWithSaved(!previewTx.compareWithSaved)}
            >
              {previewTx.compareWithSaved ? 'Preview' : 'Compare'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={cancelPreview}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => commitPreview()}
            >
              Save
            </Button>
          </div>
        </div>
      ) : null}

      {/* Concurrent cross-tab conflict alert (C13-04, V09) */}
      {conflictNotice ? (
        <div
          role="alert"
          className="rounded-lg border border-ochre-ink/40 bg-ochre-container/40 p-3 text-xs text-ink"
        >
          <p className="font-semibold text-ochre-ink">
            Updated in another tab
          </p>
          <p className="mt-1">
            Another open tab saved a newer preference. Your saved look was kept
            safe instead of being overwritten.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() =>
                commitPreview({ forceOverwriteConflicts: true })
              }
            >
              Keep my preview
            </Button>
            <Button size="sm" variant="outline" onClick={cancelPreview}>
              Use the other tab’s look
            </Button>
          </div>
        </div>
      ) : null}

      {rejectedEdit ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-lg border border-error-ink/40 bg-error-container/40 p-2.5 text-xs text-ink"
        >
          <span>{rejectedEdit}</span>
          <Button size="sm" variant="ghost" onClick={dismissRejectedEdit}>
            Dismiss
          </Button>
        </div>
      ) : null}

      {storageError ? (
        <div
          role="alert"
          className="rounded-lg border border-error-ink/40 bg-error-container/40 p-2.5 text-xs text-ink"
        >
          Storage warning: {storageError}
        </div>
      ) : null}

      {/* Authorized Agent Appearance Proposals (C13-12, V17) */}
      {pendingProposals.length > 0 ? (
        <div
          role="region"
          aria-label="Agent appearance proposals"
          className="rounded-lg border border-action-ink/30 bg-action-container/30 p-3 text-xs"
        >
          <p className="font-semibold text-ink">
            Pending agent appearance proposal
          </p>
          {pendingProposals.map((prop) => (
            <div
              key={prop.id}
              className="mt-2 flex flex-wrap items-center justify-between gap-2"
            >
              <span>
                <strong>{prop.actorId}</strong> ({prop.scope}):{' '}
                {prop.description}
              </span>
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => previewAgentProposal(prop.id)}
                >
                  Preview
                </Button>
                <Button
                  size="sm"
                  onClick={() => applyAgentProposal(prop.id)}
                >
                  Apply
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => rejectAgentProposal(prop.id)}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* 2. Scope, Search & Advanced Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-1.5 text-xs text-ink-muted">
          <span>Scope</span>
          <AppearanceSelect
            ariaLabel="Customization scope"
            value={scopeLevel}
            onValueChange={(value) =>
              setScopeLevel(value as CustomizeScopeLevel)
            }
            options={[
              { value: 'all-workspaces', label: 'All workspaces' },
              { value: 'this-workspace', label: 'This workspace' },
              {
                value: 'surface-family',
                label: targetDef.surfaceFamilyLabel,
              },
              { value: 'this-view', label: 'This view' },
            ]}
            className="font-medium"
          />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-ink">
          <Switch
            aria-label="Show advanced controls"
            checked={showAdvanced}
            onCheckedChange={setShowAdvanced}
          />
          <span>Fine tune</span>
        </label>
      </div>

      {/* Above-the-fold Contextual Controls when opened in the right inspector */}
      {compact && !searchQuery.trim() ? (
        <section
          data-contextual-target-controls={targetId}
          aria-label={`${targetDef.label} primary controls`}
          className="flex flex-col gap-3 rounded-lg border border-separator bg-background/50 p-3"
        >
          {targetId === 'composer' ? (
            <>
              <div className="flex flex-col gap-1.5">
                <ControlRowHeader
                  title="Shape"
                  inspectId="corners.shape"
                  onInspect={handleInspect}
                  resetPath="corners.shape"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <InteractiveCornerPad
                  compact
                  shape={appearance.corners.shape}
                  radiusPx={appearance.corners.composerCornerRecipe.radiusPx}
                  exponent={appearance.corners.composerCornerRecipe.exponent}
                  onSelectShape={(sh) =>
                    applyOverrides({ corners: { shape: sh } })
                  }
                  onChangeRadius={(composerRadiusPx) =>
                    applyOverrides({
                      corners: {
                        shape:
                          appearance.corners.shape === 'square' &&
                          composerRadiusPx > 0
                            ? 'squircle'
                            : appearance.corners.shape,
                        composerRadiusPx,
                      },
                    })
                  }
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Radius"
                  inspectId="corners.composerRadiusPx"
                  onInspect={handleInspect}
                  resetPath="corners.composerRadiusPx"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <RangeAndNumber
                  id="contextual-composer-radius"
                  label="Composer corner radius"
                  value={appearance.corners.composerCornerRecipe.radiusPx}
                  min={0}
                  max={40}
                  step={1}
                  unit="px"
                  onChange={(composerRadiusPx) =>
                    applyOverrides({
                      corners: {
                        shape:
                          appearance.corners.shape === 'square' &&
                          composerRadiusPx > 0
                            ? 'squircle'
                            : appearance.corners.shape,
                        composerRadiusPx,
                      },
                    })
                  }
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Material"
                  inspectId="material.surfaces"
                  onInspect={handleInspect}
                  resetPath="materials.composer"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <SegmentedControl size="sm" aria-label="Composer material">
                  {materialChoices.map((mat) => (
                    <SegmentedControlItem
                      key={mat}
                      size="sm"
                      aria-pressed={visibleMaterial(appearance.materials.composer) === mat}
                      data-pressed={
                        visibleMaterial(appearance.materials.composer) === mat ? '' : undefined
                      }
                      onClick={() =>
                        applyOverrides({
                          materials: { composer: mat as Material },
                        })
                      }
                    >
                      {mat[0]!.toUpperCase() + mat.slice(1)}
                    </SegmentedControlItem>
                  ))}
                </SegmentedControl>
              </div>

              <div className="flex flex-col gap-1.5">
                <ControlRowHeader
                  title="Draft typeface"
                  description={
                    typo.leaves.draft.binding?.family
                      ? `Only the draft. Sent messages stay in ${typo.parentFamilies.human}.`
                      : `Follows sent messages (${typo.parentFamilies.human}). A choice here changes only the draft.`
                  }
                  inspectId="type.roles"
                  onInspect={handleInspect}
                  resetPath="typography.roles.draft"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <div className="grid grid-cols-3 gap-1.5">
                  {FONT_CHOICES_SANS.map((c) => {
                    const draft = typo.leaves.draft
                    const active = draft.effectiveFamily === c
                    const stack =
                      FONT_SPECIMEN_STACKS[c] ??
                      resolveFontFamilyStack(c, 'sans').join(', ')
                    // The draft alone (C13-03 draft-only override). Picking
                    // the sent messages' face relinks it, keeping metrics.
                    const chooseDraftFace = () => {
                      const { family: _f, linkedTo: _l, mode: _m, ...metrics } =
                        draft.binding ?? {}
                      const follows = c === typo.parentFamilies.human
                      applyTypographyLeafRole(
                        'draft',
                        follows
                          ? Object.keys(metrics).length > 0
                            ? { ...metrics, mode: 'override' }
                            : null
                          : { ...metrics, mode: 'override', family: c },
                      )
                    }
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={active}
                        onClick={chooseDraftFace}
                        style={{ fontFamily: stack }}
                        className={`flex flex-col items-start gap-0.5 rounded-md border px-2 py-1.5 text-left transition-colors ${
                          active
                            ? 'border-focus bg-surface-selected text-ink shadow-xs'
                            : 'border-separator bg-background/70 text-ink-muted hover:bg-surface-hover hover:text-ink'
                        }`}
                      >
                        <span className="text-sm font-medium leading-tight text-ink">
                          Aa
                        </span>
                        <span className="w-full truncate text-[11px]">{c}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </>
          ) : targetId === 'assistant-response' || targetId === 'notes-editor' ? (
            <>
              <div className="flex flex-col gap-1.5">
                <ControlRowHeader
                  title="Reading typeface"
                  inspectId="type.mainFamily"
                  onInspect={handleInspect}
                  resetPath="typography.mainFamily"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <div className="grid grid-cols-3 gap-1.5">
                  {FONT_CHOICES_SANS.map((c) => {
                    const active = typo.parentFamilies.main === c
                    const stack =
                      FONT_SPECIMEN_STACKS[c] ??
                      resolveFontFamilyStack(c, 'sans').join(', ')
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={active}
                        onClick={() => applyTypographyParent('main', c)}
                        style={{ fontFamily: stack }}
                        className={`flex flex-col items-start gap-0.5 rounded-md border px-2 py-1.5 text-left transition-colors ${
                          active
                            ? 'border-focus bg-surface-selected text-ink shadow-xs'
                            : 'border-separator bg-background/70 text-ink-muted hover:bg-surface-hover hover:text-ink'
                        }`}
                      >
                        <span className="text-sm font-medium leading-tight text-ink">
                          Aa
                        </span>
                        <span className="w-full truncate text-[11px]">{c}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Reading width"
                  inspectId="reading.measureMode"
                  onInspect={handleInspect}
                  resetPath="readingMeasure.mode"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <SegmentedControl size="sm" aria-label="Reading width">
                  {(['comfortable', 'wide'] as const).map((m) => (
                    <SegmentedControlItem
                      key={m}
                      size="sm"
                      aria-pressed={appearance.readingMeasure.mode === m}
                      data-pressed={
                        appearance.readingMeasure.mode === m ? '' : undefined
                      }
                      onClick={() =>
                        applyOverrides({
                          reading: m,
                          readingMeasure: { mode: m },
                        })
                      }
                    >
                      {m[0]!.toUpperCase() + m.slice(1)}
                    </SegmentedControlItem>
                  ))}
                </SegmentedControl>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Text scale"
                  inspectId="type.scale.content"
                  onInspect={handleInspect}
                  resetPath="scales.content"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <RangeAndNumber
                  id="contextual-content-scale"
                  label="Content text scale"
                  value={appearance.scales.content}
                  min={0.75}
                  max={2}
                  step={0.05}
                  unit="×"
                  onChange={(v) => applyOverrides({ scales: { content: v } })}
                />
              </div>
            </>
          ) : targetId === 'navigation' || targetId === 'menus-popovers' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Material"
                  inspectId="material.surfaces"
                  onInspect={handleInspect}
                  resetPath="materials.navigation"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <SegmentedControl size="sm" aria-label="Sidebar material">
                  {materialChoices.map((mat) => (
                    <SegmentedControlItem
                      key={mat}
                      size="sm"
                      aria-pressed={visibleMaterial(appearance.materials.navigation) === mat}
                      data-pressed={
                        visibleMaterial(appearance.materials.navigation) === mat ? '' : undefined
                      }
                      onClick={() =>
                        applyOverrides({
                          materials: { navigation: mat as Material },
                        })
                      }
                    >
                      {mat[0]!.toUpperCase() + mat.slice(1)}
                    </SegmentedControlItem>
                  ))}
                </SegmentedControl>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Width"
                  inspectId="geometry.paneWidths"
                  onInspect={handleInspect}
                  resetPath="geometry.navigationWidthPx"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <RangeAndNumber
                  id="contextual-nav-width"
                  label="Navigation sidebar width"
                  value={appearance.geometry.navigationWidthPx}
                  min={180}
                  max={420}
                  step={8}
                  unit="px"
                  onChange={(navigationWidthPx) =>
                    applyOverrides({ geometry: { navigationWidthPx } })
                  }
                />
              </div>
            </>
          ) : targetId === 'code-terminal' || targetId === 'charts-artifacts' ? (
            <>
              <div className="flex flex-col gap-1.5">
                <ControlRowHeader
                  title="Code typeface"
                  inspectId="type.codeFamily"
                  onInspect={handleInspect}
                  resetPath="typography.codeFamily"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <div className="grid grid-cols-3 gap-1.5">
                  {FONT_CHOICES_MONO.map((c) => {
                    const active = typo.parentFamilies.code === c
                    const stack =
                      FONT_SPECIMEN_STACKS[c] ??
                      resolveFontFamilyStack(c, 'mono').join(', ')
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={active}
                        onClick={() => applyTypographyParent('code', c)}
                        style={{ fontFamily: stack }}
                        className={`flex flex-col items-start gap-0.5 rounded-md border px-2 py-1.5 text-left transition-colors ${
                          active
                            ? 'border-focus bg-surface-selected text-ink shadow-xs'
                            : 'border-separator bg-background/70 text-ink-muted hover:bg-surface-hover hover:text-ink'
                        }`}
                      >
                        <span className="text-sm font-medium leading-tight text-ink">
                          01
                        </span>
                        <span className="w-full truncate text-[11px]">{c}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Code scale"
                  inspectId="type.scale.code"
                  onInspect={handleInspect}
                  resetPath="scales.code"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <RangeAndNumber
                  id="contextual-code-scale"
                  label="Code scale"
                  value={appearance.scales.code}
                  min={0.75}
                  max={2}
                  step={0.05}
                  unit="×"
                  onChange={(v) => applyOverrides({ scales: { code: v } })}
                />
              </div>
            </>
          ) : targetId === 'user-message' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Material"
                  inspectId="material.surfaces"
                  onInspect={handleInspect}
                  resetPath="materials.user-message"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <SegmentedControl size="sm" aria-label="Message bubble material">
                  {materialChoices.map((mat) => (
                    <SegmentedControlItem
                      key={mat}
                      size="sm"
                      aria-pressed={visibleMaterial(appearance.materials['user-message']) === mat}
                      data-pressed={
                        visibleMaterial(appearance.materials['user-message']) === mat
                          ? ''
                          : undefined
                      }
                      onClick={() =>
                        applyOverrides({
                          materials: { 'user-message': mat as Material },
                        })
                      }
                    >
                      {mat[0]!.toUpperCase() + mat.slice(1)}
                    </SegmentedControlItem>
                  ))}
                </SegmentedControl>
              </div>
              <div className="flex flex-col gap-1.5">
                <ControlRowHeader
                  title="Writing typeface"
                  inspectId="type.humanFamily"
                  onInspect={handleInspect}
                  resetPath="typography.humanFamily"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <div className="grid grid-cols-3 gap-1.5">
                  {FONT_CHOICES_SANS.map((c) => {
                    const active = typo.parentFamilies.human === c
                    const stack =
                      FONT_SPECIMEN_STACKS[c] ??
                      resolveFontFamilyStack(c, 'sans').join(', ')
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={active}
                        onClick={() => applyTypographyParent('human', c)}
                        style={{ fontFamily: stack }}
                        className={`flex flex-col items-start gap-0.5 rounded-md border px-2 py-1.5 text-left transition-colors ${
                          active
                            ? 'border-focus bg-surface-selected text-ink shadow-xs'
                            : 'border-separator bg-background/70 text-ink-muted hover:bg-surface-hover hover:text-ink'
                        }`}
                      >
                        <span className="text-sm font-medium leading-tight text-ink">
                          Aa
                        </span>
                        <span className="w-full truncate text-[11px]">{c}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {Object.values(BUILTIN_THEME_FIELD_PRESETS).map((p) => {
                const active = appearance.backgroundFields.presetId === p.id
                const proj =
                  PRESET_BG_SWATCHES[p.id]?.[editBgMode] ??
                  themeFieldToCssProjection(p.light)
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      applyOverrides({
                        backgroundField: {
                          presetId: p.id as ThemeFieldPresetId,
                        },
                      })
                    }
                    className={`flex flex-col gap-1 rounded-lg border p-2 text-left transition-colors ${
                      active
                        ? 'border-focus bg-surface-selected shadow-xs'
                        : 'border-separator bg-background/60 hover:bg-surface-hover'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        backgroundColor: proj.backgroundColor,
                        backgroundImage:
                          proj.backgroundImage === 'none'
                            ? undefined
                            : proj.backgroundImage,
                      }}
                      className="block h-8 w-full rounded border border-separator/60"
                    />
                    <span className="truncate text-xs font-medium text-ink">
                      {p.label}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          aria-label="Search appearance controls"
          placeholder="Search controls…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.currentTarget.value)}
          className="min-w-40 flex-1 rounded-md border border-control bg-background px-2.5 py-1.5 text-xs text-ink"
        />
        {compact && !searchQuery.trim() ? (
          <Button
            size="sm"
            variant="outline"
            aria-expanded={showAllCompactGroups}
            onClick={() => setShowAllCompactGroups((cur) => !cur)}
          >
            {showAllCompactGroups ? 'Fewer groups' : 'All groups'}
          </Button>
        ) : null}
      </div>

      {/* Target jump from Settings -> live workspace */}
      {showTargetJump && !compact ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-separator bg-background/60 p-2.5 text-xs">
          <span className="font-medium text-ink">Edit in workspace</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <AppearanceSelect
              ariaLabel="Target element to customize"
              value={targetId}
              onValueChange={(value) =>
                setTargetId(value as CustomizeTargetId)
              }
              options={CUSTOMIZE_TARGET_LIST.map((t) => ({
                value: t.id,
                label: t.label,
              }))}
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => openCustomizeForTargetId(targetId)}
            >
              Open inspector
            </Button>
          </div>
        </div>
      ) : null}

      {/* Personal changes list across all 4 scopes */}
      {personalChanges.length > 0 ? (
        <div
          data-personal-changes-list=""
          className="rounded-lg border border-separator bg-background/50 p-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-ink">
              Your adjustments ({personalChanges.length})
            </span>
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="outline"
                onClick={() => restoreLastKnownGood()}
              >
                Undo last save
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => factoryReset()}
              >
                Restore defaults
              </Button>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {personalChanges.map((item) => (
              <span
                key={item.id}
                className="inline-flex items-center gap-1 rounded-full border border-separator bg-surface-raised px-2 py-0.5 text-[11px]"
              >
                <span className="font-medium text-ink-muted">
                  {item.scopeBadge} ·
                </span>
                <span>{humanizeChangeChip(item.path, item.summary)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${item.path} override from ${item.scopeBadge}`}
                  onClick={() => handleResetOverrideKey(item.path, item.scope)}
                  className="ml-0.5 font-semibold text-redwood-ink hover:underline"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {/* Inline Inspect Drawer when triggered in Settings -> Appearance */}
      {!compact && inlineInspectId ? (
        <PropertyInspectPanel
          selectedControlId={inlineInspectId}
          onSelectControl={setInlineInspectId}
        />
      ) : null}

      {/* Compact group tabs for outer-right Customize inspector when expanded */}
      {compact && showAllCompactGroups && !searchQuery.trim() ? (
        <div
          role="tablist"
          aria-label="Appearance control groups"
          className="flex flex-wrap gap-1"
        >
          {CDF13_CONTROL_GROUPS.map((g) => {
            const active = g.id === activeGroup
            const recommended = targetDef.recommendedGroups.includes(g.id)
            return (
              <button
                key={g.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveGroup(g.id)}
                className={`rounded-md border px-2 py-1 text-xs transition-colors ${
                  active
                    ? 'border-redwood bg-redwood font-medium text-on-redwood'
                    : recommended
                      ? 'border-control bg-surface-raised text-ink hover:bg-surface-hover'
                      : 'border-separator bg-background/60 text-ink-muted hover:text-ink'
                }`}
              >
                {g.label}
              </button>
            )
          })}
        </div>
      ) : null}

      {/* 3. All 9 Mandatory C13-02 Control Groups */}
      {(!compact || showAllCompactGroups || Boolean(searchQuery.trim())) &&
        visibleGroups.map((group) => (
        <section
          key={group.id}
          data-cdf-control-group={group.id}
          aria-label={`${group.label} controls`}
          className="flex flex-col gap-3 rounded-lg border border-separator bg-background/40 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator pb-2">
            <h3
              data-appearance-recipe="ui.label"
              className="font-semibold text-ink"
            >
              {group.label}
            </h3>
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleResetControlGroup(group.id, activeScope)}
            >
              Reset
            </Button>
          </div>

          {/* GROUP 1: TYPE */}
          {group.id === 'type' ? (
            <div className="flex flex-col gap-3">
              {(
                [
                  {
                    role: 'main' as const,
                    controlId: 'type.mainFamily',
                    title: 'Interface & response typeface',
                    choices: FONT_CHOICES_SANS,
                    customVal: customMainInput,
                    setCustomVal: setCustomMainInput,
                    resetPath: 'typography.mainFamily',
                  },
                  {
                    role: 'human' as const,
                    controlId: 'type.humanFamily',
                    title: 'Writing typeface',
                    choices: FONT_CHOICES_SANS,
                    customVal: customHumanInput,
                    setCustomVal: setCustomHumanInput,
                    resetPath: 'typography.humanFamily',
                  },
                  {
                    role: 'code' as const,
                    controlId: 'type.codeFamily',
                    title: 'Code typeface',
                    choices: FONT_CHOICES_MONO,
                    customVal: customCodeInput,
                    setCustomVal: setCustomCodeInput,
                    resetPath: 'typography.codeFamily',
                  },
                ] as const
              ).map((item) => {
                const currentFamily = typo.parentFamilies[item.role]
                const usage = typo.parentUsage[item.role]
                return (
                  <div
                    key={item.role}
                    className="flex flex-col gap-2 rounded-md border border-separator/70 p-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <ControlRowHeader
                        title={item.title}
                        inspectId={item.controlId}
                        onInspect={handleInspect}
                        resetPath={item.resetPath}
                        scope={activeScope}
                        onBeforeMutate={ensurePreview}
                      />
                      <AppearanceSelect
                        ariaLabel={item.title}
                        value={
                          (item.choices as readonly string[]).includes(
                            currentFamily,
                          )
                            ? currentFamily
                            : '__custom__'
                        }
                        onValueChange={(val) => {
                          if (val !== '__custom__') {
                            applyTypographyParent(item.role, val)
                          }
                        }}
                        options={[
                          ...item.choices.map((c) => ({ value: c, label: c })),
                          ...(!(item.choices as readonly string[]).includes(
                            currentFamily,
                          )
                            ? [
                                {
                                  value: '__custom__',
                                  label: `Custom: ${currentFamily}`,
                                },
                              ]
                            : []),
                        ]}
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {item.choices.map((c) => {
                        const active = currentFamily === c
                        const stack =
                          FONT_SPECIMEN_STACKS[c] ??
                          resolveFontFamilyStack(
                            c,
                            item.role === 'code' ? 'mono' : 'sans',
                          ).join(', ')
                        return (
                          <button
                            key={c}
                            type="button"
                            aria-pressed={active}
                            onClick={() => applyTypographyParent(item.role, c)}
                            style={{ fontFamily: stack }}
                            className={`flex flex-col items-start gap-0.5 rounded-md border px-2.5 py-2 text-left transition-colors ${
                              active
                                ? 'border-focus bg-surface-selected text-ink shadow-xs'
                                : 'border-separator bg-background/70 text-ink-muted hover:bg-surface-hover hover:text-ink'
                            }`}
                          >
                            <span className="text-base font-medium leading-tight text-ink">
                              {item.role === 'code' ? '01 {}' : 'Aa'}
                            </span>
                            <span className="truncate text-[11px]">{c}</span>
                          </button>
                        )
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-1 text-[11px]">
                      {usage.activeConsumers.map((leaf) => (
                        <button
                          key={leaf}
                          type="button"
                          onClick={() => setShowAdvanced(true)}
                          className="rounded bg-surface-raised px-1.5 py-0.5 text-ink-muted hover:text-ink"
                        >
                          {TYPOGRAPHY_LEAF_METADATA[leaf].label}
                        </button>
                      ))}
                      {usage.overriddenConsumers.map((leaf) => (
                        <button
                          key={leaf}
                          type="button"
                          onClick={() => setShowAdvanced(true)}
                          className="rounded border border-ochre-ink/40 bg-ochre-container/30 px-1.5 py-0.5 text-ochre-ink"
                        >
                          {TYPOGRAPHY_LEAF_METADATA[leaf].label} (detached)
                        </button>
                      ))}
                    </div>
                    {usage.allTargetsMasked ? (
                      <p role="status" className="text-xs text-ochre-ink">
                        All child roles are currently overridden. Relink{' '}
                        {usage.overriddenConsumers
                          .map((r) => TYPOGRAPHY_LEAF_METADATA[r].label)
                          .join(', ')}{' '}
                        below for changes here to take effect.
                      </p>
                    ) : null}

                    {showAdvanced ? (
                      <div className="flex items-center gap-1.5 pt-1">
                        <input
                          type="text"
                          aria-label={`Installed font family for ${item.role}`}
                          placeholder="Installed device family (e.g. SF Pro Text)"
                          value={item.customVal}
                          onChange={(e) =>
                            item.setCustomVal(e.currentTarget.value)
                          }
                          className="min-w-0 flex-1 rounded border border-control bg-background px-2 py-1 text-xs"
                        />
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const trimmed = item.customVal.trim()
                            if (trimmed) {
                              applyTypographyParent(item.role, trimmed)
                              item.setCustomVal('')
                            }
                          }}
                        >
                          Use installed font
                        </Button>
                      </div>
                    ) : null}
                  </div>
                )
              })}

              {/* Content / UI / Code scales */}
              {(
                [
                  {
                    key: 'content' as const,
                    label: 'Content text scale',
                    id: 'type.scale.content',
                  },
                  {
                    key: 'ui' as const,
                    label: 'Interface & menu scale',
                    id: 'type.scale.ui',
                  },
                  {
                    key: 'code' as const,
                    label: 'Code scale',
                    id: 'type.scale.code',
                  },
                ] as const
              ).map((sc) => (
                <div
                  key={sc.key}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <ControlRowHeader
                    title={sc.label}
                    inspectId={sc.id}
                    onInspect={handleInspect}
                    resetPath={`scales.${sc.key}`}
                    scope={activeScope}
                  />
                  <RangeAndNumber
                    id={sc.id}
                    label={sc.label}
                    value={appearance.scales[sc.key]}
                    min={0.75}
                    max={2}
                    step={0.05}
                    unit="×"
                    onChange={(v) => applyOverrides({ scales: { [sc.key]: v } })}
                  />
                </div>
              ))}

              {/* Advanced per-leaf Detach / Override / Link / Relink + per-role metrics */}
              {showAdvanced ? (
                <div className="mt-1 flex flex-col gap-2 rounded-md border border-separator p-2.5">
                  <ControlRowHeader
                    title="Per-role typography links, detachments & metrics"
                    description="Detach any leaf role, link to a parent or sibling role, or tune size, weight, line height and tracking."
                    inspectId="type.roles"
                    onInspect={handleInspect}
                    resetPath="typography.roles"
                    scope={activeScope}
                  />
                  {(
                    Object.keys(
                      TYPOGRAPHY_LEAF_METADATA,
                    ) as TypographyLeafRole[]
                  ).map((leaf) => {
                    const summary = typo.leaves[leaf]
                    const selectValue =
                      summary.mode === 'link'
                        ? `link:${summary.inheritedFrom}`
                        : summary.binding?.family
                          ? `override:${summary.effectiveFamily}`
                          : 'inherit'

                    // Change only this metric. The role keeps where its
                    // typeface comes from (inherited, linked or chosen) and
                    // its other metrics keep following their parents.
                    const updateMetric = (
                      metricPatch: Partial<TypographyLeafOverride>,
                    ) => {
                      const binding = summary.binding
                      applyTypographyLeafRole(leaf, {
                        ...binding,
                        mode:
                          binding?.mode === 'link' ? 'link' : 'override',
                        ...metricPatch,
                      })
                    }

                    return (
                      <div
                        key={leaf}
                        data-typography-leaf-row={leaf}
                        className="flex flex-col gap-2 border-t border-separator/50 pt-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-medium text-ink">
                              {summary.label}
                            </span>
                            <span className="ml-2 text-ink-muted">
                              {summary.mode === 'link'
                                ? `Linked to ${summary.inheritedFrom} (${summary.effectiveFamily})`
                                : summary.detached
                                  ? `Detached (${summary.effectiveFamily})`
                                  : `Inherited from ${summary.inheritedFrom} (${summary.effectiveFamily})`}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <AppearanceSelect
                              ariaLabel={`${summary.label} font role binding`}
                              value={selectValue}
                              onValueChange={(v) => {
                                if (v === 'inherit') {
                                  applyTypographyLeafRole(leaf, null)
                                } else if (v.startsWith('link:')) {
                                  const target = v.slice(
                                    5,
                                  ) as TypographyLeafOverride['linkedTo']
                                  const { family: _f, linkedTo: _l, ...metrics } =
                                    summary.binding ?? {}
                                  applyTypographyLeafRole(leaf, {
                                    ...metrics,
                                    mode: 'link',
                                    linkedTo: target,
                                  })
                                } else if (v.startsWith('override:')) {
                                  const { family: _f, linkedTo: _l, ...metrics } =
                                    summary.binding ?? {}
                                  applyTypographyLeafRole(leaf, {
                                    ...metrics,
                                    mode: 'override',
                                    family: v.slice(9),
                                  })
                                }
                              }}
                              options={[
                                {
                                  value: 'inherit',
                                  label: `Inherit (${TYPOGRAPHY_LEAF_METADATA[leaf].defaultParent})`,
                                },
                                { value: 'link:main', label: 'Link to Main' },
                                { value: 'link:human', label: 'Link to Human' },
                                { value: 'link:code', label: 'Link to Code' },
                                ...(
                                  Object.keys(
                                    TYPOGRAPHY_LEAF_METADATA,
                                  ) as TypographyLeafRole[]
                                )
                                  .filter((other) => other !== leaf)
                                  .map((other) => ({
                                    value: `link:${other}`,
                                    label: `Link to ${TYPOGRAPHY_LEAF_METADATA[other].label}`,
                                  })),
                                {
                                  value: 'override:IBM Plex Sans',
                                  label: 'Detach: IBM Plex Sans',
                                },
                                {
                                  value: 'override:Manrope',
                                  label: 'Detach: Manrope',
                                },
                                {
                                  value: 'override:Inter',
                                  label: 'Detach: Inter',
                                },
                                {
                                  value: 'override:Paper Mono',
                                  label: 'Detach: Paper Mono',
                                },
                                ...(!([
                                  'IBM Plex Sans',
                                  'Manrope',
                                  'Inter',
                                  'Paper Mono',
                                ].includes(summary.effectiveFamily)) &&
                                summary.binding?.family
                                  ? [
                                      {
                                        value: `override:${summary.effectiveFamily}`,
                                        label: `Detach: ${summary.effectiveFamily}`,
                                      },
                                    ]
                                  : []),
                              ]}
                            />
                            {summary.detached || summary.mode !== 'inherit' ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  applyTypographyLeafRole(leaf, null)
                                }
                              >
                                Relink
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        {/* Per-role size, weight, line-height & tracking metrics */}
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <label className="flex flex-col gap-0.5">
                            <span className="text-[11px] text-ink-muted">
                              Size (rem)
                            </span>
                            <input
                              type="number"
                              aria-label={`${summary.label} size rem`}
                              min={0.625}
                              max={3}
                              step={0.0625}
                              value={Number(summary.sizeRem.toFixed(4))}
                              onChange={(e) => {
                                const v = Number(e.currentTarget.value)
                                if (Number.isFinite(v) && v >= 0.625 && v <= 3) {
                                  updateMetric({ sizeRem: v })
                                }
                              }}
                              className="rounded border border-control bg-background px-1.5 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5">
                            <span className="text-[11px] text-ink-muted">
                              Weight
                            </span>
                            <input
                              type="number"
                              aria-label={`${summary.label} weight`}
                              min={summary.capability.weightRange[0]}
                              max={summary.capability.weightRange[1]}
                              step={50}
                              value={summary.weight}
                              onChange={(e) => {
                                const v = Number(e.currentTarget.value)
                                if (Number.isFinite(v) && v >= 100 && v <= 900) {
                                  updateMetric({ weight: Math.round(v) })
                                }
                              }}
                              className="rounded border border-control bg-background px-1.5 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5">
                            <span className="text-[11px] text-ink-muted">
                              Line height
                            </span>
                            <input
                              type="number"
                              aria-label={`${summary.label} line height`}
                              min={1.1}
                              max={2.4}
                              step={0.05}
                              value={Number(summary.lineHeightRatio.toFixed(3))}
                              onChange={(e) => {
                                const v = Number(e.currentTarget.value)
                                if (Number.isFinite(v) && v >= 1.1 && v <= 2.5) {
                                  updateMetric({ lineHeightRatio: v })
                                }
                              }}
                              className="rounded border border-control bg-background px-1.5 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5">
                            <span className="text-[11px] text-ink-muted">
                              Tracking (em)
                            </span>
                            <input
                              type="number"
                              aria-label={`${summary.label} tracking em`}
                              min={-0.1}
                              max={0.25}
                              step={0.005}
                              value={Number(summary.trackingEm.toFixed(3))}
                              onChange={(e) => {
                                const v = Number(e.currentTarget.value)
                                if (
                                  Number.isFinite(v) &&
                                  v >= -0.1 &&
                                  v <= 0.25
                                ) {
                                  updateMetric({ trackingEm: v })
                                }
                              }}
                              className="rounded border border-control bg-background px-1.5 py-1 text-xs"
                            />
                          </label>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* GROUP 2: READING */}
          {group.id === 'reading' ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Reading measure"
                  inspectId="reading.measureMode"
                  onInspect={handleInspect}
                  resetPath="readingMeasure.mode"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                {embeddedInSettings ? (
                  <AppearanceSelect
                    ariaLabel="Reading measure"
                    value={appearance.readingMeasure.mode}
                    onValueChange={(m) => {
                      const mode = m as 'comfortable' | 'wide' | 'custom'
                      applyOverrides({
                        reading: mode,
                        readingMeasure: { mode },
                      })
                    }}
                    options={[
                      { value: 'comfortable', label: 'Comfortable' },
                      { value: 'wide', label: 'Wide' },
                      { value: 'custom', label: 'Custom' },
                    ]}
                  />
                ) : (
                  <SegmentedControl size="sm" aria-label="Reading measure">
                    {(['comfortable', 'wide', 'custom'] as const).map((m) => (
                      <SegmentedControlItem
                        key={m}
                        size="sm"
                        aria-pressed={appearance.readingMeasure.mode === m}
                        data-pressed={
                          appearance.readingMeasure.mode === m ? '' : undefined
                        }
                        onClick={() =>
                          applyOverrides({
                            reading: m,
                            readingMeasure: { mode: m },
                          })
                        }
                      >
                        {m[0]!.toUpperCase() + m.slice(1)}
                      </SegmentedControlItem>
                    ))}
                  </SegmentedControl>
                )}
              </div>

              {(appearance.readingMeasure.mode === 'custom' ||
                showAdvanced) && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <ControlRowHeader
                    title="Custom character target"
                    description="Target characters per line (45–120 ch), calibrated to active font advance."
                    inspectId="reading.customChars"
                    onInspect={handleInspect}
                    resetPath="readingMeasure.customChars"
                    scope={activeScope}
                  />
                  <RangeAndNumber
                    id="reading-custom-chars"
                    label="Custom character target"
                    value={appearance.readingMeasure.customChars}
                    min={45}
                    max={120}
                    step={1}
                    unit="ch"
                    onChange={(customChars) =>
                      applyOverrides({
                        reading: 'custom',
                        readingMeasure: { mode: 'custom', customChars },
                      })
                    }
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Paragraph rhythm"
                  inspectId="reading.paragraphRhythm"
                  onInspect={handleInspect}
                  resetPath="readingMeasure.paragraphRhythm"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <RangeAndNumber
                  id="reading-paragraph-rhythm"
                  label="Paragraph rhythm"
                  value={appearance.readingMeasure.paragraphRhythm}
                  min={0.35}
                  max={1.5}
                  step={0.05}
                  unit="×"
                  onChange={(paragraphRhythm) =>
                    applyOverrides({ readingMeasure: { paragraphRhythm } })
                  }
                />
              </div>

              {showAdvanced ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ControlRowHeader
                      title="Section heading spacing"
                      description="Space before section titles relative to line height (default 1.25×)."
                      inspectId="reading.sectionSpacing"
                      onInspect={handleInspect}
                      resetPath="readingMeasure.sectionSpacing"
                      scope={activeScope}
                    />
                    <RangeAndNumber
                      id="reading-section-spacing"
                      label="Section heading spacing"
                      value={appearance.readingMeasure.sectionSpacing}
                      min={0.6}
                      max={2.5}
                      step={0.05}
                      unit="H"
                      onChange={(sectionSpacing) =>
                        applyOverrides({ readingMeasure: { sectionSpacing } })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ControlRowHeader
                      title="List indentation"
                      description="Inline start indentation of bulleted and numbered lists (0.75–3 em)."
                      inspectId="reading.listIndent"
                      onInspect={handleInspect}
                      resetPath="readingMeasure.listIndentEm"
                      scope={activeScope}
                    />
                    <RangeAndNumber
                      id="reading-indent-lists"
                      label="List indentation"
                      value={appearance.readingMeasure.listIndentEm}
                      min={0.75}
                      max={3}
                      step={0.125}
                      unit="em"
                      onChange={(listIndentEm) =>
                        applyOverrides({ readingMeasure: { listIndentEm } })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ControlRowHeader
                      title="Diagram & comparison width ceiling"
                      description="Wider ceiling for Mermaid diagrams and tables without widening prose."
                      inspectId="reading.diagramMaxWidthPx"
                      onInspect={handleInspect}
                      resetPath="readingMeasure.diagramMaxWidthPx"
                      scope={activeScope}
                    />
                    <RangeAndNumber
                      id="reading-diagram-width"
                      label="Diagram width ceiling"
                      value={appearance.readingMeasure.diagramMaxWidthPx}
                      min={480}
                      max={1440}
                      step={20}
                      unit="px"
                      onChange={(diagramMaxWidthPx) =>
                        applyOverrides({
                          readingMeasure: { diagramMaxWidthPx },
                        })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ControlRowHeader
                      title="Code block wrapping"
                      inspectId="reading.codeWrapping"
                      onInspect={handleInspect}
                      resetPath="readingMeasure.codeWrapping"
                      scope={activeScope}
                    />
                    <SegmentedControl size="sm" aria-label="Code block wrapping">
                      {(['nowrap', 'wrap'] as const).map((cw) => (
                        <SegmentedControlItem
                          key={cw}
                          size="sm"
                          aria-pressed={
                            appearance.readingMeasure.codeWrapping === cw
                          }
                          data-pressed={
                            appearance.readingMeasure.codeWrapping === cw
                              ? ''
                              : undefined
                          }
                          onClick={() =>
                            applyOverrides({
                              readingMeasure: { codeWrapping: cw },
                            })
                          }
                        >
                          {cw === 'nowrap' ? 'Scroll horizontally' : 'Soft wrap'}
                        </SegmentedControlItem>
                      ))}
                    </SegmentedControl>
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {/* GROUP 3: COLOR */}
          {group.id === 'color' ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Display mode"
                  inspectId="color.mode"
                  onInspect={handleInspect}
                  scope={activeScope}
                />
                {embeddedInSettings ? (
                  <AppearanceSelect
                    ariaLabel="Display mode"
                    value={theme ?? 'system'}
                    onValueChange={(m) => {
                      ensurePreview()
                      setPreviewThemeMode(m as 'light' | 'dark' | 'system')
                    }}
                    options={[
                      { value: 'light', label: 'Light' },
                      { value: 'dark', label: 'Dark' },
                      { value: 'system', label: 'System' },
                    ]}
                  />
                ) : (
                  <SegmentedControl size="sm" aria-label="Display mode">
                    {(['light', 'dark', 'system'] as const).map((m) => (
                      <SegmentedControlItem
                        key={m}
                        size="sm"
                        aria-pressed={theme === m}
                        data-pressed={theme === m ? '' : undefined}
                        onClick={() => {
                          // Part of the preview: shown now, saved only with it
                          // (PreviewThemeBridge in routes/__root).
                          ensurePreview()
                          setPreviewThemeMode(m)
                        }}
                      >
                        {m[0]!.toUpperCase() + m.slice(1)}
                      </SegmentedControlItem>
                    ))}
                  </SegmentedControl>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Foundation palette"
                  description="Applies colors only — leaves fonts, materials, corners, motion and density untouched."
                  inspectId="color.palette"
                  onInspect={handleInspect}
                  resetPath="palette"
                  scope={activeScope}
                />
                <AppearanceSelect
                  ariaLabel="Foundation palette"
                  value={appearance.palette}
                  onValueChange={(val) => {
                    const found = PALETTES.find((p) => p.value === val)
                    if (found) applyOverrides({ palette: found.value })
                    else if (val === 'custom' && appearance.customPalette)
                      applyOverrides({ palette: 'custom' })
                  }}
                  options={[
                    ...PALETTES.map((p) => ({
                      value: p.value,
                      label: p.label,
                    })),
                    ...(appearance.customPalette
                      ? [
                          {
                            value: 'custom',
                            label: appearance.customPalette.name,
                          },
                        ]
                      : []),
                  ]}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Text contrast"
                  inspectId="color.contrastTarget"
                  onInspect={handleInspect}
                  resetPath="contrastTarget"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <RangeAndNumber
                  id="color-contrast-target"
                  label="Target prose contrast"
                  value={appearance.cdfProfile.proseTargetContrast}
                  min={4.5}
                  max={9}
                  step={0.5}
                  unit=":1"
                  onChange={(contrastTarget) =>
                    applyOverrides({ contrastTarget })
                  }
                />
              </div>

              {showAdvanced ? (
                <div className="flex flex-col gap-2 rounded-md border border-separator p-2.5">
                  <ControlRowHeader
                    title="Custom semantic palette & pinned role colors"
                    description="Tune hue, tint, depth, contrast and 37 semantic light/dark color roles with contrast verification."
                    inspectId="color.customPalette"
                    onInspect={handleInspect}
                    resetPath="customPalette"
                    scope={activeScope}
                  />
                  {compact ? (
                    <details className="mt-1 text-xs">
                      <summary className="cursor-pointer font-medium text-ink">
                        Open custom palette &amp; role pin studio
                      </summary>
                      <div className="mt-2">
                        <PaletteColors />
                      </div>
                    </details>
                  ) : (
                    <p data-appearance-recipe="metadata" className="text-ink-muted">
                      Use the full Custom Palette studio directly below to craft
                      semantic color recipes and pin individual role tokens.
                    </p>
                  )}
                </div>
              ) : null}

              {pinConflicts.length > 0 ? (
                <div
                  role="alert"
                  className="rounded-md border border-error-ink/40 bg-error-container/30 p-2.5 text-xs"
                >
                  <p className="font-semibold text-error-ink">
                    Pinned color contrast conflict
                  </p>
                  {pinConflicts.map((c, idx) => (
                    <div key={idx} className="mt-1.5">
                      <p>
                        In <strong>{c.mode}</strong> mode, pinned{' '}
                        <code>{c.foregroundRole}</code> ({c.foregroundHex}) on{' '}
                        <code>{c.backgroundRole}</code> ({c.backgroundHex}) is{' '}
                        {c.measuredContrast}:1 (requires {c.requiredContrast}:1).
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {c.oneClickFixes.map((fix) => (
                          <Button
                            key={fix.unpinToken}
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              if (!overrides.customPalette?.recipe?.pins) return
                              const nextPins = structuredClone(
                                overrides.customPalette.recipe.pins,
                              )
                              delete (
                                nextPins[c.mode] as
                                  | Record<string, unknown>
                                  | undefined
                              )?.[fix.unpinToken]
                              applyOverrides({
                                customPalette: {
                                  ...overrides.customPalette,
                                  recipe: {
                                    ...overrides.customPalette.recipe,
                                    pins: nextPins,
                                  },
                                },
                              })
                            }}
                          >
                            {fix.label}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* GROUP 4: BACKGROUND */}
          {group.id === 'background' ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Background style"
                  inspectId="background.presetId"
                  onInspect={handleInspect}
                  resetPath="backgroundField"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <AppearanceSelect
                  ariaLabel="Background field preset"
                  value={appearance.backgroundFields.presetId}
                  onValueChange={(val) => {
                    const presetId = val as ThemeFieldPresetId | 'custom'
                    if (presetId !== 'custom') {
                      applyOverrides({ backgroundField: { presetId } })
                    }
                  }}
                  options={[
                    ...Object.values(BUILTIN_THEME_FIELD_PRESETS).map((p) => ({
                      value: p.id,
                      label: p.label,
                    })),
                    { value: 'custom', label: 'Custom light' },
                  ]}
                />
              </div>

              {/* Visual background preset thumbnails */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {Object.values(BUILTIN_THEME_FIELD_PRESETS).map((p) => {
                  const active = appearance.backgroundFields.presetId === p.id
                  const proj =
                    PRESET_BG_SWATCHES[p.id]?.[editBgMode] ??
                    themeFieldToCssProjection(p.light)
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        applyOverrides({
                          backgroundField: {
                            presetId: p.id as ThemeFieldPresetId,
                          },
                        })
                      }
                      className={`flex flex-col gap-1.5 rounded-lg border p-2 text-left transition-colors ${
                        active
                          ? 'border-focus bg-surface-selected shadow-xs'
                          : 'border-separator bg-background/60 hover:bg-surface-hover'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          backgroundColor: proj.backgroundColor,
                          backgroundImage:
                            proj.backgroundImage === 'none'
                              ? undefined
                              : proj.backgroundImage,
                        }}
                        className="block h-10 w-full rounded border border-separator/60"
                      />
                      <span className="truncate text-xs font-medium text-ink">
                        {p.label}
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Light depth"
                  inspectId="background.depth"
                  onInspect={handleInspect}
                  resetPath="backgroundField.depth"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <RangeAndNumber
                  id="bg-field-depth"
                  label="Field depth"
                  value={activeBgField.depth}
                  min={0}
                  max={2}
                  step={0.05}
                  onChange={(depth) =>
                    applyOverrides({ backgroundField: { depth } })
                  }
                />
              </div>

              {/* Direct pointer-draggable 2D ambient light pad whenever ambient light sources exist */}
              {activeBgField.kind === 'layered' &&
              activeBgField.radialLobes.length > 0 &&
              !showAdvanced ? (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-ink">
                      Drag ambient light position
                    </span>
                    <span className="text-[11px] text-ink-muted">
                      Drag handle across the preview
                    </span>
                  </div>
                  <div
                    role="application"
                    aria-label="Ambient light position canvas"
                    onPointerDown={(e) => {
                      lobePadDraggingRef.current = true
                      e.currentTarget.setPointerCapture(e.pointerId)
                      const rect = e.currentTarget.getBoundingClientRect()
                      if (rect.width <= 0 || rect.height <= 0) return
                      const cx = Number(
                        Math.min(
                          1,
                          Math.max(0, (e.clientX - rect.left) / rect.width),
                        ).toFixed(2),
                      )
                      const cy = Number(
                        Math.min(
                          1,
                          Math.max(0, (e.clientY - rect.top) / rect.height),
                        ).toFixed(2),
                      )
                      const idx = Math.min(
                        selectedLobeIdx,
                        activeBgField.radialLobes.length - 1,
                      )
                      const target = activeBgField.radialLobes[idx]
                      if (!target) return
                      const next = [...activeBgField.radialLobes]
                      next[idx] = { ...target, centerX: cx, centerY: cy }
                      updateActiveBgField({
                        ...activeBgField,
                        radialLobes: next,
                      })
                    }}
                    onPointerMove={(e) => {
                      if (!lobePadDraggingRef.current) return
                      const rect = e.currentTarget.getBoundingClientRect()
                      if (rect.width <= 0 || rect.height <= 0) return
                      const cx = Number(
                        Math.min(
                          1,
                          Math.max(0, (e.clientX - rect.left) / rect.width),
                        ).toFixed(2),
                      )
                      const cy = Number(
                        Math.min(
                          1,
                          Math.max(0, (e.clientY - rect.top) / rect.height),
                        ).toFixed(2),
                      )
                      const idx = Math.min(
                        selectedLobeIdx,
                        activeBgField.radialLobes.length - 1,
                      )
                      const target = activeBgField.radialLobes[idx]
                      if (!target) return
                      const next = [...activeBgField.radialLobes]
                      next[idx] = { ...target, centerX: cx, centerY: cy }
                      updateActiveBgField({
                        ...activeBgField,
                        radialLobes: next,
                      })
                    }}
                    onPointerUp={() => {
                      lobePadDraggingRef.current = false
                    }}
                    onPointerCancel={() => {
                      lobePadDraggingRef.current = false
                    }}
                    style={{
                      backgroundColor: activeBgProjection.backgroundColor,
                      backgroundImage:
                        activeBgProjection.backgroundImage === 'none'
                          ? undefined
                          : activeBgProjection.backgroundImage,
                    }}
                    className="relative h-24 w-full cursor-grab select-none overflow-hidden rounded-lg border border-control active:cursor-grabbing"
                  >
                    {activeBgField.radialLobes.map((lobe, idx) => (
                      <button
                        key={lobe.id}
                        type="button"
                        aria-label={`Light source ${idx + 1}`}
                        onPointerDown={(ev) => {
                          ev.stopPropagation()
                          setSelectedLobeIdx(idx)
                          lobePadDraggingRef.current = true
                          const parent = ev.currentTarget.parentElement
                          parent?.setPointerCapture(ev.pointerId)
                        }}
                        style={{
                          left: `${Math.min(100, Math.max(0, lobe.centerX * 100))}%`,
                          top: `${Math.min(100, Math.max(0, lobe.centerY * 100))}%`,
                          backgroundColor:
                            typeof lobe.color === 'string'
                              ? lobe.color
                              : '#d8d2c7',
                        }}
                        className={`absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow ${
                          idx === selectedLobeIdx
                            ? 'border-focus ring-2 ring-focus/40'
                            : 'border-white/80'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              {showAdvanced ? (
                <div className="flex flex-col gap-2.5 rounded-md border border-separator p-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ControlRowHeader
                      title="Spatial field structure, stops & radial lobes"
                      inspectId="background.layers"
                      onInspect={handleInspect}
                      resetPath={`backgroundField.${editBgMode}`}
                      scope={activeScope}
                    />
                    <SegmentedControl size="sm" aria-label="Edit background mode">
                      {(['light', 'dark'] as const).map((m) => (
                        <SegmentedControlItem
                          key={m}
                          size="sm"
                          aria-pressed={editBgMode === m}
                          data-pressed={editBgMode === m ? '' : undefined}
                          onClick={() => setEditBgMode(m)}
                        >
                          {m === 'light' ? 'Light field' : 'Dark field'}
                        </SegmentedControlItem>
                      ))}
                    </SegmentedControl>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>Background layers</span>
                    <AppearanceSelect
                      ariaLabel="Field structure kind"
                      value={activeBgField.kind}
                      onValueChange={(val) =>
                        updateActiveBgField({
                          ...activeBgField,
                          kind: val as ThemeFieldDescription['kind'],
                        })
                      }
                      options={[
                        { value: 'solid', label: 'Flat color' },
                        {
                          value: 'legacy-vertical',
                          label: 'Classic vertical shade',
                        },
                        {
                          value: 'multistop-linear',
                          label: 'Multi-stop gradient',
                        },
                        {
                          value: 'layered',
                          label: 'Gradient with ambient light',
                        },
                      ]}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>Color blending</span>
                    <AppearanceSelect
                      ariaLabel="Background interpolation color space"
                      value={activeBgField.interpolationSpace}
                      onValueChange={(val) =>
                        updateActiveBgField({
                          ...activeBgField,
                          interpolationSpace:
                            val as ThemeFieldDescription['interpolationSpace'],
                        })
                      }
                      options={[
                        { value: 'oklab', label: 'Perceptual (smooth)' },
                        { value: 'linear-srgb', label: 'Linear light' },
                        { value: 'srgb', label: 'Standard screen' },
                      ]}
                    />
                  </div>

                  {activeBgField.kind === 'solid' ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>Solid field color</span>
                      <input
                        type="color"
                        aria-label="Solid background color"
                        value={
                          typeof activeBgField.solidColor === 'string'
                            ? activeBgField.solidColor
                            : '#14161a'
                        }
                        onChange={(e) =>
                          updateActiveBgField({
                            ...activeBgField,
                            solidColor: e.currentTarget.value,
                          })
                        }
                        className="h-7 w-16 cursor-pointer rounded border border-control"
                      />
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>Gradient angle</span>
                      <RangeAndNumber
                        id="bg-angle"
                        label="Gradient angle"
                        value={activeBgField.angleDeg}
                        min={0}
                        max={360}
                        step={5}
                        unit="°"
                        onChange={(angleDeg) =>
                          updateActiveBgField({ ...activeBgField, angleDeg })
                        }
                      />
                    </div>
                  )}

                  {/* Linear gradient stops editor */}
                  {(activeBgField.kind === 'multistop-linear' ||
                    activeBgField.kind === 'layered') && (
                    <div className="flex flex-col gap-2 border-t border-separator/60 pt-2">
                      <div className="flex items-center justify-between">
                        <span className="font-medium">
                          Linear gradient stops ({activeBgField.stops.length})
                        </span>
                        {activeBgField.stops.length < 10 ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              updateActiveBgField({
                                ...activeBgField,
                                stops: [
                                  ...activeBgField.stops,
                                  {
                                    position: 0.5,
                                    color:
                                      editBgMode === 'dark'
                                        ? '#1d2430'
                                        : '#f2ece4',
                                    opacity: 1,
                                  },
                                ].sort((a, b) => a.position - b.position),
                              })
                            }
                          >
                            Add stop
                          </Button>
                        ) : null}
                      </div>
                      {activeBgField.stops.map((stop, sIdx) => (
                        <div
                          key={sIdx}
                          className="flex flex-wrap items-center gap-2 rounded border border-separator/50 p-1.5"
                        >
                          <input
                            type="color"
                            aria-label={`Gradient stop ${sIdx + 1} color`}
                            value={
                              typeof stop.color === 'string'
                                ? stop.color
                                : '#1d2430'
                            }
                            onChange={(e) => {
                              const nextStops = [...activeBgField.stops]
                              nextStops[sIdx] = {
                                ...stop,
                                color: e.currentTarget.value,
                              }
                              updateActiveBgField({
                                ...activeBgField,
                                stops: nextStops,
                              })
                            }}
                            className="h-6 w-10 cursor-pointer rounded border border-control"
                          />
                          <label className="flex items-center gap-1">
                            <span className="text-ink-muted">Pos</span>
                            <input
                              type="number"
                              aria-label={`Gradient stop ${sIdx + 1} position`}
                              min={0}
                              max={1}
                              step={0.05}
                              value={Number(stop.position.toFixed(3))}
                              onChange={(e) => {
                                const v = Number(e.currentTarget.value)
                                if (!Number.isFinite(v)) return
                                const nextStops = [...activeBgField.stops]
                                nextStops[sIdx] = {
                                  ...stop,
                                  position: Math.min(1, Math.max(0, v)),
                                }
                                updateActiveBgField({
                                  ...activeBgField,
                                  stops: nextStops,
                                })
                              }}
                              className="w-16 rounded border border-control bg-background px-1.5 py-0.5"
                            />
                          </label>
                          {activeBgField.stops.length > 2 ? (
                            <Button
                              size="sm"
                              variant="outline"
                              aria-label={`Remove gradient stop ${sIdx + 1}`}
                              onClick={() =>
                                updateActiveBgField({
                                  ...activeBgField,
                                  stops: activeBgField.stops.filter(
                                    (_, i) => i !== sIdx,
                                  ),
                                })
                              }
                            >
                              Remove
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Radial lobes interactive 2D point pad + full numeric controls */}
                  {activeBgField.kind === 'layered' ? (
                    <div className="flex flex-col gap-2 border-t border-separator/60 pt-2">
                      <div className="flex items-center justify-between">
                        <span className="font-medium">
                          Radial glow lobes ({activeBgField.radialLobes.length})
                        </span>
                        {activeBgField.radialLobes.length < 6 ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              updateActiveBgField({
                                ...activeBgField,
                                radialLobes: [
                                  ...activeBgField.radialLobes,
                                  {
                                    id: `lobe-${Date.now().toString(36).slice(-4)}`,
                                    centerX: 0.5,
                                    centerY: 0.35,
                                    radiusX: 0.45,
                                    radiusY: 0.4,
                                    falloff: 'smooth',
                                    color:
                                      editBgMode === 'dark'
                                        ? '#2f4d7a'
                                        : '#f5dec9',
                                    opacity: 0.35,
                                  },
                                ],
                              })
                            }
                          >
                            Add lobe
                          </Button>
                        ) : null}
                      </div>

                      {activeBgField.radialLobes.length > 0 ? (
                        <div
                          role="application"
                          aria-label="2D radial lobe position pad"
                          onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect()
                            if (rect.width <= 0 || rect.height <= 0) return
                            const cx = Number(
                              Math.min(
                                1.5,
                                Math.max(
                                  -0.5,
                                  (e.clientX - rect.left) / rect.width,
                                ),
                              ).toFixed(2),
                            )
                            const cy = Number(
                              Math.min(
                                1.5,
                                Math.max(
                                  -0.5,
                                  (e.clientY - rect.top) / rect.height,
                                ),
                              ).toFixed(2),
                            )
                            const idx = Math.min(
                              selectedLobeIdx,
                              activeBgField.radialLobes.length - 1,
                            )
                            const target = activeBgField.radialLobes[idx]
                            if (!target) return
                            const next = [...activeBgField.radialLobes]
                            next[idx] = { ...target, centerX: cx, centerY: cy }
                            updateActiveBgField({
                              ...activeBgField,
                              radialLobes: next,
                            })
                          }}
                          className="relative h-24 w-full cursor-crosshair overflow-hidden rounded-md border border-control bg-surface-raised/80"
                        >
                          {activeBgField.radialLobes.map((lobe, idx) => (
                            <button
                              key={lobe.id}
                              type="button"
                              aria-label={`Select lobe ${idx + 1} (${lobe.centerX}, ${lobe.centerY})`}
                              onClick={(ev) => {
                                ev.stopPropagation()
                                setSelectedLobeIdx(idx)
                              }}
                              style={{
                                left: `${Math.min(100, Math.max(0, lobe.centerX * 100))}%`,
                                top: `${Math.min(100, Math.max(0, lobe.centerY * 100))}%`,
                                backgroundColor:
                                  typeof lobe.color === 'string'
                                    ? lobe.color
                                    : '#2f4d7a',
                              }}
                              className={`absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow ${
                                idx === selectedLobeIdx
                                  ? 'border-focus ring-2 ring-focus/40'
                                  : 'border-white/80'
                              }`}
                            />
                          ))}
                        </div>
                      ) : null}

                      {activeBgField.radialLobes.map((lobe, idx) => (
                        <div
                          key={lobe.id}
                          className="flex flex-col gap-2 rounded border border-separator/60 p-2"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-ink">
                              Lobe {idx + 1}
                            </span>
                            <Button
                              size="sm"
                              variant="outline"
                              aria-label={`Remove lobe ${idx + 1}`}
                              onClick={() =>
                                updateActiveBgField({
                                  ...activeBgField,
                                  radialLobes: activeBgField.radialLobes.filter(
                                    (_, i) => i !== idx,
                                  ),
                                })
                              }
                            >
                              Remove lobe
                            </Button>
                          </div>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            <label className="flex flex-col gap-0.5">
                              <span className="text-ink-muted">Color</span>
                              <input
                                type="color"
                                aria-label={`Lobe ${idx + 1} color`}
                                value={
                                  typeof lobe.color === 'string'
                                    ? lobe.color
                                    : '#2f4d7a'
                                }
                                onChange={(e) => {
                                  const next = [...activeBgField.radialLobes]
                                  next[idx] = {
                                    ...lobe,
                                    color: e.currentTarget.value,
                                  }
                                  updateActiveBgField({
                                    ...activeBgField,
                                    radialLobes: next,
                                  })
                                }}
                                className="h-7 w-full cursor-pointer rounded border border-control"
                              />
                            </label>
                            <label className="flex flex-col gap-0.5">
                              <span className="text-ink-muted">Center X</span>
                              <input
                                type="number"
                                aria-label={`Lobe ${idx + 1} center X`}
                                min={-0.5}
                                max={1.5}
                                step={0.05}
                                value={lobe.centerX}
                                onChange={(e) => {
                                  const v = Number(e.currentTarget.value)
                                  if (!Number.isFinite(v)) return
                                  const next = [...activeBgField.radialLobes]
                                  next[idx] = { ...lobe, centerX: v }
                                  updateActiveBgField({
                                    ...activeBgField,
                                    radialLobes: next,
                                  })
                                }}
                                className="rounded border border-control bg-background px-1.5 py-1"
                              />
                            </label>
                            <label className="flex flex-col gap-0.5">
                              <span className="text-ink-muted">Center Y</span>
                              <input
                                type="number"
                                aria-label={`Lobe ${idx + 1} center Y`}
                                min={-0.5}
                                max={1.5}
                                step={0.05}
                                value={lobe.centerY}
                                onChange={(e) => {
                                  const v = Number(e.currentTarget.value)
                                  if (!Number.isFinite(v)) return
                                  const next = [...activeBgField.radialLobes]
                                  next[idx] = { ...lobe, centerY: v }
                                  updateActiveBgField({
                                    ...activeBgField,
                                    radialLobes: next,
                                  })
                                }}
                                className="rounded border border-control bg-background px-1.5 py-1"
                              />
                            </label>
                            <label className="flex flex-col gap-0.5">
                              <span className="text-ink-muted">Opacity</span>
                              <input
                                type="number"
                                aria-label={`Lobe ${idx + 1} opacity`}
                                min={0}
                                max={1}
                                step={0.05}
                                value={lobe.opacity}
                                onChange={(e) => {
                                  const v = Number(e.currentTarget.value)
                                  if (!Number.isFinite(v)) return
                                  const next = [...activeBgField.radialLobes]
                                  next[idx] = {
                                    ...lobe,
                                    opacity: Math.min(1, Math.max(0, v)),
                                  }
                                  updateActiveBgField({
                                    ...activeBgField,
                                    radialLobes: next,
                                  })
                                }}
                                className="rounded border border-control bg-background px-1.5 py-1"
                              />
                            </label>
                            <label className="flex flex-col gap-0.5">
                              <span className="text-ink-muted">Radius X</span>
                              <input
                                type="number"
                                aria-label={`Lobe ${idx + 1} radius X`}
                                min={0.05}
                                max={2}
                                step={0.05}
                                value={lobe.radiusX}
                                onChange={(e) => {
                                  const v = Number(e.currentTarget.value)
                                  if (!Number.isFinite(v)) return
                                  const next = [...activeBgField.radialLobes]
                                  next[idx] = {
                                    ...lobe,
                                    radiusX: Math.min(2, Math.max(0.05, v)),
                                  }
                                  updateActiveBgField({
                                    ...activeBgField,
                                    radialLobes: next,
                                  })
                                }}
                                className="rounded border border-control bg-background px-1.5 py-1"
                              />
                            </label>
                            <label className="flex flex-col gap-0.5">
                              <span className="text-ink-muted">Radius Y</span>
                              <input
                                type="number"
                                aria-label={`Lobe ${idx + 1} radius Y`}
                                min={0.05}
                                max={2}
                                step={0.05}
                                value={lobe.radiusY}
                                onChange={(e) => {
                                  const v = Number(e.currentTarget.value)
                                  if (!Number.isFinite(v)) return
                                  const next = [...activeBgField.radialLobes]
                                  next[idx] = {
                                    ...lobe,
                                    radiusY: Math.min(2, Math.max(0.05, v)),
                                  }
                                  updateActiveBgField({
                                    ...activeBgField,
                                    radialLobes: next,
                                  })
                                }}
                                className="rounded border border-control bg-background px-1.5 py-1"
                              />
                            </label>
                            <label className="col-span-2 flex flex-col gap-0.5">
                              <span className="text-ink-muted">Falloff</span>
                              <AppearanceSelect
                                ariaLabel={`Lobe ${idx + 1} falloff`}
                                value={lobe.falloff}
                                onValueChange={(val) => {
                                  const next = [...activeBgField.radialLobes]
                                  next[idx] = {
                                    ...lobe,
                                    falloff: val as
                                      | 'smooth'
                                      | 'gaussian'
                                      | 'quadratic',
                                  }
                                  updateActiveBgField({
                                    ...activeBgField,
                                    radialLobes: next,
                                  })
                                }}
                                options={[
                                  { value: 'smooth', label: 'Smooth cubic' },
                                  { value: 'gaussian', label: 'Gaussian' },
                                  { value: 'quadratic', label: 'Quadratic' },
                                ]}
                              />
                            </label>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* GROUP 5: CORNERS */}
          {group.id === 'corners' ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Corner shape"
                  inspectId="corners.shape"
                  onInspect={handleInspect}
                  resetPath="corners.shape"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
              </div>

              <InteractiveCornerPad
                shape={appearance.corners.shape}
                radiusPx={appearance.corners.composerCornerRecipe.radiusPx}
                exponent={appearance.corners.composerCornerRecipe.exponent}
                onSelectShape={(sh) =>
                  applyOverrides({ corners: { shape: sh } })
                }
                onChangeRadius={(composerRadiusPx) =>
                  applyOverrides({
                    corners: {
                      shape:
                        appearance.corners.shape === 'square' &&
                        composerRadiusPx > 0
                          ? 'squircle'
                          : appearance.corners.shape,
                      composerRadiusPx,
                    },
                  })
                }
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Corner roundness"
                  inspectId="corners.composerRadiusPx"
                  onInspect={handleInspect}
                  resetPath="corners.composerRadiusPx"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <RangeAndNumber
                  id="corners-composer-radius"
                  label="Composer corner radius"
                  value={appearance.corners.composerCornerRecipe.radiusPx}
                  min={0}
                  max={40}
                  step={1}
                  unit="px"
                  onChange={(composerRadiusPx) =>
                    applyOverrides({
                      corners: {
                        shape:
                          appearance.corners.shape === 'square' &&
                          composerRadiusPx > 0
                            ? 'squircle'
                            : appearance.corners.shape,
                        composerRadiusPx,
                      },
                    })
                  }
                />
              </div>

              {showAdvanced ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ControlRowHeader
                      title="Curve smoothness"
                      description="Higher values tuck the curve more smoothly into straight edges."
                      inspectId="corners.roleCorners"
                      onInspect={handleInspect}
                      resetPath="corners.exponent"
                      scope={activeScope}
                    />
                    <RangeAndNumber
                      id="corners-exponent"
                      label="Superellipse exponent"
                      value={appearance.corners.composerCornerRecipe.exponent}
                      min={2}
                      max={8}
                      step={0.5}
                      onChange={(exponent) =>
                        applyOverrides({ corners: { exponent } })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ControlRowHeader
                      title="Border stroke width"
                      inspectId="corners.roleCorners"
                      onInspect={handleInspect}
                      resetPath="corners.borderPx"
                      scope={activeScope}
                    />
                    <RangeAndNumber
                      id="corners-border"
                      label="Border stroke width"
                      value={appearance.corners.borderPx}
                      min={0}
                      max={4}
                      step={0.5}
                      unit="px"
                      onChange={(borderPx) =>
                        applyOverrides({ corners: { borderPx } })
                      }
                    />
                  </div>
                  {/* Per-role corner overrides (shape, radius, exponent, border) */}
                  <div className="flex flex-col gap-2 border-t border-separator/60 pt-2 text-xs">
                    <ControlRowHeader
                      title="Per-role corner overrides"
                      description="Override shape, radius, superellipse exponent and border thickness per surface role."
                      inspectId="corners.roleCorners"
                      onInspect={handleInspect}
                      resetPath="corners.roleCorners"
                      scope={activeScope}
                    />
                    {(
                      [
                        'composer',
                        'navigation',
                        'popover',
                        'artifact',
                        'user-message',
                        'control',
                      ] as CornerRoleKey[]
                    ).map((rk) => {
                      const roleOv = appearance.corners.roleCorners[rk]
                      const resolvedRole = appearance.corners.resolvedRoles[rk]
                      return (
                        <div
                          key={rk}
                          className="grid grid-cols-2 items-center gap-2 rounded border border-separator/50 p-2 sm:grid-cols-5"
                        >
                          <span className="font-medium capitalize text-ink">
                            {rk.replace('-', ' ')}
                          </span>
                          <AppearanceSelect
                            ariaLabel={`${rk} corner shape`}
                            value={roleOv?.shape ?? 'inherit'}
                            onValueChange={(v) => {
                              if (v === 'inherit') {
                                resetOverrideKey(
                                  `corners.roleCorners.${rk}`,
                                  activeScope,
                                )
                              } else {
                                applyOverrides({
                                  corners: {
                                    roleCorners: {
                                      [rk]: {
                                        ...roleOv,
                                        shape: v as CornerShapeKind,
                                      },
                                    },
                                  },
                                })
                              }
                            }}
                            options={[
                              {
                                value: 'inherit',
                                label: `Inherit (${appearance.corners.shape})`,
                              },
                              { value: 'squircle', label: 'Squircle' },
                              { value: 'round', label: 'Round' },
                              { value: 'square', label: 'Square' },
                            ]}
                          />
                          <label className="flex items-center gap-1">
                            <span className="text-[11px] text-ink-muted">R</span>
                            <input
                              type="number"
                              aria-label={`${rk} corner radius px`}
                              min={0}
                              max={48}
                              step={1}
                              value={resolvedRole.radiusPx}
                              onChange={(e) => {
                                const v = Number(e.currentTarget.value)
                                if (Number.isFinite(v) && v >= 0 && v <= 48) {
                                  applyOverrides({
                                    corners: {
                                      roleCorners: {
                                        [rk]: { ...roleOv, radiusPx: v },
                                      },
                                    },
                                  })
                                }
                              }}
                              className="w-16 rounded border border-control bg-background px-1.5 py-0.5 text-xs"
                            />
                          </label>
                          <label className="flex items-center gap-1">
                            <span className="text-[11px] text-ink-muted">n</span>
                            <input
                              type="number"
                              aria-label={`${rk} superellipse exponent`}
                              min={2}
                              max={8}
                              step={0.5}
                              value={resolvedRole.exponent}
                              onChange={(e) => {
                                const v = Number(e.currentTarget.value)
                                if (Number.isFinite(v) && v >= 2 && v <= 12) {
                                  applyOverrides({
                                    corners: {
                                      roleCorners: {
                                        [rk]: { ...roleOv, exponent: v },
                                      },
                                    },
                                  })
                                }
                              }}
                              className="w-14 rounded border border-control bg-background px-1.5 py-0.5 text-xs"
                            />
                          </label>
                          <label className="flex items-center gap-1">
                            <span className="text-[11px] text-ink-muted">B</span>
                            <input
                              type="number"
                              aria-label={`${rk} border width px`}
                              min={0}
                              max={4}
                              step={0.5}
                              value={resolvedRole.borderPx}
                              onChange={(e) => {
                                const v = Number(e.currentTarget.value)
                                if (Number.isFinite(v) && v >= 0 && v <= 4) {
                                  applyOverrides({
                                    corners: {
                                      roleCorners: {
                                        [rk]: { ...roleOv, borderPx: v },
                                      },
                                    },
                                  })
                                }
                              }}
                              className="w-14 rounded border border-control bg-background px-1.5 py-0.5 text-xs"
                            />
                          </label>
                        </div>
                      )
                    })}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {/* GROUP 6: MATERIAL */}
          {group.id === 'material' ? (
            <div className="flex flex-col gap-3">
              {(
                [
                  { role: 'composer' as SurfaceRole, label: 'Composer material' },
                  {
                    role: 'navigation' as SurfaceRole,
                    label: 'Navigation sidebar material',
                  },
                  {
                    role: 'popover' as SurfaceRole,
                    label: 'Menus & popovers material',
                  },
                  {
                    role: 'canvas' as SurfaceRole,
                    label: 'Canvas sheet material',
                  },
                  {
                    role: 'user-message' as SurfaceRole,
                    label: 'Human message bubble material',
                  },
                  {
                    role: 'chart' as SurfaceRole,
                    label: 'Charts & figures material',
                  },
                  {
                    role: 'artifact' as SurfaceRole,
                    label: 'Artifacts & code cards material',
                  },
                  {
                    role: 'status' as SurfaceRole,
                    label: 'Status & notice material',
                  },
                ] as const
              ).map(({ role, label }) => (
                <div
                  key={role}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <ControlRowHeader
                    title={label}
                    inspectId="material.surfaces"
                    onInspect={handleInspect}
                    resetPath={`materials.${role}`}
                    scope={activeScope}
                    onBeforeMutate={ensurePreview}
                  />
                  <SegmentedControl size="sm" aria-label={label}>
                    {materialChoices.map((mat) => (
                      <SegmentedControlItem
                        key={mat}
                        size="sm"
                        aria-pressed={visibleMaterial(appearance.materials[role]) === mat}
                        data-pressed={
                          visibleMaterial(appearance.materials[role]) === mat ? '' : undefined
                        }
                        onClick={() =>
                          applyOverrides({
                            materials: { [role]: mat as Material },
                          })
                        }
                      >
                        {mat[0]!.toUpperCase() + mat.slice(1)}
                      </SegmentedControlItem>
                    ))}
                  </SegmentedControl>
                </div>
              ))}

              {showAdvanced ? (
                <div className="flex flex-col gap-2.5 rounded-md border border-separator p-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ControlRowHeader
                      title="Surface depth & clarity"
                      description="Fine-tune blur, refraction, opacity, paper texture, shadow depth, and text contrast."
                      inspectId="material.tuning"
                      onInspect={handleInspect}
                      resetPath={`materialTuning.${tuningSurfaceRole}`}
                      scope={activeScope}
                    />
                    <AppearanceSelect
                      ariaLabel="Surface role to tune"
                      value={tuningSurfaceRole}
                      onValueChange={(val) =>
                        setTuningSurfaceRole(val as SurfaceRole)
                      }
                      options={TUNABLE_SURFACE_ROLES.map((r) => ({
                        value: r.role,
                        label: r.label,
                      }))}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>Blur radius</span>
                    <RangeAndNumber
                      id="mat-blur"
                      label="Surface blur radius"
                      value={currentRoleTuning?.blurPx ?? 16}
                      min={0}
                      max={40}
                      step={1}
                      unit="px"
                      onChange={(blurPx) =>
                        applyOverrides({
                          materialTuning: {
                            [tuningSurfaceRole]: {
                              ...currentRoleTuning,
                              blurPx,
                            },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>Refraction depth</span>
                    <RangeAndNumber
                      id="mat-refraction"
                      label="Surface refraction depth"
                      value={currentRoleTuning?.refractionPx ?? 10}
                      min={0}
                      max={24}
                      step={1}
                      unit="px"
                      onChange={(refractionPx) =>
                        applyOverrides({
                          materialTuning: {
                            [tuningSurfaceRole]: {
                              ...currentRoleTuning,
                              refractionPx,
                            },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>Base tint floor</span>
                    <RangeAndNumber
                      id="mat-tint"
                      label="Surface base tint floor"
                      value={currentRoleTuning?.tintAlpha ?? 0.08}
                      min={0}
                      max={0.85}
                      step={0.02}
                      onChange={(tintAlpha) =>
                        applyOverrides({
                          materialTuning: {
                            [tuningSurfaceRole]: {
                              ...currentRoleTuning,
                              tintAlpha,
                            },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>Optical transmission</span>
                    <RangeAndNumber
                      id="mat-transmission"
                      label="Optical transmission"
                      value={currentRoleTuning?.transmission ?? 0.85}
                      min={0}
                      max={1}
                      step={0.05}
                      onChange={(transmission) =>
                        applyOverrides({
                          materialTuning: {
                            [tuningSurfaceRole]: {
                              ...currentRoleTuning,
                              transmission,
                            },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>Paper perimeter grain</span>
                    <RangeAndNumber
                      id="mat-grain"
                      label="Paper perimeter grain"
                      value={currentRoleTuning?.grainAlpha ?? 0.1}
                      min={0}
                      max={0.25}
                      step={0.01}
                      onChange={(grainAlpha) =>
                        applyOverrides({
                          materialTuning: {
                            [tuningSurfaceRole]: {
                              ...currentRoleTuning,
                              grainAlpha,
                            },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>Elevation shadow scale</span>
                    <RangeAndNumber
                      id="mat-shadow"
                      label="Elevation shadow scale"
                      value={currentRoleTuning?.shadowScale ?? 1}
                      min={0}
                      max={2}
                      step={0.1}
                      unit="×"
                      onChange={(shadowScale) =>
                        applyOverrides({
                          materialTuning: {
                            [tuningSurfaceRole]: {
                              ...currentRoleTuning,
                              shadowScale,
                            },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>Surface readability target</span>
                    <RangeAndNumber
                      id="mat-readability"
                      label="Surface readability target"
                      value={
                        currentRoleTuning?.readabilityTarget ??
                        appearance.cdfProfile.proseTargetContrast
                      }
                      min={4.5}
                      max={9}
                      step={0.5}
                      unit=":1"
                      onChange={(readabilityTarget) =>
                        applyOverrides({
                          materialTuning: {
                            [tuningSurfaceRole]: {
                              ...currentRoleTuning,
                              readabilityTarget,
                            },
                          },
                        })
                      }
                    />
                  </div>

                  <details className="border-t border-separator/60 pt-2">
                    <summary className="cursor-pointer font-medium text-ink-muted hover:text-ink">
                      Display troubleshooting
                    </summary>
                    <div className="mt-2 flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>Glass rendering check</span>
                        <AppearanceSelect
                          ariaLabel="Paint isolation diagnostic mode"
                          value={opticalDiagnostic}
                          onValueChange={(val) =>
                            setOpticalDiagnostic(val as OpticalDiagnosticMode)
                          }
                          options={[
                            { value: 'normal', label: 'Standard' },
                            { value: 'neither', label: 'Flat fill only' },
                            { value: 'css-only', label: 'Frosted blur only' },
                            { value: 'webgl-only', label: 'Refraction only' },
                            { value: 'both', label: 'Blur and refraction' },
                            {
                              value: 'silhouette',
                              label: 'High-contrast outline',
                            },
                          ]}
                        />
                      </div>
                      <label className="flex items-center justify-between gap-2">
                        <span>Compare classic two-stop gradient</span>
                        <Switch
                          aria-label="Compare legacy 2-stop glass gradient"
                          checked={legacyGradientComparison}
                          onCheckedChange={setLegacyGradientComparison}
                        />
                      </label>
                    </div>
                  </details>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* GROUP 7: GEOMETRY */}
          {group.id === 'geometry' ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Interface density"
                  inspectId="geometry.density"
                  onInspect={handleInspect}
                  resetPath="density"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <SegmentedControl size="sm" aria-label="Interface density">
                  {(['compact', 'comfortable', 'touch'] as const).map((d) => (
                    <SegmentedControlItem
                      key={d}
                      size="sm"
                      aria-pressed={appearance.density === d}
                      data-pressed={appearance.density === d ? '' : undefined}
                      onClick={() => applyOverrides({ density: d })}
                    >
                      {d[0]!.toUpperCase() + d.slice(1)}
                    </SegmentedControlItem>
                  ))}
                </SegmentedControl>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Navigation sidebar width"
                  inspectId="geometry.paneWidths"
                  onInspect={handleInspect}
                  resetPath="geometry.navigationWidthPx"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <RangeAndNumber
                  id="geom-nav-width"
                  label="Navigation sidebar width"
                  value={appearance.geometry.navigationWidthPx}
                  min={180}
                  max={420}
                  step={8}
                  unit="px"
                  onChange={(navigationWidthPx) =>
                    applyOverrides({ geometry: { navigationWidthPx } })
                  }
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Conversation layout"
                  inspectId="geometry.layout"
                  onInspect={handleInspect}
                  resetPath="layout"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <SegmentedControl size="sm" aria-label="Conversation layout">
                  {(['conversation', 'sidecar'] as const).map((ly) => (
                    <SegmentedControlItem
                      key={ly}
                      size="sm"
                      aria-pressed={appearance.layout === ly}
                      data-pressed={appearance.layout === ly ? '' : undefined}
                      onClick={() => applyOverrides({ layout: ly })}
                    >
                      {ly[0]!.toUpperCase() + ly.slice(1)}
                    </SegmentedControlItem>
                  ))}
                </SegmentedControl>
              </div>

              {showAdvanced ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ControlRowHeader
                      title="Customize panel width"
                      inspectId="geometry.paneWidths"
                      onInspect={handleInspect}
                      resetPath="geometry.inspectorWidthPx"
                      scope={activeScope}
                    />
                    <RangeAndNumber
                      id="geom-inspector-width"
                      label="Customize inspector width"
                      value={appearance.geometry.inspectorWidthPx}
                      min={260}
                      max={480}
                      step={10}
                      unit="px"
                      onChange={(inspectorWidthPx) =>
                        applyOverrides({ geometry: { inspectorWidthPx } })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ControlRowHeader
                      title="Minimum button height"
                      inspectId="geometry.paneWidths"
                      onInspect={handleInspect}
                      resetPath="geometry.controlMinPx"
                      scope={activeScope}
                    />
                    <RangeAndNumber
                      id="geom-control-min"
                      label="Minimum control hit height"
                      value={
                        appearance.geometry.controlMinPx ??
                        (appearance.density === 'compact'
                          ? 28
                          : appearance.density === 'touch'
                            ? 44
                            : 32)
                      }
                      min={24}
                      max={52}
                      step={2}
                      unit="px"
                      onChange={(controlMinPx) =>
                        applyOverrides({ geometry: { controlMinPx } })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ControlRowHeader
                      title="Icon size"
                      inspectId="geometry.paneWidths"
                      onInspect={handleInspect}
                      resetPath="geometry.iconSizePx"
                      scope={activeScope}
                    />
                    <RangeAndNumber
                      id="geom-icon-size"
                      label="Interface icon size"
                      value={
                        appearance.geometry.iconSizePx ??
                        (appearance.density === 'touch' ? 18 : 16)
                      }
                      min={12}
                      max={24}
                      step={1}
                      unit="px"
                      onChange={(iconSizePx) =>
                        applyOverrides({ geometry: { iconSizePx } })
                      }
                    />
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {/* GROUP 8: MOTION */}
          {group.id === 'motion' ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Motion policy"
                  description="Off removes decorative motion; OS reduced-motion always wins."
                  inspectId="motion.mode"
                  onInspect={handleInspect}
                  resetPath="motion"
                  scope={activeScope}
                />
                <SegmentedControl size="sm" aria-label="Motion policy">
                  {(['system', 'reduced', 'off'] as const).map((mo) => (
                    <SegmentedControlItem
                      key={mo}
                      size="sm"
                      aria-pressed={appearance.motion === mo}
                      data-pressed={appearance.motion === mo ? '' : undefined}
                      onClick={() =>
                        applyOverrides({
                          motion: mo,
                          motionPolicy: { mode: mo },
                        })
                      }
                    >
                      {mo[0]!.toUpperCase() + mo.slice(1)}
                    </SegmentedControlItem>
                  ))}
                </SegmentedControl>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Motion tempo"
                  inspectId="motion.tempo"
                  onInspect={handleInspect}
                  resetPath="motionPolicy.tempo"
                  scope={activeScope}
                  onBeforeMutate={ensurePreview}
                />
                <RangeAndNumber
                  id="motion-tempo"
                  label="Motion tempo"
                  value={appearance.motionPolicy.tempo}
                  min={0.5}
                  max={1.5}
                  step={0.1}
                  unit="×"
                  onChange={(tempo) =>
                    applyOverrides({ motionPolicy: { tempo } })
                  }
                />
              </div>

              {showAdvanced ? (
                <div className="flex flex-col gap-2 rounded-md border border-separator p-2.5 text-xs">
                  <ControlRowHeader
                    title="Per-interaction motion policies"
                    inspectId="motion.interactions"
                    onInspect={handleInspect}
                    resetPath="motionPolicy"
                    scope={activeScope}
                  />
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="flex items-center justify-between gap-2">
                      <span>Reading &amp; live reply arrival</span>
                      <AppearanceSelect
                        ariaLabel="Reading motion policy"
                        value={appearance.motionPolicy.readingMotion}
                        onValueChange={(val) =>
                          applyOverrides({
                            motionPolicy: {
                              readingMotion: val as 'subtle' | 'off',
                            },
                          })
                        }
                        options={[
                          { value: 'subtle', label: 'Subtle fade' },
                          { value: 'off', label: 'Off' },
                        ]}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span>Sending a message</span>
                      <AppearanceSelect
                        ariaLabel="Send motion policy"
                        value={appearance.motionPolicy.sendMotion}
                        onValueChange={(val) =>
                          applyOverrides({
                            motionPolicy: {
                              sendMotion: val as 'subtle' | 'off',
                            },
                          })
                        }
                        options={[
                          { value: 'subtle', label: 'Quiet fade' },
                          { value: 'off', label: 'Off' },
                        ]}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span>Surface &amp; menu opening</span>
                      <AppearanceSelect
                        ariaLabel="Opening motion policy"
                        value={appearance.motionPolicy.openMotion}
                        onValueChange={(val) =>
                          applyOverrides({
                            motionPolicy: {
                              openMotion: val as 'standard' | 'subtle' | 'off',
                            },
                          })
                        }
                        options={[
                          { value: 'standard', label: 'Standard' },
                          { value: 'subtle', label: 'Subtle' },
                          { value: 'off', label: 'Off' },
                        ]}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span>Composer drag repositioning</span>
                      <AppearanceSelect
                        ariaLabel="Drag motion policy"
                        value={appearance.motionPolicy.dragMotion}
                        onValueChange={(val) =>
                          applyOverrides({
                            motionPolicy: {
                              dragMotion: val as 'standard' | 'off',
                            },
                          })
                        }
                        options={[
                          { value: 'standard', label: 'Standard' },
                          { value: 'off', label: 'Off' },
                        ]}
                      />
                    </label>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* GROUP 9: READING ALOUD */}
          {group.id === 'reading-aloud' ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Auto-follow spoken passage"
                  description="Scrolls smoothly with narration; pauses automatically on manual scroll and offers Back to current."
                  inspectId="readingAloud.follow"
                  onInspect={handleInspect}
                  resetPath="readingAloud.follow"
                  scope={activeScope}
                />
                <Switch
                  aria-label="Auto-follow spoken passage"
                  checked={appearance.readingAloud.follow}
                  onCheckedChange={(follow) =>
                    applyOverrides({ readingAloud: { follow } })
                  }
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Spoken highlight emphasis"
                  description="Visually distinct from text selection; word cues activate only when genuine word alignment exists."
                  inspectId="readingAloud.emphasis"
                  onInspect={handleInspect}
                  resetPath="readingAloud.emphasis"
                  scope={activeScope}
                />
                <SegmentedControl size="sm" aria-label="Spoken highlight emphasis">
                  {(['sentence', 'word', 'subtle', 'none'] as const).map(
                    (em) => (
                      <SegmentedControlItem
                        key={em}
                        size="sm"
                        aria-pressed={appearance.readingAloud.emphasis === em}
                        data-pressed={
                          appearance.readingAloud.emphasis === em
                            ? ''
                            : undefined
                        }
                        onClick={() =>
                          applyOverrides({ readingAloud: { emphasis: em } })
                        }
                      >
                        {em[0]!.toUpperCase() + em.slice(1)}
                      </SegmentedControlItem>
                    ),
                  )}
                </SegmentedControl>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ControlRowHeader
                  title="Narration speed"
                  inspectId="readingAloud.speed"
                  onInspect={handleInspect}
                  resetPath="readingAloud.speed"
                  scope={activeScope}
                />
                <RangeAndNumber
                  id="speech-speed"
                  label="Narration speed"
                  value={appearance.readingAloud.speed}
                  min={0.75}
                  max={2}
                  step={0.05}
                  unit="×"
                  onChange={(speed) =>
                    applyOverrides({ readingAloud: { speed } })
                  }
                />
              </div>

              {showAdvanced ? (
                <div className="flex flex-col gap-2.5 rounded-md border border-separator p-2.5 text-xs">
                  <ControlRowHeader
                    title="Narration & highlight policies"
                    inspectId="readingAloud.policies"
                    onInspect={handleInspect}
                    resetPath="readingAloud"
                    scope={activeScope}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>Highlight tint opacity</span>
                    <RangeAndNumber
                      id="speech-highlight-opacity"
                      label="Highlight tint opacity"
                      value={appearance.readingAloud.highlightOpacity}
                      min={0.08}
                      max={0.6}
                      step={0.02}
                      onChange={(highlightOpacity) =>
                        applyOverrides({
                          readingAloud: { highlightOpacity },
                        })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>Auto-follow viewport margin</span>
                    <RangeAndNumber
                      id="speech-follow-margin"
                      label="Auto-follow viewport margin"
                      value={appearance.readingAloud.autoFollowMarginPx}
                      min={24}
                      max={240}
                      step={8}
                      unit="px"
                      onChange={(autoFollowMarginPx) =>
                        applyOverrides({
                          readingAloud: { autoFollowMarginPx },
                        })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="flex items-center justify-between gap-2">
                      <span>Diagrams &amp; figures</span>
                      <AppearanceSelect
                        ariaLabel="Diagram narration policy"
                        value={appearance.readingAloud.diagramPolicy}
                        onValueChange={(val) =>
                          applyOverrides({
                            readingAloud: {
                              diagramPolicy: val as 'explain' | 'skip',
                            },
                          })
                        }
                        options={[
                          { value: 'explain', label: 'Describe diagrams' },
                          { value: 'skip', label: 'Skip diagrams' },
                        ]}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span>Code block narration</span>
                      <AppearanceSelect
                        ariaLabel="Code block narration policy"
                        value={appearance.readingAloud.codePolicy}
                        onValueChange={(val) =>
                          applyOverrides({
                            readingAloud: {
                              codePolicy: val as 'summarize' | 'read',
                            },
                          })
                        }
                        options={[
                          { value: 'summarize', label: 'Summarize code blocks' },
                          { value: 'read', label: 'Read code lines' },
                        ]}
                      />
                    </label>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ))}

      {/* 4. Saved Styles, Sharing & History */}
      <details className="rounded-lg border border-separator bg-background/40 p-3">
        <summary
          data-appearance-recipe="ui.label"
          className="cursor-pointer font-semibold text-ink"
        >
          Saved styles, import / export &amp; history
        </summary>
        <div className="mt-3 flex flex-col gap-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-ink">Saved style</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <AppearanceSelect
                ariaLabel="Select saved style"
                value={appearance.cdfProfileId}
                onValueChange={(id) => {
                  ensurePreview()
                  const isGlobal = activeScope.level === 'all-workspaces'
                  if (
                    isGlobal &&
                    (id === 'theorem-calm-v12' || id === 'theorem-calm-v13')
                  ) {
                    selectPreset('calm')
                    selectCdfProfile(id, activeScope)
                  } else if (
                    isGlobal &&
                    (id === 'theorem-expressive-v12' ||
                      id === 'theorem-expressive-v13')
                  ) {
                    selectPreset('expressive')
                    selectCdfProfile(id, activeScope)
                  } else {
                    selectCdfProfile(id, activeScope)
                  }
                }}
                options={Object.values(allProfiles).map((p) => ({
                  value: p.id,
                  label: p.label,
                }))}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="text"
              aria-label="New duplicate profile name"
              placeholder="New personal profile name…"
              value={dupLabel}
              onChange={(e) => setDupLabel(e.currentTarget.value)}
              className="w-48 rounded border border-control bg-background px-2 py-1"
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const label = dupLabel.trim() || `${activeProfileLabel} Copy`
                const slug = `personal-${label
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')
                  .replace(/^-|-$/g, '')
                  .slice(0, 32)}-${Date.now().toString(36).slice(-4)}`
                duplicateProfile(appearance.cdfProfileId, slug, label)
                setDupLabel('')
              }}
            >
              Duplicate active profile
            </Button>

            {appearance.cdfProfileId in customProfiles ? (
              <>
                <input
                  type="text"
                  aria-label="Rename personal profile"
                  placeholder="Rename active…"
                  value={renameLabel}
                  onChange={(e) => setRenameLabel(e.currentTarget.value)}
                  className="w-40 rounded border border-control bg-background px-2 py-1"
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (
                      renameCustomProfile(appearance.cdfProfileId, renameLabel)
                    ) {
                      setRenameLabel('')
                    }
                  }}
                >
                  Rename
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => deleteCustomProfile(appearance.cdfProfileId)}
                >
                  Delete personal profile
                </Button>
              </>
            ) : null}
          </div>

          <div className="rounded border border-separator/70 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-ink">
                Portable export bundle
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <AppearanceSelect
                  ariaLabel="Portable export format"
                  value={exportFormat}
                  onValueChange={(val) =>
                    setExportFormat(
                      val as 'profile-only' | 'palette-only' | 'full-backup',
                    )
                  }
                  options={[
                    { value: 'profile-only', label: 'Profile only' },
                    { value: 'palette-only', label: 'Palette only' },
                    { value: 'full-backup', label: 'Full appearance backup' },
                  ]}
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const activeRec =
                      allProfiles[appearance.cdfProfileId] ??
                      BUILTIN_CDF_PROFILES['theorem-calm-v13']
                    const bundle = exportPortableCdfProfileBundle({
                      profile: activeRec,
                      resolved: appearance.cdfProfile,
                      format: exportFormat,
                      personal: { preset, overrides, customProfiles },
                      customPalette: overrides.customPalette,
                      mode: (theme as 'light' | 'dark' | 'system') ?? 'system',
                    })
                    void copyToClipboard(JSON.stringify(bundle, null, 2))
                  }}
                >
                  {isCopied ? 'Bundle copied' : 'Copy portable bundle'}
                </Button>
              </div>
            </div>
            <p className="mt-1 text-ink-muted">
              {exportFormat === 'palette-only'
                ? 'Replaces only the color palette (leaves fonts, materials, corners, motion, density and geometry untouched).'
                : exportFormat === 'profile-only'
                  ? 'Imports and selects this design profile without overwriting unrelated device preferences.'
                  : 'Preview your saved styles, personal settings and display mode before restoring them.'}
            </p>
          </div>

          <div className="flex flex-col gap-2 rounded border border-separator/70 p-2.5">
            <span className="font-medium text-ink">
              Import a shared style or backup
            </span>
            <Textarea
              aria-label="Import style JSON"
              placeholder="Paste a saved Theorem style or appearance backup…"
              value={importDraft}
              onChange={(e) => setImportDraft(e.currentTarget.value)}
              className="w-full [&_textarea]:min-h-24"
            />
            {importDiffPreview && importDiffPreview.length > 0 ? (
              <div className="rounded bg-surface-raised p-2 text-[11px]">
                <p className="font-medium">
                  Changes in this style ({importDiffPreview.length}{' '}
                  change(s)):
                </p>
                <ul className="mt-1 list-disc pl-4 text-ink-muted">
                  {importDiffPreview.slice(0, 8).map((d) => (
                    <li key={d.field}>
                      <code>{d.field}</code>: {JSON.stringify(d.before)} →{' '}
                      {JSON.stringify(d.after)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!importDraft.trim()}
                onClick={() => {
                  let raw = importDraft
                  try {
                    const parsed = JSON.parse(importDraft)
                    if (
                      parsed?.bundleSchema ===
                        'theorem.cdf-export-bundle/1.3' &&
                      parsed.format === 'palette-only' &&
                      parsed.palette
                    ) {
                      if (
                        parsed.palette.selected === 'custom' &&
                        parsed.palette.customPalette
                      ) {
                        applyOverrides({
                          palette: 'custom',
                          customPalette: parsed.palette.customPalette,
                        })
                      } else if (typeof parsed.palette.selected === 'string') {
                        applyOverrides({ palette: parsed.palette.selected })
                      }
                      setImportStatus(
                        'Palette imported without changing fonts, materials, corners or geometry.',
                      )
                      return
                    }
                    if (parsed?.format === 'full-backup') {
                      try {
                        const warnings = useAppearance
                          .getState()
                          .previewFullBackup(parsed)
                        setImportStatus(
                          [
                            'Previewing backup. Save replaces your settings and personal profiles. Cancel keeps them.',
                            ...warnings,
                          ].join(' '),
                        )
                      } catch (error) {
                        setImportStatus(
                          'Could not restore this backup. ' +
                            (error instanceof Error
                              ? error.message
                              : 'Invalid settings.'),
                        )
                      }
                      return
                    }
                    if (parsed?.profile) {
                      raw = JSON.stringify(parsed.profile)
                      const id = parsed.profile.id
                      if (
                        typeof id === 'string' &&
                        Object.hasOwn(allProfiles, id) &&
                        JSON.stringify(allProfiles[id]) === raw
                      ) {
                        selectCdfProfile(id, activeScope)
                        setImportStatus('Selected the matching saved style.')
                        return
                      }
                    }
                  } catch {
                    // Let importCdfProfile handle invalid JSON error cleanly
                  }
                  const receipt = importCdfProfile(raw)
                  setImportStatus(
                    receipt.accepted
                      ? `Imported profile "${receipt.profileId}" (${receipt.profileRevision}). ${receipt.warnings?.join(' ') ?? ''}`
                      : `Import refused: ${receipt.rejectedReason}`,
                  )
                }}
              >
                Validate &amp; import
              </Button>
              {importStatus ? (
                <span role="status" className="text-ink-muted">
                  {importStatus}
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-1.5 rounded border border-separator/70 p-2.5">
            <span className="font-medium text-ink">
              Recent saved changes ({revisionHistory.length})
            </span>
            <div className="flex max-h-36 flex-col gap-1 overflow-y-auto">
              {[...revisionHistory].reverse().map((rev) => (
                <div
                  key={rev.revisionId}
                  className="flex items-center justify-between gap-2 rounded px-1.5 py-1 hover:bg-surface-hover"
                >
                  <span className="truncate">
                    <strong>{rev.label}</strong> ·{' '}
                    <span className="text-ink-muted">
                      {new Date(rev.createdAtIso).toLocaleTimeString([], {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => restoreRevision(rev.revisionId)}
                  >
                    Restore
                  </Button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </details>
    </div>
  )
}
