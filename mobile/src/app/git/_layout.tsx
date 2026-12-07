// SOURCING: expo-router Stack (native UINavigationController) inside the root modal
//
// Git for one chosen checkout: overview, then commit, changes, branches, worktrees and pull requests.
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
      <Stack.Screen name="pulls" options={{ title: 'Pull requests' }} />
      <Stack.Screen name="pull" options={{ title: 'Pull request' }} />
      <Stack.Screen name="pull-new" options={{ title: 'Open pull request' }} />
    </Stack>
  )
}
