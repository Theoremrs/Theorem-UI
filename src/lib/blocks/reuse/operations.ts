// SOURCING: Discoverable native agent/SDK operation `blocks.reuse`
// (SPEC-THEOREM-BLOCK-SYSTEM-1.0 §3, Gate Reuse BS-012..BS-017).
// Never edits system prompts, never routes through /mcp, and never requires
// a model call to execute extracted or admitted blocks.
import type { ThreadMessage } from '@assistant-ui/react'
import { useEffect } from 'react'
import { useCustomizeStore } from '@/lib/customize/store'
import { mutate, theorem } from '@/lib/theorem/client'
import { admitProgram } from './admission'
import type { BlockReuseCatalog } from './catalog'
import { mergeCompositions } from './merge'
import { useBlockReuseStore } from './store'
import { ReuseRefusalError } from './types'
import type {
  CompositionGraphSpec,
  MergeableCompositionDoc,
  ProgramAdmissionInput,
  PromotionAuthority,
} from './types'

export const BLOCKS_REUSE_OPERATE = 'blocks.reuse'

export const BLOCKS_REUSE_OPERATIONS = [
  {
    name: BLOCKS_REUSE_OPERATE,
    description:
      'Extracts, admits, instantiates, places, invokes, promotes, forks, executes headlessly, rebuilds projections, or structurally merges reusable blocks through the public Theorem block reuse catalog.',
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
        authority: { type: 'object' },
        base: { type: 'object' },
        left: { type: 'object' },
        right: { type: 'object' },
      },
    },
  },
] as const

/**
 * Included in `clientSurfaceTurnOptions()` when the block reuse surface has
 * extracted/admitted blocks or active placements, keeping default non-reuse
 * turns within Theorem's 20-operation cap.
 */
export function blockReuseTurnOptions(): {
  clientOperations?: typeof BLOCKS_REUSE_OPERATIONS
} {
  const state = useBlockReuseStore.getState()
  const active =
    state.activeForTurn ||
    state.catalog.listDefinitions().length > 0 ||
    state.catalog.listPlacements().length > 0
  return active ? { clientOperations: BLOCKS_REUSE_OPERATIONS } : {}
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

export async function answerBlockReuseRequest(
  request: BlockReuseOperationRequest,
  catalogOverride?: BlockReuseCatalog,
): Promise<BlockReuseOperationAnswer> {
  if (request.operation !== BLOCKS_REUSE_OPERATE) {
    return {
      outcome: 'rejected',
      reason: `Unsupported block reuse operation "${request.operation}".`,
    }
  }
  const catalog = catalogOverride ?? useBlockReuseStore.getState().catalog
  const args = request.args
  const action = typeof args.action === 'string' ? args.action : ''

  try {
    if (action === 'inspect') {
      return {
        outcome: 'applied',
        result: {
          catalogSeq: catalog.seq,
          catalogRoot: catalog.root,
          definitions: catalog.listDefinitions().map((d) => ({
            definitionId: d.definitionId,
            revisionId: d.revisionId,
            kind: d.kind,
            executable: d.executable,
            operations: d.operations.map((o) => o.name),
          })),
          instances: catalog.listInstances().map((i) => ({
            instanceId: i.instanceId,
            definitionId: i.definitionId,
            revisionPin: i.revisionPin,
          })),
          placements: catalog.listPlacements(),
        },
      }
    }

    if (action === 'extract_draft') {
      const customizeStore = useCustomizeStore.getState()
      const draftId = String(args.draftId ?? customizeStore.activeDraftId ?? '')
      const stored = customizeStore.drafts[draftId]
      if (!stored) {
        return {
          outcome: 'rejected',
          code: 'unknown_definition',
          reason: `Unknown customize draft "${draftId}".`,
        }
      }
      const extracted = await catalog.extractFromCustomizeBundle({
        bundle: stored.bundle,
        definitionId:
          typeof args.definitionId === 'string' ? args.definitionId : undefined,
        settingsOverrides:
          args.settings && typeof args.settings === 'object'
            ? (args.settings as Record<string, unknown>)
            : undefined,
      })
      useBlockReuseStore.getState().setActiveForTurn(true)
      return {
        outcome: 'applied',
        result: {
          definitionId: extracted.definitionId,
          revisionId: extracted.revisionId,
          operations: extracted.operations.map((o) => o.name),
          defaults: extracted.defaults,
        },
      }
    }

    if (action === 'admit') {
      const program = args.program as ProgramAdmissionInput | undefined
      if (!program || typeof program !== 'object') {
        return {
          outcome: 'rejected',
          code: 'invalid_composition',
          reason: 'Missing "program" payload for admit.',
        }
      }
      const { admission, revision } = await admitProgram(catalog, program)
      return {
        outcome: 'applied',
        result: { admission, revisionId: revision.revisionId },
      }
    }

    if (action === 'create_instance') {
      const instance = catalog.createInstance({
        instanceId: String(args.instanceId ?? ''),
        definitionId: String(args.definitionId ?? ''),
        revisionId:
          typeof args.revisionId === 'string' ? args.revisionId : undefined,
        followPolicy:
          args.followPolicy === 'pinned' ? 'pinned' : 'compatible',
        settingsOverrides:
          args.settings && typeof args.settings === 'object'
            ? (args.settings as Record<string, unknown>)
            : undefined,
      })
      return { outcome: 'applied', result: { instance } }
    }

    if (action === 'create_placement') {
      const placement = catalog.createPlacement({
        placementId: String(args.placementId ?? ''),
        instanceId: String(args.instanceId ?? ''),
        parentId: String(args.parentId ?? 'root'),
        slotId: String(args.slotId ?? 'main'),
      })
      return { outcome: 'applied', result: { placement } }
    }

    if (action === 'move_placement') {
      const placement = catalog.movePlacement(String(args.placementId ?? ''), {
        parentId: String(args.parentId ?? 'root'),
        slotId: String(args.slotId ?? 'main'),
      })
      return { outcome: 'applied', result: { placement } }
    }

    if (action === 'remove_placement') {
      const res = catalog.removePlacement(String(args.placementId ?? ''))
      return { outcome: 'applied', result: { ...res } }
    }

    if (action === 'set_settings') {
      const inst = catalog.setInstanceSettings(
        String(args.instanceId ?? ''),
        (args.settings ?? {}) as Record<string, unknown>,
      )
      return { outcome: 'applied', result: { instance: inst } }
    }

    if (action === 'fill_slot') {
      const inst = catalog.fillInstanceSlot(
        String(args.instanceId ?? ''),
        String(args.slotId ?? ''),
        String(args.childInstanceId ?? ''),
      )
      return { outcome: 'applied', result: { instance: inst } }
    }

    if (action === 'invoke') {
      const receipt = await catalog.invokeInstanceOperation(
        String(args.instanceId ?? ''),
        String(args.operationName ?? 'refresh'),
        args.input,
        {
          placementId:
            typeof args.placementId === 'string' ? args.placementId : undefined,
        },
      )
      return { outcome: 'applied', result: { receipt } }
    }

    if (action === 'preview_promotion') {
      const impact = catalog.previewPromotion(
        String(args.definitionId ?? ''),
        String(args.instanceId ?? ''),
        Array.isArray(args.settingKeys) ? args.settingKeys.map(String) : [],
      )
      return { outcome: 'applied', result: { impact } }
    }

    if (action === 'promote') {
      const authority = args.authority as PromotionAuthority | undefined
      if (!authority) {
        return {
          outcome: 'rejected',
          code: 'permission_denied',
          reason: 'Promotion requires explicit authority.',
        }
      }
      const res = await catalog.promoteOverridesToDefinition({
        definitionId: String(args.definitionId ?? ''),
        instanceId: String(args.instanceId ?? ''),
        settingKeys: Array.isArray(args.settingKeys)
          ? args.settingKeys.map(String)
          : [],
        authority,
      })
      return {
        outcome: 'applied',
        result: {
          impact: res.impact,
          revisionId: res.revision.revisionId,
          defaults: res.revision.defaults,
        },
      }
    }

    if (action === 'fork') {
      const forked = await catalog.forkDefinition({
        sourceDefinitionId: String(args.definitionId ?? ''),
        sourceRevisionId:
          typeof args.revisionId === 'string' ? args.revisionId : undefined,
        newDefinitionId: String(args.newDefinitionId ?? ''),
      })
      return { outcome: 'applied', result: { revision: forked } }
    }

    if (action === 'register_composition') {
      const rev = await catalog.registerComposition({
        definitionId: String(args.definitionId ?? ''),
        graph: args.graph as CompositionGraphSpec,
      })
      return {
        outcome: 'applied',
        result: {
          definitionId: rev.definitionId,
          revisionId: rev.revisionId,
        },
      }
    }

    if (action === 'execute_pinned') {
      const res = await catalog.executePinned(
        {
          definitionId: String(args.definitionId ?? ''),
          revisionId: String(args.revisionId ?? ''),
        },
        args.input,
        {
          operationName:
            typeof args.operationName === 'string'
              ? args.operationName
              : undefined,
          steps: typeof args.steps === 'number' ? args.steps : undefined,
          settings:
            args.settings && typeof args.settings === 'object'
              ? (args.settings as Record<string, unknown>)
              : undefined,
        },
      )
      return { outcome: 'applied', result: { execution: res } }
    }

    if (action === 'rebuild_projections') {
      const state = catalog.rebuildProjections()
      return { outcome: 'applied', result: { projection: state } }
    }

    if (action === 'merge') {
      const result = mergeCompositions(
        args.base as MergeableCompositionDoc,
        args.left as MergeableCompositionDoc,
        args.right as MergeableCompositionDoc,
      )
      return {
        outcome: result.status === 'merged' ? 'applied' : 'rejected',
        ...(result.status === 'conflict'
          ? {
              code: 'merge_conflict',
              reason: result.conflicts.map((c) => c.message).join('; '),
            }
          : {}),
        result: { merge: result },
      }
    }

    return {
      outcome: 'rejected',
      reason: `Unknown blocks.reuse action "${action}".`,
    }
  } catch (err: unknown) {
    if (err instanceof ReuseRefusalError) {
      return {
        outcome: 'rejected',
        code: err.code,
        reason: err.message,
        result: { details: err.details },
      }
    }
    return {
      outcome: 'failed',
      reason: err instanceof Error ? err.message : String(err),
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
    const check = () => {
      const { messages, isRunning } = runtime.thread.getState()
      const last = messages.at(-1)
      if (!isRunning || last?.role !== 'assistant') return
      const custom =
        last.metadata.custom && typeof last.metadata.custom === 'object'
          ? (last.metadata.custom as Record<string, unknown>)
          : {}
      const runId = custom.theoremRunId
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
    return runtime.thread.subscribe(check)
  }, [runtime])
}
