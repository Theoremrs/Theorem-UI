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

  test('supports groupSort, threadSort, hiding unrecorded groups, and custom machine labels', async () => {
    const { sortThreads } = await import('./sidebar-groups')
    const grouped = groupThreads('machine', tree, {
      showUnrecorded: false,
      machineLabels: { hosted: 'Production Cluster' },
    })
    expect(grouped.map((g) => g.label)).toEqual(['Studio', 'Production Cluster'])

    const byTitle = sortThreads(
      [
        { ...thread('z'), title: 'Zeta', createdAtMs: 10, lastMessageAtMs: 50 },
        { ...thread('a'), title: 'Alpha', createdAtMs: 30, lastMessageAtMs: 20 },
      ],
      'title',
    )
    expect(byTitle.map((t) => t.threadId)).toEqual(['a', 'z'])
  })
})

describe('run facts', () => {
  test("the maker is the model's own, then catalog, then provider, then known runtime (never fabricating unknown runtimes)", () => {
    expect(
      agentVendor({ provider: 'openrouter', model: 'deepseek/deepseek-v4' }),
    ).toBe('deepseek')
    expect(agentVendor({ provider: 'anthropic', model: 'claude-opus-5-6' })).toBe(
      'anthropic',
    )
    expect(agentVendor({ runtime: 'codex' })).toBe('openai')
    expect(agentVendor({ runtime: 'cursor' })).toBeUndefined()
    expect(agentVendor({ runtime: 'custom-unknown-runtime' })).toBeUndefined()
    expect(agentVendor({})).toBeUndefined()
  })

  test('groupThreads("provider") uses the live model catalog consistently with ThreadRow', () => {
    const bareModel = thread('bare', { model: 'gemini-2.5-pro' })
    const catalog = [
      {
        ref: 'openrouter/google/gemini-2.5-pro',
        name: 'Gemini 2.5 Pro',
        vendor: 'google',
        contextLength: 1_000_000,
        source: 'openrouter' as const,
        inputs: [],
        tools: true,
        reasoning: true,
        effortLevels: [],
      },
    ]
    const grouped = groupThreads(
      'provider',
      { projects: [], unfiled: [bareModel] },
      { catalog },
    )
    expect(grouped.map((g) => [g.key, g.label, g.vendor])).toEqual([
      ['provider:google', 'Google', 'google'],
    ])
  })

  test('context supports optional window, catalog fallback window, and token formatting', async () => {
    const { catalogModelForAgent, formatContextTokens } = await import(
      './thread-agent'
    )
    const at = (tokens: number, window?: number) =>
      contextPercent({ context: { tokens, window } })
    expect([at(84_000, 200_000), at(300, 200), at(5, 0), at(84_000)]).toEqual([
      42,
      100,
      undefined,
      undefined,
    ])
    expect(contextPercent({})).toBeUndefined()

    // Fallback window from live model catalog resolves percent when server omits window.
    const catalog = [
      {
        ref: 'openrouter/deepseek/deepseek-v4',
        name: 'DeepSeek V4',
        vendor: 'deepseek',
        contextLength: 128_000,
        source: 'openrouter' as const,
        inputs: [],
        tools: true,
        reasoning: true,
        effortLevels: [],
      },
    ]
    const match = catalogModelForAgent(
      { provider: 'openrouter', model: 'deepseek/deepseek-v4' },
      catalog,
    )
    expect(match?.name).toBe('DeepSeek V4')
    expect(
      contextPercent({ context: { tokens: 64_000 } }, match?.contextLength),
    ).toBe(50)
    expect(formatContextTokens({ tokens: 84_000 })).toBe('84K tok')
    expect(formatContextTokens({ tokens: 84_000, window: 200_000 })).toBe(
      '84K / 200K',
    )
  })
})
