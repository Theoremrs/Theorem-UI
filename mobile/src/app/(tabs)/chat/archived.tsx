// SOURCING: chat.threads.list({includeArchived, includeDeleted}) through thread-actions.ts; restore and
// unarchive through the same owner calls as the row menu. Purpose follows pingdotgg/t3code @ f07f6bc7
// apps/mobile/src/features/archive/ArchivedThreadsScreen.tsx (MIT), with Theorem's 30-day retention.
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { Alert } from 'react-native'
import { factsOf, loadArchived, restoreThread, setArchived } from '@/features/chat/thread-actions'
import { DELETED_RETENTION_DAYS, describeOrganizeError } from '@/features/chat/thread-organization'
import { threadTitle } from '@/features/chat/threads'
import { describeError } from '@/lib/theorem'
import { useRequest } from '@/lib/use-request'
import { fullTime } from '@/lib/time'
import { Row } from '@/ui/row'
import { Screen, Section } from '@/ui/screen'
import { Unavailable } from '@/ui/unavailable'

const DAY_MS = 24 * 60 * 60 * 1000

export default function ArchivedScreen() {
  const { project } = useLocalSearchParams<{ project?: string }>()
  const list = useRequest(() => (project ? loadArchived(project) : Promise.resolve([])), [project])
  if (!project) return <Unavailable title="No project chosen" reason="Open Conversations and choose a project first." />
  const threads = list.status === 'ready' ? list.data : (list.data ?? [])
  const archived = threads.filter((thread) => thread.status === 'archived')
  const deleted = threads.filter((thread) => thread.status === 'deleted')

  const attempt = (label: string, action: 'restore' | 'unarchive', request: () => Promise<unknown>) =>
    request().then(list.reload, (error: unknown) => {
      list.reload()
      Alert.alert(`${label} not applied`, describeOrganizeError(error, action))
    })

  return (
    <Screen scroll>
      <Stack.Screen options={{ title: 'Archived and deleted' }} />
      {list.status === 'failed' ? <Unavailable title="Could not load" reason={describeError(list.error)} /> : null}
      <Section title="Archived">
        {archived.length === 0 ? <Row title={list.status === 'loading' ? 'Loading…' : 'None'} /> : null}
        {archived.map((thread) => (
          <Row
            key={thread.threadId}
            prominence="regular"
            title={threadTitle(thread)}
            detail="Tap to unarchive"
            onPress={() => attempt('Unarchive', 'unarchive', () => setArchived(factsOf(thread), false))}
            onLongPress={() => router.dismissTo({ pathname: '/chat', params: { thread: thread.threadId } })}
          />
        ))}
      </Section>
      <Section title={`Recently deleted (restorable for ${DELETED_RETENTION_DAYS} days)`}>
        {deleted.length === 0 ? <Row title={list.status === 'loading' ? 'Loading…' : 'None'} /> : null}
        {deleted.map((thread) => {
          const left = thread.deletedAtMs ? Math.max(0, DELETED_RETENTION_DAYS - Math.floor((Date.now() - thread.deletedAtMs) / DAY_MS)) : undefined
          return (
            <Row
              key={thread.threadId}
              prominence="regular"
              title={threadTitle(thread)}
              detail={left === undefined ? 'Tap to restore' : `Tap to restore · about ${left} ${left === 1 ? 'day' : 'days'} left`}
              meta={thread.deletedAtMs ? `Deleted ${fullTime(thread.deletedAtMs)}` : undefined}
              onPress={() => attempt('Restore', 'restore', () => restoreThread(factsOf(thread)))}
            />
          )
        })}
      </Section>
    </Screen>
  )
}
