// SOURCING: the customize artifact bundle (lib/customize/contracts) as it is
// authored, written once as a canonical-JSON program blob and committed by the
// server against the head it was read from.
import { canonicalJson } from '@/lib/blocks/artifact-runtime/digest'
import type { CustomizeArtifactBundle } from '@/lib/customize/contracts'
import type { BlockReuseClient } from './client'
import { validateCompositionGraph } from './executor'
import { loadBlocks } from './run'
import { createSandboxRun } from './sandbox'
import { ReuseRefusalError } from './types'
import type {
  BlockPortSpec,
  BlockProgram,
  BlockRevision,
  CompositionGraphSpec,
  ControlSpec,
  LoadedBlock,
} from './types'

export interface ExtractInput {
  readonly bundle: CustomizeArtifactBundle
  readonly definitionId?: string
  readonly settingsOverrides?: Readonly<Record<string, unknown>>
  readonly exportedOperations?: ReadonlyArray<string>
}

/**
 * What a new block is tried with before it may be marked as runnable: the shape
 * of an empty Review projection, the input these bundles are written against.
 */
const TRIAL_INPUT = { files: [] }

export async function extractBlock(
  client: BlockReuseClient,
  input: ExtractInput,
): Promise<BlockRevision> {
  const { bundle } = input
  const definitionId = input.definitionId ?? `block.${bundle.moduleId}`
  const exportName = bundle.exportFunction ?? 'groupChanges'
  const defaults: Record<string, unknown> = {}
  for (const setting of bundle.settingsSchema)
    if (setting.default !== undefined) defaults[setting.name] = setting.default
  Object.assign(defaults, input.settingsOverrides)

  // Run the export once in the sandbox: only a function that loaded and
  // returned is committed as runnable.
  let failure: string | undefined
  const sandbox = createSandboxRun()
  try {
    const trial = await sandbox.run({
      files: bundle.files,
      entryPoint: bundle.entryPoint,
      exportName,
      arg: TRIAL_INPUT,
      settings: defaults,
    })
    if (!trial.ok) failure = trial.error
  } catch (error) {
    if (!(error instanceof ReuseRefusalError)) throw error
    failure = error.message
  } finally {
    sandbox.dispose()
  }
  const executable = !failure

  const names = input.exportedOperations?.length
    ? input.exportedOperations
    : [...new Set(['refresh', exportName])]
  const ports: BlockPortSpec[] = [
    { id: 'input', direction: 'in', valueType: 'json' },
    { id: 'result', direction: 'out', valueType: 'json' },
  ]
  const controls: ControlSpec[] = [
    ...bundle.settingsSchema.map((setting) => ({
      controlId: `setting:${setting.name}`,
      label: setting.label,
      kind: setting.kind,
      settingName: setting.name,
    })),
    ...names.map((name) => ({
      controlId: `action:${name}`,
      label: name === 'refresh' ? 'Refresh' : name,
      kind: 'action' as const,
      operationName: name,
    })),
  ]
  const program: BlockProgram = {
    schema: 'theorem.block-program/1',
    files: bundle.files,
    entryPoint: bundle.entryPoint,
    exportName,
    settingsSchema: bundle.settingsSchema,
    controls,
    ports,
    defaults,
  }
  const { digest } = await client.stageBlob(canonicalJson(program))
  const current = await client.findDefinition(definitionId)
  return client.commit(
    {
      definitionId,
      revisionId: '',
      version: 0,
      lineageRootId: current?.head.lineageRootId ?? '',
      kind: 'visual_component',
      settingsSchema: bundle.settingsSchema.map((setting) => ({
        key: setting.name,
        fieldType: setting.kind,
        defaultValue: defaults[setting.name] ?? null,
      })),
      slotsSchema: [{ slotId: 'headerExtra', required: false, maxItems: 1 }],
      operations: names.map((name) => ({
        name,
        exportName,
        inputs: [{ name: 'input', portType: 'json', required: false }],
        outputs: [{ name: 'result', portType: 'json' }],
        effects: ['pure'],
        verified: executable,
      })),
      ports: [
        { name: 'input', portType: 'json', required: false },
        { name: 'result', portType: 'json' },
      ],
      artifactDigests: [digest],
      defaults,
      implementation: {
        kind: 'source_bundle',
        runtime: 'quickjs',
        entryPoint: bundle.entryPoint,
        exportName,
        sourceDigest: digest,
      },
      executable,
      compatibleTargets: ['web'],
      ...(failure
        ? { unusableReason: { code: 'export_failed', message: failure } }
        : {}),
    },
    current?.head.revisionId,
  )
}

/**
 * A block made of other blocks, each at an exact published revision. The graph
 * is checked before it is stored; the server checks its members and wires again.
 */
export async function composeBlock(
  client: BlockReuseClient,
  definitionId: string,
  graph: CompositionGraphSpec,
): Promise<BlockRevision> {
  const blocks = new Map<string, LoadedBlock>()
  for (const node of graph.nodes)
    await loadBlocks(client, node.definitionId, node.revisionId, blocks)
  const checked = validateCompositionGraph(graph, {
    getRevision: (d, r) => blocks.get(`${d}@${r}`),
  })
  if (checked.error) throw checked.error
  const program: BlockProgram = {
    schema: 'theorem.block-program/1',
    settingsSchema: [],
    controls: [],
    ports: [],
    defaults: {},
    compositionGraph: graph,
  }
  const { digest } = await client.stageBlob(canonicalJson(program))
  const current = await client.findDefinition(definitionId)
  return client.commit(
    {
      definitionId,
      revisionId: '',
      version: 0,
      lineageRootId: current?.head.lineageRootId ?? '',
      kind: 'headless_function',
      operations: [
        {
          name: graph.exportedOperation,
          effects: ['pure'],
          verified: true,
        },
      ],
      members: graph.nodes.map((node) => ({
        memberId: node.nodeId,
        definitionId: node.definitionId,
        revisionId: node.revisionId,
        ...(node.operation ? { operation: node.operation } : {}),
      })),
      interiorWires: graph.edges.map((edge) => ({
        fromNodeId: edge.fromNodeId,
        fromPort: edge.fromPort,
        toNodeId: edge.toNodeId,
        toPort: edge.toPort,
        ...(edge.delaySteps
          ? { delaySteps: edge.delaySteps, initialValue: edge.initialValue }
          : {}),
      })),
      artifactDigests: [digest],
      implementation: { kind: 'nested_composition' },
      executable: true,
      compatibleTargets: ['web'],
    },
    current?.head.revisionId,
  )
}
