// SOURCING: the artifact runtime's canonical digests (CANONICAL_JSON, the form
// the engine digests too), executor.ts for a block and its pinned members, and
// sandbox.ts for the functions. The server is the only writer: this loads,
// runs, and asks it to record.
import {
  digestBytes,
  digestOf,
} from '@/lib/blocks/artifact-runtime/digest'
import type { BlockReuseClient } from './client'
import { executeRevisionHeadless } from './executor'
import { createSandboxRun } from './sandbox'
import { ReuseRefusalError } from './types'
import type {
  BlockInstance,
  BlockProgram,
  BlockRevision,
  CompositionGraphSpec,
  LoadedBlock,
} from './types'

const programDigest = (revision: BlockRevision) =>
  revision.implementation?.sourceDigest ??
  revision.implementation?.source_digest ??
  revision.artifactDigests[0]

/** The revision's stored program, only if the bytes received are the ones named. */
export async function loadProgram(
  client: BlockReuseClient,
  revision: BlockRevision,
): Promise<BlockProgram | undefined> {
  const digest = programDigest(revision)
  if (!digest) return undefined
  const blob = await client.getBlob(digest)
  const text = blob.text
  if (
    text === undefined ||
    (await digestBytes(new TextEncoder().encode(text))) !== digest
  )
    throw new ReuseRefusalError(
      'artifact_digest_mismatch',
      'The stored code of this block does not match what was published, so it was not run.',
    )
  return JSON.parse(text) as BlockProgram
}

/** A revision and every member it pins, each verified, keyed by definition and revision. */
export async function loadBlocks(
  client: BlockReuseClient,
  definitionId: string,
  revisionId: string,
  into = new Map<string, LoadedBlock>(),
): Promise<Map<string, LoadedBlock>> {
  const key = `${definitionId}@${revisionId}`
  if (into.has(key) || into.size >= 64) return into
  const revision = await client.getRevision(definitionId, revisionId)
  const program = await loadProgram(client, revision)
  const graph: CompositionGraphSpec | undefined = program?.compositionGraph
  into.set(key, {
    definitionId,
    revisionId,
    kind: revision.kind,
    executable: revision.executable,
    unusableReason: revision.unusableReason,
    operations: revision.operations,
    ports: program?.ports ?? [],
    defaults: revision.defaults,
    value: revision.implementation?.value,
    files: program?.files,
    entryPoint: program?.entryPoint,
    exportFunction: program?.exportName,
    compositionGraph: graph,
  })
  for (const node of graph?.nodes ?? [])
    await loadBlocks(client, node.definitionId, node.revisionId, into)
  return into
}

export interface RunResult {
  readonly outputs: Record<string, unknown>
  /** The block's own state after the run, when the function returned one. */
  readonly state: unknown
}

/**
 * A function returns its result, or `{outputs, state}` to keep state between
 * runs. Nothing else is read as state.
 */
function readResult(value: unknown, previous: unknown): RunResult {
  if (
    value &&
    typeof value === 'object' &&
    'state' in value &&
    Object.keys(value).every((key) => key === 'state' || key === 'outputs')
  ) {
    const envelope = value as { state: unknown; outputs?: unknown }
    const outputs = envelope.outputs
    return {
      outputs:
        outputs && typeof outputs === 'object' && !Array.isArray(outputs)
          ? (outputs as Record<string, unknown>)
          : { result: outputs ?? null },
      state: envelope.state,
    }
  }
  return { outputs: { result: value ?? null }, state: previous }
}

export interface RunBlockRequest {
  readonly instance: BlockInstance
  readonly operation: string
  readonly input: unknown
  readonly placementId?: string
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  /** One click keeps one key, so a repeated request is recorded once. */
  readonly invocationKey?: string
}

/** Runs one operation of an instance and records it. Refusals throw. */
export async function runBlock(
  client: BlockReuseClient,
  request: RunBlockRequest,
) {
  const { instance, operation, input, signal } = request
  const revisionId = instance.effectiveRevisionId
  const blocks = await loadBlocks(client, instance.definitionId, revisionId)
  const block = blocks.get(`${instance.definitionId}@${revisionId}`)!
  if (!block.executable)
    throw new ReuseRefusalError(
      'not_executable',
      block.unusableReason?.message ?? 'This block cannot run here.',
    )
  if (!block.operations.some((candidate) => candidate.name === operation))
    throw new ReuseRefusalError(
      'unknown_operation',
      `This block has no action called "${operation}".`,
    )
  const settings = { ...block.defaults, ...instance.settingsOverrides }
  const previous = instance.stateSnapshot.block ?? null
  const sandbox = createSandboxRun({ signal, timeoutMs: request.timeoutMs })
  let result: RunResult
  try {
    const execution = await executeRevisionHeadless(
      { getRevision: (d, r) => blocks.get(`${d}@${r}`) },
      { definitionId: instance.definitionId, revisionId },
      input,
      {
        runLeaf: sandbox.run,
        operationName: operation,
        settings,
        state: previous,
        signal,
      },
    )
    result = readResult(execution.output, previous)
  } finally {
    sandbox.dispose()
  }
  if (signal?.aborted)
    throw new ReuseRefusalError(
      'cancelled_or_stale_epoch',
      'The run was cancelled before it was recorded.',
    )
  return client.recordInvocation({
    instanceId: instance.instanceId,
    ...(request.placementId ? { placementId: request.placementId } : {}),
    operation,
    invocationKey: request.invocationKey ?? crypto.randomUUID(),
    expectedEpoch: instance.activationEpoch,
    revisionId,
    inputsDigest: await digestOf({ operation, input: input ?? null, settings }),
    outputs: result.outputs,
    stateSnapshot: {
      block: result.state ?? null,
      last: { operation, input: input ?? null, outputs: result.outputs },
    },
    baseStateDigest: await digestOf(instance.stateSnapshot),
  })
}
