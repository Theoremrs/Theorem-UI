// SOURCING: @tanstack/react-query over the @theoremharness/sdk client (chat.sidebar and chat.librarian for the routes in docs/plans/thread-organization-and-review.md; projects.list and threads.list for a Theorem that predates those routes). The membership and Librarian rules are translated from mikecann/threadbear@78b77e1 (MIT, Mike Cann); Theorem enforces them, this only reads and asks.
import {
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useMemo } from 'react'
import { useShell } from '@/components/shell/shell-state'
import { documentThreadIds } from '@/lib/documents/ask-store'
import { mutate, mutateProject, mutateThread, theorem } from './client'
import type { Theorem } from './client'
import { isNotServed } from './passthrough'
import { useSeenThreads } from './seen-threads'

export type Actor = 'user' | 'agent' | 'librarian'

export type Membership = {
  projectId: string
  by: Actor
  pinned: boolean
  why: string
  atMs: number
  /** Comes from homeProjectId rather than a stored record. */
  implicit?: boolean
}

export type AttentionReason =
  | {
      kind: 'review'
      reviewId: string
      title: string
      optionCount: number
      atMs: number
    }
  | {
      kind: 'approval'
      runId: string
      approvalId: string
      toolName: string
      atMs: number
    }
  | { kind: 'failed'; runId: string; atMs: number }
  | { kind: 'pending_turn'; messageId: string; atMs: number }

export type Attention = {
  /** Non-empty puts the thread in Attention Worthy. */
  reasons: AttentionReason[]
  /** A run is active on the authority. Puts the thread in Running. */
  running: boolean
  runId?: string
}

export type LaterCondition =
  | { kind: 'time'; atMs: number }
  | { kind: 'thread'; threadId: string; event: 'run_ended' }

export type Later = {
  condition: LaterCondition
  note?: string
  setAtMs: number
  by: Actor
}

/** The Librarian's word on what a thread or project is about, shown as its icon. */
export type Glyph =
  | 'layout'
  | 'code'
  | 'stack'
  | 'graph'
  | 'doc'
  | 'data'
  | 'image'
  | 'terminal'
  | 'bug'
  | 'research'
  | 'map'
  | 'chat'
  | 'todo'

export type ThreadEntry = {
  threadId: string
  title: string
  glyph?: Glyph
  homeProjectId: string
  revision: number
  createdAtMs: number
  lastMessageAtMs?: number
  origin?: Theorem.ThreadOrigin
  memberships: Membership[]
  summary?: { text: string; atMs: number; by: Actor }
  attention: Attention
  later?: Later
  /**
   * Theorem's word that a reply landed after the owner last looked, or that
   * they marked it unread. Only the organization route says it; a Theorem
   * without that route leaves this out.
   */
  unread?: boolean
}

export type ProjectEntry = {
  projectId: string
  title: string
  glyph?: Glyph
  isInbox: boolean
  createdBy: Actor
  threadCount: number
  outputCount: number
  state?: { text: string; atMs: number; by: Actor }
  brief: boolean
}

export type OrganizeEvent = {
  eventId: string
  atMs: number
  actor: Actor
  kind:
    | 'joined'
    | 'left'
    | 'project_created'
    | 'state_updated'
    | 'thread_summarized'
    | 'set_later'
    | 'woke'
    | 'undone'
  threadId?: string
  threadTitle?: string
  projectId?: string
  projectTitle?: string
  text: string
  why: string
  trigger?:
    | 'first_message'
    | 'turn_completed'
    | 'moved'
    | 'new_repo'
    | 'catch_up'
    | 'placement'
  evidence?: { messageIds: string[]; inputChars: number; model?: string }
  reversible: boolean
  undoneByEventId?: string
}

export type LibrarianStatus = {
  state: 'idle' | 'working' | 'paused' | 'off'
  paused: boolean
  offReason?: string
  jobs: {
    membership: { enabled: boolean; model?: string }
    summary: { enabled: boolean; model?: string }
  }
  queued: number
  /** Newest first, at most 20. */
  recent: OrganizeEvent[]
}

export type Organization = {
  schema: 'theorem-organization/1'
  projects: ProjectEntry[]
  threads: ThreadEntry[]
  librarian: LibrarianStatus
}

export type ProjectOutput = {
  outputId: string
  kind: 'app' | 'artifact' | 'upload' | 'review'
  title: string
  threadId: string
  artifactId?: string
  revision?: unknown
  revisionCount: number
  updatedAtMs: number
  documentId?: string
  uploadId?: string
  reviewId?: string
  /** Card facts (Theorem's cabinet catalog); absent from an older Theorem. */
  category?: OutputCategory
  mediaType?: string
  artifactKind?: string
  digest?: string
  byteLen?: number
  description?: {
    text: string
    provenance: 'authored' | 'metadata' | 'derived'
  }
}

export type OutputCategory =
  | 'document'
  | 'image'
  | 'app'
  | 'code'
  | 'diagram'
  | 'chart'
  | 'review'
  | 'other'

/** One page of a project's outputs: an exact total of what matched, and where to go on. */
export type ProjectOutputPage = {
  items: ProjectOutput[]
  total: number
  nextCursor?: string
}

/** What the cabinet asks of the outputs route; the authority filters and counts (§3.3). */
export type OutputsFilter = { q?: string; category?: OutputCategory }

/** What the sidebar reads: the organization, and whether this Theorem serves the routes that change it. */
export type OrganizationRead = Organization & {
  served: boolean
  /**
   * Every project and thread the person has was read. The organization route
   * reads them all; the fallback for an older Theorem reads one page of each
   * and says whether more were left, so nothing is taken as deleted only
   * because it was not on the page.
   */
  complete: boolean
}

/**
 * The SDK answers with the server's JSON as sent, and its response types lag
 * this module's own wire types; these are the casts at that boundary.
 */
const wire = <T>(response: unknown) => response as T

export const organizationKey = ['theorem', 'organization'] as const
const outputsKey = (projectId: string) =>
  ['theorem', 'project-outputs', projectId] as const
const historyKey = (filter: object) =>
  ['theorem', 'librarian-history', filter] as const

const byTitle = (a: { title: string }, b: { title: string }) =>
  a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })

/** Theorem's rule for the tenant's default home: marked `inbox`, else the oldest. */
export const inboxOf = (projects: readonly Theorem.Project[]) =>
  projects.find((p) => p.provenance === 'inbox') ??
  [...projects].sort((a, b) => a.createdAtMs - b.createdAtMs)[0]

/**
 * The same shape from the routes every Theorem serves, for one that predates
 * the organization routes: home projects, run state and failures are real and
 * nothing else exists to show.
 */
export function organizationFromThreads(
  projects: Theorem.Project[],
  threads: Theorem.Thread[],
  complete = true,
): OrganizationRead {
  const inbox = inboxOf(projects)
  const entries = threads
    .filter((thread) => thread.status === 'regular')
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .map((thread): ThreadEntry => {
      const atMs = thread.lastRun?.endedAtMs ?? thread.updatedAtMs
      const failed = thread.lastRun?.outcome === 'failed' && !thread.activeRunId
      return {
        threadId: thread.threadId,
        title: thread.title,
        homeProjectId: thread.projectId,
        revision: thread.revision,
        createdAtMs: thread.createdAtMs,
        lastMessageAtMs: thread.lastMessageAtMs,
        origin: thread.origin,
        memberships:
          thread.projectId === inbox?.projectId
            ? []
            : [
                {
                  projectId: thread.projectId,
                  by: 'user',
                  pinned: false,
                  why: '',
                  atMs: thread.createdAtMs,
                  implicit: true,
                },
              ],
        attention: {
          reasons: failed
            ? [{ kind: 'failed', runId: thread.lastRun?.runId ?? '', atMs }]
            : [],
          running: Boolean(thread.activeRunId),
          runId: thread.activeRunId ?? undefined,
        },
      }
    })
  return {
    schema: 'theorem-organization/1',
    served: false,
    complete,
    projects: projects
      .map((project): ProjectEntry => ({
        projectId: project.projectId,
        title: project.title,
        isInbox: project.projectId === inbox?.projectId,
        createdBy: 'user',
        threadCount: entries.filter((entry) =>
          entry.memberships.some((m) => m.projectId === project.projectId),
        ).length,
        outputCount: 0,
        brief: Boolean(project.instructions.trim()),
      }))
      .sort(byTitle),
    threads: entries,
    librarian: {
      state: 'off',
      paused: false,
      jobs: {
        membership: { enabled: false },
        summary: { enabled: false },
      },
      queued: 0,
      recent: [],
    },
  }
}

export async function readOrganization(): Promise<OrganizationRead> {
  try {
    const organization = wire<Organization>(await theorem().chat.sidebar.get())
    return { ...organization, served: true, complete: true }
  } catch (error) {
    if (!isNotServed(error)) throw error
  }
  const client = theorem()
  const listed = await client.chat.projects.list({ limit: 100 })
  const projects = listed.items
  const pages = await Promise.all(
    projects.map((project) =>
      client.chat.threads.list({ projectId: project.projectId, limit: 100 }),
    ),
  )
  return organizationFromThreads(
    projects,
    pages.flatMap((page) => page.items),
    !listed.nextCursor && pages.every((page) => !page.nextCursor),
  )
}

export const organizationQuery = () =>
  queryOptions({
    queryKey: organizationKey,
    queryFn: readOrganization,
    staleTime: 2_000,
    // A run or a Librarian look ends on the server without telling this tab.
    refetchInterval: (query) => {
      const data = query.state.data
      const busy =
        data?.librarian.state === 'working' ||
        data?.threads.some((thread) => thread.attention.running)
      return busy ? 4_000 : 15_000
    },
  })

export const useOrganization = () => useQuery(organizationQuery())

/** The organization's views for this tab, leaving out the threads that belong to a terminal or a document. */
export function useOrganizedViews() {
  const { data } = useOrganization()
  const terminalThreads = useShell((state) => state.terminalThreadIds)
  const projectOrder = useShell((state) => state.projectOrder)
  return useMemo(
    () =>
      organizedViews(
        data ?? { projects: [], threads: [] },
        new Set([...terminalThreads, ...documentThreadIds()]),
        projectOrder,
      ),
    [data, terminalThreads, projectOrder],
  )
}

export type OrganizedViews = {
  attention: ThreadEntry[]
  running: ThreadEntry[]
  later: ThreadEntry[]
  projects: Array<{ project: ProjectEntry; threads: ThreadEntry[] }>
  unsorted: ThreadEntry[]
  byId: ReadonlyMap<string, ThreadEntry>
  /** Sessions that others were forked from. */
  forkedFrom: ReadonlySet<string>
}

/**
 * The quick views and the tree: every view reads the same threads, and sorting
 * is by title and creation time, so a badge changing never moves a row.
 * `apart` holds threads that live elsewhere (the agent terminal's, a note's).
 * `order` is the projects as the person arranged them; ones it does not name
 * follow, as Theorem lists them.
 */
export function organizedViews(
  organization: Pick<Organization, 'projects' | 'threads'>,
  apart: ReadonlySet<string> = new Set(),
  order: readonly string[] = [],
): OrganizedViews {
  const threads = organization.threads.filter((t) => !apart.has(t.threadId))
  const place = new Map(order.map((projectId, index) => [projectId, index]))
  const placeOf = (project: ProjectEntry) =>
    place.get(project.projectId) ?? order.length
  return {
    attention: threads.filter((t) => t.attention.reasons.length > 0),
    running: threads.filter((t) => t.attention.running),
    later: threads.filter((t) => t.later),
    projects: organization.projects
      .filter((project) => !project.isInbox)
      .sort((a, b) => placeOf(a) - placeOf(b))
      .map((project) => ({
        project,
        threads: threads.filter((thread) =>
          thread.memberships.some((m) => m.projectId === project.projectId),
        ),
      })),
    unsorted: threads.filter((thread) => thread.memberships.length === 0),
    byId: new Map(threads.map((thread) => [thread.threadId, thread])),
    forkedFrom: new Set(
      organization.threads.flatMap((thread) =>
        thread.origin?.kind === 'forked' ? [thread.origin.threadId] : [],
      ),
    ),
  }
}

/** When a session last moved: its last message, else when it began. */
export const lastMoved = (thread: ThreadEntry) =>
  thread.lastMessageAtMs ?? thread.createdAtMs

export type SessionLists = {
  /** Projects the user made, each with its sessions, in the organization's order. */
  sections: Array<{ project: ProjectEntry; threads: ThreadEntry[] }>
  /** Every session in none of those sections, newest first. */
  recent: ThreadEntry[]
  /** Sessions waiting on a person's review or approval, newest first. */
  review: ThreadEntry[]
  /** Where each session's highlight sits: its primary section if the user made it, its first such section, else `recent`. */
  home: ReadonlyMap<string, string>
}

/**
 * The IDE's sidebar over the same views: the sections the user made, and the
 * rest as Recent. Sections keep the tree's stable order; Recent is by when a
 * session last moved, since that is what it lists.
 */
export function sessionLists(views: OrganizedViews): SessionLists {
  const sections = views.projects.filter(
    ({ project }) => project.createdBy === 'user',
  )
  const inSection = new Set(sections.map(({ project }) => project.projectId))
  const threads = [...views.byId.values()]
  const home = new Map<string, string>()
  for (const thread of threads) {
    const placed = thread.memberships
      .map((m) => m.projectId)
      .filter((projectId) => inSection.has(projectId))
    const primary = primaryProjectId(thread)
    home.set(
      thread.threadId,
      placed.includes(primary) ? primary : (placed[0] ?? 'recent'),
    )
  }
  const newestFirst = (a: ThreadEntry, b: ThreadEntry) =>
    lastMoved(b) - lastMoved(a)
  return {
    sections,
    recent: threads
      .filter((thread) => home.get(thread.threadId) === 'recent')
      .sort(newestFirst),
    review: threads
      .filter((thread) =>
        thread.attention.reasons.some(
          (reason) => reason.kind === 'review' || reason.kind === 'approval',
        ),
      )
      .sort(newestFirst),
    home,
  }
}

/**
 * The project a thread is shown as belonging to: one a person or agent placed
 * it in first, then the oldest membership, then its home.
 */
export function primaryProjectId(thread: ThreadEntry) {
  const [first] = [...thread.memberships].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || a.atMs - b.atMs,
  )
  return first?.projectId ?? thread.homeProjectId
}

/**
 * The project a thread opens under: the one asked for when the thread is
 * placed there (its row under that project was the one picked), else its
 * primary one.
 */
export function projectToOpenIn(thread: ThreadEntry, asked?: string) {
  const placed =
    asked !== undefined &&
    (thread.homeProjectId === asked ||
      thread.memberships.some(({ projectId }) => projectId === asked))
  return placed ? asked : primaryProjectId(thread)
}

/**
 * The session a thread was created from, when that creation nests it in
 * navigation. Only an explicit new-session fork does: a continuation keeps its
 * source as a provenance reference and stands at the top level, and edits,
 * regenerations and other conversation branches never become sessions at all.
 * (An explicit child-session origin joins this once Theorem records one.)
 */
export const nestingSource = (thread: ThreadEntry) =>
  thread.origin?.kind === 'forked' ? thread.origin.threadId : undefined

/**
 * Each thread's parent in this list. A source that is missing, filtered out
 * or the thread itself leaves the thread a root. A malformed cycle of origins
 * is broken at its oldest member, so every thread in the list stays visible.
 */
function parentsIn(threads: readonly ThreadEntry[]) {
  const byId = new Map(threads.map((thread) => [thread.threadId, thread]))
  const parent = new Map<string, string>()
  for (const thread of threads) {
    const source = nestingSource(thread)
    if (source && source !== thread.threadId && byId.has(source))
      parent.set(thread.threadId, source)
  }
  const settled = new Set<string>()
  for (const thread of threads) {
    const path: string[] = []
    const onPath = new Set<string>()
    let at: string | undefined = thread.threadId
    while (at !== undefined && !settled.has(at) && !onPath.has(at)) {
      path.push(at)
      onPath.add(at)
      at = parent.get(at)
    }
    if (at !== undefined && onPath.has(at)) {
      const cycle = path.slice(path.indexOf(at))
      const oldest = cycle
        .map((id) => byId.get(id)!)
        .sort(
          (a, b) =>
            a.createdAtMs - b.createdAtMs ||
            a.threadId.localeCompare(b.threadId),
        )[0]!
      parent.delete(oldest.threadId)
    }
    for (const id of path) settled.add(id)
  }
  return parent
}

/** A forked thread sits under its source when the source is in the same list. */
export function nestByOrigin(threads: readonly ThreadEntry[]) {
  const parent = parentsIn(threads)
  const children = new Map<string, ThreadEntry[]>()
  const roots: ThreadEntry[] = []
  for (const thread of threads) {
    const source = parent.get(thread.threadId)
    if (source) children.set(source, [...(children.get(source) ?? []), thread])
    else roots.push(thread)
  }
  return { roots, children } as const
}

/** The root a thread nests under in this list, by following its forks up. */
export function rootOf(threads: readonly ThreadEntry[], threadId: string) {
  const parent = parentsIn(threads)
  let at = threadId
  for (let next = parent.get(at); next; next = parent.get(at)) at = next
  return at
}

/** The one phrase a row's badge says about why this thread wants a person. */
export function attentionLabel(reason: AttentionReason) {
  switch (reason.kind) {
    case 'review':
      return 'Review'
    case 'approval':
      return 'Approve'
    case 'failed':
      return 'Failed'
    case 'pending_turn':
      return 'Queued'
  }
}

const invalidate = (client: ReturnType<typeof useQueryClient>) =>
  client.invalidateQueries({ queryKey: organizationKey })

export type PlacementChange = {
  add?: string[]
  remove?: string[]
  pin?: string[]
  unpin?: string[]
  why?: string
}

/** What a person's placement does to the thread, so the row moves before the answer. */
export function applyPlacement(
  memberships: readonly Membership[],
  change: PlacementChange,
  atMs: number,
): Membership[] {
  const removed = new Set(change.remove)
  const kept = memberships.filter((m) => !removed.has(m.projectId))
  const added = (change.add ?? [])
    .filter((id) => !kept.some((m) => m.projectId === id))
    .map((projectId): Membership => ({
      projectId,
      by: 'user',
      pinned: true,
      why: change.why ?? '',
      atMs,
    }))
  return [...kept, ...added].map((m) =>
    change.pin?.includes(m.projectId)
      ? { ...m, pinned: true }
      : change.unpin?.includes(m.projectId)
        ? { ...m, pinned: false }
        : m,
  )
}

/** Places a thread in projects, removes it, pins it. Theorem keeps the correction. */
/**
 * Told when Theorem refuses a change. It runs even after the caller unmounts,
 * so a menu that closed on the click can still say why nothing moved.
 */
type Refusal = { onError?: (error: Error) => void }

export function usePlacement({ onError }: Refusal = {}) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      threadId,
      change,
    }: {
      threadId: string
      change: PlacementChange
    }) =>
      mutate(async (headers) =>
        wire<{ thread: ThreadEntry; event: OrganizeEvent }>(
          await theorem().chat.sidebar.placeThread({
            ...headers,
            threadId,
            ...change,
          }),
        ),
      ),
    onMutate: async ({ threadId, change }) => {
      await client.cancelQueries({ queryKey: organizationKey })
      const previous = client.getQueryData<OrganizationRead>(organizationKey)
      if (previous) {
        const atMs = Date.now()
        client.setQueryData<OrganizationRead>(organizationKey, {
          ...previous,
          threads: previous.threads.map((thread) =>
            thread.threadId === threadId
              ? {
                  ...thread,
                  memberships: applyPlacement(thread.memberships, change, atMs),
                }
              : thread,
          ),
        })
      }
      return { previous }
    },
    onError: (error, _input, context) => {
      if (context?.previous)
        client.setQueryData(organizationKey, context.previous)
      onError?.(error)
    },
    onSettled: () => invalidate(client),
  })
}

/** What moving a thread to `projectId` makes of it on a Theorem without placement: a new home. */
export function rehome(
  thread: ThreadEntry,
  projectId: string,
  inboxId: string | undefined,
): ThreadEntry {
  return {
    ...thread,
    homeProjectId: projectId,
    memberships:
      projectId === inboxId
        ? []
        : [
            {
              projectId,
              by: 'user',
              pinned: false,
              why: '',
              atMs: thread.createdAtMs,
              implicit: true,
            },
          ],
  }
}

export type MovePlan =
  | { kind: 'placement'; change: PlacementChange }
  | { kind: 'home'; projectId: string }

/**
 * What moving a thread from where it is listed (`from`) to a project, or out
 * of every project (`to` null), asks of Theorem; nothing when it is already
 * there. Where placement is served it is a placement a person made, which the
 * Librarian keeps; elsewhere it changes the thread's home.
 */
export function planMove(
  organization: OrganizationRead,
  thread: ThreadEntry,
  from: string | undefined,
  to: string | null,
): MovePlan | undefined {
  const members = thread.memberships.map((m) => m.projectId)
  if (organization.served) {
    if (to === null)
      return members.length
        ? { kind: 'placement', change: { remove: members } }
        : undefined
    const leaving = from && from !== to && members.includes(from) ? [from] : []
    if (members.includes(to) && !leaving.length) return undefined
    return { kind: 'placement', change: { add: [to], remove: leaving } }
  }
  const projectId =
    to ?? organization.projects.find((p) => p.isInbox)?.projectId
  if (!projectId || projectId === thread.homeProjectId) return undefined
  return { kind: 'home', projectId }
}

/** Moves a thread as {@link planMove} says, showing the move before Theorem answers. */
export function useMoveThread({ onError }: Refusal = {}) {
  const client = useQueryClient()
  const placement = usePlacement({ onError })
  const home = useMutation({
    mutationFn: ({
      threadId,
      projectId,
    }: {
      threadId: string
      projectId: string
    }) =>
      mutateThread(threadId, (headers) =>
        theorem().chat.threads.update({ threadId, projectId, ...headers }),
      ),
    onMutate: async ({ threadId, projectId }) => {
      await client.cancelQueries({ queryKey: organizationKey })
      const previous = client.getQueryData<OrganizationRead>(organizationKey)
      if (previous) {
        const inboxId = previous.projects.find((p) => p.isInbox)?.projectId
        client.setQueryData<OrganizationRead>(organizationKey, {
          ...previous,
          threads: previous.threads.map((thread) =>
            thread.threadId === threadId
              ? rehome(thread, projectId, inboxId)
              : thread,
          ),
        })
      }
      return { previous }
    },
    onError: (error, _input, context) => {
      if (context?.previous)
        client.setQueryData(organizationKey, context.previous)
      onError?.(error)
    },
    onSettled: () => invalidate(client),
  })

  const move = (
    thread: ThreadEntry,
    from: string | undefined,
    to: string | null,
  ) => {
    const organization = client.getQueryData<OrganizationRead>(organizationKey)
    const plan = organization && planMove(organization, thread, from, to)
    if (plan?.kind === 'placement')
      placement.mutate({ threadId: thread.threadId, change: plan.change })
    if (plan?.kind === 'home')
      home.mutate({ threadId: thread.threadId, projectId: plan.projectId })
  }

  return { move, error: placement.error ?? home.error }
}

/** Reverses one Librarian decision; Theorem records the correction so it holds. */
export function useUndoOrganize() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (eventId: string) =>
      mutate(async (headers) =>
        wire<{ event: OrganizeEvent }>(
          await theorem().chat.librarian.undo({ ...headers, eventId }),
        ),
      ),
    onSettled: () =>
      Promise.all([
        invalidate(client),
        client.invalidateQueries({
          queryKey: ['theorem', 'librarian-history'],
        }),
      ]),
  })
}

export function useLater({ onError }: Refusal = {}) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      threadId,
      condition,
      note,
    }: {
      threadId: string
      condition: LaterCondition | null
      note?: string
    }) =>
      mutate((headers) =>
        condition
          ? theorem().chat.sidebar.setLater({
              ...headers,
              threadId,
              condition,
              note,
            })
          : theorem().chat.sidebar.wakeThread({ ...headers, threadId }),
      ),
    onError,
    onSettled: () => invalidate(client),
  })
}

/**
 * Marks a thread unread, or read, on Theorem. Marking the thread on screen
 * unread ends that look, so leaving it later keeps the mark.
 */
export function useThreadUnread({ onError }: Refusal = {}) {
  const client = useQueryClient()
  return useMutation({
    // Read is a look, so a reply that came in since stops counting as new too.
    mutationFn: ({ threadId, unread }: { threadId: string; unread: boolean }) =>
      mutate((headers) =>
        unread
          ? theorem().chat.sidebar.markThread({ ...headers, threadId, unread })
          : theorem().chat.sidebar.seeThread({ ...headers, threadId }),
      ),
    onSuccess: (_, { threadId, unread }) => {
      const seen = useSeenThreads.getState()
      if (unread) seen.keepUnread(threadId)
      else seen.releaseUnread(threadId)
    },
    onError,
    onSettled: () => invalidate(client),
  })
}

/**
 * Tells Theorem the owner looked at a thread now: it stops reading as unread
 * and a failure stops claiming their attention. Only a Theorem that serves
 * the organization route keeps looks.
 */
export async function markThreadSeen(
  client: ReturnType<typeof useQueryClient>,
  threadId: string,
) {
  if (!client.getQueryData<OrganizationRead>(organizationKey)?.served) return
  await mutate((headers) =>
    theorem().chat.sidebar.seeThread({ ...headers, threadId }),
  )
  await invalidate(client)
}

export function useLibrarianControl() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (change: {
      paused?: boolean
      jobs?: Partial<LibrarianStatus['jobs']>
    }) =>
      mutate(async (headers) =>
        wire<LibrarianStatus>(
          await theorem().chat.librarian.update({ ...headers, ...change }),
        ),
      ),
    onSettled: () => invalidate(client),
  })
}

export function useLibrarianHistory(
  filter: { threadId?: string; projectId?: string },
  enabled: boolean,
) {
  return useQuery({
    queryKey: historyKey(filter),
    enabled,
    queryFn: async () =>
      wire<{ items: OrganizeEvent[]; nextCursor?: string }>(
        await theorem().chat.librarian.history({
          limit: 50,
          threadId: filter.threadId || undefined,
          projectId: filter.projectId || undefined,
        }),
      ),
  })
}

const projectOutputsQuery = (projectId: string) =>
  queryOptions({
    queryKey: outputsKey(projectId),
    queryFn: async () =>
      wire<{ items: ProjectOutput[]; total: number }>(
        await theorem().chat.sidebar.projectOutputs({ projectId }),
      ),
  })

export function useProjectOutputs(projectId: string | undefined) {
  return useQuery({
    ...projectOutputsQuery(projectId ?? ''),
    enabled: projectId !== undefined,
  })
}

/** An output with the project whose Gallery holds it. */
export type RecentOutput = { projectId: string; output: ProjectOutput }

/**
 * The newest outputs across every project that has any, for a new chat's
 * page, read through the same queries the sidebar's Outputs folders use.
 * A run that makes an output ends on the server without telling this tab,
 * so the reads poll while the page shows them, as the organization does.
 */
export function useRecentOutputs(limit: number): RecentOutput[] {
  const { data: organization } = useOrganization()
  const projects = (organization?.projects ?? []).filter(
    (project) => project.outputCount > 0,
  )
  return useQueries({
    queries: projects.map((project) => ({
      ...projectOutputsQuery(project.projectId),
      refetchInterval: 15_000,
    })),
    combine: (results) =>
      results
        .flatMap((result, at) =>
          (result.data?.items ?? []).map((output) => ({
            projectId: projects[at]!.projectId,
            output,
          })),
        )
        .sort((a, b) => b.output.updatedAtMs - a.output.updatedAtMs)
        .slice(0, limit),
  })
}

const CABINET_PAGE = 48

/**
 * A project's outputs, filtered and searched by Theorem, a page at a time.
 * The total is the authority's count of every match, not the loaded pages'.
 */
export function useCabinetOutputs(
  projectId: string | undefined,
  filter: OutputsFilter,
) {
  return useInfiniteQuery({
    queryKey: [...outputsKey(projectId ?? ''), 'cabinet', filter] as const,
    enabled: projectId !== undefined,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: ProjectOutputPage) => page.nextCursor,
    queryFn: async ({ pageParam }) => {
      // The SDK's request names only the project; the page, search and
      // category are query parameters its request options carry.
      const queryParams: Record<string, string> = {
        limit: String(CABINET_PAGE),
      }
      if (pageParam) queryParams.cursor = pageParam
      if (filter.q) queryParams.q = filter.q
      if (filter.category) queryParams.category = filter.category
      return wire<ProjectOutputPage>(
        await theorem().chat.sidebar.projectOutputs(
          { projectId: projectId! },
          { queryParams },
        ),
      )
    },
  })
}

/** A person's own word on where a project stands, or null to hand it back. */
export function useProjectState() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      projectId,
      text,
    }: {
      projectId: string
      text: string | null
    }) =>
      mutate((headers) =>
        theorem().chat.sidebar.setProjectState({ ...headers, projectId, text }),
      ),
    onSettled: () => invalidate(client),
  })
}

/**
 * A section's edits: a new title, new instructions, or archiving its project, which takes the
 * section away and sends its sessions back to Recent. Theorem has no way to
 * delete a project, and archiving keeps it to restore.
 */
export function useProjectEdits() {
  const client = useQueryClient()
  const settled = () =>
    Promise.all([
      invalidate(client),
      client.invalidateQueries({ queryKey: ['theorem', 'projects'] }),
    ])
  const update = (
    projectId: string,
    change: { title?: string; instructions?: string; archived?: boolean },
  ) =>
    mutateProject(projectId, (headers) =>
      theorem().chat.projects.update({ projectId, ...change, ...headers }),
    )
  return {
    rename: useMutation({
      mutationFn: ({
        projectId,
        title,
      }: {
        projectId: string
        title: string
      }) => update(projectId, { title }),
      onSettled: settled,
    }),
    archive: useMutation({
      mutationFn: (projectId: string) => update(projectId, { archived: true }),
      onSettled: settled,
    }),
    /**
     * The project's title and instructions, as the project home edits them.
     * Only what is given is sent: a field left out keeps its stored value.
     */
    describe: useMutation({
      mutationFn: ({
        projectId,
        title,
        instructions,
      }: {
        projectId: string
        title?: string
        instructions?: string
      }) => update(projectId, { title, instructions }),
      onSettled: settled,
    }),
  }
}

/** The thread edits the sidebar's rows make, each followed by a fresh tree. */
export function useThreadEdits() {
  const client = useQueryClient()
  const settled = () => invalidate(client)
  return {
    rename: useMutation({
      mutationFn: ({ threadId, title }: { threadId: string; title: string }) =>
        mutateThread(threadId, (headers) =>
          theorem().chat.threads.update({ threadId, title, ...headers }),
        ),
      onSettled: settled,
    }),
    archive: useMutation({
      mutationFn: (threadId: string) =>
        mutateThread(threadId, (headers) =>
          theorem().chat.threads.update({
            threadId,
            archived: true,
            ...headers,
          }),
        ),
      onSettled: settled,
    }),
    remove: useMutation({
      mutationFn: (threadId: string) =>
        mutateThread(threadId, (headers) =>
          theorem().chat.threads.delete({ threadId, ...headers }),
        ),
      onSettled: settled,
    }),
  }
}
