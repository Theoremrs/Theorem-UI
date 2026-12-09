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
  private contextLost = false
  private gl: WebGL2RenderingContext | null = null
  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault()
    this.contextLost = true
    this.available = false
    this.ready = false
    this.unavailableReason = 'webgl-context-lost'
  }
  private readonly handleContextRestored = (): void => {
    if (this.disposed) return
    this.contextLost = false
    this.unavailableReason = undefined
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
    this.initializeTextmode()
  }
  private lastReceipt: AsciiFrameReceipt | null = null
  private lastTransfer: AsciiTransferReceipt = {
    mode: 'canvas-copy',
    bytesPerFrame: 0,
    durationMs: 0,
  }
  private readyPromise: Promise<void>
  private resolveReady!: () => void
  private rasterSamplerCanvas: HTMLCanvasElement | null = null
  private rasterSamplerCtx: CanvasRenderingContext2D | null = null

  constructor(canvas: HTMLCanvasElement, options: AsciiRendererOptions) {
    this.canvas = canvas
    this.width = Math.max(16, Math.round(options.width))
    this.height = Math.max(16, Math.round(options.height))
    this.cellSize = Math.max(6, Math.round(options.cellSize ?? 12))
    this.dpr = Math.max(1, Math.min(2, options.dpr ?? 1))
    this.mode = options.mode ?? 'raster'
    this.style = normalizeAsciiStyle(options.style)
    this.readyPromise = new Promise<void>((resolve) => {
      this.resolveReady = resolve
    })
    this.canvas.width = Math.round(this.width * this.dpr)
    this.canvas.height = Math.round(this.height * this.dpr)
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost)
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored)
    this.initializeTextmode()
  }

  /**
   * The renderer owns its WebGL2 context, with the attributes textmode asks
   * for itself. textmode releases a context it created (WEBGL_lose_context)
   * when destroyed, so rebuilding it after the browser restores a lost context
   * would hand the new instance a context it had just lost again. A context
   * passed in as `gl` is left alone; the renderer releases it on dispose.
   */
  private acquireContext(): WebGL2RenderingContext {
    const gl = this.canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      antialias: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
    })
    if (!gl) throw new Error('`textmode.js` requires WebGL2 support.')
    this.gl = gl
    return gl
  }

  private initializeTextmode(): void {
    try {
      const t = textmode.create({
        gl: this.acquireContext(),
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
    return this.ready && this.available && !this.contextLost && !this.disposed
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

  private buildNotReadyReceipt(
    meta: { readonly binding: AsciiPickBinding; readonly simulationTime?: number; readonly computeGeneration?: number },
    t0: number,
    cols: number,
    rows: number,
  ): AsciiFrameReceipt {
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
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const cols = this.columns
    const rows = this.rows

    if (!this.tm || !this.ready || this.disposed || this.tm.isDisposed) {
      return this.buildNotReadyReceipt(meta, t0, cols, rows)
    }

    this.lastBinding = meta.binding
    if (this.mode === 'raster' && this.sourceCanvas && !this.sourceTexture) {
      this.bindSourceTextureInternal(this.sourceCanvas)
    }

    this.rebuildCellRecords(cols, rows)
    this.tm.redraw(1)
    const completedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const bytesPerFrame =
      this.mode === 'raster' && this.sourceCanvas
        ? this.sourceCanvas.width * this.sourceCanvas.height * 4
        : this.semanticSamples.length * 32

    this.lastTransfer = {
      mode: 'canvas-copy',
      bytesPerFrame,
      durationMs: Math.max(0, completedAt - t0),
    }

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
      drawnGlyphs:
        this.mode === 'raster' ? cols * rows : Math.max(this.lastCells.length, this.semanticSamples.length),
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

    const halfCols = Math.floor((cols - 1) / 2)
    const halfRows = Math.floor((rows - 1) / 2)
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
   * Map a displayed canvas CSS pixel `(pixelX, pixelY)` to a glyph cell and source
   * canvas CSS pixel coordinates for exact DPR-safe semantic picking.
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
    const dpr = Math.max(1, this.dpr)
    const cssW = Math.max(1, this.canvas.width / dpr)
    const cssH = Math.max(1, this.canvas.height / dpr)
    const grid = this.tm?.grid
    const offsetX = (grid?.offsetX ?? 0) / dpr
    const offsetY = (grid?.offsetY ?? 0) / dpr
    const contentW = grid?.width ? Math.max(1, grid.width / dpr) : cssW
    const contentH = grid?.height ? Math.max(1, grid.height / dpr) : cssH
    const normX = Math.max(0, Math.min(0.999999, (pixelX - offsetX) / contentW))
    const normY = Math.max(0, Math.min(0.999999, (pixelY - offsetY) / contentH))
    const col = Math.floor(normX * cols)
    const row = Math.floor(normY * rows)
    const srcW = this.sourceCanvas ? this.sourceCanvas.width / dpr : cssW
    const srcH = this.sourceCanvas ? this.sourceCanvas.height / dpr : cssH
    const sourceX = ((col + 0.5) / cols) * srcW
    const sourceY = ((row + 0.5) / rows) * srcH
    const semanticCell = this.lastCells.find((c) => c.col === col && c.row === row) ?? null
    return {
      col,
      row,
      sourceX,
      sourceY,
      binding: this.lastBinding,
      semanticCell,
    }
  }

  private sampleRasterCells(cols: number, rows: number): Array<AsciiCellRecord> {
    if (!this.sourceCanvas || typeof document === 'undefined') return []
    if (!this.rasterSamplerCanvas) {
      this.rasterSamplerCanvas = document.createElement('canvas')
      this.rasterSamplerCtx = this.rasterSamplerCanvas.getContext('2d', { willReadFrequently: true })
    }
    const ctx = this.rasterSamplerCtx
    if (!ctx || !this.rasterSamplerCanvas) return []
    if (this.rasterSamplerCanvas.width !== cols || this.rasterSamplerCanvas.height !== rows) {
      this.rasterSamplerCanvas.width = cols
      this.rasterSamplerCanvas.height = rows
    }
    ctx.drawImage(this.sourceCanvas, 0, 0, cols, rows)
    const rgba = ctx.getImageData(0, 0, cols, rows).data
    const semanticByCell = new Map<string, AsciiCellRecord>()
    for (const c of this.lastCells) semanticByCell.set(`${c.col},${c.row}`, c)

    const out: Array<AsciiCellRecord> = []
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const off = (r * cols + c) * 4
        const red = rgba[off] ?? 0
        const green = rgba[off + 1] ?? 0
        const blue = rgba[off + 2] ?? 0
        const lum = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255
        const mappedLum = this.style.invert ? 1 - lum : lum
        const glyph = mapLuminanceToGlyph(mappedLum, this.style.glyphRamp)
        const sem = semanticByCell.get(`${c},${r}`)
        if (glyph !== ' ' || sem) {
          out.push({
            col: c,
            row: r,
            glyph,
            sampleIds: sem ? [...sem.sampleIds] : [],
            value: mappedLum,
            depth: sem?.depth ?? 0,
            color: [red, green, blue],
          })
        }
      }
    }
    return out
  }

  /** Export semantic or sampled raster character grid (distinct from raster PNG capture). */
  exportCharacterGrid(): AsciiGridExport {
    const cols = this.columns
    const rows = this.rows
    const cells =
      this.mode === 'raster' && this.sourceCanvas
        ? this.sampleRasterCells(cols, rows)
        : this.lastCells.map((c) => ({ ...c, sampleIds: [...c.sampleIds] }))
    const lookup = new Map<string, string>()
    for (const c of cells) {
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
      cells,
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
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost)
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored)
    this.resolveReady()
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
    // textmode leaves a context it was given; release it as it would its own.
    try {
      this.gl?.getExtension('WEBGL_lose_context')?.loseContext()
    } catch { /* ignore */ }
    this.gl = null
    this.sourceCanvas = null
    this.rasterSamplerCanvas = null
    this.rasterSamplerCtx = null
    this.lastCells = []
  }
}

function normalizeAsciiStyle(style?: Partial<AsciiStyleConfig>): Required<AsciiStyleConfig> {
  return {
    glyphRamp: style?.glyphRamp ?? ASCII_DEFAULT_GLYPH_RAMP,
    colorMode: style?.colorMode ?? 'fixed',
    charColor: style?.charColor ?? [255, 255, 255],
    backgroundColor: style?.backgroundColor ?? [0, 0, 0],
    invert: style?.invert ?? false,
    flipY: style?.flipY ?? false,
  }
}
