/**
 * Public entrypoint for `@theorem/ascii` — pinned `textmode.js@0.18.2` raster
 * ASCII conversion, geometry-aware semantic glyphs, deterministic glyph atlas
 * calibration, and frame-bound semantic picking.
 */
export {
  ASCII_ALT_GLYPH_RAMP,
  ASCII_DEFAULT_GLYPH_RAMP,
  ASCII_FONT_ATLAS_PIN,
  TEXTMODE_PIN,
  mapLuminanceToGlyph,
} from './atlas'
export { TextmodeAsciiRenderer } from './renderer'
export type {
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
