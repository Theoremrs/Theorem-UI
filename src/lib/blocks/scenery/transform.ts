/**
 * Model-to-view coordinate transform built directly on `scenerystack/dot`
 * (`Vector2`, `Bounds2`, `Matrix3`, `Transform3`).
 *
 * Keeps presentation-only camera rotation, zoom, pan, and viewport resize
 * cleanly separated from canonical domain coordinates (TR-03 / TR-25).
 */
import { Bounds2, Matrix3, Transform3, Vector2 } from 'scenerystack/dot'
import { computeClearFrameRect } from './layout'
import type { SceneryRect } from './layout'

export interface SceneFitSubjectOptions {
  /** Minimum margin around the fitted subject in CSS pixels. */
  padding?: number
  /** Stage-local host exclusion boxes (e.g., floating composer) to frame clear of. */
  exclusions?: ReadonlyArray<SceneryRect>
  /** Extra top framing inset in CSS pixels. */
  insetTop?: number
  /** Extra bottom framing inset in CSS pixels. */
  insetBottom?: number
  /** Extra left framing inset in CSS pixels. */
  insetLeft?: number
  /** Extra right framing inset in CSS pixels. */
  insetRight?: number
}

export interface SceneTransformOptions {
  /** Domain rectangle shown in the viewport, e.g. `new Bounds2(-4, -4, 4, 4)`. */
  domainBounds?: Bounds2
  /** Viewport size in CSS pixels. */
  width?: number
  height?: number
  /** Whether domain +Y points upward (math/physics default: true). */
  yUp?: boolean
  /** Presentation-only camera rotation in radians (never mutates domain state). */
  cameraRotationRadians?: number
  /** Optional viewport inset padding in CSS pixels. */
  padding?: number
  /** Optional scale multiplier (1 = fit domainBounds cleanly). */
  zoom?: number
  /** Optional domain-space pan offset. */
  pan?: { x: number; y: number }
}

export type ScreenToWorldMatrix = [
  number,
  number,
  number,
  number,
  number,
  number,
]

export class SceneTransform {
  private domainBounds: Bounds2
  private width: number
  private height: number
  private yUp: boolean
  private cameraRotationRadians: number
  private padding: number
  private insetLeft: number
  private insetRight: number
  private insetTop: number
  private insetBottom: number
  private zoom: number
  private panX: number
  private panY: number
  private transform3: Transform3
  private readonly listeners = new Set<() => void>()

  constructor(options: SceneTransformOptions = {}) {
    this.domainBounds = options.domainBounds ?? new Bounds2(-5, -5, 5, 5)
    this.width = Math.max(1, Math.round(options.width ?? 800))
    this.height = Math.max(1, Math.round(options.height ?? 600))
    this.yUp = options.yUp ?? true
    this.cameraRotationRadians = options.cameraRotationRadians ?? 0
    this.padding = Math.max(0, options.padding ?? 32)
    this.insetLeft = this.padding
    this.insetRight = this.padding
    this.insetTop = this.padding
    this.insetBottom = this.padding
    this.zoom = options.zoom ?? 1
    this.panX = options.pan?.x ?? 0
    this.panY = options.pan?.y ?? 0
    this.transform3 = new Transform3(this.computeMatrix())
  }

  private computeFrameMetrics(): {
    availW: number
    availH: number
    vx: number
    vy: number
    scale: number
  } {
    const clampedLeft = Math.min(this.insetLeft, Math.max(0, this.width - 2))
    const clampedRight = Math.min(
      this.insetRight,
      Math.max(0, this.width - clampedLeft - 1),
    )
    const clampedTop = Math.min(this.insetTop, Math.max(0, this.height - 2))
    const clampedBottom = Math.min(
      this.insetBottom,
      Math.max(0, this.height - clampedTop - 1),
    )
    const availW = Math.max(1, this.width - clampedLeft - clampedRight)
    const availH = Math.max(1, this.height - clampedTop - clampedBottom)
    const domW = Math.max(1e-6, this.domainBounds.width)
    const domH = Math.max(1e-6, this.domainBounds.height)
    const scale = Math.min(availW / domW, availH / domH) * this.zoom
    const vx = clampedLeft + availW / 2
    const vy = clampedTop + availH / 2
    return { availW, availH, vx, vy, scale }
  }

  private computeMatrix(): Matrix3 {
    const { vx, vy, scale } = this.computeFrameMetrics()
    const cx = this.domainBounds.centerX + this.panX
    const cy = this.domainBounds.centerY + this.panY

    // Model -> translate to origin -> rotate by camera -> scale (with optional y-flip) -> translate to view center
    const toOrigin = Matrix3.translation(-cx, -cy)
    const rotate = Matrix3.rotation2(this.cameraRotationRadians)
    const scaleMat = Matrix3.scaling(scale, this.yUp ? -scale : scale)
    const toCenter = Matrix3.translation(vx, vy)
    return toCenter.timesMatrix(scaleMat).timesMatrix(rotate).timesMatrix(toOrigin)
  }

  private rebuild(): void {
    this.transform3.setMatrix(this.computeMatrix())
    for (const listener of [...this.listeners]) listener()
  }

  get viewport(): { width: number; height: number } {
    return { width: this.width, height: this.height }
  }

  get bounds(): Bounds2 {
    return this.domainBounds
  }

  get rotation(): number {
    return this.cameraRotationRadians
  }

  get pixelsPerUnit(): number {
    return this.computeFrameMetrics().scale
  }

  /**
   * Frames `subjectBounds` cleanly into the clear viewport area while
   * preserving exact 1:1 mathematical aspect ratio and rendering the full
   * stage edge-to-edge behind any floating composer.
   *
   * Presentation-only: resets pan/zoom to fit the requested subject without
   * mutating canonical construction or simulation state.
   */
  fitSubject(
    subjectBounds: Bounds2,
    options: SceneFitSubjectOptions = {},
  ): void {
    const pad = Math.max(0, options.padding ?? this.padding)
    const clear: SceneryRect =
      options.exclusions && options.exclusions.length > 0
        ? computeClearFrameRect(
            { width: this.width, height: this.height },
            options.exclusions,
            pad,
          )
        : {
            x: pad,
            y: pad,
            width: Math.max(1, this.width - pad * 2),
            height: Math.max(1, this.height - pad * 2),
          }

    const left = Math.max(0, clear.x + Math.max(0, options.insetLeft ?? 0))
    const top = Math.max(0, clear.y + Math.max(0, options.insetTop ?? 0))
    const right = Math.max(
      left + 1,
      Math.min(this.width, clear.x + clear.width - Math.max(0, options.insetRight ?? 0)),
    )
    const bottom = Math.max(
      top + 1,
      Math.min(this.height, clear.y + clear.height - Math.max(0, options.insetBottom ?? 0)),
    )

    this.domainBounds = subjectBounds
    this.insetLeft = left
    this.insetTop = top
    this.insetRight = Math.max(0, this.width - right)
    this.insetBottom = Math.max(0, this.height - bottom)
    this.zoom = 1
    this.panX = 0
    this.panY = 0
    this.rebuild()
  }

  /** Returns the underlying `scenerystack/dot` Transform3 (model -> view). */
  toTransform3(): Transform3 {
    return this.transform3
  }

  setViewport(width: number, height: number): void {
    const w = Math.max(1, Math.round(width))
    const h = Math.max(1, Math.round(height))
    if (w === this.width && h === this.height) return
    this.width = w
    this.height = h
    this.rebuild()
  }

  setDomainBounds(bounds: Bounds2): void {
    this.domainBounds = bounds
    this.rebuild()
  }

  setCameraRotation(radians: number): void {
    if (radians === this.cameraRotationRadians) return
    this.cameraRotationRadians = radians
    this.rebuild()
  }

  setZoom(zoom: number): void {
    const clamped = Math.max(0.1, Math.min(20, zoom))
    if (clamped === this.zoom) return
    this.zoom = clamped
    this.rebuild()
  }

  setPan(x: number, y: number): void {
    if (x === this.panX && y === this.panY) return
    this.panX = x
    this.panY = y
    this.rebuild()
  }

  modelToView(point: Vector2): Vector2 {
    return this.transform3.transformPosition2(point)
  }

  modelToViewXY(x: number, y: number): Vector2 {
    return this.transform3.transformPosition2(new Vector2(x, y))
  }

  viewToModel(point: Vector2): Vector2 {
    return this.transform3.inversePosition2(point)
  }

  viewToModelXY(px: number, py: number): Vector2 {
    return this.transform3.inversePosition2(new Vector2(px, py))
  }

  /**
   * Exact 2D affine matrix `[a, b, c, d, e, f]` converting browser viewport
   * `(clientX, clientY)` to domain `(xWorld, yWorld)`:
   * `xWorld = a * clientX + c * clientY + e`
   * `yWorld = b * clientX + d * clientY + f`
   */
  screenToWorldMatrix(elementRect: {
    left: number
    top: number
  }): ScreenToWorldMatrix {
    const inv = this.transform3.getInverse()
    const a = inv.m00()
    const b = inv.m10()
    const c = inv.m01()
    const d = inv.m11()
    const e = inv.m02() - a * elementRect.left - c * elementRect.top
    const f = inv.m12() - b * elementRect.left - d * elementRect.top
    return [a, b, c, d, e, f]
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}
