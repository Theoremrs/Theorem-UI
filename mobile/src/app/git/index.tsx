// UPSTREAM-ADAPTED: pingdotgg/t3code @ f07f6bc7, MIT (c) 2026 T3 Tools Inc. (mobile/THIRD_PARTY_NOTICES.md)
//   apps/mobile/src/features/threads/git/GitOverviewSheet.tsx → section order (repository, status,
//   quick action, actions with disabled reasons, branches, changes) and its action rules (git-actions.ts)
// Departures (IMPORT-MANIFEST.md): the repository is an explicit choice from the owner's workspace
// list, never the thread's folder inferred; every write is journaled (scm-intents.ts) and an
// unconfirmed one is shown with "Check outcome" and an explicit "Send again" under the same id;
// pull requests show what the owner is missing instead of a provider client.
// SOURCING: expo-router params and navigation; react-native Alert; host.ts / use-git.ts.
import { useState } from 'react'
import { Alert, View } from 'react-native'
import { Stack, router, useLocalSearchParams } from 'expo-router'
import {
  NO_PR_PROVIDER,
  buildMenuItems,
  getGitActionDisabledReason,
  requiresDefaultBranchConfirmation,
  resolveDefaultBranchActionDialogCopy,
  resolveQuickAction,
} from '@/features/git/git-actions'
import { chooseableTargets, runGitIntent, scmIntents } from '@/features/git/host'
import { classifyRepository, describeRepositoryState, headFence } from '@/features/git/model'
import { gitScheduler } from '@/features/git/scheduler'
import { readReceipt, receiptReadFailure, sendScm } from '@/features/git/scm-client'
import { type ScmIntent, describeIntent, reconcileIntent, resendIntent } from '@/features/git/scm-intents'
import { targetFor, useAccount, useGit, useUnresolvedIntents } from '@/features/git/use-git'
import { describeError } from '@/lib/theorem'
import { useRequest } from '@/lib/use-request'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Row } from '@/ui/row'
import { Screen, Section } from '@/ui/screen'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { Unavailable } from '@/ui/unavailable'

export default function GitOverviewScreen() {
  const params = useLocalSearchParams<{ workspace?: string; thread?: string }>()
  const account = useAccount()
  const signedIn = account && !('error' in account) ? account : undefined
  const targets = useRequest(() => (signedIn ? chooseableTargets(signedIn) : Promise.resolve([])), [signedIn])
  const target = signedIn && params.workspace ? targetFor(signedIn, params.workspace, params.thread) : undefined
  const { load, host, reload, running, key } = useGit(target)
  const [refresh, setRefresh] = useState(0)
  const unresolved = useUnresolvedIntents(signedIn, target, refresh)
  const [actionError, setActionError] = useState<string>()

  const choose = (workspaceId: string) => router.setParams({ workspace: workspaceId })

  const snapshot = load.kind === 'ready' ? load.snapshot : load.kind === 'failed' ? load.previous : undefined
  const view = snapshot?.view ?? null
  const busy = running !== null
  const pr = NO_PR_PROVIDER
  const quick = resolveQuickAction(view, busy, pr)
  const menu = buildMenuItems(view, busy, pr)

  const afterWrite = (intent: ScmIntent) => {
    setRefresh((value) => value + 1)
    reload()
    if (intent.state === 'refused') setActionError(describeIntent(intent))
    else if (intent.state === 'uncertain') setActionError(describeIntent(intent))
    else setActionError(undefined)
  }

  const runWrite = (operation: 'push' | 'pull') => {
    if (!host || !target || !signedIn || !view) return
    // The write is fenced on the HEAD and branch shown here; without a reported HEAD it is not sent.
    const fence = headFence(view)
    if (!fence.known) return setActionError('This host did not report the full commit id, so the write could not be fenced. Refresh or update the host.')
    const label = operation === 'push' ? 'Push' : 'Pull'
    void gitScheduler
      .run(key, label, () =>
        runGitIntent({
          host,
          target,
          account: signedIn,
          operation,
          request: { expectedHead: fence.expectedHead, expectedBranch: fence.expectedBranch },
        }),
      )
      .then(afterWrite, (error: unknown) => setActionError(describeError(error)))
  }

  const push = () => {
    if (!view?.refName) return
    if (!requiresDefaultBranchConfirmation('push', view.isDefaultRef)) return runWrite('push')
    const copy = resolveDefaultBranchActionDialogCopy({ action: 'push', branchName: view.refName, includesCommit: false, shortLabel: pr.shortLabel })
    Alert.alert(copy.title, copy.description, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Create a feature branch', onPress: () => router.push({ pathname: '/git/branches', params: { workspace: params.workspace, create: '1' } }) },
      { text: copy.continueLabel, onPress: () => runWrite('push') },
    ])
  }

  const openCommit = (thenPush: boolean) =>
    router.push({ pathname: '/git/commit', params: { workspace: params.workspace, ...(params.thread ? { thread: params.thread } : {}), ...(thenPush ? { then: 'push' } : {}) } })

  const runQuick = () => {
    if (quick.kind === 'run_pull') return runWrite('pull')
    if (quick.kind !== 'run_action') return
    if (quick.action === 'commit' || quick.action === 'commit_push' || quick.action === 'commit_push_pr') return openCommit(quick.action !== 'commit')
    if (quick.action === 'push') return push()
  }

  const checkOutcome = (intent: ScmIntent) => {
    if (!host) return
    void host.receipt(intent.operationId).then(
      (receipt) => afterWrite(reconcileIntent(scmIntents(), intent, readReceipt(receipt))),
      (error: unknown) => afterWrite(reconcileIntent(scmIntents(), intent, receiptReadFailure(error))),
    )
  }

  const sendAgain = (intent: ScmIntent) => {
    if (!host) return
    Alert.alert(
      'Send the same request again?',
      'It goes with the same operation id and the same reviewed details, so the host can return the recorded outcome instead of repeating it.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Send again',
          onPress: () =>
            void gitScheduler
              .run(key, 'Send again', () => resendIntent(scmIntents(), intent, (id, request) => sendScm(() => host.write(intent.operation, id, request))))
              .then(afterWrite, (error: unknown) => setActionError(describeError(error))),
        },
      ],
    )
  }

  return (
    <Screen scroll>
      <Stack.Screen options={{ title: 'Git' }} />
      {account && 'error' in account ? <Unavailable title="Not signed in" reason={account.error} /> : null}

      <Section title="Repository">
        {targets.status === 'loading' ? (
          <Row title="Loading workspaces…" />
        ) : targets.status === 'failed' ? (
          <Row wrap title="Could not load workspaces" detail={describeError(targets.error)} detailTone="error" onPress={targets.reload} />
        ) : targets.data.length === 0 ? (
          <Row wrap title="No workspaces" detail="Theorem has no execution workspace for this account, so there is no checkout to show." />
        ) : (
          targets.data.map((candidate) => (
            <Row
              key={candidate.workspaceId}
              title={candidate.label}
              detail={candidate.workspaceId === params.workspace ? 'Selected' : 'Choose this checkout'}
              selected={candidate.workspaceId === params.workspace}
              onPress={() => choose(candidate.workspaceId)}
              accessibilityHint="Shows Git for this workspace's checkout"
            />
          ))
        )}
      </Section>

      {!target ? null : load.kind === 'loading' ? (
        <Section title="Status">
          <Row title="Reading the checkout…" />
        </Section>
      ) : load.kind === 'unavailable' ? (
        <Unavailable title="Git is not available here" reason={load.reason} />
      ) : (
        <>
          <Section title="Status">
            {load.kind === 'failed' ? <Row wrap title="Could not refresh" detail={load.reason} detailTone="error" onPress={reload} /> : null}
            {snapshot ? (
              <>
                <Row
                  wrap
                  title={snapshot.view.refName ?? (snapshot.view.unborn ? 'No commits yet' : 'Detached HEAD')}
                  detail={describeRepositoryState(classifyRepository(snapshot.status))}
                  trailing={running ? <StatusLabel tone="live" label={running} /> : undefined}
                />
                <Row
                  wrap
                  title="Upstream"
                  detail={
                    snapshot.view.hasUpstream === null
                      ? 'Not reported by this host'
                      : snapshot.view.upstream
                        ? `${snapshot.view.upstream} · ${counts(snapshot.view.aheadCount, snapshot.view.behindCount)}`
                        : 'None'
                  }
                />
              </>
            ) : null}
          </Section>

          {unresolved.length ? (
            <Section title="Not confirmed">
              {unresolved.map((intent) => (
                <View key={intent.operationId}>
                  <Row wrap title={describeIntent(intent)} detail={`Operation ${intent.operationId.slice(0, 8)}`} detailTone="attention" />
                  <View style={{ flexDirection: 'row', gap: space.sm, padding: space.md }}>
                    <Button label="Check outcome" onPress={() => checkOutcome(intent)} disabled={!host} />
                    <Button label="Send again" variant="quiet" onPress={() => sendAgain(intent)} disabled={!host || busy} />
                  </View>
                </View>
              ))}
            </Section>
          ) : null}

          <Section title="Actions">
            <View style={{ padding: space.md, gap: space.sm }}>
              <Button
                variant="primary"
                label={quick.label}
                disabled={quick.disabled || quick.kind === 'show_hint' || unresolved.length > 0}
                busy={busy}
                onPress={runQuick}
              />
              {quick.hint ? <Text tone="muted">{quick.hint}</Text> : null}
              {unresolved.length ? <Text tone="attention">Check the unconfirmed operation above before starting another.</Text> : null}
              {actionError ? <Text tone="error">{actionError}</Text> : null}
            </View>
            {menu.map((item) => {
              const reason =
                item.id === 'pr' ? (pr.available ? null : pr.reason) : getGitActionDisabledReason({ item, status: view, isBusy: busy, pr, hasOriginRemote: true })
              return (
                <Row
                  key={item.id}
                  title={item.label}
                  detail={reason ?? undefined}
                  onPress={
                    item.disabled || unresolved.length
                      ? undefined
                      : item.id === 'commit'
                        ? () => openCommit(false)
                        : item.id === 'push'
                          ? push
                          : undefined
                  }
                />
              )
            })}
          </Section>

          <Section title="Browse">
            <Row
              title="Changes"
              detail={snapshot ? `${snapshot.files.length} changed ${snapshot.files.length === 1 ? 'file' : 'files'}` : undefined}
              onPress={() => router.push({ pathname: '/git/diff', params: { workspace: params.workspace } })}
            />
            <Row
              title="Branches"
              detail={snapshot ? `${snapshot.branches.filter((branch) => !branch.remote).length} local` : undefined}
              onPress={() => router.push({ pathname: '/git/branches', params: { workspace: params.workspace } })}
            />
            <Row title="Worktrees" detail="Checkouts provisioned for agents" onPress={() => router.push({ pathname: '/git/worktrees', params: { workspace: params.workspace } })} />
          </Section>

          <Unavailable
            title="Pull requests"
            reason="Theorem has no pull request routes yet: listing, reading, creating and merging need owner support that keeps provider tokens on the server. Push works; open the pull request from the provider."
          />
        </>
      )}
    </Screen>
  )
}

function counts(ahead: number | null, behind: number | null): string {
  const part = (value: number | null, word: string) => (value === null ? `${word} not reported` : `${value} ${word}`)
  return `${part(ahead, 'ahead')}, ${part(behind, 'behind')}`
}
