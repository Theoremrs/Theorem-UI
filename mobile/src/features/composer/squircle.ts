// UPSTREAM-ADAPTED: t3code@f07f6bc789a311ef2c6eb441f0f966399f146c82
//   apps/mobile/src/components/ComposerSurface.tsx (useComposerChrome, useCompactComposerEditor)
// Departure (spec theorem-ios-t3-adoption-v1.0 §4.1): upstream rests as a one-row
// capsule (radius 27/31 on a ~44pt row, so the ends are semicircles). The approved
// reference (docs/plans/theorem-ios-t3-adoption/references/reference-resting-squircle.png)
// rests as a broad two-row continuous-corner rectangle: writing area on top, the
// action row directly under it, straight vertical sides and long flat edges. The
// geometry lives here, free of React, so the shape rules are tested on their own.

/** A corner curve the platform draws. Only `continuous` is the requested squircle. */
export type CornerCurve = 'continuous' | 'circular'

export type ComposerGeometry = {
  /** The surface's corner radius in points. Fixed while the composer grows, so a tall draft never turns it into a capsule. */
  cornerRadius: number
  cornerCurve: CornerCurve
  /** The surface's height with an empty draft and the keyboard down. */
  restingHeight: number
  /** The writing area's minimum height (one line plus its padding). */
  inputMinHeight: number
  /** The writing area's maximum height before it scrolls. */
  inputMaxHeight: number
  /** The action row's minimum height. Never below Apple's 44pt touch target. */
  controlsMinHeight: number
  /** Inner padding between the surface edge and its two rows. */
  paddingVertical: number
  paddingHorizontal: number
  /** Space between the window's safe edges and the surface. */
  horizontalMargin: number
}

/** Apple's minimum touch target. */
const TOUCH = 44
/**
 * Measured from the reference at 3x: ~88pt tall with ~20–22pt corners. 22 keeps
 * the radius under a quarter of the resting height, so the sides stay straight.
 */
const RESTING_RADIUS = 22
const PADDING_VERTICAL = 4
const PADDING_HORIZONTAL = 8
/** The composer's text role (DESIGN.md prose: 16 on 24). */
const PROSE_LINE = 24
const INPUT_INSET = 10
const LABEL_LINE = 18
const MAX_INPUT_LINES = 7

/**
 * The composer's geometry for a text scale and window. `fontScale` is the
 * Dynamic Type multiplier (1 at the default size); `windowWidth` is the width
 * between the safe edges.
 */
export function composerGeometry({
  fontScale,
  windowWidth,
}: {
  fontScale: number
  windowWidth: number
}): ComposerGeometry {
  const scale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1
  const line = Math.ceil(PROSE_LINE * scale)
  const inputMinHeight = Math.max(TOUCH, line + 2 * INPUT_INSET)
  const inputMaxHeight = Math.max(inputMinHeight, line * MAX_INPUT_LINES + 2 * INPUT_INSET)
  const controlsMinHeight = Math.max(TOUCH, Math.ceil(LABEL_LINE * scale) + 2 * 13)
  // iPad and wide windows keep the same proportions with a little more air.
  const horizontalMargin = windowWidth >= 700 ? 16 : 12
  return {
    cornerRadius: RESTING_RADIUS,
    cornerCurve: 'continuous',
    restingHeight: inputMinHeight + controlsMinHeight + 2 * PADDING_VERTICAL,
    inputMinHeight,
    inputMaxHeight,
    controlsMinHeight,
    paddingVertical: PADDING_VERTICAL,
    paddingHorizontal: PADDING_HORIZONTAL,
    horizontalMargin,
  }
}

export type Rect = { x: number; y: number; width: number; height: number }

export type ShapeVerdict =
  | { ok: true }
  | { ok: false; reason: 'not-wide' | 'not-continuous' | 'capsule-ends' | 'no-corners' | 'controls-above-input' | 'clipped' }

const within = (inner: Rect, outer: Rect) =>
  inner.width > 0 &&
  inner.height > 0 &&
  inner.x >= outer.x - 1 &&
  inner.y >= outer.y - 1 &&
  inner.x + inner.width <= outer.x + outer.width + 1 &&
  inner.y + inner.height <= outer.y + outer.height + 1

/**
 * Whether measured native geometry is the requested squircle: wide, continuous
 * corners with visible straight sides, the action row below the writing area,
 * and both rows inside the surface. The rule matches the acceptance oracle
 * (mobile/acceptance/t3-adoption-v1/oracles.mjs `squircle`), so an in-app
 * diagnostic and the external check cannot disagree about what "squircle" means.
 * It cannot judge material quality or whether the curve pleases; that is a human gate.
 */
export function squircleVerdict({
  surface,
  cornerRadius,
  cornerCurve,
  input,
  controls,
}: {
  surface: Rect
  cornerRadius: number
  cornerCurve: CornerCurve
  input: Rect
  controls: Rect
}): ShapeVerdict {
  if (!(surface.width > surface.height * 2)) return { ok: false, reason: 'not-wide' }
  if (cornerCurve !== 'continuous') return { ok: false, reason: 'not-continuous' }
  if (!(cornerRadius > 0)) return { ok: false, reason: 'no-corners' }
  if (!(cornerRadius < surface.height * 0.45)) return { ok: false, reason: 'capsule-ends' }
  if (controls.y < input.y + input.height - 1) return { ok: false, reason: 'controls-above-input' }
  if (!within(input, surface) || !within(controls, surface)) return { ok: false, reason: 'clipped' }
  return { ok: true }
}
