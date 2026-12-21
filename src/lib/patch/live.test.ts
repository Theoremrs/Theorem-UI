// A live check of the canvas store against a running Theorem server. It runs
// only when PATCH_LIVE_URL names one (for example http://127.0.0.1:8480); with
// no server it is skipped, and a skip is not a pass. The tool route wants a
// verified identity with graph:read and graph:write, so pass a token the
// server was started with in PATCH_LIVE_TOKEN.
//
//   PATCH_LIVE_URL=http://127.0.0.1:8480 PATCH_LIVE_TOKEN=... \
//     bun test src/lib/patch/live.test.ts
import { describe, expect, test } from 'bun:test'
import { NativeToolError } from '@/lib/theorem/native'
import { answerOf, refusedAnswer } from './api'
import { createPatchStore } from './store'
import { REFUSAL } from './types'
import type { PatchTransport } from './api'
import type { PatchResponse } from './types'

const base = process.env.PATCH_LIVE_URL?.replace(/\/$/, '')
const token = process.env.PATCH_LIVE_TOKEN
const identity: Record<string, string> = token
  ? { authorization: `Bearer ${token}` }
  : {}

type Envelope = {
  ok?: boolean
  isError?: boolean
  result?: unknown
  /** Set when the route itself says no (no identity, missing scope). */
  title?: string
  code?: string
}

/** The native tool route, called the way the generated client calls it. */
async function connect(): Promise<PatchTransport> {
  const bootstrap = await fetch(`${base}/api/chat/v1/bootstrap`, {
    headers: identity,
  })
  const cookie = bootstrap.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ')
  const { csrfToken } = (await bootstrap.json()) as { csrfToken: string }
  return async (request) => {
    const response = await fetch(
      `${base}/api/environment/v1/tools/patch/call`,
      {
        method: 'POST',
        headers: {
          ...identity,
          'content-type': 'application/json',
          'x-csrf-token': csrfToken,
          'idempotency-key': crypto.randomUUID(),
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify(request),
      },
    )
    const envelope = (await response.json()) as Envelope
    if (!response.ok || envelope.ok === false || envelope.isError) {
      const refused = refusedAnswer(
        new NativeToolError(
          'patch',
          envelope.title ?? 'refused',
          envelope.code,
          envelope,
        ),
      )
      if (refused) return refused
    }
    return envelope.result as PatchResponse
  }
}

describe.skipIf(!base)('canvas store against a live server', () => {
  test('palette, edits, a run, reopening, a refusal and a tool node', async () => {
    const send = await connect()

    const catalog = answerOf(await send({ action: 'catalog' }), 'catalog')
    const ids = catalog.operators.map((spec) => spec.id)
    expect(ids).toContain('input')
    expect(ids.some((id) => id.startsWith('tool:'))).toBe(true)
    console.log(
      `live palette: ${catalog.total} entries in ${new Set(catalog.operators.map((spec) => spec.family)).size} groups`,
    )

    const created = answerOf(
      await send({
        action: 'create',
        title: 'Live check',
        space_id: 'space:live',
      }),
      'patch',
    ).view
    const patchId = created.patch.id
    try {
      const store = createPatchStore({ send, pollMs: 50 })
      await store.getState().load(patchId)
      store.getState().edit([
        {
          edit: 'add_node',
          node: { id: 'words', op: 'input', params: { items: ['a red fox'] } },
        },
        {
          edit: 'add_node',
          node: {
            id: 'ask',
            op: 'text.template',
            params: { template: 'Draw {{in}}' },
          },
        },
        {
          edit: 'connect',
          // No port named: the node sorts out where the text goes.
          wire: {
            id: 'w1',
            from: { node: 'words', port: '' },
            to: { node: 'ask', port: '' },
          },
        },
        { edit: 'add_node', node: { id: 'mystery', op: 'not.a.real.thing' } },
      ])
      await store.getState().settled()
      expect(store.getState().error).toBeUndefined()
      expect(store.getState().view?.revision).toBe(2)
      // Something unknown is advice on the canvas, never a refused edit.
      expect(
        store
          .getState()
          .view?.diagnostics.some((note) => note.node_id === 'mystery'),
      ).toBe(true)

      const runId = await store.getState().run('ask')
      expect(runId).toBeDefined()
      await store.getState().runDone(runId!)
      const result = store.getState().lastRun.ask
      expect(result?.state).toBe('done')
      const [item] = Object.values(result?.outputs ?? {}).flat()
      expect(JSON.stringify(item)).toContain('Draw a red fox')
      // Only what was asked for ran.
      expect(store.getState().lastRun.mystery).toBeUndefined()
      store.getState().dispose()

      // Reopening shows the result as current, without running again.
      const reopened = createPatchStore({ send, pollMs: 50 })
      await reopened.getState().load(patchId)
      expect(reopened.getState().view?.status.ask?.freshness).toBe('current')

      // An edit based on an old revision is refused in the protocol's words.
      const stale = await send({
        action: 'edit',
        patch_id: patchId,
        base_revision: 1,
        edits: [{ edit: 'remove_node', node_id: 'words' }],
      })
      expect(stale.result).toBe('refused')
      expect(stale.result === 'refused' && stale.code).toBe(
        REFUSAL.staleRevision,
      )

      // One of Theorem's own tools, as a node, with nothing written for it.
      reopened
        .getState()
        .edit([
          { edit: 'add_node', node: { id: 'schema', op: 'tool:graph_schema' } },
        ])
      await reopened.getState().settled()
      expect(reopened.getState().error).toBeUndefined()
      const toolRun = await reopened.getState().run('schema')
      await reopened.getState().runDone(toolRun!)
      const tool = reopened.getState().lastRun.schema
      console.log(`live tool node: ${tool?.state} ${tool?.message ?? ''}`)
      expect(tool?.state).toBe('done')
      reopened.getState().dispose()
    } finally {
      await send({ action: 'delete', patch_id: patchId })
    }
  }, 120_000)
})

describe.skipIf(!base)('canvas navigation against a live server', () => {
  test('a remounted store reads both admitted edits even when it opens before they settle', async () => {
    const send = await connect()
    const patchId = answerOf(
      await send({ action: 'create', title: 'Navigation fixture' }),
      'patch',
    ).view.patch.id
    const gate = Promise.withResolvers<void>()
    const read = await connect()
    const transport: PatchTransport = async (request) => {
      if (request.action === 'edit') {
        await gate.promise
        return send(request)
      }
      return read(request)
    }
    const store = createPatchStore({ send: transport })
    const reopened = createPatchStore({ send: transport })
    try {
      await store.getState().load(patchId)
      store
        .getState()
        .edit([{ edit: 'add_node', node: { id: 'first', op: 'input' } }])
      store
        .getState()
        .edit([{ edit: 'add_node', node: { id: 'second', op: 'input' } }])
      store.getState().dispose()
      const opening = reopened.getState().load(patchId)
      await Bun.sleep(0)
      expect(reopened.getState().loading).toBe(true)
      gate.resolve()
      expect(
        await Promise.race([
          opening.then(() => true),
          Bun.sleep(5000).then(() => false),
        ]),
      ).toBe(true)
      const view = reopened.getState().view
      expect(view?.revision).toBe(3)
      expect(view?.patch.nodes.map((node) => node.id)).toEqual([
        'first',
        'second',
      ])
    } finally {
      gate.resolve()
      store.getState().dispose()
      reopened.getState().dispose()
      await store.getState().settled()
      await send({ action: 'delete', patch_id: patchId })
    }
  }, 30_000)
})
