// SOURCING: bun:test, a MessageChannel standing in for a frame's port (as
// lib/blocks/capability-bridge.test.ts does), the block protocol's call, and fake Work, run and
// reference owners behind moduleAgents, so every reach of an owner is recorded. AGENT-01: an agent,
// a conversation, a work item and a run stay four identities. AGENT-04: a module reaches only the
// operations and agents it was granted, only where the catalog's agents list the operation, and
// reading a run or a conversation never starts one.
import { describe, expect, test } from 'bun:test'
import { memoryWorkspace } from '../../../test/blocks/memory-workspace'
import { serveBridge } from '@/lib/blocks/bridge'
import type { BridgeHost } from '@/lib/blocks/bridge'
import { noCapabilities } from '@/lib/blocks/declarations'
import { call, rpcOver } from '@/lib/blocks/sandbox/protocol'
import type {
  AgentRuntimeDescription,
  PageMethods,
} from '@/lib/blocks/sandbox/protocol'
import { NOT_OFFERED, moduleAgents } from '@/lib/modules/agent-host'
import type { AgentOwners } from '@/lib/modules/agent-host'
import { agentsRequest } from '@/lib/modules/contract'
import {
  addedCapabilities,
  capabilitiesWithin,
  granted,
} from '@/lib/modules/grants'
import { allowedFrom, describeRequest, requestsOf } from '@/lib/modules/sandbox'
import { agentIdentityOf, operationSupport } from './runtime'
import type { AgentScope } from './runtime'
import type { WorkAgent } from '@/components/work/contract'

const state: BridgeHost['state'] = {
  snapshot: () => ({}),
  set: () => {},
  delete: () => {},
  subscribe: () => () => {},
}

const catalog: WorkAgent[] = [
  {
    id: 'acp:writer',
    label: 'Writer (ACP)',
    available: true,
    operations: ['assign', 'observe', 'cancel', 'outputs'],
    identity: {
      agentId: 'agent:writer',
      configurationId: 'config:writer',
      revision: 'rev-3',
      name: 'Writer',
    },
  },
  {
    id: 'theorem',
    label: 'Theorem',
    available: false,
    unavailableReason: 'Not signed in',
    operations: [],
  },
]

function owners(agents: WorkAgent[] = catalog) {
  const reached: Array<[string, unknown]> = []
  const fake: AgentOwners = {
    listAgents: async () => {
      reached.push(['listAgents', null])
      return agents
    },
    readItem: (async (itemId: string) => {
      reached.push(['readItem', itemId])
      return { item: { id: itemId, revision: 'item-rev-7' } }
    }) as unknown as AgentOwners['readItem'],
    assignAgent: (async (itemId: string, body: unknown, revision: string) => {
      reached.push(['assignAgent', { itemId, body, revision }])
      return {
        assignment: {
          assignmentId: 'asg-1',
          agentId: 'acp:writer',
          itemId,
          runId: 'run-1',
          threadId: 'thread-1',
        },
      }
    }) as unknown as AgentOwners['assignAgent'],
    readRun: async (runId) => {
      reached.push(['readRun', runId])
      return { runId, threadId: 'thread-1', status: 'running', terminal: false }
    },
    cancelRun: async (runId, reason) => {
      reached.push(['cancelRun', { runId, reason }])
    },
    references: (async (target: unknown, options: unknown) => {
      reached.push(['references', { target, options }])
      return {
        occurrences: [
          {
            source: { resource: { kind: 'document', path: 'Notes/out.md' } },
            relationType: 'PRODUCED_BY',
            snippet: 'Out',
          },
        ],
        limitations: ['some recent changes are not indexed yet'],
      }
    }) as unknown as AgentOwners['references'],
  }
  return { fake, reached }
}

function connected(scope: AgentScope | undefined, agents?: WorkAgent[]) {
  const channel = new MessageChannel()
  const page = rpcOver(channel.port1)
  const frame = rpcOver(channel.port2)
  const { fake, reached } = owners(agents)
  const host: BridgeHost = {
    client: memoryWorkspace({}),
    capabilities: noCapabilities(),
    state,
    run: () => {
      throw new Error('no runs')
    },
    ...(scope && { agents: moduleAgents(scope, fake) }),
  }
  serveBridge(page, host)
  const close = () => {
    channel.port1.close()
    channel.port2.close()
  }
  return { frame, reached, close }
}

const denial = (promise: Promise<unknown>) =>
  promise.then(
    () => 'allowed',
    (error: unknown) => (error instanceof Error ? error.message : 'refused'),
  )

describe('the agent runtime a module reaches', () => {
  test('an agent identity keeps its own id apart from the catalog id and its conversation', () => {
    expect(agentIdentityOf(catalog[0]!)).toEqual({
      kind: 'agent',
      id: 'acp:writer',
      label: 'Writer',
      available: true,
      operations: ['assign', 'observe', 'cancel', 'outputs'],
      agentId: 'agent:writer',
      configurationId: 'config:writer',
      revision: 'rev-3',
    })
    expect(agentIdentityOf(catalog[1]!)).toEqual({
      kind: 'agent',
      id: 'theorem',
      label: 'Theorem',
      available: false,
      operations: [],
      unavailableReason: 'Not signed in',
    })
  })

  test('pause and resume are unsupported whatever is granted; ungranted ones say so', () => {
    const support = operationSupport({ operations: ['observe'], agents: [] })
    expect(support.map((one) => [one.operation, one.supported])).toEqual([
      ['assign', false],
      ['observe', true],
      ['cancel', false],
      ['outputs', false],
      ['pause', false],
      ['resume', false],
    ])
    expect(support.find((one) => one.operation === 'pause')?.reason).toContain(
      'declares no pause',
    )
    expect(support.find((one) => one.operation === 'assign')?.reason).toBe(
      'This module was not allowed it.',
    )
  })

  test('assign is made against the item revision and returns four identities', async () => {
    const { frame, reached, close } = connected({
      operations: ['assign'],
      agents: ['acp:writer'],
    })
    try {
      const outcome = await call<PageMethods, 'agents.assign'>(
        frame,
        'agents.assign',
        {
          itemId: 'item-1',
          agentId: 'acp:writer',
          instructions: 'Draft it',
        },
      )
      expect(outcome).toEqual({
        ok: true,
        value: {
          assignmentId: 'asg-1',
          agent: 'acp:writer',
          workItem: { kind: 'work-item', itemId: 'item-1' },
          run: { kind: 'run', runId: 'run-1' },
          conversation: { kind: 'conversation', threadId: 'thread-1' },
        },
      })
      expect(reached).toEqual([
        ['listAgents', null],
        ['readItem', 'item-1'],
        [
          'assignAgent',
          {
            itemId: 'item-1',
            body: { agentId: 'acp:writer', instructions: 'Draft it' },
            revision: 'item-rev-7',
          },
        ],
      ])
    } finally {
      close()
    }
  })

  test('describing, observing a run and reading its conversation never assign or start anything', async () => {
    const { frame, reached, close } = connected({
      operations: ['observe', 'outputs'],
      agents: [],
    })
    try {
      const described = await call<PageMethods, 'agents.describe'>(
        frame,
        'agents.describe',
        {},
      )
      expect(described.ok).toBe(true)
      const observed = await call<PageMethods, 'agents.observe'>(
        frame,
        'agents.observe',
        {
          runId: 'run-1',
        },
      )
      expect(observed).toEqual({
        ok: true,
        value: {
          run: { kind: 'run', runId: 'run-1' },
          status: 'running',
          terminal: false,
          conversation: { kind: 'conversation', threadId: 'thread-1' },
        },
      })
      const outputs = await call<PageMethods, 'agents.outputs'>(
        frame,
        'agents.outputs',
        {
          runId: 'run-1',
        },
      )
      expect(outputs).toEqual({
        ok: true,
        value: {
          outputs: [
            {
              resource: { kind: 'document', path: 'Notes/out.md' },
              relationType: 'PRODUCED_BY',
              label: 'Out',
            },
          ],
          limitations: ['some recent changes are not indexed yet'],
        },
      })
      expect(reached.map(([name]) => name)).toEqual([
        'listAgents',
        'listAgents',
        'readRun',
        'listAgents',
        'references',
      ])
    } finally {
      close()
    }
  })

  test('an operation or agent that was not lent is refused before any owner is reached', async () => {
    const { frame, reached, close } = connected({
      operations: ['assign', 'observe'],
      agents: ['acp:writer'],
    })
    try {
      expect(
        await denial(
          call<PageMethods, 'agents.assign'>(frame, 'agents.assign', {
            itemId: 'item-1',
            agentId: 'theorem',
          }),
        ),
      ).toContain('not among the agents')
      expect(
        await denial(
          call<PageMethods, 'agents.cancel'>(frame, 'agents.cancel', {
            runId: 'run-1',
          }),
        ),
      ).toContain('agents.cancel was not allowed')
      expect(reached).toEqual([])
    } finally {
      close()
    }
    const none = connected(undefined)
    try {
      expect(
        await denial(
          call<PageMethods, 'agents.describe'>(
            none.frame,
            'agents.describe',
            {},
          ),
        ),
      ).toContain('not allowed the agent runtime')
    } finally {
      none.close()
    }
  })

  test('cancel asks the run owner to stop the run, then reads it again', async () => {
    const { frame, reached, close } = connected({
      operations: ['cancel'],
      agents: [],
    })
    try {
      const outcome = await call<PageMethods, 'agents.cancel'>(
        frame,
        'agents.cancel',
        {
          runId: 'run-1',
        },
      )
      expect(outcome.ok).toBe(true)
      expect(reached).toEqual([
        ['listAgents', null],
        ['cancelRun', { runId: 'run-1', reason: 'Stopped by a module' }],
        ['readRun', 'run-1'],
      ])
    } finally {
      close()
    }
  })

  test('a granted operation no catalog agent lists is unsupported and refused before its owner is reached', async () => {
    const quiet: WorkAgent[] = [
      { ...catalog[0]!, operations: ['assign'] },
      catalog[1]!,
    ]
    expect(
      operationSupport(
        { operations: ['assign', 'observe', 'cancel', 'outputs'], agents: [] },
        quiet,
      ).map((one) => [one.operation, one.supported, one.reason]),
    ).toEqual([
      ['assign', true, undefined],
      ['observe', false, 'No agent the runtime offers lists it.'],
      ['cancel', false, 'No agent the runtime offers lists it.'],
      ['outputs', false, 'No agent the runtime offers lists it.'],
      ['pause', false, expect.stringContaining('declares no pause')],
      ['resume', false, expect.stringContaining('declares no resume')],
    ])
    const { frame, reached, close } = connected(
      {
        operations: ['assign', 'observe', 'cancel', 'outputs'],
        agents: ['acp:writer', 'theorem'],
      },
      quiet,
    )
    try {
      const described = await call<PageMethods, 'agents.describe'>(
        frame,
        'agents.describe',
        {},
      )
      expect(described.ok).toBe(true)
      const { operations } = (described as { value: AgentRuntimeDescription })
        .value
      expect(
        operations.filter((one) => one.supported).map((one) => one.operation),
      ).toEqual(['assign'])
      const refusal = (message: string) => ({
        ok: false as const,
        error: { code: NOT_OFFERED, message },
      })
      expect(
        await call<PageMethods, 'agents.observe'>(frame, 'agents.observe', {
          runId: 'run-1',
        }),
      ).toEqual(refusal('No agent the runtime offers lists observe.'))
      expect(
        await call<PageMethods, 'agents.cancel'>(frame, 'agents.cancel', {
          runId: 'run-1',
        }),
      ).toEqual(refusal('No agent the runtime offers lists cancel.'))
      expect(
        await call<PageMethods, 'agents.outputs'>(frame, 'agents.outputs', {
          runId: 'run-1',
        }),
      ).toEqual(refusal('No agent the runtime offers lists outputs.'))
      // Granted, but this agent lists nothing: the item is never read.
      expect(
        await call<PageMethods, 'agents.assign'>(frame, 'agents.assign', {
          itemId: 'item-1',
          agentId: 'theorem',
        }),
      ).toEqual(refusal('The agent theorem does not offer assign.'))
      expect(reached.map(([name]) => name)).toEqual([
        'listAgents',
        'listAgents',
        'listAgents',
        'listAgents',
        'listAgents',
      ])
    } finally {
      close()
    }
  })

  test('an empty catalog offers no operation at all', () => {
    expect(
      operationSupport(
        { operations: ['assign', 'observe', 'cancel', 'outputs'], agents: [] },
        [],
      ).filter((one) => one.supported),
    ).toEqual([])
  })
})

describe('asking for and granting the agent runtime', () => {
  const requested = {
    read: [],
    write: [],
    state: [],
    net: [],
    agents: {
      operations: ['assign', 'observe'] as const,
      agents: ['acp:writer'],
    },
  }

  test('a manifest that assigns must name its agents', () => {
    expect(agentsRequest.safeParse({ operations: ['assign'] }).success).toBe(
      false,
    )
    expect(agentsRequest.safeParse({ operations: ['observe'] }).success).toBe(
      true,
    )
    expect(agentsRequest.safeParse({ operations: [] }).success).toBe(false)
  })

  test('each operation and agent is its own request, and only what is ticked is granted', () => {
    const asked = {
      ...requested,
      agents: {
        operations: [...requested.agents.operations],
        agents: [...requested.agents.agents],
      },
    }
    const requests = requestsOf(asked)
    expect(requests.map(describeRequest)).toEqual([
      'Assign the agent acp:writer to work items, which starts a run',
      'See how agent runs are going',
    ])
    const observeOnly = allowedFrom(
      requests.filter(
        (one) => one.kind === 'agent' && one.operation === 'observe',
      ),
    )
    expect(granted(asked, observeOnly).agents).toEqual({
      operations: ['observe'],
      agents: [],
    })
    expect(granted(asked, allowedFrom([])).agents).toBeUndefined()
    // Allowing an agent that was not asked for grants no assignment.
    expect(
      granted(asked, {
        ...observeOnly,
        agents: { operations: ['assign', 'observe'], agents: ['theorem'] },
      }).agents,
    ).toEqual({ operations: ['observe'], agents: [] })
  })

  test('a new release that asks for more of the runtime asks again', () => {
    const before = {
      read: [],
      write: [],
      state: [],
      net: [],
      agents: { operations: ['observe' as const], agents: [] },
    }
    const after = {
      ...before,
      agents: {
        operations: ['observe' as const, 'cancel' as const],
        agents: [],
      },
    }
    expect(capabilitiesWithin(before, after)).toBe(true)
    expect(capabilitiesWithin(after, before)).toBe(false)
    expect(addedCapabilities(before, after).agents).toBeDefined()
  })
})
