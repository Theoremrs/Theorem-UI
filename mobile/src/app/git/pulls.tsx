// SOURCING: expo-router params; react-native TextInput; host.ts pullRequests().list over Theorem's
// /api/work/v1/repos/{owner}/{repo}/pulls (the GitHub token kept on the server); pr-repository.ts.
// Pattern from pingdotgg/t3code @ f07f6bc7 apps/mobile/src/features/pull-requests/PullRequestsScreen.tsx
// (a native list with an open/closed filter, paged, each row opening the pull request), MIT
// (mobile/THIRD_PARTY_NOTICES.md); no upstream code is copied. Departures (IMPORT-MANIFEST.md): the
// repository is the person's explicit choice, because a workspace carries no repository identity; a
// list GitHub cannot give says why instead of showing an empty one.
import type { Theorem } from '@theoremharness/sdk'
import { useEffect, useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import { Stack, router, useLocalSearchParams } from 'expo-router'
import { describePullRequestError, pullRequests } from '@/features/git/host'
import { usePrRepository } from '@/features/git/pr-repository'
import { parseRepository, repositoryLabel } from '@/features/git/pr-wire'
import { useAccount } from '@/features/git/use-git'
import { useRequest } from '@/lib/use-request'
import { radius, space, touchTarget } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Row } from '@/ui/row'
import { Screen, Section } from '@/ui/screen'
import { Text } from '@/ui/text'
import { useTheme } from '@/ui/theme'
import { Unavailable } from '@/ui/unavailable'

type ListState = 'open' | 'closed'

export default function PullRequestsScreen() {
  const params = useLocalSearchParams<{ workspace?: string; thread?: string; head?: string; base?: string }>()
  const { palette } = useTheme()
  const account = useAccount()
  const signedIn = account && !('error' in account) ? account : undefined
  const [repository, chooseRepository] = usePrRepository(signedIn, params.workspace)
  const [editing, setEditing] = useState(false)
  const [typed, setTyped] = useState('')
  const [state, setState] = useState<ListState>('open')

  const typedRepository = parseRepository(typed)
  const label = repository ? repositoryLabel(repository) : undefined

  const firstPage = useRequest(
    () => (repository ? pullRequests().list({ owner: repository.owner, repo: repository.repo, state, limit: 30 }) : Promise.resolve(undefined)),
    [label, state],
  )
  const [more, setMore] = useState<{ items: Theorem.PullRequest[]; next?: string; error?: string }>({ items: [] })
  useEffect(() => setMore({ items: [] }), [label, state, firstPage.status === 'ready' ? firstPage.data : undefined])
  const next = more.items.length ? more.next : firstPage.status === 'ready' ? firstPage.data?.nextCursor : undefined
  const items = [...(firstPage.data?.pullRequests ?? []), ...more.items]

  const loadMore = () => {
    if (!repository || !next) return
    pullRequests()
      .list({ owner: repository.owner, repo: repository.repo, state, cursor: next, limit: 30 })
      .then(
        (page) => setMore((current) => ({ items: [...current.items, ...page.pullRequests], next: page.nextCursor })),
        (error: unknown) => setMore((current) => ({ ...current, error: describePullRequestError(error) })),
      )
  }

  const saveRepository = () => {
    if (!typedRepository) return
    chooseRepository(typedRepository)
    setEditing(false)
  }

  if (!params.workspace) return <Unavailable title="No checkout chosen" reason="Open Git and choose a workspace first." />
  const choosing = !repository || editing

  return (
    <Screen scroll>
      <Stack.Screen options={{ title: 'Pull requests' }} />
      {account && 'error' in account ? <Unavailable title="Not signed in" reason={account.error} /> : null}

      <Section title="Repository">
        {repository && !editing ? (
          <Row
            title={repositoryLabel(repository)}
            detail="On GitHub. Change it if this checkout's pull requests live elsewhere."
            wrap
            onPress={() => {
              setTyped(repositoryLabel(repository))
              setEditing(true)
            }}
            accessibilityHint="Changes the GitHub repository for this checkout"
          />
        ) : null}
        {choosing ? (
          <View style={styles.pad}>
            <Text tone="muted">
              Name the GitHub repository this checkout&apos;s pull requests live in. Theorem does not know it from the workspace, so it is never guessed.
            </Text>
            <TextInput
              value={typed}
              onChangeText={setTyped}
              placeholder="owner/name"
              placeholderTextColor={palette.inkMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="done"
              onSubmitEditing={saveRepository}
              accessibilityLabel="GitHub repository, as owner slash name"
              style={[styles.field, { color: palette.ink, borderColor: palette.lineControl, backgroundColor: palette.raised }]}
            />
            {typed && !typedRepository ? <Text tone="error">That does not name one GitHub repository. Use owner/name.</Text> : null}
            <View style={styles.buttons}>
              <Button variant="primary" label="Use this repository" disabled={!typedRepository} onPress={saveRepository} />
              {editing ? <Button variant="quiet" label="Cancel" onPress={() => setEditing(false)} /> : null}
            </View>
          </View>
        ) : null}
      </Section>

      {repository && !editing ? (
        <>
          <View style={[styles.pad, styles.buttons]}>
            <Button
              variant="primary"
              label="Open a pull request"
              onPress={() =>
                router.push({
                  pathname: '/git/pull-new',
                  params: { workspace: params.workspace, owner: repository.owner, repo: repository.repo, ...(params.head ? { head: params.head } : {}), ...(params.base ? { base: params.base } : {}) },
                })
              }
            />
          </View>

          <Section title={state === 'open' ? 'Open' : 'Closed'}>
            <View style={[styles.buttons, styles.filter]}>
              <Button label="Open" variant={state === 'open' ? 'secondary' : 'quiet'} onPress={() => setState('open')} accessibilityState={{ selected: state === 'open' }} />
              <Button label="Closed" variant={state === 'closed' ? 'secondary' : 'quiet'} onPress={() => setState('closed')} accessibilityState={{ selected: state === 'closed' }} />
            </View>
            {firstPage.status === 'loading' && !items.length ? <Row title="Reading pull requests from GitHub…" /> : null}
            {firstPage.status === 'failed' ? (
              <Row wrap title="Could not read pull requests" detail={describePullRequestError(firstPage.error)} detailTone="error" onPress={firstPage.reload} />
            ) : null}
            {firstPage.status === 'ready' && !items.length ? <Row title={state === 'open' ? 'No open pull requests' : 'No closed pull requests'} /> : null}
            {items.map((pr) => (
              <Row
                key={String(pr.number)}
                title={`#${String(pr.number)} ${pr.title}`}
                prominence="regular"
                detail={[`${pr.head.branch} → ${pr.base.branch}`, pr.draft ? 'draft' : '', pr.merged ? 'merged' : ''].filter(Boolean).join(' · ')}
                onPress={() =>
                  router.push({ pathname: '/git/pull', params: { workspace: params.workspace, owner: repository.owner, repo: repository.repo, number: String(pr.number) } })
                }
                accessibilityHint="Shows this pull request"
              />
            ))}
            {more.error ? <Row wrap title="Could not read more" detail={more.error} detailTone="error" onPress={loadMore} /> : null}
            {next ? <Row title="Show more" onPress={loadMore} /> : null}
          </Section>
        </>
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  pad: { padding: space.md, gap: space.sm },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  filter: { paddingHorizontal: space.md, paddingTop: space.sm },
  field: { minHeight: touchTarget, paddingHorizontal: space.md, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth },
})
