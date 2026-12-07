// SOURCING: expo-router params; react-native TextInput, Switch; host.ts runPrIntent over Theorem's
// pull-request create route (the GitHub token kept on the server); use-git.ts for the host's branches.
// Pattern from pingdotgg/t3code @ f07f6bc7 apps/mobile/src/features/threads/git/GitOverviewSheet.tsx
// ("Create PR" from the current branch into the default branch), MIT (mobile/THIRD_PARTY_NOTICES.md); no
// upstream code is copied. Departures (IMPORT-MANIFEST.md): the person writes the title, since Theorem
// generates none; head and base start from what the host reports and stay editable; the write is
// journaled under a stable key, and an open pull request already there is named, not duplicated.
import { useEffect, useState } from 'react'
import { StyleSheet, Switch, TextInput, View } from 'react-native'
import { Stack, router, useLocalSearchParams } from 'expo-router'
import { runPrIntent } from '@/features/git/host'
import { parseRepository, repositoryLabel } from '@/features/git/pr-wire'
import { gitScheduler } from '@/features/git/scheduler'
import { type ScmIntent, describeIntent } from '@/features/git/scm-intents'
import { UnconfirmedIntents } from '@/features/git/unconfirmed-intents'
import { targetFor, useAccount, useGit, useRunning, useUnresolvedIntents } from '@/features/git/use-git'
import { describeError } from '@/lib/theorem'
import { radius, space, touchTarget } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Row } from '@/ui/row'
import { Screen, Section } from '@/ui/screen'
import { Text } from '@/ui/text'
import { useTheme } from '@/ui/theme'
import { Unavailable } from '@/ui/unavailable'

export default function NewPullRequestScreen() {
  const params = useLocalSearchParams<{ workspace?: string; owner?: string; repo?: string; head?: string; base?: string }>()
  const { palette } = useTheme()
  const account = useAccount()
  const signedIn = account && !('error' in account) ? account : undefined
  const repository = params.owner && params.repo ? parseRepository(`${params.owner}/${params.repo}`) : undefined
  const target = signedIn && params.workspace ? targetFor(signedIn, params.workspace) : undefined
  const { load } = useGit(target)
  const snapshot = load.kind === 'ready' ? load.snapshot : undefined
  const schedulerKey = repository ? `pr:${repository.owner}/${repository.repo}` : 'pr:'
  const running = useRunning(schedulerKey)

  const [head, setHead] = useState(params.head ?? '')
  const [base, setBase] = useState(params.base ?? '')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [draft, setDraft] = useState(false)
  const [result, setResult] = useState<{ tone: 'error' | 'attention'; text: string; existing?: number }>()
  const [refresh, setRefresh] = useState(0)
  // The host's branch and default branch fill the fields once, if the person has not typed.
  useEffect(() => {
    if (!snapshot) return
    setHead((current) => current || snapshot.view.refName || '')
    setBase((current) => current || snapshot.defaultBranch || '')
  }, [snapshot])

  const pending = useUnresolvedIntents(signedIn, target, refresh).filter(
    (intent) => intent.operation === 'pr.create' && intent.request.owner === repository?.owner && intent.request.repo === repository?.repo,
  )

  const ready = !!repository && !!target && !!head.trim() && !!base.trim() && head.trim() !== base.trim() && !!title.trim()

  const opened = (intent: ScmIntent) => {
    setRefresh((value) => value + 1)
    if (intent.state === 'confirmed' && repository) {
      const number = intent.outcome?.number
      if (typeof number === 'number')
        return router.replace({ pathname: '/git/pull', params: { workspace: params.workspace, owner: repository.owner, repo: repository.repo, number: String(number) } })
      return router.back()
    }
    const existing = intent.refusal?.code === 'pr_already_exists' && typeof intent.refusal.facts?.number === 'number' ? intent.refusal.facts.number : undefined
    setResult({ tone: intent.state === 'refused' ? 'error' : 'attention', text: describeIntent(intent), ...(existing !== undefined ? { existing } : {}) })
  }

  const submit = () => {
    if (!ready || !repository || !target || !signedIn) return
    void gitScheduler
      .run(schedulerKey, 'Open pull request', () =>
        runPrIntent({
          target,
          account: signedIn,
          operation: 'pr.create',
          request: { owner: repository.owner, repo: repository.repo, head: head.trim(), base: base.trim(), title: title.trim(), bodyMarkdown: body.trim() ? body : null, draft },
        }),
      )
      .then(opened, (error: unknown) => setResult({ tone: 'error', text: describeError(error) }))
  }

  if (!params.workspace || !repository) return <Unavailable title="No repository chosen" reason="Choose the GitHub repository on the Pull requests screen first." />

  const field = [styles.field, { color: palette.ink, borderColor: palette.lineControl, backgroundColor: palette.raised }]
  return (
    <Screen scroll>
      <Stack.Screen options={{ title: 'Open pull request' }} />
      <Section title={repositoryLabel(repository)}>
        <View style={styles.pad}>
          <Text tone="muted">From</Text>
          <TextInput value={head} onChangeText={setHead} autoCapitalize="none" autoCorrect={false} placeholder="head branch" placeholderTextColor={palette.inkMuted} accessibilityLabel="Head branch" style={field} />
          <Text tone="muted">Into</Text>
          <TextInput value={base} onChangeText={setBase} autoCapitalize="none" autoCorrect={false} placeholder="base branch" placeholderTextColor={palette.inkMuted} accessibilityLabel="Base branch" style={field} />
          {snapshot && snapshot.view.refName && head.trim() === snapshot.view.refName && snapshot.view.hasUpstream === false ? (
            <Text tone="attention">{head.trim()} has no upstream yet. Push it first, or GitHub will not find the branch.</Text>
          ) : null}
          {head.trim() && head.trim() === base.trim() ? <Text tone="error">The head and base are the same branch.</Text> : null}
        </View>
      </Section>

      <Section title="Description">
        <View style={styles.pad}>
          <TextInput value={title} onChangeText={setTitle} placeholder="Title" placeholderTextColor={palette.inkMuted} accessibilityLabel="Title" style={field} />
          <TextInput
            value={body}
            onChangeText={setBody}
            placeholder="What changed and why (optional)"
            placeholderTextColor={palette.inkMuted}
            multiline
            accessibilityLabel="Description"
            style={[styles.body, { color: palette.ink, borderColor: palette.lineControl, backgroundColor: palette.raised }]}
          />
        </View>
        <Row title="Open as a draft" trailing={<Switch value={draft} onValueChange={setDraft} accessibilityLabel="Open as a draft" />} />
      </Section>

      <UnconfirmedIntents
        intents={pending}
        host={undefined}
        schedulerKey={schedulerKey}
        busy={running !== null}
        onSettled={opened}
        onError={(text) => setResult({ tone: 'error', text })}
      />

      <View style={styles.pad}>
        <Button variant="primary" label={draft ? 'Open draft pull request' : 'Open pull request'} disabled={!ready || running !== null || pending.length > 0} busy={running !== null} onPress={submit} />
        {pending.length ? <Text tone="attention">Check the unconfirmed pull request above before opening another.</Text> : null}
        {result ? <Text tone={result.tone}>{result.text}</Text> : null}
        {result?.existing !== undefined ? (
          <Button
            label={`View #${result.existing}`}
            onPress={() =>
              router.replace({ pathname: '/git/pull', params: { workspace: params.workspace, owner: repository.owner, repo: repository.repo, number: String(result.existing) } })
            }
          />
        ) : null}
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  pad: { padding: space.md, gap: space.sm },
  field: { minHeight: touchTarget, paddingHorizontal: space.md, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth },
  body: { minHeight: 120, padding: space.md, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, textAlignVertical: 'top' },
})
