// UPSTREAM-ADAPTED: pingdotgg/t3code @ f07f6bc7, MIT (c) 2026 T3 Tools Inc. (mobile/THIRD_PARTY_NOTICES.md)
//   apps/mobile/src/features/threads/git/GitCommitSheet.tsx → whole-file selection with select all/none,
//   message kept across failures, stale files from another branch withheld, feature-branch option on
//   the default branch, commit then push as one action (commit-draft.ts carries the ported rules)
// Departures (IMPORT-MANIFEST.md): the request names every selected path and the HEAD, branch and
// blob ids the person reviewed, so the owner refuses a stale commit; the commit is journaled under
// a stable operation id and an unconfirmed outcome blocks a second commit until it is checked.
// "Commit, push & PR" opens the pull request form only after the commit and the push are both
// confirmed, for the branch the commit landed on; the person writes the title.
// SOURCING: expo-router params; react-native TextInput, Switch, Pressable; host.ts, use-git.ts.
import { useEffect, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Switch, TextInput, View } from 'react-native'
import { Stack, router, useLocalSearchParams } from 'expo-router'
import { resolveAutoFeatureBranchName } from '@/features/git/branch-names'
import {
  type CommitDraft,
  afterSubmission,
  blockReason,
  commitOutcomeOf,
  commitPlan,
  commitRequest,
  createDraftRetention,
  emptyDraft,
  filesState,
  followBranch,
  selectedFiles,
  setAll,
  toggleFile,
} from '@/features/git/commit-draft'
import { runGitIntent } from '@/features/git/host'
import { commitFilesFrom } from '@/features/git/model'
import { usePrRepository } from '@/features/git/pr-repository'
import { gitScheduler } from '@/features/git/scheduler'
import { type ScmIntent, describeIntent } from '@/features/git/scm-intents'
import { targetFor, useAccount, useGit } from '@/features/git/use-git'
import { describeError } from '@/lib/theorem'
import { radius, space, touchTarget } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Row } from '@/ui/row'
import { Screen, Section } from '@/ui/screen'
import { Text } from '@/ui/text'
import { useTheme } from '@/ui/theme'
import { Unavailable } from '@/ui/unavailable'

/** Drafts survive closing and reopening the sheet, per checkout (upstream keepAlive). */
const drafts = createDraftRetention()

export default function GitCommitScreen() {
  const params = useLocalSearchParams<{ workspace?: string; thread?: string; then?: string }>()
  const { palette } = useTheme()
  const account = useAccount()
  const signedIn = account && !('error' in account) ? account : undefined
  const target = signedIn && params.workspace ? targetFor(signedIn, params.workspace, params.thread) : undefined
  const { load, host, reload, running, key } = useGit(target)
  const snapshot = load.kind === 'ready' ? load.snapshot : undefined
  const view = snapshot?.view ?? null
  const files = useMemo(() => (snapshot ? commitFilesFrom(snapshot.files, snapshot.status) : null), [snapshot])
  const state = filesState({
    status: view,
    filesReadOnBranch: snapshot?.filesReadOnBranch,
    files,
    error: load.kind === 'failed' ? load.reason : load.kind === 'unavailable' ? load.reason : null,
  })

  const [draft, setDraftState] = useState<CommitDraft>(() => drafts.get(key) ?? emptyDraft(null))
  const setDraft = (next: CommitDraft | undefined) => {
    drafts.set(key, next)
    setDraftState(next ?? emptyDraft(view?.refName ?? null))
  }
  // Follow the checked-out branch; a foreign branch change starts a fresh selection.
  useEffect(() => {
    if (view) setDraftState((current) => followBranch(current, view.refName))
  }, [view?.refName])

  const localBranches = snapshot?.branches.filter((branch) => !branch.remote).map((branch) => branch.name) ?? []
  const offerFeatureBranch = !!view?.isDefaultRef && draft.createdBranch === undefined
  const [useFeatureBranch, setUseFeatureBranch] = useState(false)
  const [featureBranch, setFeatureBranch] = useState('')
  useEffect(() => {
    if (useFeatureBranch && !featureBranch) setFeatureBranch(resolveAutoFeatureBranchName(localBranches, draft.message.split('\n')[0]))
  }, [useFeatureBranch])

  const [result, setResult] = useState<{ tone: 'error' | 'attention' | 'success'; text: string }>()
  const thenPr = params.then === 'push-pr'
  const thenPush = params.then === 'push' || thenPr
  const [repository] = usePrRepository(signedIn, params.workspace)
  const busy = running !== null
  const prepared = commitRequest(draft, state, {
    busy,
    ...(offerFeatureBranch && useFeatureBranch && featureBranch ? { featureBranch } : {}),
  })

  const submit = () => {
    if (!prepared.ok || !host || !target || !signedIn) return
    // Each owner effect is its own intent and receipt: [create branch] → commit → [push].
    const plan = commitPlan(prepared.request)
    const workflowId = plan.branch || thenPush ? globalThis.crypto.randomUUID() : undefined
    const base = { host, target, account: signedIn, ...(workflowId ? { workflowId } : {}) }
    void gitScheduler
      .run(key, 'Commit', async () => {
        let phase = 0
        let createdBranch: string | undefined
        if (plan.branch) {
          const branched = await runGitIntent({ ...base, operation: 'branch', request: plan.branch, phase: phase++ })
          if (branched.state !== 'confirmed') {
            // No commit was attempted. A refusal keeps the draft; an unknown outcome holds it.
            const outcome =
              branched.state === 'refused'
                ? ({ kind: 'refused', code: branched.refusal?.code ?? 'refused' } as const)
                : ({ kind: 'uncertain', operationId: branched.operationId } as const)
            return { stopped: branched, next: afterSubmission(draft, outcome, view?.refName ?? null) }
          }
          createdBranch = plan.branch.name
        }
        const committed = await runGitIntent({ ...base, operation: 'commit', request: plan.commit, phase: phase++ })
        const next = afterSubmission(draft, commitOutcomeOf(committed, createdBranch), createdBranch ?? view?.refName ?? null)
        if (committed.state !== 'confirmed' || !thenPush) return { stopped: committed.state === 'confirmed' ? undefined : committed, next }
        // The push runs only after the commit is confirmed, fenced on the head it produced.
        const head = typeof committed.outcome?.commit === 'string' ? committed.outcome.commit : null
        if (head === null) return { next, pushNote: 'Committed. The host did not report the new commit id, so the push was not sent.' }
        const pushed = await runGitIntent({
          ...base,
          operation: 'push',
          request: { expectedHead: head, expectedBranch: plan.commit.expectedBranch },
          phase: phase++,
        })
        return { next, pushed, branch: plan.commit.expectedBranch }
      })
      .then(
        ({
          stopped,
          next,
          pushed,
          pushNote,
          branch,
        }: {
          stopped?: ScmIntent
          next: CommitDraft | undefined
          pushed?: ScmIntent
          pushNote?: string
          branch?: string | null
        }) => {
          setDraft(next)
          reload()
          if (stopped) {
            setResult({ tone: stopped.state === 'refused' ? 'error' : 'attention', text: describeIntent(stopped) })
            return
          }
          if (pushNote) return setResult({ tone: 'attention', text: pushNote })
          if (pushed && pushed.state !== 'confirmed') {
            setResult({ tone: pushed.state === 'refused' ? 'error' : 'attention', text: `Committed. ${describeIntent(pushed)}` })
            return
          }
          // Committed and pushed: the pull request form for the branch the commit landed on.
          if (thenPr && pushed && repository && branch)
            return router.replace({
              pathname: '/git/pull-new',
              params: {
                workspace: params.workspace,
                owner: repository.owner,
                repo: repository.repo,
                head: branch,
                ...(snapshot?.defaultBranch ? { base: snapshot.defaultBranch } : {}),
              },
            })
          router.back()
        },
        (error: unknown) => setResult({ tone: 'error', text: describeError(error) }),
      )
  }

  if (!params.workspace) return <Unavailable title="No checkout chosen" reason="Open Git and choose a workspace first." />

  const ready = state.kind === 'ready' ? state : undefined
  const chosen = ready ? selectedFiles(draft, ready.files) : []
  return (
    <Screen scroll>
      <Stack.Screen options={{ title: thenPr ? 'Commit, push & PR' : thenPush ? 'Commit & push' : 'Commit' }} />
      {state.kind === 'loading' ? <Text style={styles.pad} tone="muted">Reading changed files…</Text> : null}
      {state.kind === 'error' ? <Unavailable title="Could not read the checkout" reason={state.message} /> : null}
      {state.kind === 'stale' ? (
        <Unavailable title="The branch changed" reason="These files were read on another branch. Waiting for a fresh read.">
          <Button label="Refresh" onPress={reload} />
        </Unavailable>
      ) : null}

      {ready ? (
        <>
          <Section title={`Files on ${ready.status.refName ?? 'detached HEAD'}`}>
            <View style={styles.rowButtons}>
              <Button label="Select all" variant="quiet" onPress={() => setDraft(setAll(draft, ready.files, true))} />
              <Button label="Select none" variant="quiet" onPress={() => setDraft(setAll(draft, ready.files, false))} />
            </View>
            {ready.files.length === 0 ? <Row title="No changes" /> : null}
            {ready.files.map((file) => {
              const included = !draft.excluded.has(file.path)
              return (
                <Row
                  key={file.path}
                  title={file.path}
                  prominence="regular"
                  detail={[file.status, file.binary ? 'binary' : `+${file.insertions ?? '?'} −${file.deletions ?? '?'}`, file.originalPath ? `from ${file.originalPath}` : '']
                    .filter(Boolean)
                    .join(' · ')}
                  leading={
                    <Switch
                      value={included}
                      onValueChange={() => setDraft(toggleFile(draft, file.path))}
                      accessibilityLabel={`Include ${file.path}`}
                    />
                  }
                  onPress={() => router.push({ pathname: '/git/diff', params: { workspace: params.workspace, path: file.path } })}
                  accessibilityHint="Shows this file's changes"
                />
              )
            })}
          </Section>

          <Section title="Message">
            <TextInput
              value={draft.message}
              onChangeText={(message) => setDraft({ ...draft, message })}
              placeholder="Describe the change"
              placeholderTextColor={palette.inkMuted}
              multiline
              accessibilityLabel="Commit message"
              style={[styles.message, { color: palette.ink, borderColor: palette.lineControl, backgroundColor: palette.raised }]}
            />
          </Section>

          {offerFeatureBranch ? (
            <Section title="Branch">
              <Row
                wrap
                title="Commit on a new branch"
                detail={`You are on the default branch (${ready.status.refName}).`}
                trailing={<Switch value={useFeatureBranch} onValueChange={setUseFeatureBranch} accessibilityLabel="Commit on a new branch" />}
              />
              {useFeatureBranch ? (
                <TextInput
                  value={featureBranch}
                  onChangeText={setFeatureBranch}
                  autoCapitalize="none"
                  autoCorrect={false}
                  accessibilityLabel="New branch name"
                  style={[styles.branch, { color: palette.ink, borderColor: palette.lineControl }]}
                />
              ) : null}
            </Section>
          ) : draft.createdBranch ? (
            <Text style={styles.pad} tone="muted">
              Commits go to {draft.createdBranch}, the branch the earlier attempt created.
            </Text>
          ) : null}

          <View style={styles.pad}>
            <Button
              variant="primary"
              label={`${thenPr ? 'Commit, push & PR' : thenPush ? 'Commit & push' : 'Commit'} ${chosen.length} ${chosen.length === 1 ? 'file' : 'files'}`}
              disabled={!prepared.ok}
              busy={busy}
              onPress={submit}
            />
            {!prepared.ok ? <Text tone="muted">{blockReason[prepared.block]}</Text> : null}
            {result ? <Text tone={result.tone}>{result.text}</Text> : null}
          </View>
        </>
      ) : null}
      <Pressable onPress={reload} accessibilityRole="button" accessibilityLabel="Refresh the file list" style={styles.refresh}>
        <Text tone="accent">Refresh</Text>
      </Pressable>
    </Screen>
  )
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.sm },
  rowButtons: { flexDirection: 'row', justifyContent: 'flex-end', gap: space.sm, paddingHorizontal: space.md, paddingTop: space.sm },
  message: { minHeight: 96, margin: space.md, padding: space.md, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, textAlignVertical: 'top' },
  branch: { minHeight: touchTarget, marginHorizontal: space.md, marginBottom: space.md, paddingHorizontal: space.md, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth },
  refresh: { alignSelf: 'center', minHeight: touchTarget, justifyContent: 'center', paddingHorizontal: space.lg },
})
