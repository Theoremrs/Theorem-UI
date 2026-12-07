// SOURCING: expo-router params; react-native TextInput, Alert; host.ts (pullRequests().get, runPrIntent)
// over Theorem's pull-request routes; pr-client.ts (GitHub's mergeable state); the browser store.
// Pattern from pingdotgg/t3code @ f07f6bc7 apps/mobile/src/features/pull-requests/
// PullRequestRouteScreen.tsx, PullRequestMergeControls.tsx and PullRequestInlineCommentScreen.tsx (detail,
// merge method choice with expected-head protection and conflicting/draft/closed/merged states, a line
// comment), MIT (mobile/THIRD_PARTY_NOTICES.md); no upstream code is copied. Departures
// (IMPORT-MANIFEST.md): a merge names the head shown here and one method, so a pull request that moved
// is refused (stale_pr_head) and nothing is forced or switched; each write is journaled under a stable
// key; files, timeline, reviews, labels, reviewers and editing are not served by Theorem yet.
import type { Theorem } from '@theoremharness/sdk'
import { useState } from 'react'
import { Alert, StyleSheet, TextInput, View } from 'react-native'
import { Stack, router, useLocalSearchParams } from 'expo-router'
import { openInBrowser } from '@/features/browser/store'
import { describePullRequestError, pullRequests, runPrIntent } from '@/features/git/host'
import { describeMergeableState } from '@/features/git/pr-client'
import { parseRepository } from '@/features/git/pr-wire'
import { gitScheduler } from '@/features/git/scheduler'
import { type ScmIntent, describeIntent } from '@/features/git/scm-intents'
import { UnconfirmedIntents } from '@/features/git/unconfirmed-intents'
import { targetFor, useAccount, useRunning, useUnresolvedIntents } from '@/features/git/use-git'
import { describeError } from '@/lib/theorem'
import { useRequest } from '@/lib/use-request'
import { radius, space, touchTarget } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Row } from '@/ui/row'
import { Screen, Section } from '@/ui/screen'
import { Text } from '@/ui/text'
import { useTheme } from '@/ui/theme'
import { Unavailable } from '@/ui/unavailable'

const METHODS: readonly Theorem.PullRequestMergeMethod[] = ['merge', 'squash', 'rebase']
const METHOD_LABEL: Record<Theorem.PullRequestMergeMethod, string> = { merge: 'Merge commit', squash: 'Squash', rebase: 'Rebase' }
/** A description longer than this is cut, with the rest on GitHub (bounded rendering). */
const BODY_LIMIT = 4000
const short = (sha: string) => sha.slice(0, 7)

export default function PullRequestScreen() {
  const params = useLocalSearchParams<{ workspace?: string; owner?: string; repo?: string; number?: string }>()
  const { palette } = useTheme()
  const account = useAccount()
  const signedIn = account && !('error' in account) ? account : undefined
  const repository = params.owner && params.repo ? parseRepository(`${params.owner}/${params.repo}`) : undefined
  const number = params.number && /^[1-9][0-9]*$/.test(params.number) ? Number(params.number) : undefined
  const target = signedIn && params.workspace ? targetFor(signedIn, params.workspace) : undefined
  const schedulerKey = repository ? `pr:${repository.owner}/${repository.repo}` : 'pr:'
  const running = useRunning(schedulerKey)

  const detail = useRequest(
    () => (repository && number ? pullRequests().get({ owner: repository.owner, repo: repository.repo, number }) : Promise.resolve(undefined)),
    [repository?.owner, repository?.repo, number],
  )
  const pr = detail.data

  const [method, setMethod] = useState<Theorem.PullRequestMergeMethod>()
  const [result, setResult] = useState<{ tone: 'error' | 'attention' | 'success'; text: string }>()
  const [refresh, setRefresh] = useState(0)
  // This pull request's writes still waiting for a definite answer, from earlier visits too.
  const pending = useUnresolvedIntents(signedIn, target, refresh).filter(
    (intent) =>
      (intent.operation === 'pr.merge' || intent.operation === 'pr.comment') &&
      intent.request.owner === repository?.owner &&
      intent.request.repo === repository?.repo &&
      intent.request.number === number,
  )
  const [comment, setComment] = useState({ path: '', line: '', side: 'right' as Theorem.PullRequestDiffSide, body: '' })

  const allowed = pr?.allowedMergeMethods?.length ? pr.allowedMergeMethods : undefined
  const chosenMethod = method ?? allowed?.[0] ?? 'merge'

  const settled = (intent: ScmIntent, success: string) => {
    setRefresh((value) => value + 1)
    if (intent.state === 'confirmed') setResult({ tone: 'success', text: success })
    else setResult({ tone: intent.state === 'refused' ? 'error' : 'attention', text: describeIntent(intent) })
    detail.reload()
  }

  const merge = () => {
    if (!pr || !repository || !number || !target || !signedIn) return
    // The merge names the head shown on this screen: a pull request that moved since is refused.
    const expectedHeadSha = pr.head.sha
    Alert.alert(
      `Merge #${number}?`,
      `${METHOD_LABEL[chosenMethod]} ${pr.head.branch} into ${pr.base.branch} at ${short(expectedHeadSha)}. If the pull request has moved since, GitHub refuses it and nothing changes.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Merge',
          onPress: () =>
            void gitScheduler
              .run(schedulerKey, 'Merge', () =>
                runPrIntent({
                  target,
                  account: signedIn,
                  operation: 'pr.merge',
                  request: { owner: repository.owner, repo: repository.repo, number, expectedHeadSha, mergeMethod: chosenMethod },
                }),
              )
              .then(
                (intent) => settled(intent, `Merged #${number}.`),
                (error: unknown) => setResult({ tone: 'error', text: describeError(error) }),
              ),
        },
      ],
    )
  }

  const line = /^[1-9][0-9]*$/.test(comment.line) ? Number(comment.line) : undefined
  const canComment = !!pr && !!comment.path.trim() && line !== undefined && !!comment.body.trim()
  const postComment = () => {
    if (!pr || !repository || !number || !target || !signedIn || line === undefined) return
    void gitScheduler
      .run(schedulerKey, 'Comment', () =>
        runPrIntent({
          target,
          account: signedIn,
          operation: 'pr.comment',
          // Written on the head shown here; GitHub places it on that commit's diff.
          request: { owner: repository.owner, repo: repository.repo, number, commitId: pr.head.sha, path: comment.path.trim(), line, side: comment.side, bodyMarkdown: comment.body },
        }),
      )
      .then(
        (intent) => {
          if (intent.state === 'confirmed') setComment((current) => ({ ...current, body: '' }))
          settled(intent, 'Comment posted.')
        },
        (error: unknown) => setResult({ tone: 'error', text: describeError(error) }),
      )
  }

  if (!params.workspace || !repository || !number) return <Unavailable title="No pull request chosen" reason="Open Git, choose a workspace and a pull request first." />

  const blocked = pr ? describeMergeableState(pr.mergeableState, pr.mergeable) : undefined
  const open = pr?.state === 'open' && !pr.merged
  const body = pr?.bodyMarkdown ?? ''

  return (
    <Screen scroll>
      <Stack.Screen options={{ title: `#${number}` }} />
      {detail.status === 'loading' && !pr ? <Text style={styles.pad} tone="muted">Reading the pull request from GitHub…</Text> : null}
      {detail.status === 'failed' ? (
        <Unavailable title="Could not read this pull request" reason={describePullRequestError(detail.error)}>
          <Button label="Try again" onPress={detail.reload} />
        </Unavailable>
      ) : null}

      {pr ? (
        <>
          <Section title={pr.merged ? 'Merged' : pr.state === 'closed' ? 'Closed' : pr.draft ? 'Draft' : 'Open'}>
            <Row wrap title={pr.title} detail={[pr.author?.login, pr.commits !== undefined ? `${String(pr.commits)} commits` : '', pr.changedFiles !== undefined ? `${String(pr.changedFiles)} files` : ''].filter(Boolean).join(' · ') || undefined} />
            <Row wrap title={`${pr.head.branch} → ${pr.base.branch}`} detail={`Head ${short(pr.head.sha)} · base ${short(pr.base.sha)}`} />
            {pr.merged && pr.mergeCommitSha ? <Row title="Merge commit" detail={short(pr.mergeCommitSha)} /> : null}
            {pr.url ? <Row title="Open on GitHub" onPress={() => openInBrowser(pr.url as string)} accessibilityHint="Opens this pull request in the browser" /> : null}
          </Section>

          {body ? (
            <Section title="Description">
              <Text style={styles.pad} selectable>
                {body.length > BODY_LIMIT ? `${body.slice(0, BODY_LIMIT)}…` : body}
              </Text>
              {body.length > BODY_LIMIT ? <Text style={styles.pad} tone="muted">The rest is on GitHub.</Text> : null}
            </Section>
          ) : null}

          <UnconfirmedIntents
            intents={pending}
            host={undefined}
            schedulerKey={schedulerKey}
            busy={running !== null}
            onSettled={(intent) => settled(intent, intent.operation === 'pr.merge' ? `Merged #${number}.` : 'Done.')}
            onError={(text) => setResult({ tone: 'error', text })}
          />

          {open ? (
            <Section title="Merge">
              {blocked ? <Row wrap title={pr.mergeableState === 'dirty' ? 'Conflicts' : 'Not ready'} detail={blocked} detailTone="attention" /> : null}
              {pr.mergeable === undefined && !pr.mergeableState ? <Row wrap title="Merge state not reported" detail="GitHub has not said whether this can merge. Merging still checks it." /> : null}
              <View style={[styles.buttons, styles.pad]}>
                {(allowed ?? METHODS).map((candidate) => (
                  <Button
                    key={candidate}
                    label={METHOD_LABEL[candidate]}
                    variant={candidate === chosenMethod ? 'secondary' : 'quiet'}
                    onPress={() => setMethod(candidate)}
                    accessibilityState={{ selected: candidate === chosenMethod }}
                  />
                ))}
              </View>
              {!allowed ? <Text style={styles.pad} tone="muted">GitHub did not say which methods this repository allows. It refuses one it does not, and Theorem never switches methods.</Text> : null}
              <View style={styles.pad}>
                <Button
                  variant="primary"
                  label={`Merge at ${short(pr.head.sha)}`}
                  busy={running === 'Merge'}
                  disabled={running !== null || pending.some((intent) => intent.operation === 'pr.merge')}
                  onPress={merge}
                />
              </View>
            </Section>
          ) : null}

          {open ? (
            <Section title="Comment on a line">
              <View style={styles.pad}>
                <Text tone="muted">Posted on the diff at {short(pr.head.sha)}. GitHub refuses a line that is not in that diff.</Text>
                <TextInput
                  value={comment.path}
                  onChangeText={(path) => setComment((current) => ({ ...current, path }))}
                  placeholder="path/to/file"
                  placeholderTextColor={palette.inkMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  accessibilityLabel="File path"
                  style={[styles.field, { color: palette.ink, borderColor: palette.lineControl, backgroundColor: palette.raised }]}
                />
                <View style={styles.buttons}>
                  <TextInput
                    value={comment.line}
                    onChangeText={(text) => setComment((current) => ({ ...current, line: text.replace(/[^0-9]/g, '') }))}
                    placeholder="Line"
                    placeholderTextColor={palette.inkMuted}
                    keyboardType="number-pad"
                    accessibilityLabel="Line number"
                    style={[styles.field, styles.line, { color: palette.ink, borderColor: palette.lineControl, backgroundColor: palette.raised }]}
                  />
                  <Button
                    label="New"
                    variant={comment.side === 'right' ? 'secondary' : 'quiet'}
                    onPress={() => setComment((current) => ({ ...current, side: 'right' }))}
                    accessibilityLabel="On the new version of the file"
                    accessibilityState={{ selected: comment.side === 'right' }}
                  />
                  <Button
                    label="Old"
                    variant={comment.side === 'left' ? 'secondary' : 'quiet'}
                    onPress={() => setComment((current) => ({ ...current, side: 'left' }))}
                    accessibilityLabel="On the old version of the file"
                    accessibilityState={{ selected: comment.side === 'left' }}
                  />
                </View>
                <TextInput
                  value={comment.body}
                  onChangeText={(text) => setComment((current) => ({ ...current, body: text }))}
                  placeholder="Comment"
                  placeholderTextColor={palette.inkMuted}
                  multiline
                  accessibilityLabel="Comment"
                  style={[styles.body, { color: palette.ink, borderColor: palette.lineControl, backgroundColor: palette.raised }]}
                />
                <Button label="Post comment" disabled={!canComment || running !== null} busy={running === 'Comment'} onPress={postComment} />
              </View>
            </Section>
          ) : null}

          <View style={styles.pad}>
            {result ? <Text tone={result.tone}>{result.text}</Text> : null}
            <Button label="Refresh" variant="quiet" onPress={detail.reload} />
            <Button label="All pull requests" variant="quiet" onPress={() => router.back()} />
          </View>
        </>
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  pad: { padding: space.md, gap: space.sm },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
  field: { minHeight: touchTarget, paddingHorizontal: space.md, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth },
  line: { width: 96 },
  body: { minHeight: 96, padding: space.md, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, textAlignVertical: 'top' },
})
