// SOURCING: react-native ActionSheetIOS and Alert (prompt for rename); chat.sidebar.get for the thread's
// current marks; thread-actions.ts for the owner calls. Menu shape follows pingdotgg/t3code @ f07f6bc7
// threadListV2 layoutThreadListV2RowMenuActions (direct actions, pin, then the rest), MIT.
import { ActionSheetIOS, Alert } from 'react-native'
import { router } from 'expo-router'
import { theorem, type Theorem } from '@/lib/theorem'
import {
  deleteThread,
  factsOf,
  markThread,
  organizeCapabilities,
  renameThread,
  restoreThread,
  setArchived,
  snoozeThread,
  wakeThread,
} from './thread-actions'
import {
  DELETE_CONFIRMATION,
  type ThreadFacts,
  type ThreadOrganizeAction,
  describeOrganizeError,
  resolveSnoozePresets,
  resolveThreadTitleRename,
  threadActions,
} from './thread-organization'

const LABELS: Record<ThreadOrganizeAction, string> = {
  rename: 'Rename',
  archive: 'Archive',
  unarchive: 'Unarchive',
  delete: 'Delete',
  restore: 'Restore',
  pin: 'Pin',
  unpin: 'Unpin',
  'mark-unread': 'Mark as unread',
  'mark-read': 'Mark as read',
  snooze: 'Snooze…',
  wake: 'Wake now',
}

async function currentEntry(threadId: string) {
  try {
    const organization = await theorem().chat.sidebar.get()
    return organization.threads.find((entry) => entry.threadId === threadId)
  } catch {
    // Without the sidebar the menu still offers what the thread record alone supports.
    return undefined
  }
}

/** Long-press menu for a conversation row. `onChanged` reloads the list after every attempt. */
export async function organizeThread(thread: Theorem.Thread, options: { title: string; details: string; onChanged: () => void }) {
  const facts = factsOf(thread, await currentEntry(thread.threadId))
  const actions = threadActions(facts, organizeCapabilities())
  // Two fixed rows lead: details, and this conversation's response settings (style, effort, detail).
  const LEAD = 2
  const labels = ['Details', 'Response settings', ...actions.map((entry) => LABELS[entry.action]), 'Cancel']
  const blocked = actions.find((entry) => !entry.enabled)
  ActionSheetIOS.showActionSheetWithOptions(
    {
      title: options.title,
      ...(blocked?.reason ? { message: blocked.reason } : {}),
      options: labels,
      cancelButtonIndex: labels.length - 1,
      ...(actions.some((entry) => entry.action === 'delete')
        ? { destructiveButtonIndex: actions.findIndex((entry) => entry.action === 'delete') + LEAD }
        : {}),
      disabledButtonIndices: actions.flatMap((entry, index) => (entry.enabled ? [] : [index + LEAD])),
    },
    (index) => {
      if (index === 0) return Alert.alert(options.title, options.details)
      if (index === 1)
        return router.push({ pathname: '/settings/responses', params: { thread: thread.threadId, project: thread.projectId } })
      const chosen = actions[index - LEAD]
      if (chosen?.enabled) run(chosen.action, facts, options)
    },
  )
}

function attempt(action: ThreadOrganizeAction, request: () => Promise<unknown>, onChanged: () => void) {
  request().then(onChanged, (error: unknown) => {
    onChanged()
    Alert.alert(`${LABELS[action].replace('…', '')} not applied`, describeOrganizeError(error, action))
  })
}

function run(action: ThreadOrganizeAction, facts: ThreadFacts, options: { title: string; onChanged: () => void }) {
  const { onChanged } = options
  switch (action) {
    case 'rename':
      return Alert.prompt(
        'Rename conversation',
        undefined,
        (text) => {
          const resolution = resolveThreadTitleRename({ title: text, originalTitle: options.title })
          if (resolution.action === 'reject-empty') return Alert.alert('A conversation needs a name.')
          if (resolution.action === 'rename') attempt('rename', () => renameThread(facts, resolution.title), onChanged)
        },
        'plain-text',
        options.title,
      )
    case 'archive':
    case 'unarchive':
      return attempt(action, () => setArchived(facts, action === 'archive'), onChanged)
    case 'delete':
      return Alert.alert(DELETE_CONFIRMATION.title, DELETE_CONFIRMATION.message, [
        { text: 'Cancel', style: 'cancel' },
        { text: DELETE_CONFIRMATION.confirm, style: 'destructive', onPress: () => attempt('delete', () => deleteThread(facts), onChanged) },
      ])
    case 'restore':
      return attempt('restore', () => restoreThread(facts), onChanged)
    case 'pin':
    case 'unpin':
      return attempt(action, () => markThread(facts, { pinned: action === 'pin' }), onChanged)
    case 'mark-unread':
    case 'mark-read':
      return attempt(action, () => markThread(facts, { unread: action === 'mark-unread' }), onChanged)
    case 'wake':
      return attempt('wake', () => wakeThread(facts), onChanged)
    case 'snooze': {
      const presets = resolveSnoozePresets(new Date(), { threadId: facts.threadId, runActive: !!facts.activeRunId })
      const labels = [...presets.map((preset) => (preset.whenLabel ? `${preset.label} · ${preset.whenLabel}` : preset.label)), 'Cancel']
      return ActionSheetIOS.showActionSheetWithOptions(
        { title: 'Snooze until', options: labels, cancelButtonIndex: labels.length - 1 },
        (index) => {
          const preset = presets[index]
          if (preset) attempt('snooze', () => snoozeThread(facts, preset.condition), onChanged)
        },
      )
    }
  }
}
