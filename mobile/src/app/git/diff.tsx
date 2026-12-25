// SOURCING: expo-router params; react-native FlatList/ScrollView; GitHost changes() and diff() over the
// owner's scm.changes / scm.diff. Pattern from pingdotgg/t3code @ f07f6bc7 apps/mobile/src/features/diffs
// (file list, then one file's unified diff in monospace with added/removed tinting), MIT
// (mobile/THIRD_PARTY_NOTICES.md); the renderer is Theorem's own (no Shiki/WebView).
// A diff longer than the limit is not sent by the owner; the screen says so instead of truncating.
import { useEffect, useState } from 'react'
import { FlatList, ScrollView, StyleSheet, View } from 'react-native'
import { Stack, router, useLocalSearchParams } from 'expo-router'
import type { ScmDiffInput } from '@/features/git/host'
import { targetFor, useAccount, useGit } from '@/features/git/use-git'
import { describeError } from '@/lib/theorem'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Row } from '@/ui/row'
import { Screen, Section } from '@/ui/screen'
import { Text } from '@/ui/text'
import { useTheme } from '@/ui/theme'
import { Unavailable } from '@/ui/unavailable'

const MAX_LINES = 4000

export default function GitDiffScreen() {
  const params = useLocalSearchParams<{ workspace?: string; path?: string }>()
  const account = useAccount()
  const signedIn = account && !('error' in account) ? account : undefined
  const target = signedIn && params.workspace ? targetFor(signedIn, params.workspace) : undefined
  const { load, host, reload } = useGit(target)

  if (!params.workspace) return <Unavailable title="No checkout chosen" reason="Open Git and choose a workspace first." />
  if (load.kind === 'unavailable') return <Unavailable title="Git is not available here" reason={load.reason} />
  if (params.path) return <FileDiff path={params.path} host={host} />

  const snapshot = load.kind === 'ready' ? load.snapshot : undefined
  return (
    <Screen scroll>
      <Stack.Screen options={{ title: 'Changes' }} />
      {load.kind === 'failed' ? <Unavailable title="Could not read the changes" reason={load.reason}><Button label="Try again" onPress={reload} /></Unavailable> : null}
      <Section title={snapshot ? `Working tree against ${snapshot.view.headShort || 'nothing (no commits yet)'}` : 'Working tree'}>
        {!snapshot ? <Row title="Reading…" /> : null}
        {snapshot && snapshot.files.length === 0 ? <Row title="No changes" /> : null}
        {snapshot?.files.map((file) => (
          <Row
            key={file.path}
            prominence="regular"
            title={file.path}
            detail={[file.status, file.binary ? 'binary' : `+${file.additions ?? '?'} −${file.deletions ?? '?'}`, file.original_path ? `from ${file.original_path}` : '']
              .filter(Boolean)
              .join(' · ')}
            onPress={() => router.push({ pathname: '/git/diff', params: { workspace: params.workspace, path: file.path } })}
          />
        ))}
      </Section>
    </Screen>
  )
}

function FileDiff({ path, host }: { path: string; host: ReturnType<typeof useGit>['host'] }) {
  const { palette } = useTheme()
  const [diff, setDiff] = useState<{ kind: 'loading' } | { kind: 'failed'; reason: string } | { kind: 'ready'; diff: ScmDiffInput }>({ kind: 'loading' })
  useEffect(() => {
    if (!host) return
    let live = true
    host.diff({ path, maxLines: MAX_LINES }).then(
      (result) => live && setDiff({ kind: 'ready', diff: result }),
      (error: unknown) => live && setDiff({ kind: 'failed', reason: describeError(error) }),
    )
    return () => {
      live = false
    }
  }, [host, path])

  const lines = diff.kind === 'ready' ? diff.diff.diff.split('\n') : []
  return (
    <View style={[styles.fill, { backgroundColor: palette.neutral }]}>
      <Stack.Screen options={{ title: path.split('/').pop() ?? path }} />
      {diff.kind === 'loading' ? <Text style={styles.pad} tone="muted">Reading the diff…</Text> : null}
      {diff.kind === 'failed' ? <Unavailable title="Could not read the diff" reason={diff.reason} /> : null}
      {diff.kind === 'ready' && diff.diff.too_large ? (
        <Unavailable title="Too long to show" reason={`This diff has ${diff.diff.lines} lines; the phone asks for at most ${MAX_LINES}.`} />
      ) : null}
      {diff.kind === 'ready' && !diff.diff.too_large && lines.join('').length === 0 ? (
        <Unavailable title="No textual changes" reason="The host reports no line changes for this file (it may be binary, renamed, or only a mode change)." />
      ) : null}
      {diff.kind === 'ready' && !diff.diff.too_large ? (
        <ScrollView horizontal contentContainerStyle={styles.horizontal}>
          <FlatList
            data={lines}
            keyExtractor={(_, index) => String(index)}
            initialNumToRender={80}
            renderItem={({ item }) => {
              const tone = item.startsWith('+') && !item.startsWith('+++') ? 'added' : item.startsWith('-') && !item.startsWith('---') ? 'removed' : item.startsWith('@@') ? 'hunk' : 'context'
              return (
                <Text
                  variant="code"
                  selectable
                  accessibilityLabel={tone === 'added' ? `Added: ${item.slice(1)}` : tone === 'removed' ? `Removed: ${item.slice(1)}` : item}
                  style={[
                    styles.line,
                    tone === 'added' && { backgroundColor: palette.successContainer },
                    tone === 'removed' && { backgroundColor: palette.errorContainer },
                    tone === 'hunk' && { color: palette.inkMuted },
                  ]}
                >
                  {item || ' '}
                </Text>
              )
            }}
          />
        </ScrollView>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pad: { padding: space.lg },
  horizontal: { minWidth: '100%' },
  line: { paddingHorizontal: space.md },
})
