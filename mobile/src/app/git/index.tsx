// UPSTREAM-ADAPTED: pingdotgg/t3code @ f07f6bc7, MIT (c) 2026 T3 Tools Inc. (mobile/THIRD_PARTY_NOTICES.md)
//   apps/mobile/src/features/threads/git/GitOverviewSheet.tsx → section order (repository, status,
//   quick action, actions with disabled reasons, branches, changes) and its action rules (git-actions.ts)
// Departures (IMPORT-MANIFEST.md): the repository is an explicit choice from the owner's workspace
// list, never the thread's folder inferred; every write is journaled (scm-intents.ts) and an
// unconfirmed one is shown with "Check outcome" and an explicit "Send again" under the same id;
// pull requests go through Theorem for a GitHub repository the person names for the checkout, and
// a "push & create PR" step opens the pull request form only after the push is confirmed.
// SOURCING: expo-router params, navigation and focus; react-native Alert; host.ts / use-git.ts.
import { useCallback, useState } from 'react'
import { Alert, View } from 'react-native'
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import {
  NO_PR_PROVIDER,
  type PullRequestCapability,
  buildMenuItems,
  getGitActionDisabledReason,
  requiresDefaultBranchConfirmation,
  resolveDefaultBranchActionDialogCopy,
  resolveQuickAction,
} from '@/features/git/git-actions'
import { chooseableTargets, describePullRequestError, pullRequests, runGitIntent } from '@/features/git/host'
import { classifyRepository, describeRepositoryState, headFence } from '@/features/git/model'
import { usePrRepository } from '@/features/git/pr-repository'
import { repositoryLabel } from '@/features/git/pr-wire'
import { gitScheduler } from '@/features/git/scheduler'
import { type ScmIntent, describeIntent } from '@/features/git/scm-intents'
import { UnconfirmedIntents } from '@/features/git/unconfirmed-intents'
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
  const [repository, , reloadRepository] = usePrRepository(signedIn, params.workspace)
  // Coming back from the pull-request screens: the repository or the journal may have changed.
  useFocusEffect(
    useCallback(() => {
      reloadRepository()
      setRefresh((value) => value + 1)
    }, [reloadRepository]),
  )

  const choose = (workspaceId: string) => router.setParams({ workspace: workspaceId })

  const snapshot = load.kind === 'ready' ? load.snapshot : load.kind === 'failed' ? load.previous : undefined
  const view = snapshot?.view ?? null
  const busy = running !== null
  const branch = view?.refName ?? null
  // The branch's open pull request, read live from GitHub through Theorem.
  const openForBranch = useRequest(
    () =>
      repository && branch
        ? pullRequests().list({ owner: repository.owner, repo: repository.repo, state: 'open', head: branch, limit: 1 })
        : Promise.resolve(undefined),
    [repository && repositoryLabel(repository), branch, refresh],
  )
  const firstOpen = openForBranch.data?.pullRequests[0]
  const pr: PullRequestCapability = !repository
    ? NO_PR_PROVIDER
    : openForBranch.status === 'failed'
      ? { available: false, shortLabel: 'PR', reason: describePullRequestError(openForBranch.error) }
      : openForBranch.status === 'loading' && !openForBranch.data
        ? { available: false, shortLabel: 'PR', reason: 'Reading pull requests from GitHub…' }
        : { available: true, shortLabel: 'PR', openPr: firstOpen ? { number: Number(firstOpen.number), state: 'open' } : null }
  const quick = resolveQuickAction(view, busy, pr)
  const menu = buildMenuItems(view, busy, pr)

  const openPulls = () =>
    router.push({
      pathname: '/git/pulls',
      params: { workspace: params.workspace, ...(branch ? { head: branch } : {}), ...(snapshot?.defaultBranch ? { base: snapshot.defaultBranch } : {}) },
    })
  const openCreatePr = () =>
    repository
      ? router.push({
          pathname: '/git/pull-new',
          params: { workspace: params.workspace, owner: repository.owner, repo: repository.repo, ...(branch ? { head: branch } : {}), ...(snapshot?.defaultBranch ? { base: snapshot.defaultBranch } : {}) },
        })
      : openPulls()
  const openBranchPr = () =>
    repository && pr.available && pr.openPr
      ? router.push({ pathname: '/git/pull', params: { workspace: params.workspace, owner: repository.owner, repo: repository.repo, number: String(pr.openPr.number) } })
      : openPulls()

  const afterWrite = (intent: ScmIntent) => {
    setRefresh((value) => value + 1)
    reload()
    if (intent.state === 'refused') setActionError(describeIntent(intent))
    else if (intent.state === 'uncertain') setActionError(describeIntent(intent))
    else setActionError(undefined)
  }

  /** `then` runs only once the host confirmed the write (the "& create PR" step). */
  const runWrite = (operation: 'push' | 'pull', then?: () => void) => {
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
      .then((intent) => {
        afterWrite(intent)
        if (intent.state === 'confirmed') then?.()
      }, (error: unknown) => setActionError(describeError(error)))
  }

  const push = (then?: () => void) => {
    if (!view?.refName) return
    const action = then ? 'create_pr' : 'push'
    if (!requiresDefaultBranchConfirmation(action, view.isDefaultRef)) return runWrite('push', then)
    const copy = resolveDefaultBranchActionDialogCopy({ action, branchName: view.refName, includesCommit: false, shortLabel: pr.shortLabel })
    Alert.alert(copy.title, copy.description, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Create a feature branch', onPress: () => router.push({ pathname: '/git/branches', params: { workspace: params.workspace, create: '1' } }) },
      { text: copy.continueLabel, onPress: () => runWrite('push', then) },
    ])
  }

  const openCommit = (then: 'push' | 'push-pr' | undefined) =>
    router.push({ pathname: '/git/commit', params: { workspace: params.workspace, ...(params.thread ? { thread: params.thread } : {}), ...(then ? { then } : {}) } })

  /** Create PR: push first when the branch has commits the upstream lacks, then open the form. */
  const createPr = () => {
    if (!view) return
    if (view.hasUpstream === false || view.aheadCount === null || view.aheadCount > 0) return push(openCreatePr)
    openCreatePr()
  }

  const runQuick = () => {
    if (quick.kind === 'run_pull') return runWrite('pull')
    if (quick.kind === 'open_pr') return openBranchPr()
    if (quick.kind !== 'run_action') return
    if (quick.action === 'commit') return openCommit(undefined)
    if (quick.action === 'commit_push') return openCommit('push')
    if (quick.action === 'commit_push_pr') return openCommit('push-pr')
    if (quick.action === 'push') return push()
    if (quick.action === 'create_pr') return createPr()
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

          <UnconfirmedIntents
            intents={unresolved}
            host={host}
            schedulerKey={key}
            busy={busy}
            onSettled={afterWrite}
            onError={(message) => setActionError(message)}
          />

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
              const reason = getGitActionDisabledReason({ item, status: view, isBusy: busy, pr, hasOriginRemote: true })
              return (
                <Row
                  key={item.id}
                  title={item.label}
                  detail={reason ?? undefined}
                  wrap
                  onPress={
                    item.disabled || unresolved.length
                      ? undefined
                      : item.id === 'commit'
                        ? () => openCommit(undefined)
                        : item.id === 'push'
                          ? () => push()
                          : item.kind === 'open_pr'
                            ? openBranchPr
                            : createPr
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
            <Row
              title="Pull requests"
              detail={repository ? `${repositoryLabel(repository)} on GitHub` : 'Choose the GitHub repository for this checkout'}
              onPress={openPulls}
            />
          </Section>
        </>
      )}
    </Screen>
  )
}

function counts(ahead: number | null, behind: number | null): string {
  const part = (value: number | null, word: string) => (value === null ? `${word} not reported` : `${value} ${word}`)
  return `${part(ahead, 'ahead')}, ${part(behind, 'behind')}`
}
