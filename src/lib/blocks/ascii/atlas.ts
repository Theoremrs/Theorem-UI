/**
 * Pinned deterministic glyph atlas, metrics, and linear luminance calibration
 * for `@theorem/ascii` (derived directly from `textmode.js@0.18.2`'s embedded
 * 128x128 bitmap tileset — zero ambient system font dependency).
 */

export const TEXTMODE_PIN = Object.freeze({
  version: '0.18.2',
  license: 'MIT',
  packages: {
    'textmode.js': '0.18.2',
  },
  bundleSha256: '51837c0a0dd44d8c28673ff760ff2fc382303a814eee5d71a741f0b080d0088a',
})

export const ASCII_DEFAULT_GLYPH_RAMP = ' .:-=+*#%@'
export const ASCII_ALT_GLYPH_RAMP = ' .,:;i1tfLCG08@'

export const ASCII_FONT_ATLAS_PIN = Object.freeze({
  schema: 'theorem.ascii-font-atlas-pin/1',
  source: 'textmode.js@0.18.2-builtin-tileset',
  atlasPath: 'packages/textmode-runtime/atlas/atlas.png',
  sha256: '4d9602f481c71bef578e343e84ef174e0affc474c09db9ed6fb044a822974f6f',
  metricsPath: 'packages/textmode-runtime/atlas/metrics.json',
  metricsSha256: '1c7f20bb174dd9219be4cee26c03636baa6c80124e406de957736e832e8f7de7',
  luminanceCalibrationPath: 'packages/textmode-runtime/atlas/luminance-calibration.json',
  luminanceCalibrationSha256: 'f771262e2760730180bd777d7c1d84c0d876400590c2dba69246b2360c5dfbba',
  atlasWidth: 128,
  atlasHeight: 128,
  tileWidth: 8,
  tileHeight: 8,
  cellAspect: 1,
  workloadCellWidthPixels: 12,
  workloadCellHeightPixels: 12,
  glyphRamp: ASCII_DEFAULT_GLYPH_RAMP,
})

/** Map normalized linear luminance [0, 1] onto the declared glyph ramp deterministically. */
export function mapLuminanceToGlyph(luminance: number, ramp = ASCII_DEFAULT_GLYPH_RAMP): string {
  const safeRamp = ramp.length > 0 ? ramp : ASCII_DEFAULT_GLYPH_RAMP
  const clamped = Math.max(0, Math.min(1, Number.isFinite(luminance) ? luminance : 0))
  const idx = Math.min(safeRamp.length - 1, Math.floor(clamped * safeRamp.length))
  return safeRamp[idx] ?? ' '
}
