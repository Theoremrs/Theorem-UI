// SOURCING: the agent operation `blocks.reuse`, over the same client, run and
// extract functions the page uses. Never /mcp, no model call to run a block,
// and no authority argument: the server reads the signed-in principal.
import type { ThreadMessage } from '@assistant-ui/react'
import { useEffect } from 'react'
import { useCustomizeStore } from '@/lib/customize/store'
import { mutate, theorem } from '@/lib/theorem/client'
import { getBlockReuseClient } from './client'
import type { BlockReuseClient } from './client'
import { executeRevisionHeadless } from './executor'
import { composeBlock } from './extract'
import { blockOwner } from './owner'
import { loadBlocks, runBlock } from './run'
import { createSandboxRun } from './sandbox'
import { useBlockReuseStore } from './store'
import { ReuseRefusalError } from './types'
import type { CompositionGraphSpec } from './types'

export const BLOCKS_REUSE_OPERATE = 'blocks.reuse'

export const BLOCKS_REUSE_OPERATIONS = [
  {
    name: BLOCKS_REUSE_OPERATE,
    description:
      'Extracts, admits, instantiates, places, invokes, promotes, forks, executes headlessly, rebuilds projections, or structurally merges reusable blocks in the signed-in person\'s Theorem catalog. The server decides what they may change.',
    effect: 'presentation',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [
            'inspect',
            'extract_draft',
            'admit',
            'create_instance',
            'create_placement',
            'move_placement',
            'remove_placement',
            'set_settings',
            'fill_slot',
            'invoke',
            'preview_promotion',
            'promote',
            'fork',
            'register_composition',
            'execute_pinned',
            'rebuild_projections',
            'merge',
          ],
        },
        draftId: { type: 'string', maxLength: 160 },
        definitionId: { type: 'string', maxLength: 160 },
        revisionId: { type: 'string', maxLength: 160 },
        newDefinitionId: { type: 'string', maxLength: 160 },
        instanceId: { type: 'string', maxLength: 160 },
        placementId: { type: 'string', maxLength: 160 },
        parentId: { type: 'string', maxLength: 160 },
        slotId: { type: 'string', maxLength: 160 },
        childInstanceId: { type: 'string', maxLength: 160 },
        operationName: { type: 'string', maxLength: 160 },
        followPolicy: { type: 'string', enum: ['pinned', 'compatible'] },
        settingKeys: { type: 'array', items: { type: 'string' } },
        settings: { type: 'object' },
        input: {},
        steps: { type: 'integer', minimum: 1, maximum: 256 },
        program: { type: 'object' },
        graph: { type: 'object' },
        base: { type: 'object' },
        left: { type: 'object' },
        right: { type: 'object' },
      },
    },
  },
] as const

let surfaces = 0

/** Offered to a turn while the person is signed in on a surface that serves it. */
export function blockReuseTurnOptions(): {
  clientOperations?: typeof BLOCKS_REUSE_OPERATIONS
} {
  return blockOwner() && surfaces > 0
    ? { clientOperations: BLOCKS_REUSE_OPERATIONS }
    : {}
}

export interface BlockReuseOperationRequest {
  readonly runId: string
  readonly requestRef: string
  readonly operation: string
  readonly args: Record<string, unknown>
  readonly expectedRevision: number
}

export interface BlockReuseOperationAnswer {
  readonly outcome: 'applied' | 'rejected' | 'failed'
  readonly code?: string
  readonly reason?: string
  readonly result?: Record<string, unknown>
}

type Args = Record<string, unknown>

const text = (args: Args, key: string) => String(args[key] ?? '')
const optional = (args: Args, key: string) => {
  const value = args[key]
  return typeof value === 'string' ? value : undefined
}
const record = (args: Args, key: string) =>
  args[key] && typeof args[key] === 'object'
    ? (args[key] as Record<string, unknown>)
    : {}
const names = (value: unknown) =>
  Array.isArray(value) ? value.map(String) : []

const ACTIONS: Record<
  string,
  (client: BlockReuseClient, args: Args) => Promise<Record<string, unknown>>
> = {
  inspect: async (client, args) => {
    const instances = await client.listInstances()
    const instanceId = optional(args, 'instanceId')
    return {
      definitions: await client.listDefinitions(),
      instances,
      ...(instanceId
        ? { placements: await client.listPlacements(instanceId) }
        : {}),
    }
  },
  extract_draft: async (_client, args) => {
    const customize = useCustomizeStore.getState()
    const draftId = String(args.draftId ?? customize.activeDraftId ?? '')
    const stored = customize.drafts[draftId]
    if (!stored)
      throw new ReuseRefusalError(
        'unknown_definition',
        `Unknown customize draft "${draftId}".`,
      )
    const block = await useBlockReuseStore.getState().extractCustomizeBundle({
      bundle: stored.bundle,
      definitionId: optional(args, 'definitionId'),
      settingsOverrides: record(args, 'settings'),
    })
    return {
      definitionId: block.definitionId,
      revisionId: block.revisionId,
      executable: block.executable,
      operations: block.operations.map((operation) => operation.name),
      defaults: block.defaults,
    }
  },
  admit: async (client, args) => ({
    admission: await client.admit(record(args, 'program')),
  }),
  create_instance: async (client, args) => ({
    instance: await client.createInstance({
      instanceId: text(args, 'instanceId'),
      definitionId: text(args, 'definitionId'),
      revisionId: optional(args, 'revisionId'),
      followPolicy: args.followPolicy === 'pinned' ? 'pinned' : 'compatible',
      settingsOverrides: record(args, 'settings'),
    }),
  }),
  create_placement: (client, args) =>
    client.createPlacement({
      placementId: text(args, 'placementId'),
      instanceId: text(args, 'instanceId'),
      parentId: optional(args, 'parentId') ?? 'root',
      slotId: optional(args, 'slotId') ?? 'main',
    }),
  move_placement: (client, args) =>
    client.movePlacement({
      placementId: text(args, 'placementId'),
      parentId: optional(args, 'parentId') ?? 'root',
      slotId: optional(args, 'slotId') ?? 'main',
    }),
  remove_placement: (client, args) =>
    client.removePlacement(text(args, 'placementId')),
  set_settings: async (client, args) => {
    const current = await client.getInstance(text(args, 'instanceId'))
    return {
      instance: await client.updateInstance({
        instanceId: current.instanceId,
        settingsOverrides: {
          ...current.settingsOverrides,
          ...record(args, 'settings'),
        },
      }),
    }
  },
  fill_slot: async (client, args) => {
    const current = await client.getInstance(text(args, 'instanceId'))
    return {
      instance: await client.updateInstance({
        instanceId: current.instanceId,
        filledSlots: {
          ...current.filledSlots,
          [text(args, 'slotId')]: {
            childInstanceId: text(args, 'childInstanceId'),
          },
        },
      }),
    }
  },
  invoke: async (client, args) => {
    const instance = await client.getInstance(text(args, 'instanceId'))
    const done = await runBlock(client, {
      instance,
      operation: optional(args, 'operationName') ?? 'refresh',
      input: args.input ?? {},
      placementId: optional(args, 'placementId'),
    })
    return { receipt: done.receipt }
  },
  preview_promotion: (client, args) =>
    client.previewPromotion({
      definitionId: text(args, 'definitionId'),
      instanceId: text(args, 'instanceId'),
      settingKeys: names(args.settingKeys),
    }),
  promote: (client, args) =>
    client.promote({
      definitionId: text(args, 'definitionId'),
      instanceId: text(args, 'instanceId'),
      settingKeys: names(args.settingKeys),
    }),
  fork: async (client, args) => ({
    revision: await client.fork({
      sourceDefinitionId: text(args, 'definitionId'),
      sourceRevisionId: optional(args, 'revisionId'),
      newDefinitionId: text(args, 'newDefinitionId'),
    }),
  }),
  register_composition: async (client, args) => {
    const block = await composeBlock(
      client,
      text(args, 'definitionId'),
      args.graph as CompositionGraphSpec,
    )
    return {
      definitionId: block.definitionId,
      revisionId: block.revisionId,
    }
  },
  execute_pinned: async (client, args) => {
    const definitionId = text(args, 'definitionId')
    const revisionId = text(args, 'revisionId')
    const blocks = await loadBlocks(client, definitionId, revisionId)
    const sandbox = createSandboxRun()
    try {
      return {
        execution: await executeRevisionHeadless(
          { getRevision: (d, r) => blocks.get(`${d}@${r}`) },
          { definitionId, revisionId },
          args.input ?? {},
          {
            runLeaf: sandbox.run,
            operationName: optional(args, 'operationName'),
            steps: typeof args.steps === 'number' ? args.steps : undefined,
            settings: record(args, 'settings'),
          },
        ),
      }
    } finally {
      sandbox.dispose()
    }
  },
  rebuild_projections: async (client) => ({
    projection: await client.rebuildProjections(),
  }),
  merge: async (client, args) => {
    const merge = await client.merge({
      base: args.base,
      left: args.left,
      right: args.right,
    })
    if (merge.status === 'conflict')
      throw new ReuseRefusalError(
        'merge_conflict',
        'The two edits conflict; nothing was changed.',
        { merge },
      )
    return { merge }
  },
}

export async function answerBlockReuseRequest(
  request: BlockReuseOperationRequest,
  client: BlockReuseClient = getBlockReuseClient(),
): Promise<BlockReuseOperationAnswer> {
  const action = text(request.args, 'action')
  const perform =
    request.operation === BLOCKS_REUSE_OPERATE && Object.hasOwn(ACTIONS, action)
      ? ACTIONS[action]
      : undefined
  if (!perform)
    return {
      outcome: 'rejected',
      reason: `Unsupported block operation "${request.operation} ${action}".`,
    }
  try {
    return { outcome: 'applied', result: await perform(client, request.args) }
  } catch (error) {
    if (error instanceof ReuseRefusalError)
      return {
        outcome: 'rejected',
        code: error.code,
        reason: error.message,
        result: { details: error.details },
      }
    return {
      outcome: 'failed',
      reason: error instanceof Error ? error.message : String(error),
    }
  }
}

const servedBlockReuseRefs = new Set<string>()

function pendingBlockReuseRequests(
  runId: string,
  content: ThreadMessage['content'],
): BlockReuseOperationRequest[] {
  return content.flatMap((part) => {
    if (part.type !== 'data' || part.name !== 'theorem-client_operation') {
      return []
    }
    const data =
      part.data && typeof part.data === 'object'
        ? (part.data as Record<string, unknown>)
        : {}
    if (
      (data.state ?? 'pending') !== 'pending' ||
      typeof data.requestRef !== 'string' ||
      data.operation !== BLOCKS_REUSE_OPERATE
    ) {
      return []
    }
    return [
      {
        runId,
        requestRef: data.requestRef,
        operation: data.operation,
        args:
          data.args && typeof data.args === 'object'
            ? (data.args as Record<string, unknown>)
            : {},
        expectedRevision:
          typeof data.expectedRevision === 'number' ? data.expectedRevision : 0,
      },
    ]
  })
}

interface ThreadSource {
  readonly thread: {
    getState: () => {
      readonly messages: readonly ThreadMessage[]
      readonly isRunning: boolean
    }
    subscribe: (callback: () => void) => () => void
  }
}

/** Serves `blocks.reuse` client operations during live chat turns. */
export function useBlockReuseRequests(runtime: ThreadSource) {
  useEffect(() => {
    surfaces += 1
    const check = () => {
      const { messages, isRunning } = runtime.thread.getState()
      const last = messages.at(-1)
      if (!isRunning || last?.role !== 'assistant') return
      const runId = last.metadata.custom.theoremRunId
      if (typeof runId !== 'string') return
      for (const req of pendingBlockReuseRequests(runId, last.content)) {
        if (servedBlockReuseRefs.has(req.requestRef)) continue
        servedBlockReuseRefs.add(req.requestRef)
        void answerBlockReuseRequest(req).then((answer) =>
          mutate((headers) =>
            theorem().chat.runs.command({
              runId: req.runId,
              command: 'client-operation-receipt',
              requestRef: req.requestRef,
              receipt: { ...answer, revision: req.expectedRevision },
              ...headers,
            }),
          ).catch(() => {}),
        )
      }
    }
    check()
    const unsubscribe = runtime.thread.subscribe(check)
    return () => {
      surfaces -= 1
      unsubscribe()
    }
  }, [runtime])
}
