/**
 * Shared screen-sized Scenery control presets built on real `scenerystack@3.0.0`
 * (`scenerystack/sun` `RectangularPushButton` + `FlatAppearanceStrategy` +
 * `scenerystack/tambo` `nullSoundPlayer`).
 *
 * Enforces Theorem's control preset:
 * - Screen-sized typography (`13–14px`, clamped `>= 12px`) and hit targets
 *   (`38px` desktop, `44px` touch/phone) independent of world zoom.
 * - Never scales down control trees on narrow screens; reflows or uses
 *   progressive disclosure instead.
 * - Exclusion-aware placement via `placeSceneryOverlay` + `surface.exclusions`.
 * - Full pointer, touch, and keyboard support with predictable focus recovery.
 */
import '../init'
import { useEffect, useRef } from 'react'
import { BooleanProperty } from 'scenerystack/axon'
import { Shape } from 'scenerystack/kite'
import {
  KeyboardListener,
  Node,
  Path,
  Rectangle,
  Text,
} from 'scenerystack/scenery'
import { FlatAppearanceStrategy, RectangularPushButton } from 'scenerystack/sun'
import { nullSoundPlayer } from 'scenerystack/tambo'
import { Tandem } from 'scenerystack/tandem'
import { SCENERY_MODULE_IDS } from '../init'
import {
  SCENERY_CONTROL_TOKENS,
  controlTargetHeight,
  detectSurfaceDarkTheme,
  placeSceneryOverlay,
} from '../layout'
import type { SceneryOverlayAnchor, SceneryRect } from '../layout'
import {
  detachNodeFromDisplay,
  markInstanceDisposed,
  registerInputListenerInstance,
  registerNodeInstance,
  registerOwnedResource,
} from '../registry'
import { useScenerySurface } from '../surface'
import type { ScenerySurfaceHandle } from '../surface'

export type SceneryButtonEmphasis = 'primary' | 'secondary' | 'ghost' | 'danger'

export type SceneryButtonIcon =
  | 'play'
  | 'pause'
  | 'step'
  | 'undo'
  | 'reset'
  | 'spark'
  | 'plus'
  | 'check'
  | 'chevron-down'
  | 'chevron-up'
  | 'close'

export interface SceneryActionButtonOptions {
  surface: ScenerySurfaceHandle
  parent?: Node
  label: string
  accessibleName?: string
  emphasis?: SceneryButtonEmphasis
  icon?: SceneryButtonIcon | null
  disabled?: boolean
  visible?: boolean
  /** Font size in CSS px (defaults to 14 primary / 13 secondary; clamped >= 12). */
  fontSize?: number
  /** Minimum height in CSS px (defaults to 38 desktop / 44 phone). */
  minHeight?: number
  /** Optional minimum width in CSS px. */
  minWidth?: number
  /** Optional corner radius in CSS px (default: 10). */
  cornerRadius?: number
  xMargin?: number
  yMargin?: number
  subjectId?: string
  onPress: () => void
}

export interface SceneryActionButtonInstance {
  readonly node: RectangularPushButton
  readonly nodeInstanceId: string
  readonly listenerInstanceId: string
  readonly fontSize: number
  setLabel: (label: string) => void
  setEmphasis: (emphasis: SceneryButtonEmphasis) => void
  setDisabled: (disabled: boolean) => void
  setIcon: (icon: SceneryButtonIcon | null) => void
  setVisible: (visible: boolean) => void
  setMinHeight: (minHeight: number) => void
  setMinWidth: (minWidth: number) => void
  focus: () => void
  fire: () => void
  dispose: () => void
}

interface ButtonPalette {
  baseColor: string
  stroke: string
  text: string
  disabledColor: string
}

function paletteForEmphasis(
  emphasis: SceneryButtonEmphasis,
  dark: boolean,
): ButtonPalette {
  // Cohesive Theorem interaction palette (matching Dusk / Pearl translucent
  // stage grammar — calm, atmospheric, WCAG AA >= 4.5:1 text & >= 3:1 edge
  // contrast without imposing a glaring white/royal-blue form pill over art).
  if (dark) {
    switch (emphasis) {
      case 'primary':
        return {
          baseColor: '#d8c8f8',
          stroke: 'rgba(216, 200, 248, 0.72)',
          text: '#181422',
          disabledColor: '#4c4660',
        }
      case 'danger':
        return {
          baseColor: '#451a1a',
          stroke: '#f87171',
          text: '#fecaca',
          disabledColor: '#291c1e',
        }
      case 'ghost':
        return {
          baseColor: 'rgba(26, 28, 38, 0.72)',
          stroke: 'rgba(255, 255, 255, 0.14)',
          text: '#d4dae6',
          disabledColor: 'rgba(22, 24, 34, 0.5)',
        }
      case 'secondary':
      default:
        return {
          baseColor: 'rgba(34, 36, 48, 0.88)',
          stroke: 'rgba(255, 255, 255, 0.16)',
          text: '#f1f5f9',
          disabledColor: 'rgba(24, 26, 36, 0.65)',
        }
    }
  }
  switch (emphasis) {
    case 'primary':
      return {
        baseColor: '#252633',
        stroke: '#3a3b4d',
        text: '#f8fafc',
        disabledColor: '#94a3b8',
      }
    case 'danger':
      return {
        baseColor: '#fef2f2',
        stroke: '#fca5a5',
        text: '#b91c1c',
        disabledColor: '#f8fafc',
      }
    case 'ghost':
      return {
        baseColor: 'rgba(241, 243, 248, 0.76)',
        stroke: 'rgba(15, 23, 42, 0.12)',
        text: '#334155',
        disabledColor: '#f1f5f9',
      }
    case 'secondary':
    default:
      return {
        baseColor: 'rgba(255, 255, 255, 0.84)',
        stroke: 'rgba(15, 23, 42, 0.14)',
        text: '#1e202b',
        disabledColor: '#f1f5f9',
      }
  }
}

function buildIconShape(icon: SceneryButtonIcon): {
  shape: Shape
  filled: boolean
} {
  const s = new Shape()
  switch (icon) {
    case 'play':
      s.moveTo(-4, -5).lineTo(5, 0).lineTo(-4, 5).close()
      return { shape: s, filled: true }
    case 'pause':
      s.rect(-4.5, -5, 3, 10).rect(1.5, -5, 3, 10)
      return { shape: s, filled: true }
    case 'step':
      s.moveTo(-5, -5).lineTo(2, 0).lineTo(-5, 5).close().rect(3.5, -5, 2, 10)
      return { shape: s, filled: true }
    case 'undo':
      s.moveTo(-1.5, -4.5)
        .lineTo(-5.5, -1)
        .lineTo(-1.5, 2.5)
        .moveTo(-5, -1)
        .lineTo(2, -1)
        .arc(2, 2, 3, -Math.PI / 2, Math.PI / 2, false)
        .lineTo(-1, 5)
      return { shape: s, filled: false }
    case 'reset':
      s.arc(0, 0, 4.5, -Math.PI * 0.75, Math.PI * 0.85, false)
        .moveTo(-3.2, -5.5)
        .lineTo(-3.5, -2.2)
        .lineTo(-0.2, -2.5)
      return { shape: s, filled: false }
    case 'spark':
      s.moveTo(0, -5.5)
        .lineTo(1.6, -1.6)
        .lineTo(5.5, 0)
        .lineTo(1.6, 1.6)
        .lineTo(0, 5.5)
        .lineTo(-1.6, 1.6)
        .lineTo(-5.5, 0)
        .lineTo(-1.6, -1.6)
        .close()
      return { shape: s, filled: true }
    case 'plus':
      s.moveTo(-5, 0).lineTo(5, 0).moveTo(0, -5).lineTo(0, 5)
      return { shape: s, filled: false }
    case 'check':
      s.moveTo(-5, 0.2).lineTo(-1.4, 4).lineTo(5.2, -4)
      return { shape: s, filled: false }
    case 'chevron-down':
      s.moveTo(-4.5, -2).lineTo(0, 2.8).lineTo(4.5, -2)
      return { shape: s, filled: false }
    case 'chevron-up':
      s.moveTo(-4.5, 2.5).lineTo(0, -2.3).lineTo(4.5, 2.5)
      return { shape: s, filled: false }
    case 'close':
      s.moveTo(-4, -4).lineTo(4, 4).moveTo(4, -4).lineTo(-4, 4)
      return { shape: s, filled: false }
  }
}

function tryFocusNode(node: Node): void {
  try {
    if (node.visible && node.focusable && typeof node.focus === 'function') {
      node.focus()
    }
  } catch {
    // Headless or not-yet-synced PDOM focus calls are safe no-ops.
  }
}

/**
 * Creates a screen-sized Theorem action button backed by real
 * `scenerystack/sun` `RectangularPushButton` + `FlatAppearanceStrategy` +
 * `scenerystack/tambo` `nullSoundPlayer`.
 */
export function createSceneryActionButton(
  options: SceneryActionButtonOptions,
): SceneryActionButtonInstance {
  const {
    surface,
    parent,
    accessibleName,
    disabled = false,
    visible = true,
    cornerRadius = 10,
    subjectId,
    onPress,
  } = options

  let currentEmphasis: SceneryButtonEmphasis = options.emphasis ?? 'secondary'
  let currentIcon: SceneryButtonIcon | null = options.icon ?? null
  let currentLabel = options.label
  let disposed = false

  const dark = detectSurfaceDarkTheme(surface.container)
  const resolvedFontSize = Math.max(
    SCENERY_CONTROL_TOKENS.metaFontPx,
    Math.round(
      options.fontSize ??
        (currentEmphasis === 'primary'
          ? SCENERY_CONTROL_TOKENS.primaryFontPx
          : SCENERY_CONTROL_TOKENS.secondaryFontPx),
    ),
  )
  const resolvedMinHeight = Math.max(
    36,
    Math.round(
      options.minHeight ?? controlTargetHeight(surface.transform.viewport.width),
    ),
  )
  const xMargin = options.xMargin ?? (currentEmphasis === 'primary' ? 15 : 12)
  const yMargin = options.yMargin ?? 7
  const palette = paletteForEmphasis(currentEmphasis, dark)

  const iconPath = new Path(null, {
    lineWidth: 1.75,
    lineCap: 'round',
    lineJoin: 'round',
    pickable: false,
    visible: false,
  })

  const labelText = new Text(currentLabel, {
    font: `${currentEmphasis === 'primary' ? '600' : '500'} ${resolvedFontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`,
    fill: palette.text,
    pickable: false,
  })

  const contentNode = new Node({
    children: [iconPath, labelText],
    pickable: false,
  })

  const layoutContent = () => {
    const pal = paletteForEmphasis(currentEmphasis, dark)
    labelText.fill = pal.text
    labelText.font = `${currentEmphasis === 'primary' ? '600' : '500'} ${resolvedFontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`

    if (currentIcon) {
      const spec = buildIconShape(currentIcon)
      iconPath.shape = spec.shape
      iconPath.fill = spec.filled ? pal.text : null
      iconPath.stroke = spec.filled ? null : pal.text
      iconPath.visible = true
      iconPath.centerX = 6
      iconPath.centerY = 0
      if (currentLabel.length > 0) {
        labelText.visible = true
        labelText.left = 18
        labelText.centerY = 0
      } else {
        labelText.visible = false
      }
    } else {
      iconPath.shape = null
      iconPath.visible = false
      labelText.visible = true
      labelText.left = 0
      labelText.centerY = 0
    }
  }

  layoutContent()

  const handlePress = () => {
    if (disposed || surface.disposed || !button.enabled) return
    onPress()
  }

  const button = new RectangularPushButton({
    content: contentNode,
    buttonAppearanceStrategy: FlatAppearanceStrategy,
    soundPlayer: nullSoundPlayer,
    baseColor: palette.baseColor,
    disabledColor: palette.disabledColor,
    stroke: palette.stroke,
    lineWidth: 1,
    cornerRadius,
    xMargin,
    yMargin,
    minHeight: resolvedMinHeight,
    ...(options.minWidth !== undefined && { minWidth: options.minWidth }),
    accessibleName: accessibleName ?? currentLabel,
    cursor: 'pointer',
    tandem: Tandem.OPT_OUT,
    listener: handlePress,
  })

  button.enabled = !disabled
  button.visible = visible
  button.opacity =
    currentEmphasis === 'ghost' ? (disabled ? 0.55 : 0.9) : disabled ? 0.6 : 1

  if (parent) {
    parent.addChild(button)
  }

  const nodeInstanceId = registerNodeInstance(button, surface.artifactId, {
    subjectId,
    displayInstanceId: surface.displayInstanceId,
    moduleId: SCENERY_MODULE_IDS.sun,
  })

  const internalPressListener =
    button.inputListeners.find(
      (listener) => listener.constructor?.name === 'PressListener',
    ) ?? button.inputListeners[0] ?? handlePress
  const listenerInstanceId = registerInputListenerInstance(
    internalPressListener,
    surface.artifactId,
    nodeInstanceId,
    SCENERY_MODULE_IDS.sun,
  )

  const applyEmphasisVisuals = () => {
    const pal = paletteForEmphasis(currentEmphasis, dark)
    button.baseColor = pal.baseColor
    button.opacity =
      currentEmphasis === 'ghost'
        ? button.enabled
          ? 0.9
          : 0.55
        : button.enabled
          ? 1
          : 0.6
    layoutContent()
  }

  const dispose = () => {
    if (disposed) return
    disposed = true
    detachNodeFromDisplay(surface.displayInstanceId, nodeInstanceId)
    if (button.parent) {
      button.parent.removeChild(button)
    }
    try {
      button.dispose()
    } catch {
      // Ignore partial disposal errors.
    }
    markInstanceDisposed(listenerInstanceId)
    markInstanceDisposed(nodeInstanceId)
  }

  return {
    node: button,
    nodeInstanceId,
    listenerInstanceId,
    fontSize: resolvedFontSize,
    setLabel: (label: string) => {
      if (disposed) return
      currentLabel = label
      labelText.string = label
      if (!accessibleName) {
        button.accessibleName = label
      }
      layoutContent()
    },
    setEmphasis: (emphasis: SceneryButtonEmphasis) => {
      if (disposed || emphasis === currentEmphasis) return
      currentEmphasis = emphasis
      applyEmphasisVisuals()
    },
    setDisabled: (nextDisabled: boolean) => {
      if (disposed) return
      button.enabled = !nextDisabled
      button.opacity =
        currentEmphasis === 'ghost'
          ? button.enabled
            ? 0.9
            : 0.55
          : button.enabled
            ? 1
            : 0.6
    },
    setIcon: (icon: SceneryButtonIcon | null) => {
      if (disposed || icon === currentIcon) return
      currentIcon = icon
      layoutContent()
    },
    setVisible: (nextVisible: boolean) => {
      if (disposed) return
      button.visible = nextVisible
    },
    setMinHeight: (nextMinHeight: number) => {
      if (disposed) return
      const clamped = Math.max(36, Math.round(nextMinHeight))
      if (button.preferredHeight !== clamped) {
        button.preferredHeight = clamped
      }
    },
    setMinWidth: (nextMinWidth: number) => {
      if (disposed) return
      const clamped = Math.max(0, Math.round(nextMinWidth))
      const nextPref = clamped > 0 ? Math.max(clamped, Math.ceil(button.minimumWidth ?? 0)) : null
      if (button.preferredWidth !== nextPref) {
        button.preferredWidth = nextPref
      }
    },
    focus: () => {
      if (!disposed) tryFocusNode(button)
    },
    fire: () => {
      if (disposed || !button.enabled) return
      button.pdomClick()
    },
    dispose,
  }
}

export interface SceneryActionSpec {
  id: string
  label: string
  accessibleName?: string
  emphasis?: SceneryButtonEmphasis
  icon?: SceneryButtonIcon | null
  disabled?: boolean
  visible?: boolean
  onPress: () => void
}

export interface SceneryActionBarUndoSpec {
  visible?: boolean
  enabled: boolean
  count?: number
  onUndo: () => void
  label?: string
}

export interface SceneryActionBarDisclosureSpec {
  label: string
  accessibleName?: string
  items: ReadonlyArray<SceneryActionSpec>
}

export interface SceneryActionBarOptions {
  surface: ScenerySurfaceHandle
  parent?: Node
  subjectId?: string
  accessibleName?: string
  primary: SceneryActionSpec
  secondary?: ReadonlyArray<SceneryActionSpec>
  undo?: SceneryActionBarUndoSpec
  disclosure?: SceneryActionBarDisclosureSpec
  preferredAnchor?: SceneryOverlayAnchor
  subjectRect?: () => SceneryRect | null
  avoidRects?: () => ReadonlyArray<SceneryRect>
}

export interface SceneryActionBarUpdate {
  primary?: SceneryActionSpec
  secondary?: ReadonlyArray<SceneryActionSpec>
  undo?: SceneryActionBarUndoSpec
  disclosure?: SceneryActionBarDisclosureSpec
  preferredAnchor?: SceneryOverlayAnchor
}

export interface SceneryActionBarInstance {
  readonly node: Node
  readonly nodeInstanceId: string
  readonly disclosureOpenProperty: BooleanProperty
  readonly primaryButton: SceneryActionButtonInstance
  readonly disclosureButton: SceneryActionButtonInstance | null
  update: (next: SceneryActionBarUpdate) => void
  setDisclosureOpen: (open: boolean) => void
  boundsRect: () => SceneryRect
  sync: () => void
  dispose: () => void
}

/**
 * Shared contextual action bar with one clear primary action, contextual
 * secondary actions, discoverable quiet undo, and a pointer/touch/keyboard
 * disclosure popover — placed cleanly around the subject and floating composer.
 */
export function createSceneryActionBar(
  options: SceneryActionBarOptions,
): SceneryActionBarInstance {
  const {
    surface,
    subjectId,
    accessibleName = 'Scene actions',
    subjectRect,
    avoidRects,
  } = options

  const parent = options.parent ?? surface.root
  const dark = detectSurfaceDarkTheme(surface.container)

  let currentPrimary: SceneryActionSpec = options.primary
  let currentSecondary: ReadonlyArray<SceneryActionSpec> = options.secondary ?? []
  let currentUndo: SceneryActionBarUndoSpec | undefined = options.undo
  let currentDisclosure: SceneryActionBarDisclosureSpec | undefined =
    options.disclosure
  let currentAnchor: SceneryOverlayAnchor =
    options.preferredAnchor ?? 'subject-below'

  let disposed = false
  let lastPlacement: { x: number; y: number } | null = null
  let barWidth = 120
  let barHeight = controlTargetHeight(surface.transform.viewport.width) + 12

  const disclosureOpenProperty = new BooleanProperty(false)
  const disclosurePropId = registerOwnedResource('property', surface.artifactId)

  const barBg = new Rectangle(0, 0, barWidth, barHeight, 14, 14, {
    fill: dark ? 'rgba(20, 21, 30, 0.86)' : 'rgba(248, 249, 252, 0.88)',
    stroke: dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.13)',
    lineWidth: 1,
    pickable: false,
  })
  const buttonsLayer = new Node()

  const popoverBg = new Rectangle(0, 0, 180, 64, 12, 12, {
    fill: dark ? 'rgba(20, 21, 30, 0.94)' : 'rgba(248, 249, 252, 0.96)',
    stroke: dark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(15, 23, 42, 0.16)',
    lineWidth: 1,
    pickable: false,
  })
  const popoverItemsLayer = new Node()
  const popoverNode = new Node({
    children: [popoverBg, popoverItemsLayer],
    visible: false,
    tagName: 'div',
    ariaRole: 'menu',
    accessibleName: `${accessibleName} options`,
  })

  const rootNode = new Node({
    children: [barBg, buttonsLayer, popoverNode],
    tagName: 'div',
    ariaRole: 'toolbar',
    accessibleName,
  })
  parent.addChild(rootNode)

  const rootNodeInstanceId = registerNodeInstance(rootNode, surface.artifactId, {
    subjectId,
    displayInstanceId: surface.displayInstanceId,
  })

  // Primary button (stable instance so focus persists across label/state updates).
  const primaryButton = createSceneryActionButton({
    surface,
    parent: buttonsLayer,
    label: currentPrimary.label,
    accessibleName: currentPrimary.accessibleName,
    emphasis: currentPrimary.emphasis ?? 'primary',
    icon: currentPrimary.icon ?? null,
    disabled: currentPrimary.disabled ?? false,
    visible: currentPrimary.visible !== false,
    subjectId,
    onPress: () => {
      if (!disposed) currentPrimary.onPress()
    },
  })

  let secondaryButtons = new Map<string, SceneryActionButtonInstance>()
  let undoButton: SceneryActionButtonInstance | null = null
  let disclosureTrigger: SceneryActionButtonInstance | null = null
  let disclosureItemButtons: Array<{
    spec: SceneryActionSpec
    btn: SceneryActionButtonInstance
  }> = []

  const restoreFocusFallback = (preferDisclosure: boolean) => {
    if (disposed) return
    if (preferDisclosure && disclosureTrigger && disclosureTrigger.node.visible) {
      disclosureTrigger.focus()
      return
    }
    if (primaryButton.node.visible && primaryButton.node.enabled) {
      primaryButton.focus()
      return
    }
    tryFocusNode(rootNode)
  }

  const syncSecondaryButtons = () => {
    const nextIds = new Set(currentSecondary.map((s) => s.id))
    let lostFocus = false
    for (const [id, btn] of [...secondaryButtons.entries()]) {
      if (!nextIds.has(id)) {
        if (btn.node.focused) lostFocus = true
        btn.dispose()
        secondaryButtons.delete(id)
      }
    }
    const targetH = controlTargetHeight(surface.transform.viewport.width)
    for (const spec of currentSecondary) {
      const existing = secondaryButtons.get(spec.id)
      if (existing) {
        if (existing.node.focused && (spec.visible === false || spec.disabled)) {
          lostFocus = true
        }
        existing.setLabel(spec.label)
        existing.setEmphasis(spec.emphasis ?? 'secondary')
        existing.setIcon(spec.icon ?? null)
        existing.setDisabled(Boolean(spec.disabled))
        existing.setVisible(spec.visible !== false)
        existing.setMinHeight(targetH)
      } else {
        const created = createSceneryActionButton({
          surface,
          parent: buttonsLayer,
          label: spec.label,
          accessibleName: spec.accessibleName,
          emphasis: spec.emphasis ?? 'secondary',
          icon: spec.icon ?? null,
          disabled: Boolean(spec.disabled),
          visible: spec.visible !== false,
          minHeight: targetH,
          subjectId,
          onPress: () => {
            if (disposed) return
            const latest = currentSecondary.find((item) => item.id === spec.id)
            latest?.onPress()
          },
        })
        secondaryButtons.set(spec.id, created)
      }
    }
    if (lostFocus) {
      restoreFocusFallback(false)
    }
  }

  const syncUndoButton = () => {
    const targetH = controlTargetHeight(surface.transform.viewport.width)
    const shouldShow = Boolean(currentUndo && currentUndo.visible !== false)
    if (!shouldShow) {
      if (undoButton) {
        const wasFocused = undoButton.node.focused
        undoButton.setVisible(false)
        if (wasFocused) restoreFocusFallback(false)
      }
      return
    }
    const undo = currentUndo!
    const label =
      undo.label ??
      (undo.count !== undefined && undo.count > 0
        ? `Undo (${undo.count})`
        : 'Undo')
    if (!undoButton) {
      undoButton = createSceneryActionButton({
        surface,
        parent: buttonsLayer,
        label,
        accessibleName: 'Undo last change',
        emphasis: 'ghost',
        icon: 'undo',
        disabled: !undo.enabled,
        visible: true,
        minHeight: targetH,
        subjectId,
        onPress: () => {
          if (!disposed && currentUndo?.enabled) currentUndo.onUndo()
        },
      })
    } else {
      const wasFocused = undoButton.node.focused
      undoButton.setLabel(label)
      undoButton.setDisabled(!undo.enabled)
      undoButton.setVisible(true)
      undoButton.setMinHeight(targetH)
      if (wasFocused && !undo.enabled) restoreFocusFallback(false)
    }
  }

  const disposeDisclosureItems = () => {
    for (const entry of disclosureItemButtons) {
      entry.btn.dispose()
    }
    disclosureItemButtons = []
    popoverItemsLayer.removeAllChildren()
  }

  const syncDisclosure = () => {
    const targetH = controlTargetHeight(surface.transform.viewport.width)
    const visibleItems = (currentDisclosure?.items ?? []).filter(
      (item) => item.visible !== false,
    )
    if (!currentDisclosure || visibleItems.length === 0) {
      if (disclosureOpenProperty.value) {
        disclosureOpenProperty.value = false
      }
      popoverNode.visible = false
      if (disclosureTrigger) {
        const wasFocused = disclosureTrigger.node.focused
        disclosureTrigger.setVisible(false)
        if (wasFocused) restoreFocusFallback(false)
      }
      disposeDisclosureItems()
      return
    }

    const icon: SceneryButtonIcon = disclosureOpenProperty.value
      ? 'chevron-up'
      : 'chevron-down'
    if (!disclosureTrigger) {
      disclosureTrigger = createSceneryActionButton({
        surface,
        parent: buttonsLayer,
        label: currentDisclosure.label,
        accessibleName:
          currentDisclosure.accessibleName ??
          `${currentDisclosure.label} options`,
        emphasis: 'secondary',
        icon,
        minHeight: targetH,
        subjectId,
        onPress: () => {
          if (!disposed) setDisclosureOpen(!disclosureOpenProperty.value)
        },
      })
    } else {
      disclosureTrigger.setLabel(currentDisclosure.label)
      disclosureTrigger.setIcon(icon)
      disclosureTrigger.setVisible(true)
      disclosureTrigger.setMinHeight(targetH)
    }

    // Rebuild popover menu items cleanly when disclosure is open.
    disposeDisclosureItems()
    if (!disclosureOpenProperty.value) {
      popoverNode.visible = false
      return
    }

    const pad = 8
    const itemGap = 8
    const vp = surface.transform.viewport
    const maxItemWidth = Math.max(160, Math.min(280, vp.width - SCENERY_CONTROL_TOKENS.edgeInsetPx * 2 - pad * 2))

    let maxW = 160
    for (const item of visibleItems) {
      const btn = createSceneryActionButton({
        surface,
        parent: popoverItemsLayer,
        label: item.label,
        accessibleName: item.accessibleName ?? item.label,
        emphasis: item.emphasis ?? 'secondary',
        icon: item.icon ?? null,
        disabled: Boolean(item.disabled),
        minHeight: targetH,
        minWidth: 160,
        subjectId,
        onPress: () => {
          if (disposed) return
          item.onPress()
          setDisclosureOpen(false)
          restoreFocusFallback(true)
        },
      })
      maxW = Math.min(maxItemWidth, Math.max(maxW, Math.ceil(btn.node.width)))
      disclosureItemButtons.push({ spec: item, btn })
    }

    let y = pad
    for (const entry of disclosureItemButtons) {
      entry.btn.setMinWidth(maxW)
      entry.btn.node.left = pad
      entry.btn.node.top = y
      y += Math.ceil(entry.btn.node.height) + itemGap
    }
    const popW = maxW + pad * 2
    const popH = Math.max(targetH + pad * 2, y - itemGap + pad)
    popoverBg.setRect(0, 0, popW, popH, 12, 12)
    popoverNode.visible = true
  }

  const layoutBarAndPlace = () => {
    if (disposed || surface.disposed) return
    const vp = surface.transform.viewport
    const targetH = controlTargetHeight(vp.width)
    const gap = SCENERY_CONTROL_TOKENS.gapPx
    const pad = 6
    const maxRowWidth = Math.max(
      140,
      vp.width - SCENERY_CONTROL_TOKENS.edgeInsetPx * 2 - pad * 2,
    )

    // Keep screen-sized height across viewport resizes (NEVER apply scale transform!).
    primaryButton.setLabel(currentPrimary.label)
    primaryButton.setEmphasis(currentPrimary.emphasis ?? 'primary')
    primaryButton.setIcon(currentPrimary.icon ?? null)
    primaryButton.setDisabled(Boolean(currentPrimary.disabled))
    primaryButton.setVisible(currentPrimary.visible !== false)
    primaryButton.setMinHeight(targetH)

    syncSecondaryButtons()
    syncUndoButton()
    syncDisclosure()

    // Collect ordered visible bar buttons and reflow cleanly across rows if narrow.
    const visibleButtons: Array<SceneryActionButtonInstance> = []
    if (primaryButton.node.visible) visibleButtons.push(primaryButton)
    for (const spec of currentSecondary) {
      const b = secondaryButtons.get(spec.id)
      if (b && b.node.visible) visibleButtons.push(b)
    }
    if (undoButton && undoButton.node.visible) visibleButtons.push(undoButton)
    if (disclosureTrigger && disclosureTrigger.node.visible) {
      visibleButtons.push(disclosureTrigger)
    }

    let curX = pad
    let curY = pad
    let rowMaxH = targetH
    let usedMaxRight = pad
    for (const btn of visibleButtons) {
      const bw = Math.ceil(btn.node.width)
      const bh = Math.ceil(btn.node.height)
      if (curX > pad && curX + bw > maxRowWidth + pad) {
        curX = pad
        curY += rowMaxH + gap
        rowMaxH = bh
      }
      btn.node.left = curX
      btn.node.top = curY
      curX += bw + gap
      rowMaxH = Math.max(rowMaxH, bh)
      usedMaxRight = Math.max(usedMaxRight, curX - gap)
    }

    barWidth = Math.max(84, usedMaxRight + pad)
    barHeight = Math.max(targetH + pad * 2, curY + rowMaxH + pad)
    barBg.setRect(0, 0, barWidth, barHeight, 14, 14)

    const placed = placeSceneryOverlay({
      viewport: vp,
      size: { width: barWidth, height: barHeight },
      exclusions: surface.exclusions,
      obstacles: avoidRects?.() ?? [],
      subjectRect: subjectRect?.() ?? null,
      composerRect: surface.composerRect,
      preferredAnchor: currentAnchor,
      previous: lastPlacement,
    })
    lastPlacement = { x: placed.x, y: placed.y }
    rootNode.setTranslation(placed.x, placed.y)

    // Position contextual disclosure popover above or below bar inside clear space.
    if (popoverNode.visible) {
      const popW = popoverBg.rectWidth
      const popH = popoverBg.rectHeight
      const barStageRect: SceneryRect = {
        x: placed.x,
        y: placed.y,
        width: barWidth,
        height: barHeight,
      }
      const popPlaced = placeSceneryOverlay({
        viewport: vp,
        size: { width: popW, height: popH },
        exclusions: surface.exclusions,
        obstacles: [...(avoidRects?.() ?? []), barStageRect],
        subjectRect: barStageRect,
        composerRect: surface.composerRect,
        preferredAnchor:
          placed.y > vp.height * 0.5 ? 'subject-above' : 'subject-below',
        gap: 8,
      })
      popoverNode.x = popPlaced.x - placed.x
      popoverNode.y = popPlaced.y - placed.y
    }

    surface.renderNow()
  }

  const setDisclosureOpen = (open: boolean) => {
    if (disposed) return
    const hadItems = (currentDisclosure?.items ?? []).some(
      (item) => item.visible !== false,
    )
    const next = open && hadItems
    if (disclosureOpenProperty.value === next) return
    disclosureOpenProperty.value = next
    layoutBarAndPlace()
    if (next && disclosureItemButtons.length > 0) {
      disclosureItemButtons[0]!.btn.focus()
    } else if (!next) {
      restoreFocusFallback(true)
    }
  }

  const keyboardListener = new KeyboardListener({
    keys: ['escape'] as const,
    fire: () => {
      if (disposed) return
      if (disclosureOpenProperty.value) {
        setDisclosureOpen(false)
      }
    },
  })
  rootNode.addInputListener(keyboardListener)
  const keyListenerId = registerInputListenerInstance(
    keyboardListener,
    surface.artifactId,
    rootNodeInstanceId,
  )

  const subIds = [
    registerOwnedResource('subscription', surface.artifactId),
    registerOwnedResource('subscription', surface.artifactId),
  ]
  const unsubTransform = surface.transform.subscribe(() => layoutBarAndPlace())
  const unsubExclusions = surface.subscribeExclusions(() => layoutBarAndPlace())

  const update = (next: SceneryActionBarUpdate) => {
    if (disposed) return
    if (next.primary !== undefined) currentPrimary = next.primary
    if (next.secondary !== undefined) currentSecondary = next.secondary
    if (next.undo !== undefined) currentUndo = next.undo
    if (next.disclosure !== undefined) currentDisclosure = next.disclosure
    if (next.preferredAnchor !== undefined) {
      currentAnchor = next.preferredAnchor
      lastPlacement = null
    }
    layoutBarAndPlace()
  }

  const boundsRect = (): SceneryRect => ({
    x: rootNode.x,
    y: rootNode.y,
    width: barWidth,
    height: barHeight,
  })

  layoutBarAndPlace()

  const dispose = () => {
    if (disposed) return
    disposed = true
    unregisterCleanup()
    unsubTransform()
    unsubExclusions()
    for (const id of subIds) markInstanceDisposed(id)

    if (rootNode.hasInputListener(keyboardListener)) {
      rootNode.removeInputListener(keyboardListener)
    }
    try {
      keyboardListener.dispose()
    } catch {
      // Ignore partial disposal errors.
    }
    markInstanceDisposed(keyListenerId)

    disposeDisclosureItems()
    if (disclosureTrigger) {
      disclosureTrigger.dispose()
      disclosureTrigger = null
    }
    if (undoButton) {
      undoButton.dispose()
      undoButton = null
    }
    for (const btn of secondaryButtons.values()) {
      btn.dispose()
    }
    secondaryButtons.clear()
    primaryButton.dispose()

    try {
      disclosureOpenProperty.dispose()
    } catch {
      // Ignore already disposed property.
    }
    markInstanceDisposed(disclosurePropId)

    detachNodeFromDisplay(surface.displayInstanceId, rootNodeInstanceId)
    if (parent.hasChild(rootNode)) {
      parent.removeChild(rootNode)
    }
    try {
      rootNode.disposeSubtree()
    } catch {
      // Ignore already disposed subtree.
    }
    markInstanceDisposed(rootNodeInstanceId)
    surface.renderNow()
  }

  const unregisterCleanup = surface.registerCleanup(dispose)

  return {
    node: rootNode,
    nodeInstanceId: rootNodeInstanceId,
    disclosureOpenProperty,
    primaryButton,
    get disclosureButton() {
      return disclosureTrigger
    },
    update,
    setDisclosureOpen,
    boundsRect,
    sync: layoutBarAndPlace,
    dispose,
  }
}

export type SceneryActionBarProps = Omit<SceneryActionBarOptions, 'surface'> & {
  onReady?: (handle: SceneryActionBarInstance) => void
}

export function SceneryActionBar(props: SceneryActionBarProps): null {
  const surface = useScenerySurface()
  const handleRef = useRef<SceneryActionBarInstance | null>(null)

  useEffect(() => {
    if (!surface || surface.disposed) return
    const handle = createSceneryActionBar({ ...props, surface })
    handleRef.current = handle
    props.onReady?.(handle)
    return () => {
      handle.dispose()
      handleRef.current = null
    }
  }, [surface])

  useEffect(() => {
    handleRef.current?.update({
      primary: props.primary,
      secondary: props.secondary,
      undo: props.undo,
      disclosure: props.disclosure,
      preferredAnchor: props.preferredAnchor,
    })
  }, [
    props.primary,
    props.secondary,
    props.undo,
    props.disclosure,
    props.preferredAnchor,
  ])

  return null
}
