// SOURCING: Expo SDK 58 GlassEffect availability checks; React Native Reduce Transparency.
// Native checks stay behind the platform/accessibility gates, including older iOS runtimes.
export function canUseLiquidGlass({
  platform,
  reduceTransparency,
  designAvailable,
  apiAvailable,
}: {
  platform: string
  reduceTransparency: boolean
  designAvailable: () => boolean
  apiAvailable: () => boolean
}): boolean {
  if (platform !== 'ios' || reduceTransparency) return false
  try {
    return designAvailable() && apiAvailable()
  } catch {
    // A missing or incompatible native effect must not make the composer unusable.
    return false
  }
}

/**
 * What a control surface actually renders, named for evidence: the native
 * Liquid Glass view, or the intentional solid semantic surface used under
 * Reduce Transparency and on systems without the effect. A blurred bitmap or
 * CSS imitation is neither, and nothing here reports one.
 */
export type MaterialKind = 'native-liquid-glass' | 'opaque'

export const materialKind = (glass: boolean): MaterialKind => (glass ? 'native-liquid-glass' : 'opaque')
