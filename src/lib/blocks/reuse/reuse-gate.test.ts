// The public client, extraction, sandboxed run, composition and agent
// operation against fake-server.ts, which keeps the wire contract's refusals.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { fakeReuseServer } from './fake-server'
import { setBlockReuseClientOverride } from './client'
import { composeBlock, extractBlock } from './extract'
import {
  BLOCKS_REUSE_OPERATE,
  BLOCKS_REUSE_OPERATIONS,
  answerBlockReuseRequest,
  blockReuseTurnOptions,
} from './operations'
import { loadBlocks, runBlock } from './run'
import { bundleOf, engineCounter } from './reuse-test-bundle'
import { removedBlockModules } from './placements'
import type { CompositionGraphSpec } from './types'

let server: ReturnType<typeof fakeReuseServer>
beforeEach(() => {
  server = fakeReuseServer()
  server.install()
})
afterEach(() => setBlockReuseClientOverride())

const ask = (args: Record<string, unknown>) =>
  answerBlockReuseRequest({
    runId: 'run',
    requestRef: 'ref',
    operation: BLOCKS_REUSE_OPERATE,
    args,
    expectedRevision: 0,
  })

async function instanceOf(definitionId: string, instanceId = 'i1') {
  return server.client.createInstance({ instanceId, definitionId })
}

describe('extraction and publishing', () => {
  test('stages the whole program, commits it by digest and marks it runnable', async () => {
    const block = await extractBlock(server.client, {
      bundle: await bundleOf('user.grouper'),
    })
    expect(block.executable).toBe(true)
    expect(block.implementation?.kind).toBe('source_bundle')
    const stored = server.blobs.get(block.implementation!.sourceDigest!)!
    expect(JSON.parse(stored).files['index.js']).toContain('groupChanges')
    expect(block.artifactDigests).toContain(block.implementation!.sourceDigest!)
  })

  test.each([
    ['a missing export', 'export const nothing = 1'],
    [
      'a rejected promise',
      'export async function groupChanges() { throw new Error("boom") }',
    ],
    [
      'a promise that never settles',
      'export function groupChanges() { return new Promise(function () {}) }',
    ],
  ])('a block with %s is saved, not marked runnable', async (_name, source) => {
    const block = await extractBlock(server.client, {
      bundle: await bundleOf('user.broken', source),
    })
    expect(block.executable).toBe(false)
    expect(block.unusableReason?.message).toBeTruthy()
    expect(block.operations.every((op) => !op.verified)).toBe(true)
  })

  test('extracting again replaces the head it read; a stale base is refused', async () => {
    const first = await extractBlock(server.client, {
      bundle: await bundleOf('user.grouper'),
    })
    const second = await extractBlock(server.client, {
      bundle: await bundleOf('user.grouper'),
    })
    expect(second.version).toBe(2)
    await expect(
      server.client.commit({ ...second, revisionId: '' }, first.revisionId),
    ).rejects.toMatchObject({ code: 'stale_basis_conflict' })
    await expect(
      server.client.commit({ ...second, revisionId: '' }),
    ).rejects.toMatchObject({ code: 'stale_basis_conflict' })
  })

  test('a fork onto an existing id is refused', async () => {
    for (const id of ['user.a', 'user.b'])
      await extractBlock(server.client, { bundle: await bundleOf(id) })
    const answer = await ask({
      action: 'fork',
      definitionId: 'block.user.a',
      newDefinitionId: 'block.user.b',
    })
    expect(answer).toMatchObject({
      outcome: 'rejected',
      code: 'reuse_definition_conflict',
    })
  })
})

describe('running', () => {
  test('awaits an async export and keeps the state it returns', async () => {
    await extractBlock(server.client, {
      bundle: await bundleOf(
        'user.count',
        'export async function groupChanges(input, settings, state) { var n = (state || 0) + 1; return { outputs: { result: n }, state: n } }',
      ),
    })
    let instance = await instanceOf('block.user.count')
    for (let run = 1; run <= 2; run++) {
      const done = await runBlock(server.client, {
        instance,
        operation: 'refresh',
        input: {},
      })
      expect(done.receipt.outputs.result).toBe(run)
      instance = done.instance
    }
    expect(instance.stateSnapshot.block).toBe(2)
  })

  test('the same invocation key is recorded once', async () => {
    await extractBlock(server.client, { bundle: await bundleOf('user.g') })
    const instance = await instanceOf('block.user.g')
    const request = {
      instance,
      operation: 'refresh',
      input: { files: ['a/b'] },
      invocationKey: 'click-1',
    }
    await runBlock(server.client, request)
    const again = await runBlock(server.client, request)
    expect(again.receipt.replayed).toBe(true)
    expect(server.receipts.size).toBe(1)
  })

  test('a function the engine runs is run there, once per key, and nothing is reported for it', async () => {
    await server.client.commit(engineCounter)
    const request = {
      instance: await instanceOf('fn.count'),
      operation: 'count',
      input: 'hello',
      invocationKey: 'click-1',
    }
    const first = await runBlock(server.client, request)
    expect(first.receipt).toMatchObject({
      executedBy: 'engine',
      outputs: { note: 'hello', runs: 1 },
    })
    const again = await runBlock(server.client, request)
    expect(again.receipt.replayed).toBe(true)
    expect(again.instance.stateSnapshot.runs).toBe(1)
    expect(server.requests.some((r) => r.includes('/invocations'))).toBe(false)
  })

  test('a result that arrives after the instance restarted is refused', async () => {
    await extractBlock(server.client, { bundle: await bundleOf('user.g') })
    const instance = await instanceOf('block.user.g')
    await server.client.updateInstance({ instanceId: 'i1', advanceEpoch: true })
    await expect(
      runBlock(server.client, { instance, operation: 'refresh', input: {} }),
    ).rejects.toMatchObject({ code: 'cancelled_or_stale_epoch' })
    expect(server.receipts.size).toBe(0)
  })

  test('code whose bytes do not match the published digest is not run', async () => {
    const block = await extractBlock(server.client, {
      bundle: await bundleOf('user.g'),
    })
    const instance = await instanceOf('block.user.g')
    const digest = block.implementation!.sourceDigest!
    server.blobs.set(
      digest,
      server.blobs.get(digest)!.replace('groups', 'other'),
    )
    await expect(
      runBlock(server.client, { instance, operation: 'refresh', input: {} }),
    ).rejects.toMatchObject({ code: 'artifact_digest_mismatch' })
    expect(server.receipts.size).toBe(0)
  })

  test('one deadline covers the whole run, and an abort ends the worker', async () => {
    await extractBlock(server.client, {
      bundle: await bundleOf(
        'user.spin',
        'export function groupChanges(input) { if (input && input.spin) for (;;) {} return 1 }',
      ),
    })
    const instance = await instanceOf('block.user.spin')
    const request = {
      instance,
      operation: 'refresh',
      input: { spin: true },
    }
    await expect(
      runBlock(server.client, { ...request, timeoutMs: 600 }),
    ).rejects.toMatchObject({ code: 'resource_limit_exceeded' })
    const controller = new AbortController()
    const started = Date.now()
    setTimeout(() => controller.abort(), 100)
    await expect(
      runBlock(server.client, { ...request, signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'cancelled_or_stale_epoch' })
    expect(Date.now() - started).toBeLessThan(2000)
    expect(server.receipts.size).toBe(0)
  })
})

describe('compositions', () => {
  const graph = (
    revisionId: string,
    delaySteps: number,
  ): CompositionGraphSpec => {
    const ports = [
      { id: 'in', direction: 'in' as const, valueType: 'json' },
      { id: 'out', direction: 'out' as const, valueType: 'json' },
    ]
    const node = (nodeId: string) => ({
      nodeId,
      definitionId: 'block.user.inc',
      revisionId,
      operation: 'refresh',
      ports,
    })
    return {
      compositionId: 'twice',
      exportedOperation: 'run',
      nodes: [node('a'), node('b')],
      edges: [
        {
          id: 'e1',
          fromNodeId: 'a',
          fromPort: 'out',
          toNodeId: 'b',
          toPort: 'in',
        },
        {
          id: 'back',
          fromNodeId: 'b',
          fromPort: 'out',
          toNodeId: 'a',
          toPort: 'in',
          delaySteps,
          initialValue: 0,
        },
      ],
    }
  }
  const increment = (by: number) =>
    bundleOf(
      'user.inc',
      `export function groupChanges(input) { var n = typeof input === 'number' ? input : 0; if (input && typeof input.in === 'number') n = input.in; return n + ${by} }`,
    )

  test('runs members at their pinned revision, after the function changed', async () => {
    const first = await extractBlock(server.client, {
      bundle: await increment(1),
    })
    await composeBlock(
      server.client,
      'block.user.twice',
      graph(first.revisionId, 1),
    )
    await extractBlock(server.client, { bundle: await increment(100) })
    const instance = await instanceOf('block.user.twice')
    const done = await runBlock(server.client, {
      instance,
      operation: 'run',
      input: {},
    })
    expect(done.receipt.outputs.result).toBe(2)
  })

  test('an instantaneous cycle is refused before anything is stored', async () => {
    const first = await extractBlock(server.client, {
      bundle: await increment(1),
    })
    const stored = server.blobs.size
    await expect(
      composeBlock(
        server.client,
        'block.user.loop',
        graph(first.revisionId, 0),
      ),
    ).rejects.toMatchObject({ code: 'instantaneous_cycle' })
    expect(server.blobs.size).toBe(stored)
    expect(
      await loadBlocks(server.client, 'block.user.inc', first.revisionId),
    ).toHaveProperty('size', 1)
  })
})

describe('the agent operation', () => {
  test('uses the same routes, sends no authority and never reaches a model', async () => {
    await extractBlock(server.client, { bundle: await bundleOf('user.g') })
    expect(
      (
        await ask({
          action: 'create_instance',
          instanceId: 'i1',
          definitionId: 'block.user.g',
        })
      ).outcome,
    ).toBe('applied')
    const answer = await ask({
      action: 'invoke',
      instanceId: 'i1',
      input: { files: ['src/a', 'b'] },
    })
    expect(answer.outcome).toBe('applied')
    expect(answer.result).toMatchObject({
      receipt: { outputs: { result: { src: ['src/a'], Other: ['b'] } } },
    })
    expect(
      Object.keys(BLOCKS_REUSE_OPERATIONS[0].inputSchema.properties),
    ).not.toContain('authority')
    expect(server.requests.length).toBeGreaterThan(0)
    expect(
      server.requests.every((r) => r.includes(' /api/apps/v1/reuse/')),
    ).toBe(true)
  })

  test("another person's instance is refused by the server", async () => {
    await extractBlock(server.client, { bundle: await bundleOf('user.g') })
    await instanceOf('block.user.g')
    server.state.principal = 'bob'
    expect(await ask({ action: 'invoke', instanceId: 'i1' })).toMatchObject({
      outcome: 'rejected',
      code: 'reuse_instance_not_found',
    })
  })

  test('is not offered without a signed-in surface', () => {
    expect(blockReuseTurnOptions()).toEqual({})
  })
})

test('only a removed or emptied block module loses its placement', () => {
  const block = (id: string, blockInstance: string) => ({
    type: 'theorem.block.reusable',
    props: { id, blockInstance },
  })
  const layout = (content: ReturnType<typeof block>[]) => ({
    root: { props: {} },
    content,
  })
  expect(
    removedBlockModules(
      layout([
        block('one', 'i'),
        block('two', 'i'),
        block('three', 'j'),
        block('four', 'j'),
      ]),
      layout([block('two', 'i'), block('three', 'k'), block('four', '')]),
    ),
  ).toEqual([
    { module: 'one', instanceId: 'i' },
    { module: 'four', instanceId: 'j' },
  ])
})
