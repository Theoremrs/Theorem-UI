// SOURCING: expo-router Stack (native UINavigationController) inside the root modal
//
// Settings as a hierarchy (T3's settings shape): the root page, then a page per owner group.
import { Stack } from 'expo-router'
import { useHeaderColors } from '@/ui/header'

export default function SettingsLayout() {
  return (
    <Stack screenOptions={useHeaderColors()}>
      <Stack.Screen name="index" options={{ title: 'Settings' }} />
      <Stack.Screen name="responses" options={{ title: 'Responses and models' }} />
    </Stack>
  )
}
