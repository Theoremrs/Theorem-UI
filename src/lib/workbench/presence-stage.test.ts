// SOURCING: none — bun:test over ./presence-stage, with the real documents owner (through its port and the adapter's completionFor) on the environment's test host for the receipts and pending states (IDE-037)
import { describe, expect, test } from 'bun:test'
import { TheoremTimeoutError } from '@theoremharness/sdk'
import { completionFor } from './adapter'
import { createDocuments } from './documents/documents'
import { createDocumentsPort } from './documents/port'
import { accepted } from './environment/result'
import {
  FakeLive,
  HttpError,
  op,
  stubHost,
  testEnvironment,
} from './environment/test-host'
import {
  idleStage,
  receiptOf,
  stageOfPendingEdit,
  stageStep,
} from './presence-stage'
import type { StageEvent, StageState } from './presence-stage'
import type { Effect } from './wire'

const seq = (value: number) => ({ scheme: 'seq' as const, value })
const refs = { goal: 'g1', task: 't7', criteria: ['c1'] }

async function rig() {
  const host = stubHost(
    ['open', 'edit', 'save', 'close', 'reconcile'].map((n) =>
      op(`documents.${n}`),
    ),
  )
  const doc = { revision: 1 }
  const behaviour: { edit?: () => never } = {}
  const head = () => ({
    document_id: 'd1',
    revision: doc.revision,
    content_hash: 'c',
    disk_hash: 'c',
    text: 'hello',
  })
  host.client = {
    ...host.client,
    documentSessions: {
      open: async () => head(),
      head: async () => head(),
      edit: async (request: { base_revision: number }) => {
        behaviour.edit?.()
        if (request.base_revision !== doc.revision)
          throw new HttpError(409, { code: 'stale_revision' })
        doc.revision += 1
        return head()
      },
      save: async () => ({}),
      close: async () => ({}),
      reconcile: async () => ({}),
    },
  } as never
  const { environment } = testEnvironment(host, new FakeLive())
  await environment.settled()
  const documents = createDocuments(environment)
  const port = createDocumentsPort({
    documents,
    files: {
      create: async (r: { requestId: string }) =>
        accepted({ workspaceId: 'w1', requestId: r.requestId }, {}),
      delete: async (r: { requestId: string }) =>
        accepted({ workspaceId: 'w1', requestId: r.requestId }, {}),
    } as never,
  })
  const resource = { type: 'document', workspace: 'w1', resourceId: 'a.txt' }
  let id = 0
  const effect = (kind: string, extra: Record<string, unknown> = {}) =>
    ({
      id: (id += 1),
      resource,
      kind,
      actor: { type: 'agent', runId: 'run-1' },
      ...extra,
    }) as unknown as Effect
  const perform = async (e: Effect) =>
    completionFor(e, await port.perform(e as never, `req-${e.id}`))
  await perform(effect('documentOpen', { payload: {} }))
  const edit = (operationId: string, revision: number) =>
    effect('documentEdit', {
      revision: seq(revision),
      payload: {
        operationId,
        unit: 'utf16',
        edits: [{ start: 5, end: 5, insert: '!' }],
      },
    })
  return { documents, perform, edit, behaviour }
}

const run = (events: StageEvent[], from: StageState = idleStage()) =>
  events.reduce(stageStep, from)

const intent: StageEvent = {
  type: 'intent',
  intent: { session: 's1', task: 't7', action: 'Add the missing bang', refs },
}
const sent = (operationId: string): StageEvent => ({
  type: 'dispatched',
  session: 's1',
  operationId,
  what: 'documents.edit',
})

describe('IDE-037: intent, pending and completed are distinct stages from real metadata', () => {
  test('the task intent, then the dispatched edit, then the owner receipt: three phases, and success only at the last', async () => {
    const r = await rig()
    let state = run([intent])
    expect(state.stage).toMatchObject({
      phase: 'intent',
      task: 't7',
      text: 'Add the missing bang',
      refs,
    })
    expect(state.stage.success).toBeUndefined()

    state = stageStep(state, sent('op-1'))
    expect(state.stage).toMatchObject({
      phase: 'pending',
      operationId: 'op-1',
      task: 't7',
      refs,
    })
    expect(state.stage.success).toBeUndefined()

    const completion = await r.perform(r.edit('op-1', 1))
    state = stageStep(state, {
      type: 'receipt',
      receipt: receiptOf('op-1', completion),
    })
    expect(state.stage).toMatchObject({
      phase: 'completed',
      revision: 2,
      success: { operationId: 'op-1', revision: 2 },
      refs,
    })
  })

  test('the owner refusal, conflict and uncertain answer show what was said and play no success', async () => {
    const r = await rig()
    // Revision 1 is stale once the first edit lands: the owner refuses it as a conflict.
    await r.perform(r.edit('op-1', 1))
    const conflicted = await r.perform(r.edit('op-2', 1))
    const conflict = stageStep(run([intent, sent('op-2')]), {
      type: 'receipt',
      receipt: receiptOf('op-2', conflicted),
    })
    expect(conflict.stage).toMatchObject({
      phase: 'conflict',
      operationId: 'op-2',
    })
    expect(conflict.stage.success).toBeUndefined()

    r.behaviour.edit = () => {
      throw new TheoremTimeoutError('Timeout exceeded')
    }
    const lost = await r.perform(r.edit('op-3', 2))
    const uncertain = stageStep(run([intent, sent('op-3')]), {
      type: 'receipt',
      receipt: receiptOf('op-3', lost),
    })
    expect(uncertain.stage.phase).toBe('uncertain')
    expect(uncertain.stage.success).toBeUndefined()
  })

  test('the documents owner pending edit states map to the owner own words, and the lost one is read from the real owner', async () => {
    const r = await rig()
    r.behaviour.edit = () => {
      throw new TheoremTimeoutError('Timeout exceeded')
    }
    await r.perform(r.edit('op-9', 1))
    const handle = await r.documents.open({ requestId: 'again', path: 'a.txt' })
    if (handle.outcome !== 'accepted') throw new Error('open')
    const [held] = handle.value.state.pending
    expect(held).toMatchObject({ operationId: 'op-9', state: 'uncertain' })
    expect(stageOfPendingEdit(held!)).toBe('uncertain')
    const states = [
      'inflight',
      'conflicted',
      'refused',
      'uncertain',
      'restored',
    ] as const
    expect(
      states.map((state) => stageOfPendingEdit({ ...held!, state })),
    ).toEqual(['pending', 'conflict', 'refused', 'uncertain', 'uncertain'])
  })

  test('a receipt for an operation nobody dispatched is not progress, and one answered twice plays once', async () => {
    const r = await rig()
    const completion = await r.perform(r.edit('op-1', 1))
    const receipt = receiptOf('op-1', completion)
    const stray = stageStep(run([intent]), { type: 'receipt', receipt })
    expect(stray.stage.phase).toBe('intent')
    expect(stray.stage.success).toBeUndefined()

    const done = run([intent, sent('op-1'), { type: 'receipt', receipt }])
    expect(done.stage.success).toBeDefined()
    const again = stageStep(done, { type: 'receipt', receipt })
    expect(again).toBe(done)
    // Dispatching an already answered operation again does not reopen it.
    expect(stageStep(done, sent('op-1'))).toBe(done)
  })

  test('an intent with no task is not shown, and an intent does not step back over an operation in flight', () => {
    const noTask: StageEvent = {
      type: 'intent',
      intent: { session: 's1', task: '', action: 'something' },
    }
    expect(run([noTask]).stage.phase).toBe('idle')
    const flying = run([intent, sent('op-1')])
    expect(stageStep(flying, intent)).toBe(flying)
  })
})
