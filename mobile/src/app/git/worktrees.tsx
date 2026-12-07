// SOURCING: the workspace host's scm.worktrees (read-only, through host.ts); agent-workspaces.ts over
// tools.call("agent_workspace") (native product route); mutate() for CSRF and a stable key; react-native TextInput. Purpose follows pingdotgg/t3code @ f07f6bc7 worktree
// sheets (MIT): see agent checkouts, make one on its own branch. Release and handoff are not offered
// until the owner binds the acting person (see agent-workspaces.ts).
import { useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import { Stack, useLocalSearchParams } from 'expo-router'
import { type AgentWorkspaceRecord, agentWorkspaces, describeWorkspaceRefusal } from '@/features/git/agent-workspaces'
import { targetFor, useAccount, useGit } from '@/features/git/use-git'
import { describeError, mutate, theorem } from '@/lib/theorem'
import { useRequest } from '@/lib/use-request'
import { radius, space, touchTarget } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Row } from '@/ui/row'
import { Screen, Section } from '@/ui/screen'
import { Text } from '@/ui/text'
import { useTheme } from '@/ui/theme'
import { Unavailable } from '@/ui/unavailable'

const workspaces = agentWorkspaces((name, body) =>
  // Reads and the label-idempotent provision both go through the typed native route with CSRF.
  mutate(`agent-workspace:${String(body.action)}:${String(body.repo_root ?? '')}:${String(body.label ?? globalThis.crypto.randomUUID())}`, (headers) =>
    theorem().tools.call({ name, body: body as never, ...headers }),
  ),
)

export default function WorktreesScreen() {
  const { palette } = useTheme()
  const params = useLocalSearchParams<{ workspace?: string }>()
  const account = useAccount()
  const signedIn = account && !('error' in account) ? account : undefined
  const target = signedIn && params.workspace ? targetFor(signedIn, params.workspace) : undefined
  const { load, host } = useGit(target)
  // Every worktree of the chosen checkout's repository, as git on that host lists them.
  const checkoutWorktrees = useRequest(() => (host ? host.worktrees() : Promise.resolve(null)), [host])
  const list = useRequest(() => workspaces.list(), [])
  const [repoRoot, setRepoRoot] = useState('')
  const [label, setLabel] = useState('')
  const [branch, setBranch] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ tone: 'error' | 'success'; text: string }>()

  const provision = () => {
    setBusy(true)
    workspaces
      .provision({ repoRoot: repoRoot.trim(), label: label.trim(), purpose: 'work', ...(branch.trim() ? { branch: branch.trim() } : {}) })
      .then(
        (answer) => {
          if (answer.kind === 'ok') {
            setResult({ tone: 'success', text: `Checkout ready at ${answer.value.path} on ${answer.value.branch ?? 'a detached HEAD'}.` })
            list.reload()
          } else setResult({ tone: 'error', text: describeWorkspaceRefusal(answer) })
        },
        (error: unknown) => setResult({ tone: 'error', text: describeError(error) }),
      )
      .finally(() => setBusy(false))
  }

  const rows: AgentWorkspaceRecord[] = list.status === 'ready' && list.data.kind === 'ok' ? list.data.value : []
  return (
    <Screen scroll>
      <Stack.Screen options={{ title: 'Worktrees' }} />
      <Section title="This repository">
        {!target ? <Row wrap title="No checkout chosen" detail="Choose a workspace in Git to see its repository's worktrees." /> : null}
        {target && load.kind === 'unavailable' ? <Row wrap title="Git is not available here" detail={load.reason} /> : null}
        {checkoutWorktrees.status === 'failed' ? (
          <Row wrap title="Could not read worktrees" detail={describeError(checkoutWorktrees.error)} detailTone="error" onPress={checkoutWorktrees.reload} />
        ) : null}
        {checkoutWorktrees.status === 'ready' && checkoutWorktrees.data
          ? checkoutWorktrees.data.map((worktree) => (
              <Row
                key={worktree.path}
                wrap
                title={worktree.branch ?? (worktree.bare ? 'Bare repository' : 'Detached HEAD')}
                prominence="regular"
                detail={[
                  worktree.is_current ? 'This checkout' : null,
                  worktree.head ? worktree.head.slice(0, 8) : null,
                  worktree.locked ? `Locked${worktree.lock_reason ? `: ${worktree.lock_reason}` : ''}` : null,
                  worktree.prunable ? `Prunable${worktree.prunable_reason ? `: ${worktree.prunable_reason}` : ''}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                meta={worktree.path}
                selected={worktree.is_current}
              />
            ))
          : null}
      </Section>

      <Section title="Agent checkouts">
        {list.status === 'loading' ? <Row title="Reading…" /> : null}
        {list.status === 'failed' ? <Row wrap title="Could not read checkouts" detail={describeError(list.error)} detailTone="error" onPress={list.reload} /> : null}
        {list.status === 'ready' && list.data.kind === 'refused' ? <Row wrap title="Refused" detail={describeWorkspaceRefusal(list.data)} detailTone="error" /> : null}
        {list.status === 'ready' && list.data.kind === 'ok' && rows.length === 0 ? <Row wrap title="None" detail="This Theorem node has no active agent checkouts." /> : null}
        {rows.map((workspace) => (
          <Row
            key={workspace.workspaceId}
            wrap
            title={workspace.label || workspace.workspaceId}
            prominence="regular"
            detail={`${workspace.branch ?? 'detached'} from ${workspace.startRevision} (${workspace.startCommit.slice(0, 8)}) · ${workspace.purpose}`}
            meta={workspace.path}
          />
        ))}
      </Section>

      <Section title="New checkout">
        <View style={styles.pad}>
          <Text tone="muted">
            Makes a git worktree on its own branch on the Theorem node. The node only accepts repositories its operator admitted. The same label returns the same checkout.
          </Text>
          {(
            [
              ['Repository path on the node', repoRoot, setRepoRoot],
              ['Label (a task id works well)', label, setLabel],
              ['Branch (optional)', branch, setBranch],
            ] as const
          ).map(([placeholder, value, set]) => (
            <TextInput
              key={placeholder}
              value={value}
              onChangeText={set}
              placeholder={placeholder}
              placeholderTextColor={palette.inkMuted}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel={placeholder}
              style={[styles.input, { color: palette.ink, borderColor: palette.lineControl, backgroundColor: palette.raised }]}
            />
          ))}
          <Button label="Make checkout" variant="primary" disabled={!repoRoot.trim() || !label.trim()} busy={busy} onPress={provision} />
          {result ? <Text tone={result.tone}>{result.text}</Text> : null}
        </View>
      </Section>

      <Unavailable
        title="Release and hand off"
        reason="Not available from the phone yet: the workspace owner does not yet tie these actions to the signed-in person, so it could not refuse someone else's checkout."
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  pad: { padding: space.md, gap: space.sm },
  input: { minHeight: touchTarget, paddingHorizontal: space.md, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth },
})
