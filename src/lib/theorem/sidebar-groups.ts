// SOURCING: none: a grouping of the organization's own threads by the run facts Theorem serves on them.
import type { ProjectEntry, ThreadEntry } from './organization'
import { agentVendor, machineName, vendorName } from './thread-agent'
import type { RunMachine } from './thread-agent'

/** What the sidebar's threads are listed under. */
export type SidebarGrouping = 'project' | 'machine' | 'provider' | 'none'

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

type Place = Pick<ThreadGroup, 'key' | 'label' | 'machine' | 'vendor'> & {
  /** Named places come before the ones no run has named. */
  rank: number
}

function placeOf(thread: ThreadEntry, by: 'machine' | 'provider'): Place {
  const { agent } = thread
  if (!agent && !thread.lastMessageAtMs)
    return { key: `${by}:none`, label: 'Not run yet', rank: 3 }
  if (by === 'provider') {
    const vendor = agentVendor(agent)
    return vendor
      ? { key: `provider:${vendor}`, label: vendorName(vendor), vendor, rank: 0 }
      : { key: 'provider:unknown', label: 'Provider not recorded', rank: 2 }
  }
  const machine = agent?.machine
  if (!machine)
    return { key: 'machine:unknown', label: 'Machine not recorded', rank: 2 }
  return {
    key: `machine:${machine.kind}:${machine.name ?? ''}`,
    label: machineName(machine),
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
    projects: ReadonlyArray<{ project: ProjectEntry; threads: readonly ThreadEntry[] }>
    unfiled: readonly ThreadEntry[]
  },
): ThreadGroup[] {
  const groups = new Map<string, ThreadGroup & { rank: number; ids: Set<string> }>()
  const groupOf = (thread: ThreadEntry) => {
    const place = placeOf(thread, by)
    let group = groups.get(place.key)
    if (!group) {
      group = { ...place, projects: [], unfiled: [], count: 0, ids: new Set() }
      groups.set(place.key, group)
    }
    group.ids.add(thread.threadId)
    return group
  }
  for (const { project, threads } of tree.projects)
    for (const thread of threads) {
      const { projects } = groupOf(thread)
      const last = projects.at(-1)
      if (last?.project === project) last.threads.push(thread)
      else projects.push({ project, threads: [thread] })
    }
  for (const thread of tree.unfiled) groupOf(thread).unfiled.push(thread)
  return [...groups.values()]
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label))
    .map(({ rank: _, ids, ...group }) => ({ ...group, count: ids.size }))
}
