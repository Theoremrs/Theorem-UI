// Regression tests for MM-02: truthful result freshness bound to computational input
// signatures (edits after run, edits during in-flight run, layout-only non-invalidation).
import { beforeEach, describe, expect, it } from 'bun:test'
import type { ProgramDefinition, ProgramRunReceipt } from './contracts'
import {
  computeNodeInputSignatures,
  evaluateNodeFreshness,
} from './freshness'
import { IMAGE_INPUT_ENTRY, nodeFromEntry, useProgramDoc } from './store'

function twoNodeImagePipeline(): ProgramDefinition {
  const base: ProgramDefinition = {
    tenant_id: 'Travis-Gilbert',
    name: 'Portrait Edit Study',
    intent: 'Edit portrait lighting',
    authority: 'advisory',
    environment: { bindings: [] },
    trigger: { kind: 'graph_change', labels: ['CanvasDraft'], properties: [] },
    budget: { max_invocations: 100, window_seconds: 3600, max_cost_microunits: 0 },
    approval: { mode: 'require_side_effects', grant_ids: [] },
    nodes: [],
    edges: [],
    metadata: {},
  }
  const source = nodeFromEntry(base, IMAGE_INPUT_ENTRY)
  source.id = 'source-image'
  source.parameters = { assetId: 'asset:sha256:photo-a' }

  const editNode = {
    id: 'edit-1',
    kind: 'stochastic' as const,
    affordance_id: 'theorem.media.image_edit',
    block_id: 'theorem.media.image_edit',
    inputs: [
      { id: 'asset', shape_id: 'theorem.media.asset.v1', column_contract: null },
    ],
    outputs: [
      { id: 'asset', shape_id: 'theorem.media.asset.v1', column_contract: null },
    ],
    parameters: {
      prompt: 'warm golden hour rim lighting',
      model_id: 'google/gemini-2.5-flash-image',
    },
    bypassed: false,
    muted: false,
  }

  return {
    ...base,
    nodes: [source, editNode as unknown as ProgramDefinition['nodes'][number]],
    edges: [
      {
        id: 'e1',
        from_node: 'source-image',
        from_port: 'asset',
        to_node: 'edit-1',
        to_port: 'asset',
      },
    ],
  }
}

function receiptFor(runId: string, outAssetId: string): ProgramRunReceipt {
  return {
    run_id: runId,
    program_id: 'program-draft:test:freshness',
    receipt_id: `rcpt:${runId}`,
    validation: { program_id: 'program-draft:test:freshness', checks: [] },
    events: [],
    tweak_overlay: {},
    runtime_receipts: {},
    final_liveness: {
      'source-image': 'dormant',
      'edit-1': 'dormant',
    },
    inspections: {
      'source-image': {
        node_id: 'source-image',
        pinned: false,
        stale: false,
        outputs: {
          storage: 'inline',
          value: {
            assetId: 'asset:sha256:photo-a',
            contentUrl: '/api/media/v1/assets/asset:sha256:photo-a',
          },
        },
      },
      'edit-1': {
        node_id: 'edit-1',
        pinned: false,
        stale: false,
        outputs: {
          storage: 'inline',
          value: {
            assetId: outAssetId,
            contentUrl: `/api/media/v1/assets/${outAssetId}`,
            modelId: 'google/gemini-2.5-flash-image',
            prompt: 'warm golden hour rim lighting',
          },
        },
      },
    },
  }
}

describe('MM-02: Result freshness and input-signature binding', () => {
  beforeEach(() => {
    useProgramDoc.getState().open(
      {
        node_id: 'program-draft:test:freshness',
        content_id: 'sha256:rev-1',
        program: twoNodeImagePipeline(),
        layout: {},
      },
      {
        'source-image': { x: 100, y: 100 },
        'edit-1': { x: 420, y: 100 },
      },
    )
  })

  it('keeps outputs Current across layout-only moves and canvas renames, then marks stale on input edits while keeping previous preview', () => {
    const startDoc = useProgramDoc.getState()
    const runBasis = {
      runId: 'run-001',
      definitionRevision: startDoc.definitionRevision,
      nodeSignatures: computeNodeInputSignatures(startDoc.program!),
    }
    startDoc.beginRun('run-001', runBasis)
    useProgramDoc.getState().report(receiptFor('run-001', 'asset:sha256:out-1'), runBasis)

    // 1. Fresh right after run
    let doc = useProgramDoc.getState()
    let sigs = computeNodeInputSignatures(doc.program!, doc.tweaks, doc.layout.pins)
    expect(
      evaluateNodeFreshness('edit-1', sigs, doc.receipt, doc.receiptBasis),
    ).toMatchObject({ hasOutput: true, isCurrent: true, isStale: false })

    // 2. Moving nodes, adding notes, or renaming canvas MUST NOT mark computational output stale
    doc.beginMoveTransaction()
    doc.place('edit-1', 600, 260)
    doc.commitMoveTransaction()
    useProgramDoc.getState().addNote({ x: 80, y: 320, text: 'Keep composition' })
    useProgramDoc.getState().setIdentity({ name: 'Renamed Portrait Study' })

    doc = useProgramDoc.getState()
    sigs = computeNodeInputSignatures(doc.program!, doc.tweaks, doc.layout.pins)
    expect(
      evaluateNodeFreshness('edit-1', sigs, doc.receipt, doc.receiptBasis),
    ).toMatchObject({ hasOutput: true, isCurrent: true, isStale: false })

    // 3. Changing edit prompt keeps previous output visible but marks it stale (Previous result)
    useProgramDoc.getState().setParameter('edit-1', 'prompt', 'cool moonlight studio')
    doc = useProgramDoc.getState()
    sigs = computeNodeInputSignatures(doc.program!, doc.tweaks, doc.layout.pins)
    expect(doc.receipt?.inspections['edit-1']?.outputs).toBeTruthy()
    expect(
      evaluateNodeFreshness('edit-1', sigs, doc.receipt, doc.receiptBasis),
    ).toMatchObject({
      hasOutput: true,
      isCurrent: false,
      isStale: true,
      reason: 'inputs_changed',
    })
    // Upstream source-image itself did NOT change, so only downstream edit-1 is stale
    expect(
      evaluateNodeFreshness('source-image', sigs, doc.receipt, doc.receiptBasis),
    ).toMatchObject({ hasOutput: true, isCurrent: true, isStale: false })

    // 4. Changing upstream image propagates staleness to BOTH source-image and downstream edit-1
    useProgramDoc.getState().setParameter('source-image', 'assetId', 'asset:sha256:photo-b')
    doc = useProgramDoc.getState()
    sigs = computeNodeInputSignatures(doc.program!, doc.tweaks, doc.layout.pins)
    expect(
      evaluateNodeFreshness('source-image', sigs, doc.receipt, doc.receiptBasis).isStale,
    ).toBe(true)
    expect(
      evaluateNodeFreshness('edit-1', sigs, doc.receipt, doc.receiptBasis).isStale,
    ).toBe(true)
  })

  it('marks a late-arriving receipt stale when inputs changed while the run was in flight', () => {
    const startDoc = useProgramDoc.getState()
    const inFlightBasis = {
      runId: 'run-inflight',
      definitionRevision: startDoc.definitionRevision,
      nodeSignatures: computeNodeInputSignatures(startDoc.program!),
    }
    startDoc.beginRun('run-inflight', inFlightBasis)

    // User edits the prompt WHILE run-inflight is still running!
    useProgramDoc
      .getState()
      .setParameter('edit-1', 'prompt', 'dramatic black and white')

    // Now the earlier in-flight run finishes and reports its receipt with its captured basis
    useProgramDoc
      .getState()
      .report(receiptFor('run-inflight', 'asset:sha256:out-old'), inFlightBasis)

    const doc = useProgramDoc.getState()
    const currentSigs = computeNodeInputSignatures(doc.program!)
    const freshness = evaluateNodeFreshness(
      'edit-1',
      currentSigs,
      doc.receipt,
      doc.receiptBasis,
    )
    expect(freshness.hasOutput).toBe(true)
    expect(freshness.isCurrent).toBe(false)
    expect(freshness.isStale).toBe(true)
    expect(freshness.reason).toBe('inputs_changed')
  })

  it('preserves previous receipt preview across a rerun start so failed reruns do not blank prior work', () => {
    const startDoc = useProgramDoc.getState()
    const basis1 = {
      runId: 'run-1',
      definitionRevision: startDoc.definitionRevision,
      nodeSignatures: computeNodeInputSignatures(startDoc.program!),
    }
    startDoc.report(receiptFor('run-1', 'asset:sha256:out-1'), basis1)

    useProgramDoc.getState().setParameter('edit-1', 'prompt', 'sunset tones')
    const editedDoc = useProgramDoc.getState()
    editedDoc.beginRun('run-2', {
      runId: 'run-2',
      definitionRevision: editedDoc.definitionRevision,
      nodeSignatures: computeNodeInputSignatures(editedDoc.program!),
    })
    useProgramDoc.getState().runSettled('HTTP 402: insufficient credits', 'edit-1')

    const afterFail = useProgramDoc.getState()
    // Previous image receipt is still inspectable and truthfully marked stale!
    expect(afterFail.receipt?.run_id).toBe('run-1')
    const currentSigs = computeNodeInputSignatures(afterFail.program!)
    expect(
      evaluateNodeFreshness(
        'edit-1',
        currentSigs,
        afterFail.receipt,
        afterFail.receiptBasis,
      ),
    ).toMatchObject({ hasOutput: true, isCurrent: false, isStale: true })
  })
})
