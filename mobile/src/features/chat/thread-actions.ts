// SOURCING: @theoremharness/sdk chat.threads (update, delete, restore, list with includeArchived /
// includeDeleted) and chat.sidebar (setLater, wakeThread, seeThread, markThread where the SDK has it),
// through mutate() with a key per intent and revision (thread-organization.ts organizeKey).
//
// Organization goes to the owner online only. Nothing is queued: a refused or unanswered request
// is explained (describeOrganizeError) and the list reloads, so the person sees the owner's state.
import { mutate, theorem, type Theorem } from '@/lib/theorem'
import { type LaterCondition, type ThreadFacts, type ThreadOrganizeCapabilities, organizeKey } from './thread-organization'

const ifMatch = (revision: number) => `"${revision}"`

type Sidebar = ReturnType<typeof theorem>['chat']['sidebar'] & {
  markThread?: (request: Record<string, unknown>) => Promise<unknown>
}
const sidebar = () => theorem().chat.sidebar as Sidebar

/** What this authority's SDK can organize. Marks (pin, unread) arrive with SDK alpha.18. */
export function organizeCapabilities(): ThreadOrganizeCapabilities {
  return { marks: typeof sidebar().markThread === 'function', later: typeof sidebar().setLater === 'function' }
}

export function factsOf(thread: Theorem.Thread, entry?: Partial<Theorem.ChatThreadEntry> & { pinnedAtMs?: number; unread?: boolean }): ThreadFacts {
  return {
    threadId: thread.threadId,
    state: thread.status === 'deleted' ? 'deleted' : thread.status === 'archived' ? 'archived' : 'regular',
    revision: thread.revision,
    activeRunId: thread.activeRunId,
    pinned: entry?.pinnedAtMs !== undefined && entry.pinnedAtMs !== null,
    unread: entry?.unread === true,
    snoozed: entry?.later !== undefined && entry.later !== null,
    deletedAtMs: thread.deletedAtMs ?? null,
  }
}

export const renameThread = (facts: ThreadFacts, title: string) =>
  mutate(organizeKey(facts, 'rename', title), (headers) =>
    theorem().chat.threads.update({ threadId: facts.threadId, 'If-Match': ifMatch(facts.revision), title, ...headers }),
  )

/** The owner refuses archiving a thread with a run in progress (409 chat_thread_run_active) and never stops it. */
export const setArchived = (facts: ThreadFacts, archived: boolean) =>
  mutate(organizeKey(facts, archived ? 'archive' : 'unarchive'), (headers) =>
    theorem().chat.threads.update({ threadId: facts.threadId, 'If-Match': ifMatch(facts.revision), archived, ...headers }),
  )

export const deleteThread = (facts: ThreadFacts) =>
  mutate(organizeKey(facts, 'delete'), (headers) =>
    theorem().chat.threads.delete({ threadId: facts.threadId, 'If-Match': ifMatch(facts.revision), ...headers }),
  )

export const restoreThread = (facts: ThreadFacts) =>
  mutate(organizeKey(facts, 'restore'), (headers) =>
    theorem().chat.threads.restore({ threadId: facts.threadId, 'If-Match': ifMatch(facts.revision), ...headers }),
  )

export const snoozeThread = (facts: ThreadFacts, condition: LaterCondition) =>
  mutate(organizeKey(facts, 'snooze', JSON.stringify(condition)), (headers) =>
    theorem().chat.sidebar.setLater({ threadId: facts.threadId, condition: condition as never, ...headers }),
  )

export const wakeThread = (facts: ThreadFacts) =>
  mutate(organizeKey(facts, 'wake'), (headers) => theorem().chat.sidebar.wakeThread({ threadId: facts.threadId, ...headers }))

export function markThread(facts: ThreadFacts, marks: { pinned?: boolean; unread?: boolean }) {
  const mark = sidebar().markThread
  if (!mark) return Promise.reject(new Error('This version of Theorem cannot pin or mark conversations yet.'))
  const action = marks.pinned !== undefined ? (marks.pinned ? 'pin' : 'unpin') : marks.unread ? 'mark-unread' : 'mark-read'
  return mutate(organizeKey(facts, action), (headers) => mark.call(sidebar(), { threadId: facts.threadId, ...marks, ...headers }))
}

/** Archived and recently deleted conversations of a project, for restore. */
export async function loadArchived(projectId: string): Promise<Theorem.Thread[]> {
  const page = await theorem().chat.threads.list({ projectId, includeArchived: true, includeDeleted: true, limit: 100 })
  return page.items.filter((thread) => thread.status !== 'regular')
}
