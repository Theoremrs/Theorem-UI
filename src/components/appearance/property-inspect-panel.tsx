// SOURCING: SPEC-THEOREM-UI-CUSTOMIZATION-1.3 §3 (C13-01 item 3: Inspect).
// Explains any public appearance property in plain language:
// - Requested value, source layer & scope ("All workspaces", "This workspace", "All composers", "This view")
// - Inherited value & resolved value
// - Renderer & font capability support (e.g. Manrope missing italic face; never claiming an observed
//   rasterized glyph face from CSS family lists alone!)
// - Live measured DOM effect when target is mounted, and plain-language adaptation reason.

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  CDF13_PUBLIC_CONTROLS,
  inspectFontCapability,
  resolveEffectiveCornerGeometry,
} from '@/lib/cdf'
import type { CdfControlDescriptor } from '@/lib/cdf'
import { resolveAppearance, useAppearance } from '@/lib/appearance'
import type { ResolvedAppearance } from '@/lib/appearance'
import {
  CUSTOMIZE_TARGETS,
  resolveActiveCustomizeScope,
  resolveCustomizeTargetContext,
  useCustomizeUi,
} from './customize-store'

type LiveDomMeasurement = {
  matchedSelector: string
  tagName: string
  widthPx: number
  heightPx: number
  computedFontFamily: string
  computedFontSize: string
  computedLineHeight: string
  computedFontWeight: string
  computedFontStyle: string
  computedBorderRadius: string
  computedBackdropFilter: string
}

function measureMountedElement(
  el: HTMLElement | null,
  fallbackSelector: string,
): LiveDomMeasurement | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null
  }
  const target =
    el && el.isConnected
      ? el
      : (document.querySelector(fallbackSelector) as HTMLElement | null)
  if (!target) return null
  const rect = target.getBoundingClientRect()
  const cs = window.getComputedStyle(target)
  const backdrop =
    cs.getPropertyValue('backdrop-filter') ||
    cs.getPropertyValue('-webkit-backdrop-filter') ||
    'none'
  return {
    matchedSelector: fallbackSelector,
    tagName: target.tagName.toLowerCase(),
    widthPx: Number(rect.width.toFixed(2)),
    heightPx: Number(rect.height.toFixed(2)),
    computedFontFamily: cs.fontFamily,
    computedFontSize: cs.fontSize,
    computedLineHeight: cs.lineHeight,
    computedFontWeight: cs.fontWeight,
    computedFontStyle: cs.fontStyle,
    computedBorderRadius: cs.borderRadius,
    computedBackdropFilter: backdrop,
  }
}

function describeControlResolution(
  control: CdfControlDescriptor,
  appearance: ResolvedAppearance,
  overrides: Record<string, unknown>,
  measurement: LiveDomMeasurement | null,
) {
  const profile = appearance.cdfProfile
  const env = useAppearance.getState().environment

  const formatVal = (v: unknown): string => {
    if (v === undefined || v === null) return 'Inherited'
    if (typeof v === 'number') {
      return control.units !== 'none' && control.units !== 'scalar' && control.units !== 'ratio'
        ? `${v} ${control.units}`
        : `${v}`
    }
    if (typeof v === 'boolean') return v ? 'On' : 'Off'
    if (typeof v === 'string') return v
    return JSON.stringify(v)
  }

  let requestedValue = 'Default'
  let inheritedValue = 'Preset default'
  let resolvedValue = ''
  let sourceLabel = 'Current style'
  let scopeLabel = 'All workspaces'
  let rendererSupport = 'Supported in this browser.'
  let adaptationReason: string | null = null
  let fontExplanation: string | null = null
  let resetPath: string | null = null

  const typo = profile.typographyHierarchy

  switch (control.id) {
    case 'type.mainFamily':
    case 'type.humanFamily':
    case 'type.codeFamily': {
      const roleKey =
        control.id === 'type.mainFamily'
          ? 'main'
          : control.id === 'type.humanFamily'
            ? 'human'
            : 'code'
      const overrideKey =
        roleKey === 'main'
          ? 'mainFamily'
          : roleKey === 'human'
            ? 'humanFamily'
            : 'codeFamily'
      const defaultFace =
        roleKey === 'main'
          ? 'IBM Plex Sans'
          : roleKey === 'human'
            ? 'Manrope'
            : 'Paper Mono'
      const rawTypo = overrides.typography as Record<string, unknown> | undefined
      const userFace = rawTypo?.[overrideKey] as string | undefined
      const effectiveFace = typo.parentFamilies[roleKey]
      const cap = inspectFontCapability(effectiveFace)
      const usage = typo.parentUsage[roleKey]

      requestedValue = userFace ? userFace : `${defaultFace} (default)`
      inheritedValue = defaultFace
      resolvedValue = `${effectiveFace} (${usage.summaryText})`
      if (userFace) {
        sourceLabel = 'Personal preference override'
        resetPath = `typography.${overrideKey}`
      }
      rendererSupport = cap.known
        ? `Bundled variable face (${cap.weightRange[0]}–${cap.weightRange[1]}), true italic: ${cap.hasItalicFace === true ? 'available' : 'missing'}.`
        : 'System/installed family request; browser falls back through declared stack if absent on this device.'

      if (cap.hasItalicFace === false) {
        fontExplanation = `You chose ${cap.requestedFamily}. This device's bundled ${cap.requestedFamily} face is missing a true italic face. Italic text uses the declared fallback stack shown below unless switched to a family with true italics (such as IBM Plex Sans or Inter).`
      } else {
        fontExplanation = cap.explanation
      }
      if (usage.allTargetsMasked) {
        adaptationReason = `All child roles of ${roleKey} are currently detached with explicit overrides (${usage.overriddenConsumers.join(', ')}). Relink at least one child role for changes here to appear.`
      }
      break
    }

    case 'corners.shape':
    case 'corners.composerRadiusPx':
    case 'corners.roleCorners': {
      const recipe = appearance.corners.composerCornerRecipe
      const origin =
        profile.origins[
          control.id === 'corners.shape' ? 'cornerShape' : 'composerRadiusPx'
        ]
      const cornersOv = overrides.corners as Record<string, unknown> | undefined
      const isShape = control.id === 'corners.shape'
      const isRoleCorners = control.id === 'corners.roleCorners'
      const rawReq = isRoleCorners
        ? cornersOv?.roleCorners
        : isShape
          ? (cornersOv?.shape as string | undefined)
          : (cornersOv?.composerRadiusPx as number | undefined)

      requestedValue =
        rawReq !== undefined
          ? formatVal(rawReq)
          : formatVal(origin?.requestedValue ?? (isShape ? recipe.shape : recipe.radiusPx))
      inheritedValue = formatVal(origin?.inheritedValue ?? (isShape ? 'squircle' : 22))
      resolvedValue = isRoleCorners
        ? `composer ${recipe.radiusPx}px (${recipe.shape}), nav ${appearance.corners.resolvedRoles.navigation.radiusPx}px, popover ${appearance.corners.resolvedRoles.popover.radiusPx}px`
        : isShape
          ? recipe.shape === 'squircle'
            ? 'Smooth squircle curve'
            : recipe.shape === 'round'
              ? 'Classic circular arc'
              : 'Crisp square corner'
          : `${recipe.radiusPx} px`
      if (origin) {
        sourceLabel =
          origin.sourceLayer === 'personal-preference'
            ? 'Your custom setting'
            : 'Current style'
        scopeLabel = origin.scopeLabel ?? 'All workspaces'
      }
      resetPath = isRoleCorners
        ? 'corners.roleCorners'
        : isShape
          ? 'corners.shape'
          : 'corners.composerRadiusPx'

      rendererSupport = env.nativeCornerShapeSupported
        ? 'Native smooth corners supported directly by this browser.'
        : 'Smooth corners are drawn accurately with Theorem’s vector contour without clipping focus.'

      if (
        !isShape &&
        recipe.shape === 'square' &&
        (typeof rawReq === 'number' ? rawReq : 22) > 0
      ) {
        adaptationReason =
          'Corner shape is set to Square, so effective visible radius resolves to 0 px while preserving your stored radius preference.'
      } else if (measurement && measurement.widthPx > 0 && measurement.heightPx > 0) {
        const clamped = resolveEffectiveCornerGeometry(
          measurement.widthPx,
          measurement.heightPx,
          recipe,
        )
        if (clamped.clampedBySize) {
          adaptationReason = `Requested ${recipe.radiusPx} px exceeds half of the current ${measurement.heightPx} px box height; proportionally clamped to ${clamped.effectiveRadiiPx.topLeft.toFixed(1)} px.`
        }
      }
      break
    }

    case 'material.surfaces':
    case 'material.tuning': {
      const targetDef = CUSTOMIZE_TARGETS[useCustomizeUi.getState().targetId]
      const role = targetDef.surfaceRole
      const reqMat = appearance.requestedMaterials[role]
      const effMat = appearance.materials[role]
      const matOrigin = profile.origins[`materials.${role}`]
      const matOv = overrides.materials as Record<string, string> | undefined
      requestedValue = matOv?.[role] ?? reqMat
      inheritedValue = appearance.preset === 'expressive' ? reqMat : 'flat'
      resolvedValue =
        control.id === 'material.tuning'
          ? `${effMat} (blur ${appearance.materialTuning[role]?.blurPx ?? 'auto'}px, tint ${appearance.materialTuning[role]?.tintAlpha ?? 0.08})`
          : effMat
      if (matOrigin) {
        sourceLabel =
          matOrigin.sourceLayer === 'personal-preference'
            ? 'Your custom setting'
            : 'Saved style default'
        scopeLabel = matOrigin.scopeLabel ?? 'All workspaces'
      }
      if (matOv?.[role] || control.id === 'material.tuning') {
        resetPath =
          control.id === 'material.tuning'
            ? `materialTuning.${role}`
            : `materials.${role}`
      }
      rendererSupport =
        effMat === 'liquid'
          ? 'Refractive liquid glass with automatic local contrast protection and crisp text rendering.'
          : effMat === 'glass'
            ? env.backdropFilterSupported !== false
              ? 'Soft frosted backdrop blur with automatic local contrast protection.'
              : 'Backdrop blur unavailable on this display; adapted to a solid surface.'
            : 'Solid or paper surface finish.'

      if (reqMat !== effMat) {
        const why = env.forcedColorsActive
          ? 'High-contrast forced-colors mode is active'
          : env.prefersReducedTransparency
            ? 'System prefers-reduced-transparency is enabled'
            : 'Backdrop filtering is unavailable on this host'
        adaptationReason = `You requested "${reqMat}", adapted locally to "${effMat}" because ${why}. Your saved preference was not overwritten.`
      }
      break
    }

    case 'motion.mode': {
      requestedValue =
        (overrides.motion as string | undefined) ??
        (overrides.motionPolicy as Record<string, string> | undefined)?.mode ??
        'system'
      inheritedValue = 'system'
      resolvedValue = `${appearance.motion} (tempo ${appearance.motionPolicy.tempo}×)`
      if (overrides.motion || overrides.motionPolicy) {
        sourceLabel = 'Personal motion preference'
        resetPath = 'motion'
      }
      if (env.prefersReducedMotion && requestedValue === 'system') {
        adaptationReason =
          'OS prefers-reduced-motion is active; Theorem automatically reduces decorative motion and transitions.'
      }
      break
    }

    case 'background.layers':
    case 'background.depth':
    case 'background.presetId': {
      const bf = appearance.backgroundFields
      requestedValue =
        control.id === 'background.depth'
          ? `${bf.dark.depth}`
          : bf.presetId
      inheritedValue = 'deep-vertical'
      resolvedValue = `${bf.presetId} (dark: ${bf.dark.kind} @ depth ${bf.dark.depth}, light: ${bf.light.kind}, ${bf.dark.interpolationSpace})`
      if (overrides.backgroundField) {
        sourceLabel = 'Personal background field override'
        resetPath =
          control.id === 'background.depth'
            ? 'backgroundField.depth'
            : 'backgroundField'
      }
      rendererSupport =
        'Shared background light sampled consistently across the workspace sheet, glass surfaces, and contrast protection.'
      break
    }

    default: {
      // Generic lookup across resolved appearance & profile origins
      const origin = profile.origins[control.id]
      requestedValue = origin ? formatVal(origin.requestedValue) : 'Default'
      inheritedValue = origin ? formatVal(origin.inheritedValue ?? 'Baseline') : 'Baseline'
      resolvedValue = origin ? formatVal(origin.effectiveValue) : 'Active'
      if (origin) {
        sourceLabel =
          origin.sourceLayer === 'personal-preference'
            ? 'Your custom setting'
            : 'Saved style default'
        scopeLabel = origin.scopeLabel ?? 'All workspaces'
      }
      const matchReset = /^resetOverrideKey\("([^"]+)"\)$/.exec(
        control.recoveryOperation,
      )
      if (matchReset?.[1]) resetPath = matchReset[1]
      rendererSupport =
        'Supported in browser and desktop views; updates live without reloading.'
      break
    }
  }

  return {
    requestedValue,
    inheritedValue,
    resolvedValue,
    sourceLabel,
    scopeLabel,
    rendererSupport,
    adaptationReason,
    fontExplanation,
    resetPath,
  }
}

export function PropertyInspectPanel({
  selectedControlId,
  onSelectControl,
}: {
  selectedControlId?: string | null
  onSelectControl?: (controlId: string) => void
}) {
  const preset = useAppearance((s) => s.preset)
  const overrides = useAppearance((s) => s.overrides)
  const customProfiles = useAppearance((s) => s.customProfiles)
  const environment = useAppearance((s) => s.environment)
  const safeMode = useAppearance((s) => s.safeMode)
  const activeWorkspaceId = useAppearance((s) => s.activeWorkspaceId)
  const resetOverrideKey = useAppearance((s) => s.resetOverrideKey)

  const targetId = useCustomizeUi((s) => s.targetId)
  const targetElement = useCustomizeUi((s) => s.targetElement)
  const scopeLevel = useCustomizeUi((s) => s.scopeLevel)
  const workspaceScopeKey = useCustomizeUi((s) => s.workspaceScopeKey)
  const surfaceFamilyScopeKey = useCustomizeUi((s) => s.surfaceFamilyScopeKey)
  const instanceScopeKey = useCustomizeUi((s) => s.instanceScopeKey)
  const storeControlId = useCustomizeUi((s) => s.inspectControlId)
  const setInspectControl = useCustomizeUi((s) => s.inspectControl)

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

  const appearance = useMemo(
    () =>
      resolveAppearance({ preset, overrides }, customProfiles, {
        environment,
        safeMode,
        ...targetContext,
      }),
    [preset, overrides, customProfiles, environment, safeMode, targetContext],
  )

  const activeControlId = selectedControlId ?? storeControlId ?? 'type.humanFamily'
  const control =
    CDF13_PUBLIC_CONTROLS.find((c) => c.id === activeControlId) ??
    CDF13_PUBLIC_CONTROLS[0]!

  const targetDef = CUSTOMIZE_TARGETS[targetId]
  const [measurement, setMeasurement] = useState<LiveDomMeasurement | null>(
    null,
  )

  useEffect(() => {
    setMeasurement(measureMountedElement(targetElement, targetDef.domSelector))
  }, [targetElement, targetDef.domSelector, appearance, activeControlId])

  const effectiveScopedOverrides = useMemo(() => {
    const sc = overrides.scopedOverrides
    const wsPatch =
      targetContext.workspaceId && sc?.workspaces?.[targetContext.workspaceId]
        ? sc.workspaces[targetContext.workspaceId]
        : undefined
    const famPatch =
      targetContext.surfaceFamily &&
      sc?.surfaceFamilies?.[targetContext.surfaceFamily]
        ? sc.surfaceFamilies[targetContext.surfaceFamily]
        : undefined
    const instPatch =
      targetContext.instanceId && sc?.instances?.[targetContext.instanceId]
        ? sc.instances[targetContext.instanceId]
        : undefined
    return {
      ...overrides,
      ...wsPatch,
      ...famPatch,
      ...instPatch,
      materials: {
        ...overrides.materials,
        ...wsPatch?.materials,
        ...famPatch?.materials,
        ...instPatch?.materials,
      },
      corners: {
        ...overrides.corners,
        ...wsPatch?.corners,
        ...famPatch?.corners,
        ...instPatch?.corners,
      },
      typography: {
        ...overrides.typography,
        ...wsPatch?.typography,
        ...famPatch?.typography,
        ...instPatch?.typography,
      },
    } as Record<string, unknown>
  }, [overrides, targetContext])

  const details = useMemo(() => {
    const base = describeControlResolution(
      control,
      appearance,
      effectiveScopedOverrides,
      measurement,
    )
    const scopeLabel =
      activeScope.level === 'this-view'
        ? activeScope.label ?? 'This view'
        : activeScope.level === 'surface-family'
          ? activeScope.label ?? 'All matching surfaces'
          : activeScope.level === 'this-workspace'
            ? activeScope.label ?? 'This workspace'
            : base.scopeLabel
    return { ...base, scopeLabel }
  }, [control, appearance, effectiveScopedOverrides, measurement, activeScope])

  const choose = (id: string) => {
    if (onSelectControl) onSelectControl(id)
    else setInspectControl(id)
  }

  return (
    <div
      data-appearance-inspect=""
      className="flex flex-col gap-3 rounded-lg border border-separator bg-surface-raised/60 p-3 text-ink"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p
            data-appearance-recipe="metadata"
            className="font-medium uppercase tracking-wider text-ink-muted"
          >
            Inspect property
          </p>
          <h3 data-appearance-recipe="ui.label" className="font-semibold">
            {control.label}
          </h3>
        </div>
        <select
          aria-label="Choose property to inspect"
          value={control.id}
          onChange={(e) => choose(e.currentTarget.value)}
          className="max-w-56 rounded-md border border-control bg-background px-2 py-1 text-xs text-ink"
        >
          {CDF13_PUBLIC_CONTROLS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.group}: {item.label}
            </option>
          ))}
        </select>
      </div>

      <p data-appearance-recipe="metadata" className="text-ink-muted">
        {control.description}
      </p>

      <dl className="grid grid-cols-1 gap-2 rounded-md border border-separator bg-background/70 p-2.5 text-xs sm:grid-cols-2">
        <div>
          <dt className="text-ink-muted">Requested value</dt>
          <dd className="mt-0.5 font-medium text-ink">
            {details.requestedValue}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted">Resolved value</dt>
          <dd className="mt-0.5 font-medium text-ink">
            {details.resolvedValue}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted">Inherited value</dt>
          <dd className="mt-0.5 text-ink">{details.inheritedValue}</dd>
        </div>
        <div>
          <dt className="text-ink-muted">Source &amp; scope</dt>
          <dd className="mt-0.5 text-ink">
            {details.sourceLabel} · <span className="font-medium">{details.scopeLabel}</span>
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-ink-muted">Renderer &amp; host support</dt>
          <dd className="mt-0.5 text-ink">{details.rendererSupport}</dd>
        </div>
      </dl>

      {details.fontExplanation ? (
        <div
          role="note"
          className="rounded-md border border-separator bg-background/80 p-2.5 text-xs text-ink"
        >
          <p className="font-medium">Typography capability note</p>
          <p className="mt-1 text-ink-muted">{details.fontExplanation}</p>
          <p className="mt-1 text-ink-muted">
            Note: CSS family declarations list candidate faces in priority
            order; actual shaped glyph runs depend on faces available to the
            platform rasterizer and are never assumed from the declaration list
            alone.
          </p>
        </div>
      ) : null}

      {details.adaptationReason ? (
        <div
          role="status"
          className="rounded-md border border-ochre-ink/30 bg-ochre-container/40 p-2.5 text-xs text-ink"
        >
          <p className="font-medium text-ochre-ink">Why Theorem adapted this value</p>
          <p className="mt-0.5">{details.adaptationReason}</p>
        </div>
      ) : null}

      {measurement ? (
        <div className="rounded-md border border-separator bg-background/60 p-2.5 text-xs">
          <p className="font-medium text-ink">
            Measured live DOM target ({targetDef.label} ·{' '}
            <code>&lt;{measurement.tagName}&gt;</code>)
          </p>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-ink-muted">
            <span>
              Box: {measurement.widthPx} × {measurement.heightPx} px
            </span>
            <span>Radius: {measurement.computedBorderRadius || '0px'}</span>
            <span>
              Font: {measurement.computedFontWeight}{' '}
              {measurement.computedFontSize} / {measurement.computedLineHeight}
            </span>
            <span>Filter: {measurement.computedBackdropFilter}</span>
            <span className="col-span-2 truncate">
              Declared stack: <code>{measurement.computedFontFamily}</code>
            </span>
          </div>
        </div>
      ) : (
        <p data-appearance-recipe="metadata" className="text-ink-muted">
          <strong>{targetDef.label}</strong> is not currently visible on this
          screen; showing your active setting.
        </p>
      )}

      {details.resetPath ? (
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button
            size="sm"
            variant="outline"
            onClick={() => resetOverrideKey(details.resetPath!, activeScope)}
          >
            Reset to default
          </Button>
        </div>
      ) : null}
    </div>
  )
}
