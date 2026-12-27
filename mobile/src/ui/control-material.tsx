// SOURCING: https://docs.expo.dev/versions/v58.0.0/sdk/glass-effect/ ; React Native `borderCurve` (iOS layer.cornerCurve)
// A native material for controls, with a readable surface on older systems and
// when Reduce Transparency is enabled. Content stays mounted as the material changes.
//
// Corners: expo-glass-effect 58 draws the iOS 26 glass through UIKit's
// cornerConfiguration and copies the host layer's cornerCurve on the older path
// (node_modules/expo-glass-effect/ios/GlassView.swift), so `borderCurve:
// 'continuous'` on both the host and the glass gives a native continuous
// squircle rather than a circular-arc rounded rectangle. The solid fallback
// carries the same curve, so Reduce Transparency keeps the shape.
import { Platform, StyleSheet, View, type ViewProps } from 'react-native'
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect'
import { radius } from '@/theme/tokens'
import { canUseLiquidGlass, materialKind, type MaterialKind } from './material-policy'
import { useTheme } from './theme'

export function useControlMaterialKind(): MaterialKind {
  const { reduceTransparency } = useTheme()
  return materialKind(
    canUseLiquidGlass({
      platform: Platform.OS,
      reduceTransparency,
      designAvailable: isLiquidGlassAvailable,
      apiAvailable: isGlassEffectAPIAvailable,
    }),
  )
}

export function ControlMaterial({
  children,
  style,
  cornerRadius = radius.composer,
  cornerCurve = 'circular',
  ...props
}: ViewProps & { cornerRadius?: number; cornerCurve?: 'continuous' | 'circular' }) {
  const { palette, scheme } = useTheme()
  const kind = useControlMaterialKind()
  const shape = { borderRadius: cornerRadius, borderCurve: cornerCurve }
  return (
    <View {...props} style={[shape, style]}>
      {kind === 'native-liquid-glass' ? (
        <GlassView
          pointerEvents="none"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          glassEffectStyle="clear"
          colorScheme={scheme}
          isInteractive={false}
          style={[StyleSheet.absoluteFill, shape]}
        />
      ) : (
        <View
          pointerEvents="none"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={[
            StyleSheet.absoluteFill,
            shape,
            {
              backgroundColor: palette.composer,
              borderColor: palette.lineControl,
              borderWidth: StyleSheet.hairlineWidth,
            },
          ]}
        />
      )}
      {children}
    </View>
  )
}
