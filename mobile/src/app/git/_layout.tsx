// SOURCING: expo-router Stack (native UINavigationController) inside the root modal
//
// Git for one chosen checkout: overview, then commit, changes, branches and worktrees.
import { Stack } from 'expo-router'
import { useHeaderColors } from '@/ui/header'

export default function GitLayout() {
  return (
    <Stack screenOptions={useHeaderColors()}>
      <Stack.Screen name="index" options={{ title: 'Git' }} />
      <Stack.Screen name="commit" options={{ title: 'Commit' }} />
      <Stack.Screen name="diff" options={{ title: 'Changes' }} />
      <Stack.Screen name="branches" options={{ title: 'Branches' }} />
      <Stack.Screen name="worktrees" options={{ title: 'Worktrees' }} />
    </Stack>
  )
}
