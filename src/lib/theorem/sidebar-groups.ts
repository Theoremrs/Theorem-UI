// SOURCING: none: grouping and sorting of the organization's own threads by the run facts Theorem serves on them.
import type { ModelOption } from './models'
import { lastMoved } from './organization'
import type { ProjectEntry, ThreadEntry } from './organization'
import {
  agentVendor,
  catalogModelForAgent,
  machineName,
  vendorName,
} from './thread-agent'
import type { MachineLabels, RunMachine } from './thread-agent'

/** What the sidebar's threads are listed under. */
export type SidebarGrouping = 'project' | 'machine' | 'provider' | 'none'

/** Order of threads inside each project, group, or ungrouped list. */
export type SidebarThreadSort = 'default' | 'recent' | 'created' | 'title'

/** Order of groups (projects, machines, or providers). */
export type SidebarGroupSort = 'default' | 'recent' | 'title' | 'count'

export type ThreadGroup = {
  /** Stable while its machine or provider is, so an open group stays open. */
  key: string
  label: string
  machine?: RunMachine
  vendor?: string
  /** Its projects in the order given, each with only this group's threads. */
  projects: Array<{ project: ProjectEntry; threads: ThreadEntry[] }>
  /** Its threads in no project. */
  unfiled: ThreadEntry[]
  count: number
}

export type GroupThreadsOptions = {
  readonly groupSort?: SidebarGroupSort
  readonly threadSort?: SidebarThreadSort
  /** Whether to include unrecorded / "Not run yet" fallback groups (default true). */
  readonly showUnrecorded?: boolean
  readonly machineLabels?: MachineLabels
  /** Live model catalog (`useModelCatalog().data`) so provider grouping matches `ThreadRow`. */
  readonly catalog?: readonly ModelOption[]
}

const byThreadTitle = (a: ThreadEntry, b: ThreadEntry) =>
  (a.title || 'New chat').localeCompare(b.title || 'New chat', undefined, {
    sensitivity: 'base',
    numeric: true,
  })

/** Returns threads ordered by the chosen sort policy without mutating the input array. */
export function sortThreads(
  threads: readonly ThreadEntry[],
  sort: SidebarThreadSort = 'default',
): ThreadEntry[] {
  if (sort === 'default') return [...threads]
  const copy = [...threads]
  if (sort === 'recent') return copy.sort((a, b) => lastMoved(b) - lastMoved(a))
  if (sort === 'created') return copy.sort((a, b) => b.createdAtMs - a.createdAtMs)
  return copy.sort(byThreadTitle)
}

/** Sorts a project list (with its threads) by the chosen group sort policy. */
export function sortProjectGroups<
  T extends { readonly project: ProjectEntry; readonly threads: readonly ThreadEntry[] },
>(groups: readonly T[], sort: SidebarGroupSort = 'default'): T[] {
  if (sort === 'default') return [...groups]
  const copy = [...groups]
  const latestOf = (entry: T) =>
    entry.threads.reduce((max, t) => Math.max(max, lastMoved(t)), 0)
  if (sort === 'recent') {
    return copy.sort(
      (a, b) =>
        latestOf(b) - latestOf(a) ||
        a.project.title.localeCompare(b.project.title, undefined, {
          sensitivity: 'base',
          numeric: true,
        }),
    )
  }
  if (sort === 'count') {
    return copy.sort(
      (a, b) =>
        b.threads.length - a.threads.length ||
        a.project.title.localeCompare(b.project.title, undefined, {
          sensitivity: 'base',
          numeric: true,
        }),
    )
  }
  return copy.sort((a, b) =>
    a.project.title.localeCompare(b.project.title, undefined, {
      sensitivity: 'base',
      numeric: true,
    }),
  )
}

type Place = Pick<ThreadGroup, 'key' | 'label' | 'machine' | 'vendor'> & {
  /** Named places come before the ones no run has named. */
  rank: number
}

function placeOf(
  thread: ThreadEntry,
  by: 'machine' | 'provider',
  machineLabels?: MachineLabels,
  catalog?: readonly ModelOption[],
): Place {
  const { agent } = thread
  if (!agent && !thread.lastMessageAtMs)
    return { key: `${by}:none`, label: 'Not run yet', rank: 3 }
  if (by === 'provider') {
    const catalogEntry = catalogModelForAgent(agent, catalog)
    const vendor = agentVendor(agent, catalogEntry)
    return vendor
      ? { key: `provider:${vendor}`, label: vendorName(vendor), vendor, rank: 0 }
      : { key: 'provider:unknown', label: 'Provider not recorded', rank: 2 }
  }
  const machine = agent?.machine
  if (!machine)
    return { key: 'machine:unknown', label: 'Machine not recorded', rank: 2 }
  const named = machine.name?.trim()
  return {
    key: named
      ? `machine:${machine.kind}:named:${named}`
      : `machine:${machine.kind}:unnamed`,
    label: machineName(machine, machineLabels),
    machine,
    rank: machine.kind === 'local' ? 0 : 1,
  }
}

/**
 * The project tree under the machine each thread last ran on, or the provider
 * whose model last worked in it. Every listed thread is in exactly one group,
 * and one filed in two projects is under both within it, as in the tree.
 */
export function groupThreads(
  by: 'machine' | 'provider',
  tree: {
    projects: ReadonlyArray<{
      project: ProjectEntry
      threads: readonly ThreadEntry[]
    }>
    unfiled: readonly ThreadEntry[]
  },
  options: GroupThreadsOptions = {},
): ThreadGroup[] {
  const {
    groupSort = 'default',
    threadSort = 'default',
    showUnrecorded = true,
    machineLabels,
    catalog,
  } = options
  const groups = new Map<
    string,
    ThreadGroup & { rank: number; ids: Set<string>; latestMs: number }
  >()
  const groupOf = (thread: ThreadEntry) => {
    const place = placeOf(thread, by, machineLabels, catalog)
    if (!showUnrecorded && place.rank >= 2) return undefined
    let group = groups.get(place.key)
    if (!group) {
      group = {
        ...place,
        projects: [],
        unfiled: [],
        count: 0,
        ids: new Set(),
        latestMs: 0,
      }
      groups.set(place.key, group)
    }
    group.ids.add(thread.threadId)
    const moved = lastMoved(thread)
    if (moved > group.latestMs) group.latestMs = moved
    return group
  }
  for (const { project, threads } of tree.projects)
    for (const thread of threads) {
      const group = groupOf(thread)
      if (!group) continue
      const { projects } = group
      const last = projects.at(-1)
      if (last?.project === project) last.threads.push(thread)
      else projects.push({ project, threads: [thread] })
    }
  for (const thread of tree.unfiled) {
    const group = groupOf(thread)
    if (group) group.unfiled.push(thread)
  }

  return [...groups.values()]
    .sort((a, b) => {
      if (groupSort === 'recent') {
        return (
          a.rank - b.rank ||
          b.latestMs - a.latestMs ||
          a.label.localeCompare(b.label)
        )
      }
      if (groupSort === 'count') {
        return (
          a.rank - b.rank ||
          b.ids.size - a.ids.size ||
          a.label.localeCompare(b.label)
        )
      }
      if (groupSort === 'title') {
        return a.label.localeCompare(b.label, undefined, {
          sensitivity: 'base',
          numeric: true,
        })
      }
      return a.rank - b.rank || a.label.localeCompare(b.label)
    })
    .map(({ rank: _, ids, latestMs: __, ...group }) => ({
      ...group,
      projects: group.projects.map(({ project, threads }) => ({
        project,
        threads: sortThreads(threads, threadSort),
      })),
      unfiled: sortThreads(group.unfiled, threadSort),
      count: ids.size,
    }))
}
