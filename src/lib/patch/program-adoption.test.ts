import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { adoptProgramRun } from './api'
import { createLocalHost } from './local-host'
import { createPatchStore } from './store'
import type { PatchStore } from './store'
import type { Patch, PatchRequest, PatchResponse } from './types'

const stores: Array<PatchStore> = []
beforeEach(() => {
  useScopedCanvasViews.setState({
    owner: { tenantId: 'fixture', principalId: 'alice' },
  })
})
afterEach(() => {
  for (const store of stores.splice(0)) store.getState().dispose()
  window.localStorage.clear()
  window.sessionStorage.clear()
  useScopedCanvasViews.getState().reset()
})

const EDIT_PATCH: Patch = {
  id: 'p-media',
  title: 'Media edit',
  nodes: [
    {
      id: 'photo',
      op: 'input',
      params: {
        items: ['a red sunset over the ocean'],
      },
    },
    { id: 'edit', op: 'demo.generate', params: { style: 'warm' } },
    { id: 'downstream', op: 'merge' },
  ],
  wires: [
    {
      id: 'w1',
      from: { node: 'photo', port: 'out' },
      to: { node: 'edit', port: 'prompt' },
    },
    {
      id: 'w2',
      from: { node: 'edit', port: 'out' },
      to: { node: 'downstream', port: 'in' },
    },
  ],
}

describe('MG-P0-03: patch program_run pending state, adoption, recovery & polling', () => {
  test('adoptProgramRun sends adopt_program_run and returns updated PatchView', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(EDIT_PATCH)
    const view = await adoptProgramRun('p-media', 'edit', 'prog-run-1', host.send)
    expect(view.status.edit?.freshness).toBe('current')
    expect(view.status.edit?.outputs?.out?.[0]?.kind).toMatch(/^image\//)
    expect(host.requests.at(-1)).toEqual({
      action: 'adopt_program_run',
      patch_id: 'p-media',
      node_id: 'edit',
      program_run_id: 'prog-run-1',
    })

    const scoped = await adoptProgramRun(
      'p-media',
      'edit',
      'prog-run-2',
      host.send,
      'edit-0',
    )
    expect(scoped.status.edit?.freshness).toBe('current')
    expect(host.requests.at(-1)).toEqual({
      action: 'adopt_program_run',
      patch_id: 'p-media',
      node_id: 'edit',
      program_run_id: 'prog-run-2',
      program_node_id: 'edit-0',
    })
  })

  test('captures pending program_run from NodeRun.detail, persists across reload, and does not continue downstream on its own after adoption', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(EDIT_PATCH)
    let interceptedRun = false
    const send = async (request: PatchRequest): Promise<PatchResponse> => {
      if (
        request.action === 'run' &&
        !interceptedRun &&
        request.target?.target === 'node' &&
        request.target.node_id === 'downstream'
      ) {
        interceptedRun = true
        return {
          result: 'run',
          run: {
            run_id: 'patch-run-1',
            patch_id: 'p-media',
            done: true,
            last_seq: 2,
            events: [
              {
                seq: 1,
                node_id: 'edit',
                phase: 'failed',
                settled: {
                  node_id: 'edit',
                  state: 'failed',
                  message: 'Approve this image run to continue.',
                  elapsed_ms: 5,
                  detail: {
                    kind: 'program_run',
                    type: 'program_run',
                    partId: null,
                    nodeId: 'saved-prog-1',
                    programId: 'content-1',
                    name: 'Edit image',
                    state: 'awaiting_approval',
                    proposalId: 'prop-42',
                    runId: null,
                    outputs: [],
                    effects: [
                      {
                        nodeId: 'edit',
                        operation: 'theorem.media.image_edit',
                        modelId: 'google/gemini-2.5-flash-image',
                        endpointHost: 'openrouter.ai',
                        outputCount: 1,
                        inputs: [],
                        maxCostMicroUsd: 40_000,
                        billable: true,
                      },
                    ],
                  },
                },
              },
              {
                seq: 2,
                node_id: 'downstream',
                phase: 'blocked',
                settled: {
                  node_id: 'downstream',
                  state: 'blocked',
                  blocked_by: ['edit'],
                  elapsed_ms: 0,
                },
              },
            ],
          },
        }
      }
      return host.send(request)
    }

    const store1 = createPatchStore({ send, pollMs: 0 })
    stores.push(store1)
    await store1.getState().load('p-media')
    await store1.getState().run('downstream')

    const pending = store1.getState().pendingPrograms.edit
    expect(pending?.proposalId).toBe('prop-42')
    expect(pending?.state).toBe('awaiting_approval')
    expect(pending?.continuationTargetId).toBe('downstream')

    // Simulate reload with a brand-new store instance
    store1.getState().dispose()
    const store2 = createPatchStore({ send, pollMs: 0 })
    stores.push(store2)
    await store2.getState().load('p-media')

    expect(store2.getState().pendingPrograms.edit?.proposalId).toBe('prop-42')
    // X3: what was restored never carries on by itself. The run that was asked for in the earlier
    // session is still collected, but the block after it is pressed again, not spent for.
    expect(
      store2.getState().pendingPrograms.edit?.continuationTargetId,
    ).toBeUndefined()

    // Adopting the completed program run clears pending state and stops there
    const adopted = await store2
      .getState()
      .adoptProgramRun('edit', 'prog-run-42')
    expect(adopted?.status.edit?.freshness).toBe('current')
    expect(store2.getState().pendingPrograms.edit).toBeUndefined()

    await new Promise((resolve) => setTimeout(resolve, 25))
    const downstreamRuns = host.requests.filter(
      (req) =>
        req.action === 'run' &&
        req.target?.target === 'node' &&
        req.target.node_id === 'downstream',
    )
    expect(downstreamRuns).toHaveLength(0)
    expect(store2.getState().view?.status.downstream?.freshness).not.toBe(
      'current',
    )
  })

  test('reconciles operation_not_running during run_status polling against get without showing a raw error', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(EDIT_PATCH)
    // Pre-populate edit output on the host so get() shows edit as current
    await host.send({
      action: 'adopt_program_run',
      patch_id: 'p-media',
      node_id: 'edit',
      program_run_id: 'prog-run-99',
    })
    const send = async (request: PatchRequest): Promise<PatchResponse> => {
      if (request.action === 'run') {
        return {
          result: 'run',
          run: {
            run_id: 'patch-run-poll',
            patch_id: 'p-media',
            done: false,
            last_seq: 1,
            events: [{ seq: 1, node_id: 'edit', phase: 'started' }],
          },
        }
      }
      if (request.action === 'run_status') {
        return {
          result: 'refused',
          code: 'operation_not_running',
          message: '{"error":"operation_not_running"}',
        }
      }
      return host.send(request)
    }

    const store = createPatchStore({ send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-media')
    const runId = await store.getState().run('edit')
    expect(runId).toBe('patch-run-poll')
    await store.getState().runDone(runId!)

    expect(store.getState().view?.status.edit?.freshness).toBe('current')
    expect(store.getState().error).toBeUndefined()
  })
})
