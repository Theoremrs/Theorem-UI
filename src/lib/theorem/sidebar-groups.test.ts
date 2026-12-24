import { describe, expect, test } from 'bun:test'
import type { ProjectEntry, ThreadEntry } from './organization'
import { groupThreads } from './sidebar-groups'
import type { ThreadAgent } from './thread-agent'
import { agentVendor, contextPercent } from './thread-agent'

const project = (projectId: string): ProjectEntry => ({
  projectId,
  title: projectId,
  isInbox: false,
  createdBy: 'user',
  threadCount: 0,
  outputCount: 0,
  brief: false,
})
const thread = (threadId: string, agent?: ThreadAgent): ThreadEntry => ({
  threadId,
  title: threadId,
  homeProjectId: 'a',
  revision: 1,
  createdAtMs: 0,
  memberships: [],
  attention: { reasons: [], running: false },
  agent,
})
const local = (name: string) => ({ kind: 'local', name }) as const

describe('threads by machine or provider', () => {
  const both = thread('both', { provider: 'openai', machine: local('Studio') })
  const cloud = thread('cloud', {
    provider: 'anthropic',
    machine: { kind: 'hosted' },
  })
  const unnamed = thread('unnamed', { provider: 'anthropic' })
  const fresh = thread('fresh')
  // It has messages, but the server or the run says nothing of what worked in it.
  const silent = { ...thread('silent'), lastMessageAtMs: 5 }
  const [a, b] = [project('a'), project('b')]
  const tree = {
    projects: [
      { project: a, threads: [both, cloud] },
      { project: b, threads: [both, unnamed] },
    ],
    unfiled: [fresh, silent],
  }
  const shape = (by: 'machine' | 'provider') =>
    groupThreads(by, tree).map((group) => [
      group.label,
      group.count,
      Object.fromEntries(
        group.projects.map((entry) => [
          entry.project.projectId,
          entry.threads.map((t) => t.threadId),
        ]),
      ),
      group.unfiled.map((t) => t.threadId),
    ])

  test('a machine holds the projects that ran on it, and what no run recorded comes last', () => {
    expect(shape('machine')).toEqual([
      ['Studio', 1, { a: ['both'], b: ['both'] }, []],
      ['Theorem cloud', 1, { a: ['cloud'] }, []],
      ['Machine not recorded', 2, { b: ['unnamed'] }, ['silent']],
      ['Not run yet', 1, {}, ['fresh']],
    ])
  })

  test('a provider holds the same threads its own way', () => {
    expect(shape('provider')).toEqual([
      ['Anthropic', 2, { a: ['cloud'], b: ['unnamed'] }, []],
      ['OpenAI', 1, { a: ['both'], b: ['both'] }, []],
      ['Provider not recorded', 1, {}, ['silent']],
      ['Not run yet', 1, {}, ['fresh']],
    ])
  })
})

describe('run facts', () => {
  test("the maker is the model's own, then the provider, then the program's", () => {
    expect(
      agentVendor({ provider: 'openrouter', model: 'deepseek/deepseek-v4' }),
    ).toBe('deepseek')
    expect(agentVendor({ provider: 'anthropic', model: 'claude-opus-5-6' })).toBe(
      'anthropic',
    )
    expect(agentVendor({ runtime: 'codex' })).toBe('openai')
    expect(agentVendor({})).toBeUndefined()
  })

  test('context is a share of the window, and nothing without one', () => {
    const at = (tokens: number, window: number) =>
      contextPercent({ context: { tokens, window } })
    expect([at(84_000, 200_000), at(300, 200), at(5, 0)]).toEqual([
      42,
      100,
      undefined,
    ])
    expect(contextPercent({})).toBeUndefined()
  })
})
