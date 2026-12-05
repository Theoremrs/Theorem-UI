/**
 * Real `textmode.js@0.18.2` WebGL2 ASCII & Geometry-Aware Semantic Glyph
 * renderer for `@theorem/ascii` (PlayCanvas Artifact Pipeline 1.0, D05/D06).
 *
 * Modes:
 *  1. `raster`: captures a completed PlayCanvas source `HTMLCanvasElement` via
 *     `textmode.createTexture(sourceCanvas)` in explicit controlled order
 *     (`noLoop()` + `redraw()`), recording source frame tokens, measured
 *     transfer bytes/latency, and binding every displayed frame to its exact
 *     `AsciiPickBinding` (`sourceFrameToken`, `sceneRevision`, `viewId`,
 *     `cameraRevision`).
 *  2. `semantic-glyphs`: renders data-bearing glyph samples with stable
 *     semantic IDs directly into the textmode WebGL2 grid, retaining exact
 *     cell-to-sample-ID mapping and inspectable source data.
 *
 * Both modes preserve semantic picking and support style switches without
 * mutating world identity, source values, or selection.
 */
import {
  ASCII_DEFAULT_GLYPH_RAMP,
  ASCII_FONT_ATLAS_PIN,
  TEXTMODE_PIN,
  mapLuminanceToGlyph,
} from './atlas'
import { textmode } from './runtime'
import type { TextmodeTexture, Textmodifier } from './runtime'
import type {
  AsciiBackendCapabilities,
  AsciiCellRecord,
  AsciiFrameReceipt,
  AsciiGridExport,
  AsciiPickBinding,
  AsciiPresentationMode,
  AsciiRendererOptions,
  AsciiStyleConfig,
  AsciiTransferReceipt,
  SemanticGlyphSample,
} from './types'

export class TextmodeAsciiRenderer {
  readonly canvas: HTMLCanvasElement
  readonly version = TEXTMODE_PIN.version

  private tm: Textmodifier | null = null
  private sourceCanvas: HTMLCanvasElement | null = null
  private sourceTexture: TextmodeTexture | null = null
  private ready = false
  private available = false
  private unavailableReason: string | undefined
  private disposed = false

  private width: number
  private height: number
  private cellSize: number
  private dpr: number
  private mode: AsciiPresentationMode
  private style: Required<AsciiStyleConfig>

  private semanticSamples: ReadonlyArray<SemanticGlyphSample> = []
  private lastCells: Array<AsciiCellRecord> = []
  private lastBinding: AsciiPickBinding = {
    sourceFrameToken: 'init',
    sceneRevision: 1,
    viewId: 'default',
    cameraRevision: 1,
  }
  private lastReceipt: AsciiFrameReceipt | null = null
  private lastTransfer: AsciiTransferReceipt = {
    mode: 'canvas-copy',
    bytesPerFrame: 0,
    durationMs: 0,
  }
  private readyPromise: Promise<void>
  private resolveReady!: () => void

  constructor(canvas: HTMLCanvasElement, options: AsciiRendererOptions) {
    this.canvas = canvas
    this.width = Math.max(16, Math.round(options.width))
    this.height = Math.max(16, Math.round(options.height))
    this.cellSize = Math.max(6, Math.round(options.cellSize ?? 12))
    this.dpr = Math.max(1, Math.min(2, options.dpr ?? 1))
    this.mode = options.mode ?? 'raster'
    this.style = {
      glyphRamp: options.style?.glyphRamp ?? ASCII_DEFAULT_GLYPH_RAMP,
      colorMode: options.style?.colorMode ?? 'fixed',
      charColor: options.style?.charColor ?? [255, 255, 255],
      backgroundColor: options.style?.backgroundColor ?? [0, 0, 0],
      invert: options.style?.invert ?? false,
      flipY: options.style?.flipY ?? false,
    }

    this.readyPromise = new Promise<void>((resolve) => {
      this.resolveReady = resolve
    })

    // Ensure backing store matches requested pixel size before textmode initializes its grid
    this.canvas.width = Math.round(this.width * this.dpr)
    this.canvas.height = Math.round(this.height * this.dpr)

    try {
      const t = textmode.create({
        canvas: this.canvas,
        width: this.width,
        height: this.height,
        fontSize: this.cellSize * this.dpr,
        pixelDensity: this.dpr,
        frameRate: 60,
        loadingScreen: { transition: 'none' },
      })
      this.tm = t
      t.noLoop()

      t.setup(() => {
        if (this.disposed || t.isDisposed) {
          this.resolveReady()
          return
        }
        t.pixelDensity(this.dpr)
        this.ready = true
        this.available = true
        if (this.sourceCanvas && !this.sourceTexture) {
          this.bindSourceTextureInternal(this.sourceCanvas)
        }
        this.resolveReady()
      })

      t.draw(() => {
        if (this.disposed || !this.ready || t.isDisposed) return
        this.drawCurrentMode(t)
      })
    } catch (err) {
      this.available = false
      this.unavailableReason =
        err instanceof Error ? err.message : 'textmode.js WebGL2 initialization failed'
      this.resolveReady()
    }
  }

  /** Wait until textmode's pinned bitmap tileset and WebGL2 renderer are ready. */
  async waitReady(): Promise<AsciiBackendCapabilities> {
    await this.readyPromise
    return this.getCapabilities()
  }

  get isReady(): boolean {
    return this.ready && this.available && !this.disposed
  }

  get currentMode(): AsciiPresentationMode {
    return this.mode
  }

  get columns(): number {
    return this.tm?.grid?.cols ?? Math.max(1, Math.floor(this.width / this.cellSize))
  }

  get rows(): number {
    return this.tm?.grid?.rows ?? Math.max(1, Math.floor(this.height / this.cellSize))
  }

  getCapabilities(): AsciiBackendCapabilities {
    return {
      engine: 'textmode.js',
      version: '0.18.2',
      backend: 'webgl2',
      available: this.available && !this.disposed,
      columns: this.columns,
      rows: this.rows,
      cellWidth: this.tm?.grid?.cellWidth ?? this.cellSize,
      cellHeight: this.tm?.grid?.cellHeight ?? this.cellSize,
      fontAtlasSha256: ASCII_FONT_ATLAS_PIN.sha256,
      metricsSha256: ASCII_FONT_ATLAS_PIN.metricsSha256,
      luminanceCalibrationSha256: ASCII_FONT_ATLAS_PIN.luminanceCalibrationSha256,
      ...(this.unavailableReason ? { reason: this.unavailableReason } : {}),
    }
  }

  getLastReceipt(): AsciiFrameReceipt | null {
    return this.lastReceipt
  }

  getDisplayedBinding(): AsciiPickBinding {
    return this.lastBinding
  }

  setMode(mode: AsciiPresentationMode): void {
    this.mode = mode
  }

  setStyle(patch: Partial<AsciiStyleConfig>): void {
    this.style = {
      ...this.style,
      ...patch,
    }
    this.applyTextureStyle()
  }

  resize(width: number, height: number, dpr = this.dpr): void {
    if (this.disposed) return
    this.width = Math.max(16, Math.round(width))
    this.height = Math.max(16, Math.round(height))
    this.dpr = Math.max(1, Math.min(2, dpr))
    if (this.tm && this.ready && !this.tm.isDisposed) {
      this.tm.pixelDensity(this.dpr)
      this.tm.resizeCanvas(this.width, this.height)
    } else {
      this.canvas.width = Math.round(this.width * this.dpr)
      this.canvas.height = Math.round(this.height * this.dpr)
    }
  }

  /** Attach a PlayCanvas (or any) source canvas for measured raster ASCII conversion. */
  attachSourceCanvas(sourceCanvas: HTMLCanvasElement): void {
    if (this.sourceCanvas === sourceCanvas && this.sourceTexture) return
    this.sourceCanvas = sourceCanvas
    if (this.sourceTexture) {
      try {
        this.sourceTexture.dispose()
      } catch { /* ignore */ }
      this.sourceTexture = null
    }
    if (this.ready && this.tm && !this.disposed) {
      this.bindSourceTextureInternal(sourceCanvas)
    }
  }

  private bindSourceTextureInternal(sourceCanvas: HTMLCanvasElement): void {
    if (!this.tm || this.disposed) return
    this.sourceTexture = this.tm.createTexture(sourceCanvas)
    this.applyTextureStyle()
  }

  private applyTextureStyle(): void {
    const tex = this.sourceTexture
    if (!tex) return
    tex.conversionMode('brightness')
    tex.characters(this.style.glyphRamp)
    tex.charColorMode(this.style.colorMode)
    tex.cellColorMode('fixed')
    tex.charColor(this.style.charColor[0], this.style.charColor[1], this.style.charColor[2])
    tex.cellColor(
      this.style.backgroundColor[0],
      this.style.backgroundColor[1],
      this.style.backgroundColor[2],
    )
    tex.background(
      this.style.backgroundColor[0],
      this.style.backgroundColor[1],
      this.style.backgroundColor[2],
    )
    tex.invert(this.style.invert)
    tex.flipY(this.style.flipY)
  }

  /** Supply geometry-aware semantic glyph samples (with stable IDs & values). */
  setSemanticSamples(samples: ReadonlyArray<SemanticGlyphSample>): void {
    this.semanticSamples = samples
  }

  /**
   * Render one controlled ASCII frame AFTER the upstream PlayCanvas frame has
   * finished drawing. Records the exact `sourceFrameToken`, `binding`, measured
   * transfer cost, and completion timestamp on one monotonic clock.
   */
  renderFrame(meta: {
    readonly binding: AsciiPickBinding
    readonly simulationTime?: number
    readonly computeGeneration?: number
    readonly semanticSamples?: ReadonlyArray<SemanticGlyphSample>
  }): AsciiFrameReceipt {
    if (meta.semanticSamples) {
      this.semanticSamples = meta.semanticSamples
    }
    this.lastBinding = meta.binding

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const cols = this.columns
    const rows = this.rows

    if (!this.tm || !this.ready || this.disposed || this.tm.isDisposed) {
      return {
        engine: 'textmode.js',
        version: '0.18.2',
        backend: 'webgl2',
        mode: this.mode,
        sourceFrameToken: meta.binding.sourceFrameToken,
        binding: meta.binding,
        columns: cols,
        rows,
        cellWidth: this.cellSize,
        cellHeight: this.cellSize,
        drawnGlyphs: 0,
        completedAt: t0,
        simulationTime: meta.simulationTime ?? 0,
        computeGeneration: meta.computeGeneration ?? 0,
        transfer: { mode: 'canvas-copy', bytesPerFrame: 0, durationMs: 0 },
        ready: false,
      }
    }

    if (this.mode === 'raster' && this.sourceCanvas && !this.sourceTexture) {
      this.bindSourceTextureInternal(this.sourceCanvas)
    }

    // Build semantic cell table for export & semantic picking
    this.rebuildCellRecords(cols, rows)

    // Execute real textmode.js WebGL2 pass synchronously via redraw()
    this.tm.redraw(1)
    const completedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const durationMs = Math.max(0, completedAt - t0)
    const bytesPerFrame =
      this.mode === 'raster' && this.sourceCanvas
        ? this.sourceCanvas.width * this.sourceCanvas.height * 4
        : this.semanticSamples.length * 32

    this.lastTransfer = {
      mode: 'canvas-copy',
      bytesPerFrame,
      durationMs,
    }

    const drawnGlyphs =
      this.mode === 'raster' ? cols * rows : Math.max(this.lastCells.length, this.semanticSamples.length)

    const receipt: AsciiFrameReceipt = {
      engine: 'textmode.js',
      version: '0.18.2',
      backend: 'webgl2',
      mode: this.mode,
      sourceFrameToken: meta.binding.sourceFrameToken,
      binding: meta.binding,
      columns: cols,
      rows,
      cellWidth: this.tm.grid?.cellWidth ?? this.cellSize,
      cellHeight: this.tm.grid?.cellHeight ?? this.cellSize,
      drawnGlyphs,
      completedAt,
      simulationTime: meta.simulationTime ?? 0,
      computeGeneration: meta.computeGeneration ?? 0,
      transfer: this.lastTransfer,
      ready: true,
    }
    this.lastReceipt = receipt
    return receipt
  }

  private drawCurrentMode(t: Textmodifier): void {
    const bg = this.style.backgroundColor
    t.background(bg[0], bg[1], bg[2], 255)
    const cols = t.grid?.cols ?? this.columns
    const rows = t.grid?.rows ?? this.rows

    if (this.mode === 'raster' && this.sourceTexture) {
      t.image(this.sourceTexture, cols, rows)
      return
    }

    // Semantic glyphs mode (or raster fallback if no source texture attached yet)
    const halfCols = Math.floor(cols / 2)
    const halfRows = Math.floor(rows / 2)
    for (const cell of this.lastCells) {
      const col = cell.color ?? this.style.charColor
      t.push()
      t.translate(cell.col - halfCols, cell.row - halfRows)
      t.char(cell.glyph)
      t.charColor(col[0], col[1], col[2])
      t.cellColor(bg[0], bg[1], bg[2], 255)
      t.point()
      t.pop()
    }
  }

  private rebuildCellRecords(cols: number, rows: number): void {
    const byCell = new Map<string, { col: number; row: number; glyph: string; sampleIds: Array<string>; value: number; depth: number; color: readonly [number, number, number] }>()

    for (const sample of this.semanticSamples) {
      const col = Math.max(0, Math.min(cols - 1, Math.floor(sample.normX * cols)))
      const row = Math.max(0, Math.min(rows - 1, Math.floor(sample.normY * rows)))
      const key = `${col},${row}`
      const glyph = sample.glyph ?? mapLuminanceToGlyph(sample.value, this.style.glyphRamp)
      const existing = byCell.get(key)
      const depth = sample.depth ?? 0
      if (!existing) {
        byCell.set(key, {
          col,
          row,
          glyph,
          sampleIds: [sample.id],
          value: sample.value,
          depth,
          color: sample.color ?? this.style.charColor,
        })
      } else {
        if (!existing.sampleIds.includes(sample.id)) {
          existing.sampleIds.push(sample.id)
        }
        if (depth < existing.depth) {
          existing.depth = depth
          existing.glyph = glyph
          existing.value = sample.value
          existing.color = sample.color ?? this.style.charColor
        }
      }
    }
    this.lastCells = [...byCell.values()].sort((a, b) => a.row - b.row || a.col - b.col)
  }

  /**
   * Map a displayed canvas pixel `(pixelX, pixelY)` to a glyph cell and source
   * canvas pixel coordinates for exact semantic picking.
   */
  mapDisplayToSource(pixelX: number, pixelY: number): {
    readonly col: number
    readonly row: number
    readonly sourceX: number
    readonly sourceY: number
    readonly binding: AsciiPickBinding
    readonly semanticCell: AsciiCellRecord | null
  } {
    const cols = Math.max(1, this.columns)
    const rows = Math.max(1, this.rows)
    const w = Math.max(1, this.canvas.width)
    const h = Math.max(1, this.canvas.height)
    const normX = Math.max(0, Math.min(0.999999, pixelX / w))
    const normY = Math.max(0, Math.min(0.999999, pixelY / h))
    const col = Math.floor(normX * cols)
    const row = Math.floor(normY * rows)
    const srcW = this.sourceCanvas?.width ?? w
    const srcH = this.sourceCanvas?.height ?? h
    const sourceX = ((col + 0.5) / cols) * srcW
    const sourceY = ((row + 0.5) / rows) * srcH
    const semanticCell =
      this.lastCells.find((c) => c.col === col && c.row === row) ?? null
    return {
      col,
      row,
      sourceX,
      sourceY,
      binding: this.lastBinding,
      semanticCell,
    }
  }

  /** Export semantic/character grid (distinct from raster PNG capture). */
  exportCharacterGrid(): AsciiGridExport {
    const cols = this.columns
    const rows = this.rows
    const lookup = new Map<string, string>()
    for (const c of this.lastCells) {
      lookup.set(`${c.col},${c.row}`, c.glyph)
    }
    const lines: Array<string> = []
    for (let r = 0; r < rows; r++) {
      let line = ''
      for (let c = 0; c < cols; c++) {
        line += lookup.get(`${c},${r}`) ?? ' '
      }
      lines.push(line)
    }
    return {
      schema: 'theorem.ascii-grid/1',
      mode: this.mode,
      columns: cols,
      rows,
      cellWidth: this.tm?.grid?.cellWidth ?? this.cellSize,
      cellHeight: this.tm?.grid?.cellHeight ?? this.cellSize,
      glyphRamp: this.style.glyphRamp,
      sourceFrameToken: this.lastBinding.sourceFrameToken,
      binding: this.lastBinding,
      cells: this.lastCells.map((c) => ({ ...c, sampleIds: [...c.sampleIds] })),
      text: lines.join('\n'),
    }
  }

  capturePngDataUrl(): string {
    return this.canvas.toDataURL('image/png')
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.ready = false
    if (this.sourceTexture) {
      try {
        this.sourceTexture.dispose()
      } catch { /* ignore */ }
      this.sourceTexture = null
    }
    if (this.tm) {
      try {
        this.tm.destroy()
      } catch { /* ignore */ }
      this.tm = null
    }
    this.sourceCanvas = null
    this.lastCells = []
  }
}
