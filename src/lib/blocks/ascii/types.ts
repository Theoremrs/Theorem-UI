/**
 * Public domain-independent types for `@theorem/ascii`.
 * Self-contained declarations (zero external `textmode.js` type imports in `.d.ts`)
 * so authored TypeScript Apps check offline cleanly through `tsrs`.
 */

export type AsciiPresentationMode = 'raster' | 'semantic-glyphs'

export interface AsciiPickBinding {
  readonly sourceFrameToken: string
  readonly sceneRevision: number
  readonly viewId: string
  readonly cameraRevision: number
}

export interface AsciiStyleConfig {
  readonly glyphRamp?: string
  readonly colorMode?: 'fixed' | 'sampled'
  readonly charColor?: readonly [number, number, number]
  readonly backgroundColor?: readonly [number, number, number]
  readonly invert?: boolean
  readonly flipY?: boolean
}

export interface AsciiRendererOptions {
  readonly width: number
  readonly height: number
  readonly cellSize?: number
  readonly dpr?: number
  readonly mode?: AsciiPresentationMode
  readonly style?: AsciiStyleConfig
}

export interface AsciiTransferReceipt {
  readonly mode: 'canvas-copy' | 'shared-webgl2'
  readonly bytesPerFrame: number
  readonly durationMs: number
}

export interface AsciiCellRecord {
  readonly col: number
  readonly row: number
  readonly glyph: string
  readonly sampleIds: ReadonlyArray<string>
  readonly value?: number
  readonly depth?: number
  readonly color?: readonly [number, number, number]
}

export interface SemanticGlyphSample {
  readonly id: string
  readonly normX: number
  readonly normY: number
  readonly value: number
  readonly depth?: number
  readonly glyph?: string
  readonly color?: readonly [number, number, number]
}

export interface AsciiFrameReceipt {
  readonly engine: 'textmode.js'
  readonly version: '0.18.2'
  readonly backend: 'webgl2'
  readonly mode: AsciiPresentationMode
  readonly sourceFrameToken: string
  readonly binding: AsciiPickBinding
  readonly columns: number
  readonly rows: number
  readonly cellWidth: number
  readonly cellHeight: number
  readonly drawnGlyphs: number
  readonly completedAt: number
  readonly simulationTime: number
  readonly computeGeneration: number
  readonly transfer: AsciiTransferReceipt
  readonly ready: boolean
}

export interface AsciiGridExport {
  readonly schema: 'theorem.ascii-grid/1'
  readonly mode: AsciiPresentationMode
  readonly columns: number
  readonly rows: number
  readonly cellWidth: number
  readonly cellHeight: number
  readonly glyphRamp: string
  readonly sourceFrameToken: string
  readonly binding: AsciiPickBinding
  readonly cells: ReadonlyArray<AsciiCellRecord>
  readonly text: string
}

export interface AsciiBackendCapabilities {
  readonly engine: 'textmode.js'
  readonly version: '0.18.2'
  readonly backend: 'webgl2'
  readonly available: boolean
  readonly columns: number
  readonly rows: number
  readonly cellWidth: number
  readonly cellHeight: number
  readonly fontAtlasSha256: string
  readonly metricsSha256: string
  readonly luminanceCalibrationSha256: string
  readonly reason?: string
}
