import { act } from 'react'
import { call, serve } from '@/lib/blocks/sandbox/protocol'
import type { PageMethods, SandboxMethods } from '@/lib/blocks/sandbox/protocol'
import { connectAppFrame } from '../../../test/blocks/app-frame'
import { afterEach, expect, spyOn, test } from 'bun:test'
import * as hosted from '@/lib/blocks/hosted-app'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { readArtifact } from './artifact-model'
import { PinnedAppFrame } from './app-revision-frame'

const PINNED =
  '<!doctype html><title>CPU vs GPU</title><meta name="description" content="Compares CPU cores and GPU lanes."><button data-entity-id="lane-1">Lane 1</button>'

function app(content = PINNED) {
  return readArtifact({
    artifactId: 'cpu-gpu',
    artifactRevision: '1',
    artifactKind: 'app',
    rendererId: 'theorem-app',
    lifecycle: 'ready',
    patchSequence: 1,
    payload: {
      documentId: 'cpu-gpu-doc',
      title: 'CPU vs GPU',
      revision: { position: 1, contentDigest: 'd1' },
      content,
      language: 'html',
    },
  })!
}

afterEach(cleanup)

test('a pinned App shows an unhandled swap failure until the next replacement starts', async () => {
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation(
    async (html) => html,
  )
  const view = (rev: number, onStandbyFailed?: () => void) => (
    <PinnedAppFrame
      artifact={{ ...app(PINNED + rev), documentId: undefined }}
      interactive
      doubleBuffer
      onStandbyFailed={onStandbyFailed}
    />
  )
  const frames: Array<Awaited<ReturnType<typeof connectAppFrame>>> = []
  try {
    const { container, rerender } = await render(view(1))
    const old = await connectAppFrame(container)
    frames.push(old)
    let generation = 1
    serve<SandboxMethods, 'frame.export_state'>(
      old.rpc,
      'frame.export_state',
      () => ({
        hasExporter: true,
        stateGeneration: generation,
        state: { schema: 'scene', payload: { generation } },
      }),
    )
    serve<SandboxMethods, 'frame.state_generation'>(
      old.rpc,
      'frame.state_generation',
      () => ({ stateGeneration: generation }),
    )
    let handled = 0
    for (const rev of [2, 3, 4]) {
      await rerender(
        view(
          rev,
          rev === 4
            ? () => {
                handled++
              }
            : undefined,
        ),
      )
      const selector = '[data-slot=block-frame-standby] iframe'
      const next = await connectAppFrame(container, selector)
      frames.push(next)
      expect(container.querySelector('[role=alert]')).toBeNull()
      serve<SandboxMethods, 'frame.adopt_state'>(
        next.rpc,
        'frame.adopt_state',
        () => {
          generation++
          return { ok: true }
        },
      )
      await act(() =>
        call<PageMethods, 'frame.ready'>(next.rpc, 'frame.ready', {
          hydrated: true,
        }),
      )
      await waitFor(() => !container.querySelector(selector))
      expect(generation).toBe(1 + 2 * (rev - 1))
      expect(
        container
          .querySelector('[role=alert]')
          ?.textContent.includes('current version is still running') ?? false,
      ).toBe(rev !== 4)
    }
    expect(handled).toBe(1)
  } finally {
    for (const f of frames) f.close()
    compile.mockRestore()
  }
})
