// UPSTREAM-ADAPTED: pingdotgg/t3code @ f07f6bc7, MIT (c) 2026 T3 Tools Inc. (mobile/THIRD_PARTY_NOTICES.md)
//   apps/mobile/src/features/threads/git/GitBranchesSheet.tsx → search, local first, occupancy, paging,
//   create a branch with a sanitized name (branch-list.ts, branch-names.ts carry the ported rules)
// Departure (IMPORT-MANIFEST.md): checkout and create are journaled intents with the reviewed HEAD
// and branch as preconditions; the owner refuses a dirty or occupied checkout with a typed code.
// SOURCING: expo-router params; react-native TextInput; host.ts, use-git.ts.
import { useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import { Stack, router, useLocalSearchParams } from 'expo-router'
import { BRANCH_PAGE, branchRows } from '@/features/git/branch-list'
import { sanitizeFeatureBranchName } from '@/features/git/branch-names'
import { runGitIntent } from '@/features/git/host'
import { headFence } from '@/features/git/model'
import { gitScheduler } from '@/features/git/scheduler'
import { describeIntent } from '@/features/git/scm-intents'
import { targetFor, useAccount, useGit } from '@/features/git/use-git'
import { describeError } from '@/lib/theorem'
import { radius, space, touchTarget } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Row } from '@/ui/row'
import { Screen, Section } from '@/ui/screen'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { useTheme } from '@/ui/theme'
import { Unavailable } from '@/ui/unavailable'

export default function GitBranchesScreen() {
  const params = useLocalSearchParams<{ workspace?: string; create?: string }>()
  const { palette } = useTheme()
  const account = useAccount()
  const signedIn = account && !('error' in account) ? account : undefined
  const target = signedIn && params.workspace ? targetFor(signedIn, params.workspace) : undefined
  const { load, host, reload, running, key } = useGit(target)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(BRANCH_PAGE)
  const [newName, setNewName] = useState(params.create ? 'feature/' : '')
  const [result, setResult] = useState<{ tone: 'error' | 'attention'; text: string }>()

  if (!params.workspace) return <Unavailable title="No checkout chosen" reason="Open Git and choose a workspace first." />
  if (load.kind === 'unavailable') return <Unavailable title="Git is not available here" reason={load.reason} />
  const snapshot = load.kind === 'ready' ? load.snapshot : undefined
  const busy = running !== null
  const { rows, more } = snapshot ? branchRows(snapshot.branches, { query, limit }) : { rows: [], more: false }

  const checkout = (name: string, create: boolean) => {
    if (!host || !target || !signedIn || !snapshot) return
    const fence = headFence(snapshot.view)
    if (!fence.known) return setResult({ tone: 'error', text: 'This host did not report the full commit id, so the switch could not be fenced. Refresh or update the host.' })
    void gitScheduler
      .run(key, create ? 'Create branch' : 'Checkout', () =>
        runGitIntent({
          host,
          target,
          account: signedIn,
          operation: create ? 'branch' : 'checkout',
          request: { name, create, expectedHead: fence.expectedHead, expectedBranch: fence.expectedBranch },
        }),
      )
      .then(
        (intent) => {
          reload()
          if (intent.state === 'confirmed') router.back()
          else setResult({ tone: intent.state === 'refused' ? 'error' : 'attention', text: describeIntent(intent) })
        },
        (error: unknown) => setResult({ tone: 'error', text: describeError(error) }),
      )
  }

  const sanitized = newName.trim() ? sanitizeFeatureBranchName(newName) : ''
  return (
    <Screen scroll>
      <Stack.Screen options={{ title: 'Branches' }} />
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search branches"
        placeholderTextColor={palette.inkMuted}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Search branches"
        style={[styles.input, { color: palette.ink, borderColor: palette.lineControl, backgroundColor: palette.raised }]}
      />
      {result ? <Text style={styles.pad} tone={result.tone}>{result.text}</Text> : null}
      {load.kind === 'failed' ? <Unavailable title="Could not read branches" reason={load.reason}><Button label="Try again" onPress={reload} /></Unavailable> : null}

      <Section title="New branch">
        <TextInput
          value={newName}
          onChangeText={setNewName}
          placeholder="feature/name"
          placeholderTextColor={palette.inkMuted}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="New branch name"
          style={[styles.input, { color: palette.ink, borderColor: palette.lineControl }]}
        />
        <View style={styles.pad}>
          {sanitized && sanitized !== newName.trim() ? <Text tone="muted">Will be created as {sanitized}</Text> : null}
          <Button
            label={sanitized ? `Create and check out ${sanitized}` : 'Create and check out'}
            disabled={!sanitized || !snapshot || busy}
            busy={busy}
            onPress={() => checkout(sanitized, true)}
          />
          <Text tone="muted">Starts from the current commit{snapshot?.view.refName ? ` on ${snapshot.view.refName}` : ''}.</Text>
        </View>
      </Section>

      <Section title="Branches">
        {!snapshot ? <Row title="Reading…" /> : null}
        {snapshot && rows.length === 0 ? <Row title="No matching branches" /> : null}
        {rows.map((row) => (
          <Row
            key={row.name}
            title={row.name}
            prominence="regular"
            detail={row.current ? 'Checked out here' : row.blocked ?? (row.remote ? `Checks out as ${row.checkoutName}, tracking ${row.name}` : undefined)}
            detailTone={row.blocked ? 'attention' : 'muted'}
            trailing={row.current ? <StatusLabel tone="success" label="Current" /> : undefined}
            onPress={row.current || row.blocked || busy ? undefined : () => checkout(row.checkoutName, false)}
            accessibilityHint={row.current || row.blocked ? undefined : `Checks out ${row.checkoutName}`}
          />
        ))}
        {more ? <Row title="Show more" onPress={() => setLimit((value) => value + BRANCH_PAGE)} /> : null}
      </Section>
    </Screen>
  )
}

const styles = StyleSheet.create({
  pad: { padding: space.md, gap: space.sm },
  input: { minHeight: touchTarget, marginHorizontal: space.lg, marginTop: space.lg, paddingHorizontal: space.md, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth },
})
