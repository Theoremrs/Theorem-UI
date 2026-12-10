import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { WorkspaceSurface } from '@/components/shell/workspace-surface'
import { useArtifactComposerSlot } from './artifact-composer-slot'
import type { TheoremArtifact } from './artifact-model'
import {
  isWorkspaceStageOpen,
  takeWorkspaceOnArrival,
  useArtifactRuntimes,
} from './artifact-runtime'
import {
  ArtifactRuntimeHost,
  HostedArtifact,
  inlineViewId,
  mountRuntimes,
  RuntimeSurfaceContext,
} from './artifact-runtime-host'

mountRuntimes({
  'test-stream-app': {
    Runtime: ({ runtime }) => (
      <div data-testid="live-mounted-runtime" data-doc={runtime.documentId}>
        Live {runtime.title}
      </div>
    ),
  },
})

function makeArtifact(overrides: Partial<TheoremArtifact> = {}): TheoremArtifact {
  return {
    partId: 'part-1',
    artifactId: 'art-kelp-1',
    revision: '1',
    kind: 'app',
    rendererId: 'test-stream-app',
    contractVersion: 'theorem-artifact-v1',
    lifecycle: 'ready',
    patchSequence: 1,
    title: 'Tidal Kelp Reef',
    content: '<!doctype html><div id="root"></div>',
    language: 'html',
    fallbackText: 'Tidal Kelp Reef',
    payloadRef: undefined,
    runId: 'run-1',
    sourceTool: 'write_app',
    documentId: 'doc-kelp-1',
    documentPosition: 1,
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
  useArtifactRuntimes.getState().reset()
  useArtifactComposerSlot.getState().clearArtifactSlot()
})

test('Layer 1 streaming write_app opens full-bleed ProvisionalCreationStage, tints backdrop, respects Show conversation dismissal, and hands off seamlessly to live runtime', async () => {
  const { rerender } = await render(
    <div data-workspace-area="">
      <ArtifactRuntimeHost />
      <WorkspaceSurface />
    </div>,
  )

  expect(isWorkspaceStageOpen(useArtifactRuntimes.getState())).toBe(false)

  await act(async () => {
    useArtifactRuntimes.getState().syncStreamingDraft(
      {
        draftKey: 'thread-1:msg-1:part-progress',
        toolName: 'write_app',
        streaming: true,
        title: 'Tidal Kelp Reef',
        backgroundColor: '#061a26',
        stageTone: 'dark',
        stack: 'procedural-3d',
        bytesStreamed: 4096,
        linesStreamed: 112,
        modules: [{ path: 'main.tsx', status: 'streaming', bytes: 4096, lines: 112 }],
        milestones: ['shell', 'geometry', 'simulation'],
        sourcePreview: 'world.addNode({ id: "bed", op: "primitive.heightfield" });',
      },
      { canOpenWorkspace: true },
    )
  })

  expect(isWorkspaceStageOpen(useArtifactRuntimes.getState())).toBe(true)
  expect(useArtifactComposerSlot.getState().stageTone).toBe('dark')

  const stageEl = await waitFor(() =>
    document.body.querySelector<HTMLElement>(
      '[data-slot="artifact-provisional-stage"]',
    ),
  )
  expect(stageEl.dataset.stageTone).toBe('dark')
  expect(stageEl.textContent).toContain('Tidal Kelp Reef')
  expect(stageEl.textContent).toContain('PlayCanvas 3D · Procedural')
  expect(stageEl.textContent).toContain('4.0 KB')
  expect(stageEl.textContent).toContain('112 lines')
  expect(
    stageEl.querySelector('[data-milestone="simulation"]')?.getAttribute('data-state'),
  ).toBe('active')

  // Clicking "Show conversation" dismisses the full-bleed draft workspace and remembers dismissal.
  const showConvBtn = buttonNamed(document.body, 'Show conversation')
  expect(showConvBtn).toBeDefined()
  await click(showConvBtn!)
  expect(isWorkspaceStageOpen(useArtifactRuntimes.getState())).toBe(false)

  await act(async () => {
    useArtifactRuntimes.getState().syncStreamingDraft(
      {
        draftKey: 'thread-1:msg-1:part-progress',
        toolName: 'write_app',
        streaming: true,
        title: 'Tidal Kelp Reef',
        backgroundColor: '#061a26',
        stageTone: 'dark',
        stack: 'procedural-3d',
        bytesStreamed: 8192,
        linesStreamed: 210,
        modules: [{ path: 'main.tsx', status: 'streaming', bytes: 8192, lines: 210 }],
        milestones: ['shell', 'geometry', 'simulation', 'interaction'],
      },
      { canOpenWorkspace: true },
    )
  })
  expect(isWorkspaceStageOpen(useArtifactRuntimes.getState())).toBe(false)

  // A new draft key opens again and hands off atomically when the real artifact arrives.
  await act(async () => {
    useArtifactRuntimes.getState().syncStreamingDraft(
      {
        draftKey: 'thread-1:msg-2:part-progress',
        toolName: 'write_app',
        streaming: false,
        title: 'Tidal Kelp Reef',
        backgroundColor: '#061a26',
        stageTone: 'dark',
        stack: 'procedural-3d',
        bytesStreamed: 9216,
        linesStreamed: 240,
        modules: [{ path: 'main.tsx', status: 'ready', bytes: 9216, lines: 240 }],
        milestones: ['shell', 'geometry', 'simulation', 'interaction'],
      },
      { canOpenWorkspace: true },
    )
  })
  //wait: streaming: false without prior holding does not open fresh; simulate streaming: true -> false first:
  await act(async () => {
    useArtifactRuntimes.getState().syncStreamingDraft(
      {
        draftKey: 'thread-1:msg-2:part-progress',
        toolName: 'write_app',
        streaming: true,
        title: 'Tidal Kelp Reef',
        backgroundColor: '#061a26',
        stageTone: 'dark',
        stack: 'procedural-3d',
        bytesStreamed: 6144,
        linesStreamed: 160,
        modules: [{ path: 'main.tsx', status: 'streaming', bytes: 6144, lines: 160 }],
        milestones: ['shell', 'geometry'],
      },
      { canOpenWorkspace: true },
    )
    useArtifactRuntimes.getState().syncStreamingDraft(
      {
        draftKey: 'thread-1:msg-2:part-progress',
        toolName: 'write_app',
        streaming: false,
        title: 'Tidal Kelp Reef',
        backgroundColor: '#061a26',
        stageTone: 'dark',
        stack: 'procedural-3d',
        bytesStreamed: 9216,
        linesStreamed: 240,
        modules: [{ path: 'main.tsx', status: 'ready', bytes: 9216, lines: 240 }],
        milestones: ['shell', 'geometry', 'simulation', 'interaction'],
      },
      { canOpenWorkspace: true },
    )
  })
  expect(isWorkspaceStageOpen(useArtifactRuntimes.getState())).toBe(true)

  const artifact = makeArtifact({ stage: 'provisional' })
  await rerender(
    <div data-workspace-area="">
      <ArtifactRuntimeHost />
      <WorkspaceSurface />
      <RuntimeSurfaceContext value="inline">
        <HostedArtifact
          artifact={artifact}
          documentId={artifact.documentId!}
          renderer="test-stream-app"
        />
      </RuntimeSurfaceContext>
    </div>,
  )

  await act(async () => {
    takeWorkspaceOnArrival(inlineViewId(artifact.partId), true, artifact.artifactId)
    useArtifactRuntimes
      .getState()
      .setProvisionalTurnActive(artifact.artifactId, true)
  })

  expect(useArtifactRuntimes.getState().expanded).toBeDefined()
  expect(useArtifactRuntimes.getState().streamingDraft).toBeUndefined()
  expect(isWorkspaceStageOpen(useArtifactRuntimes.getState())).toBe(true)
  expect(
    document.body.querySelector('[data-slot="artifact-provisional-stage"]'),
  ).toBeNull()

  // Layer 2: while Stage 1 provisional is active (and during patch_app streaming), LiveStageRefinementHud floats over the live runtime without unmounting it!
  const hud = await waitFor(() =>
    document.body.querySelector<HTMLElement>(
      '[data-slot="artifact-live-refinement-hud"]',
    ),
  )
  expect(hud.textContent).toContain('Provisional stage · Refining simulation')

  await act(async () => {
    useArtifactRuntimes.getState().syncStreamingDraft(
      {
        draftKey: 'thread-1:msg-2:patch-progress',
        toolName: 'patch_app',
        streaming: true,
        documentId: 'doc-kelp-1',
        bytesStreamed: 3072,
        linesStreamed: 84,
        modules: [{ path: 'main.tsx', status: 'streaming', bytes: 3072, lines: 84 }],
        milestones: ['shell', 'simulation', 'interaction'],
      },
      { canOpenWorkspace: true },
    )
  })
  expect(hud.textContent).toContain('Refining live stage')
  expect(hud.textContent).toContain('3.0 KB')
})
